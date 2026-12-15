# 生煎包 · 常见问题

[首页](../README.md) · [第一次开会](中文使用指南.md) · [数据处理说明](../PRIVACY_POLICY.md) · [English](#english)

## 费用与模型

<details>
<summary>01　生煎包可以免费使用吗？</summary>

可以。桌面应用开源，本机运行模型无需向应用付费。第三方服务可能按用量收费。模型另有各自的使用许可。

</details>

<details>
<summary>02　没有独立显卡可以使用吗？</summary>

可以。普通办公本先试 Qwen3-ASR 0.6B CPU。下载后先测试，确认短录音能正常出字。内置纪要还需要单独的模型和可用内存。

</details>

<details>
<summary>03　断网后能不能用？</summary>

先联网下载本地转写和内置纪要模型，分别测试。正式开会前断网试录一次，检查回听和纪要。云端服务、远程模型和部分 Agent 需要联网。

</details>

<details>
<summary>04　必须购买 API Key 吗？</summary>

本地转写、内置 CAM++ 和内置纪要无需密钥。百炼等服务需要自己的授权，具体费用以服务商为准。不要把密钥填在服务地址或聊天消息里。

</details>

<details>
<summary>05　Qwen3-ASR 0.6B 和 1.7B 怎么选？</summary>

先用 0.6B 录一小段包含常用术语的虚构对话。若识别效果不够且机器资源充足，再用 1.7B 转写同一段，比较错字和等待时间。CPU 版按段出字，GPU 版可启用增量预览。

</details>

## 录音、校对与纪要

<details>
<summary>06　为什么只有自己的声音？</summary>

将「收音」改成「同时采集」。在「设置 → 录音与设备」核对系统声音设备，确保与会议软件的播放设备一致。换耳机后先做一次短测试。

</details>

<details>
<summary>07　为什么实时转写有延迟？</summary>

分段模式会等发言停顿。支持实时预览的模型可以提前显示临时结果，最终文字可能变化。还要检查 CPU 或 GPU 负载，联网模式要看网络状态。

</details>

<details>
<summary>08　说话人分错了怎么办？</summary>

多人抢话、噪声和过短的回答都会影响分组。先点时间戳回听，再点说话人标签改归属。若整场分组都不理想，保留原声并备份已校对内容后再试会后区分。

</details>

<details>
<summary>09　转写正常却没有纪要？</summary>

转写和纪要各用一个模型。到「设置 → 智能纪要」单独测试。若使用 Ollama 等服务，检查服务是否启动、地址与模型是否正确。关闭自动生成时，打开会议手动生成。

</details>

<details>
<summary>10　怎么使用 NVIDIA GPU 加速？</summary>

在「语音转写 → 本地转写 → Qwen3-ASR」检查 GPU 状态。按界面提示准备兼容驱动和 CUDA 12 加速组件，选择带 GPU 标记的模型，下载并测试。显存不足时先切换到 0.6B 或 CPU 版。

</details>

<details>
<summary>11　怎么重新转写已有录音？</summary>

外部音频从首页「导入已有音频」。已有会议请保留原声，备份手工修改后在原文工具栏选择「优化转写」。窗口较窄时找循环箭头图标。联网长录音会上传整段音频。

</details>

## 数据与反馈

<details>
<summary>12　录音和会议数据存在哪里？</summary>

打开「设置 → 通用与外观 → 本机数据与模型目录」，分别查看会议录音和会议数据库目录。「录音与设备」能检查自动保存是否开启。只有文字记录时不一定能回听。

</details>

<details>
<summary>13　怎么备份或换电脑？</summary>

先定位录音和数据库目录，停止录音并完全退出应用，再把两处目录分别备份到受保护的位置。重要纪要另存可阅读的副本。数据库可能引用旧路径，跨电脑复制后请核对原文和回听，确认前保留原件。换账户或电脑通常需要重填密钥。旧备份可能仍含明文。

</details>

<details>
<summary>14　怎么反馈问题？</summary>

先用虚构数据复现，再[填写反馈模板](https://github.com/wang329856/shengjianbao/issues/new?template=bug_report.md)。提供系统、版本、模型与最短步骤。先检查诊断内容，不公开密钥、私人路径、会议截图或完整日志。

</details>

## English

[Quick start](../README.en.md#your-first-meeting) · [Privacy](../PRIVACY_POLICY.md) · [Contributing](../CONTRIBUTING.md#english)

| Question | Short answer |
| :--- | :--- |
| 01 · Is it free? | Local use is free. External providers may charge. Check each model’s license. |
| 02 · No dedicated GPU? | Start with Qwen3-ASR 0.6B CPU. Test the summary model separately. |
| 03 · Can I work offline? | Download local speech and built-in summary models beforehand. Try a short meeting offline. |
| 04 · Do I need an API key? | Built-in speech, CAM++ and local minutes need none. Cloud services usually require credentials. |
| 05 · 0.6B or 1.7B? | Try the smaller model first, then compare errors and latency on the same fictional recording. |
| 06 · Why only my voice? | Select 同时采集 and match the system audio device to the call’s output. |
| 07 · Why the delay? | Segmented recognition waits for pauses. Live previews can change. Check load and network quality. |
| 08 · Wrong speaker? | Replay the segment and click its label to reassign it. Overlap and noise affect grouping. |
| 09 · Missing minutes? | Test the model under 智能纪要. Generate manually if automatic generation is off. |
| 10 · NVIDIA acceleration? | Check GPU status under 语音转写, install the optional CUDA 12 components and test a GPU model. |
| 11 · Can I rerun transcription? | Back up edits, keep the audio and choose 优化转写. Use 导入已有音频 for external files. |
| 12 · Where are my files? | Settings → 通用与外观 → 本机数据与模型目录 lists recording and database directories. |
| 13 · Moving computers? | Quit the app, back up both directories securely and keep originals until you verify playback. Paths may change. You may need to reenter keys. |
| 14 · How do I report a bug? | [File an issue](https://github.com/wang329856/shengjianbao/issues/new?template=bug_report.md) using fictional data. Omit credentials, personal paths, real recordings and raw logs. |
