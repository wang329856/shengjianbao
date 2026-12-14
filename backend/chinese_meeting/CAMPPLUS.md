# 中文说话人模型

默认使用阿里 ModelScope 官方 CAM++ 分段聚类流程：中文 FSMN VAD、CAM++ 声纹、谱聚类/UMAP-HDBSCAN、Transformer 说话人转换点定位。所有权重本地加载，不需要 Hugging Face gated 模型权限或访问令牌。转写仍使用 Qwen3-ASR-1.7B BF16。

在仓库根目录 PowerShell 安装（使用现有 CUDA 虚拟环境，固定 torch 版本）：

```powershell
& backend/chinese_meeting/.venv/Scripts/python.exe -I -m pip install -c backend/chinese_meeting/constraints-cuda.txt -r backend/chinese_meeting/requirements.txt
& backend/chinese_meeting/.venv/Scripts/python.exe -I backend/chinese_meeting/download_models.py --diarization
```

下载器默认仅下载 CAM++ 所需组件和官方双说话人 WAV 样例，跳过未使用的视频/人脸 ONNX 权重。模型目录可以由 `CAMPPLUS_MODEL_ROOT` 指定；默认与 Qwen 模型一起放在 `models` 下。`/health` 的 `diarizationEngine` 为 `campplus`，`diarization` 在所有组件及至少一个 Qwen 模型就绪时为 `true`，缺失项列于 `diarizationMissing`。

模型来源（均为官方 ModelScope 仓库，模型卡声明 Apache 2.0）：

- https://modelscope.cn/models/iic/speech_campplus_speaker-diarization_common
- https://modelscope.cn/models/iic/speech_campplus_sv_zh-cn_16k-common
- https://modelscope.cn/models/iic/speech_campplus-transformer_scl_zh-cn_16k-common
- https://modelscope.cn/models/iic/speech_fsmn_vad_zh-cn-16k-common-pytorch

截至 2026-10-18，主模型卡示例中的 `v1.0.0` 标签实际下载返回 404，使用可用的 `master`；VAD 固定 `v2.0.2`。实际安装文件的 SHA256 和运行结果保存在 `docs/build-logs/campplus-*`。

限制：有效语音需超过 5 秒；官方建议至少 30 秒，人数超过 10 人时效果可能下降。系统使用串行说话人分段，重叠发言、极短交替和相似声线仍可能分错，自动人数也可能不准确；提供已知人数通常有帮助。官方聚类在少于 20 个声纹片段时输出单一类别，因此很短的录音即使指定人数也可能只得到一名说话人。无语音录音返回空分段。模型不识别人名。

CAM++ 和 Qwen 共用请求锁，先释放 ASR，再执行 CAM++ GPU 阶段，将 CAM++ 网络移至 CPU并清理注意力缓存后才加载 ASR。`/v1/unload` 释放全部模型；桌面程序任务结束时调用它。

兼容已有 pyannote 安装：显式设置 `PYANNOTE_MODEL_PATH`，或设置 `MEETILY_DIARIZATION_ENGINE=pyannote`。使用 CAM++ 时可显式设置 `MEETILY_DIARIZATION_ENGINE=campplus` 覆盖旧路径配置。
