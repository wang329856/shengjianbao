# Native Qwen CUDA templates

The small ONNX graphs and conversion maps in this directory contain graph
structure and constants, not the model weight payload. They are generated from
`zengshuishui/Qwen3-ASR-onnx` encoder/decoder exports and original
`Qwen/Qwen3-ASR-{0.6B,1.7B}` BF16 safetensors (Apache-2.0).

At download time the Rust `qwen-helper --prepare` command converts the original
BF16 tensors to FP16 and writes ONNX external data. It validates tensor names,
shapes, offsets and lengths. Matrix transposes follow each export's MatMul input.
It never imports Python, PyTorch, or a Python package at runtime.

`scripts/prepare-qwen-gpu-templates.py` is a maintainer-only generation tool
(onnx 1.19.1, onnxconverter-common 1.16.0, NumPy). Keep its generated graphs and
maps together. Template hashes invalidate prepared models after graph changes.

The GPU helper ships a private ORT GPU runtime so the desktop's VAD and Parakeet
continue using their original CPU runtime. The sherpa 1.13.8 patch in `vendor/`
keeps Qwen KV cache on the GPU and performs updates with the CUDA driver API.

Upstream sources:
- https://modelscope.cn/models/zengshuishui/Qwen3-ASR-onnx
- https://huggingface.co/Qwen/Qwen3-ASR-1.7B
- https://huggingface.co/Qwen/Qwen3-ASR-0.6B
- https://github.com/k2-fsa/sherpa-onnx/tree/v1.13.8
