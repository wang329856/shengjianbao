"""Build-time only: make small FP16 ONNX templates and a native weight conversion map.

Runtime conversion is implemented in Rust and never invokes this script or Python.
Input graphs: zengshuishui/Qwen3-ASR-onnx ModelScope exports.
Weights: original Qwen BF16 safetensors. No weight payload is stored in the templates.
"""
import argparse, hashlib, json, pathlib, re, sys

parser=argparse.ArgumentParser()
parser.add_argument('--size', choices=['0.6b','1.7b'], required=True)
parser.add_argument('--graphs', type=pathlib.Path, required=True)
parser.add_argument('--weights', type=pathlib.Path, required=True)
parser.add_argument('--output', type=pathlib.Path, required=True)
parser.add_argument('--python-packages', type=pathlib.Path)
parser.add_argument('--materialize', type=pathlib.Path)
args=parser.parse_args()
if args.python_packages: sys.path.insert(0,str(args.python_packages.resolve()))
import numpy as np
import onnx
from onnxconverter_common.float16 import convert_float_to_float16

sources={}; source_files=[]
for path in sorted(args.weights.glob('*.safetensors')):
    with path.open('rb') as f:
        length=int.from_bytes(f.read(8),'little'); header=json.loads(f.read(length))
    source_files.append({'file':path.name,'bytes':path.stat().st_size})
    for name,value in header.items():
        if name!='__metadata__': sources[name]=(path,8+length,value)

args.output.mkdir(parents=True,exist_ok=True)
manifest={'version':1,'model':args.size,'source_files':source_files,'graphs':[]}
for graph in ['encoder','decoder']:
    source_path=args.graphs/f'{graph}.onnx'
    original=onnx.load(str(source_path),load_external_data=False)
    input_name=original.graph.input[0 if graph=='encoder' else 1].name
    source_map={}
    initializers={t.name:t for t in original.graph.initializer}
    for tensor in initializers.values():
        if not tensor.external_data: continue
        key=tensor.name.replace('backend.audio_tower.','thinker.audio_tower.')
        if key in sources: source_map[tensor.name]=(key,False)
    for node in original.graph.node:
        if node.op_type!='MatMul' or node.input[1] not in initializers: continue
        if node.input[1] in source_map: continue
        match=re.fullmatch(r'/(?:backend/)?(\w+?)(?:_(\d+))?/MatMul',node.name)
        if not match: raise RuntimeError(f'Unmapped linear node {node.name}')
        module,index=match.groups(); index=int(index or 0)
        if graph=='decoder':
            if module=='lm_head': key='thinker.lm_head.weight'
            else:
                block='self_attn' if module in ['q_proj','k_proj','v_proj','o_proj'] else 'mlp'
                key=f'thinker.model.layers.{index}.{block}.{module}.weight'
        else:
            if module in ['proj1','proj2']: key=f'thinker.audio_tower.{module}.weight'
            else:
                block='self_attn.' if module in ['q_proj','k_proj','v_proj','out_proj'] else ''
                key=f'thinker.audio_tower.layers.{index}.{block}{module}.weight'
        if key not in sources: raise RuntimeError(f'Missing source tensor {key} from {node.name}')
        source_map[node.input[1]]=(key,True)

    converted=convert_float_to_float16(original,keep_io_types=(graph=='encoder'),disable_shape_infer=False,check_fp16_ready=False,min_positive_val=0,max_finite_val=65504)
    # onnxconverter-common 1.16 updates value_info but leaves pre-existing Cast(to=FLOAT)
    # attributes unchanged. Reconcile those casts with their converted output types.
    output_types={v.name:v.type.tensor_type.elem_type for v in [*converted.graph.value_info,*converted.graph.output]}
    for node in converted.graph.node:
        if node.op_type=='Cast' and output_types.get(node.output[0])==onnx.TensorProto.FLOAT16:
            for attribute in node.attribute:
                if attribute.name=='to' and attribute.i==onnx.TensorProto.FLOAT:
                    attribute.i=onnx.TensorProto.FLOAT16
    if graph=='decoder':
        # sherpa passes audio embeddings as FP32; KV caches and logits remain FP16.
        audio_input=next(i for i in converted.graph.input if i.name==input_name)
        if audio_input.type.tensor_type.elem_type==onnx.TensorProto.FLOAT16:
            cast_name=input_name+'_gpu_half'
            for node in converted.graph.node:
                for i,name in enumerate(node.input):
                    if name==input_name: node.input[i]=cast_name
            converted.graph.node.insert(0,onnx.helper.make_node('Cast',[input_name],[cast_name],to=onnx.TensorProto.FLOAT16,name='QwenAudioInputToHalf'))
            audio_input.type.tensor_type.elem_type=onnx.TensorProto.FLOAT

    tensors=[]; offset=0
    for tensor in converted.graph.initializer:
        if not tensor.external_data: continue
        if tensor.name not in source_map: raise RuntimeError(f'Unmapped external initializer {tensor.name}')
        key,transpose=source_map[tensor.name]; source=sources[key][2]
        if source['dtype']!='BF16': raise RuntimeError(f'Unexpected source dtype {key}')
        dims=list(tensor.dims)
        if (source['shape'][::-1] if transpose else source['shape'])!=dims:
            raise RuntimeError(f'Shape mismatch: {key} {source["shape"]} -> {dims}')
        width={onnx.TensorProto.FLOAT16:2,onnx.TensorProto.FLOAT:4}[tensor.data_type]
        length=int(np.prod(dims))*width
        tensor.ClearField('external_data')
        for k,v in [('location',f'{graph}.onnx.data'),('offset',str(offset)),('length',str(length))]:
            entry=tensor.external_data.add(); entry.key=k; entry.value=v
        tensors.append({'source_key':key,'source_shape':source['shape'],'transpose':transpose,'offset':offset,'bytes':length,'dtype':'F16' if width==2 else 'F32'})
        offset+=length
    output=args.output/f'{graph}.onnx'
    output.write_bytes(converted.SerializeToString())
    manifest['graphs'].append({'file':output.name,'sha256':hashlib.sha256(output.read_bytes()).hexdigest(),'data_file':f'{graph}.onnx.data','data_bytes':offset,'tensors':tensors})
    print(f'{graph}: {len(tensors)} mapped tensors, {offset} prepared bytes',flush=True)

    if args.materialize:
        args.materialize.mkdir(parents=True,exist_ok=True)
        (args.materialize/output.name).write_bytes(output.read_bytes())
        with (args.materialize/f'{graph}.onnx.data').open('wb') as dest:
            for tensor in tensors:
                path,base,info=sources[tensor['source_key']]
                value=np.memmap(path,dtype='<u2',mode='r',offset=base+info['data_offsets'][0],shape=tuple(info['shape']))
                value=(np.asarray(value).astype(np.uint32)<<16).view(np.float32)
                if tensor['transpose']: value=value.T
                value.astype('<f2' if tensor['dtype']=='F16' else '<f4').tofile(dest)
                del value

(args.output/'weights.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
