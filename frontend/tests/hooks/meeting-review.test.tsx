import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const originalCore = { ...await import('@tauri-apps/api/core') };
const originalConfig = { ...await import('../../src/contexts/ConfigContext') };
const originalNotebooks = { ...await import('../../src/components/Notebooks') };
const originalToast = { ...await import('sonner') };
const documents = new Map<string,string>();
const modelConfig = { provider:'custom', model:'test', customOpenAIEndpoint:'original' };
const rememberWord = mock(async (_topic:string, _word:string)=>{});
const onSave = mock(async (_change:unknown)=>{});
const seek = mock((_id:string)=>{});
const calls: {reviewModel:string;message:string;meetingId:null}[]=[];
const row = { id:'seg_1', timestamp:14, text:'百灵项目', speaker:'甲' };
const response = JSON.stringify({note:'项目讨论',rows:[{index:0,risk:'medium',reason:'同音术语',before:'百灵',after:'百炼'}]});
let answer:Promise<string>;
let renderer:ReactTestRenderer;

async function invoke(command:string, args:any) {
  if (command==='xiaojian_chat') {
    calls.push(args);
    return answer;
  }
  if (command!=='meeting_review') throw Error(command);
  if (args.content===undefined) return documents.get(args.meetingId)??null;
  documents.set(args.meetingId,args.content);
}

function setup() {
  mock.module('@tauri-apps/api/core',()=>({...originalCore,invoke}));
  mock.module('../../src/contexts/ConfigContext',()=>({...originalConfig,useConfig:()=>({modelConfig,isModelConfigLoading:false})}));
  mock.module('../../src/components/Notebooks',()=>({...originalNotebooks,rememberWord,useLibrary:()=>({
    ready:true,topics:[{id:'topic',words:'百炼'}],recording:'topic',links:{saved:'topic'},global:'平台',
  })}));
  mock.module('sonner',()=>({toast:{error:mock(),success:mock(),warning:mock()}}));
}
setup();
const {useMeetingReview}=await import('../../src/components/MeetingReview');
const {finishReview,readReview}=await import('../../src/services/reviewStore');
beforeEach(()=>{
  setup();
  modelConfig.customOpenAIEndpoint='original';
  answer=Promise.resolve(response);
  documents.clear(); calls.length=0; onSave.mockClear(); rememberWord.mockClear(); seek.mockClear();
});
afterEach(()=>{act(()=>renderer?.unmount());});
afterAll(()=>{
  mock.module('@tauri-apps/api/core',()=>originalCore);
  mock.module('../../src/contexts/ConfigContext',()=>originalConfig);
  mock.module('../../src/components/Notebooks',()=>originalNotebooks);
  mock.module('sonner',()=>originalToast);
});

function Harness({id,live=true}:{id:string;live?:boolean}) {
  const segments=live?[row,{...row,id:'preview',text:'不发送',partial:true}]:[{...row,id:'uuid',sourceId:row.id}];
  return useMeetingReview({id,live,segments,onSave,seek}).panel;
}
const button=(label:string)=>renderer.root.findAllByType('button').find(node=>node.children.includes(label));
async function click(label:string) {
  const control=button(label)!;
  expect(control.props.disabled).not.toBe(true);
  await act(async()=>{control.props.onClick();});
}
async function start(id:string) {
  await act(async()=>{renderer=create(<Harness id={id}/>);});
  await click('实时纪要与校对');
  expect(calls).toHaveLength(0);
  await click('允许本场自动增量处理');
}

test('按场授权后仅发送定稿，保存后重开能回听、记词并按原句采纳',async()=>{
  await start('live');
  expect(calls).toHaveLength(1);
  expect(calls[0].meetingId).toBeNull();
  expect(calls[0].reviewModel).toBe('custom:test');
  expect(calls[0].message).not.toContain('不发送');
  expect(calls[0].message).toContain('"百炼","平台"');
  expect(onSave).not.toHaveBeenCalled();
  await click('立即处理');
  expect(calls).toHaveLength(1);
  await finishReview('live','saved');
  await act(async()=>{renderer.update(<Harness id="saved" live={false}/>);});
  await click('AI 校对与纪要草稿');
  expect(JSON.stringify(renderer.toJSON())).toContain('项目讨论');
  await click('回听');
  expect(seek).toHaveBeenCalledWith('uuid');
  await click('记入专题词库');
  expect(rememberWord).toHaveBeenCalledWith('topic','百灵→百炼');
  await click('采纳');
  expect(onSave).toHaveBeenCalledWith({id:'uuid',text:'百炼项目',expectedText:'百灵项目'});
  expect((await readReview('saved',false)).notes[0].outdated).toBe(true);
  expect((await readReview('saved',false)).learned).toEqual(['百灵→百炼']);
  expect(button('采纳')).toBeUndefined();
});

test('忽略不改原文，改变服务地址时撤销授权',async()=>{
  await start('dismiss');
  await click('忽略');
  expect(onSave).not.toHaveBeenCalled();
  expect(button('采纳')).toBeUndefined();
  modelConfig.customOpenAIEndpoint='changed';
  await act(async()=>{renderer.update(<Harness id="dismiss"/>);});
  expect(button('停止处理')).toBeUndefined();
  expect(button('允许本场自动增量处理')).toBeDefined();
});

test('切换会议后迟到结果不能写进任何一场会议',async()=>{
  let resolve!:(value:string)=>void;
  answer=new Promise(done=>{resolve=done;});
  await start('old');
  await act(async()=>{renderer.update(<Harness id="new"/>);});
  await act(async()=>{resolve(response); await answer;});
  expect((await readReview('new',true)).rows).toHaveLength(0);
  expect((await readReview('old',true)).rows).toHaveLength(0);
  expect(button('停止处理')).toBeUndefined();
});
