<p align="center"><img src="docs/brand/icon.png" width="80" alt="生煎包标志"></p>
<h1 align="center">生煎包 · Shengjian</h1>
<p align="center">
  <strong>开会时专心聊，会后有份行动单。</strong><br>
  Windows 开源中文会议助手，边录边转写，按发言人回听，用 AI 整理纪要和回答问题。<br>
  转写和纪要都能在本机完成，也可以分别接入云端服务。
</p>
<p align="center">
  <img src="https://img.shields.io/badge/Windows-x64-145442" alt="Windows x64">
  <a href="https://github.com/wang329856/shengjianbao/releases/latest"><img src="https://img.shields.io/github/v/release/wang329856/shengjianbao?label=release&amp;color=177058" alt="最新版本"></a>
  <a href="https://github.com/wang329856/shengjianbao/releases"><img src="https://img.shields.io/github/downloads/wang329856/shengjianbao/total?color=b85c1a" alt="发布附件总下载量"></a>
  <a href="LICENSE.md"><img src="https://img.shields.io/badge/license-MIT-145442" alt="MIT 许可证"></a>
  <a href="https://github.com/wang329856/shengjianbao"><img src="https://img.shields.io/github/stars/wang329856/shengjianbao?color=e8ad42" alt="GitHub Stars"></a>
</p>
<p align="center">
  <a href="https://github.com/wang329856/shengjianbao/releases/download/v0.16.2/Shengjian_0.16.2_x64-setup.exe"><strong>↓ 下载 Windows x64 安装包</strong></a>
  · <a href="#第一次使用">快速上手</a> · <a href="docs/中文使用指南.md">使用指南</a> · <a href="README.en.md">English</a><br>
  <sub>v0.16.2 · 约 264 MiB · 无 Windows 发布者签名 · <a href="https://github.com/wang329856/shengjianbao/releases/tag/v0.16.2">版本说明与校验文件</a></sub>
</p>

> **v0.16.2 · Word 图文纪要与待办跟进。** 导入 DOCX 时保留表格和支持的内嵌图片。生成纪要可同时提取记忆和热词，项目概览里能直接修改负责人和期限。[查看版本说明](https://github.com/wang329856/shengjianbao/releases/tag/v0.16.2)

![周末市集碰头会演示，从开始录音、修改转写，到核对交稿时间并向小包记提问](docs/demo/overview.gif)

<p align="center"><sub>专题概览与任务决策截图来自 v0.16.0，其余截图和动图来自 v0.11.4 前端，使用虚构对话、模拟转写与 AI 回复、静音回放。20 秒演示不代表实际速度或准确率。</sub></p>

## 菜单到底几点交？

小麦先说「周五上午十点」，阿青接着说「改到十一点吧」。会后，搜「十点」能找到最初的提议，点 **00:24** 就能听到改动。再问小包记「谁去印？」，把结果和原文对一遍。

> **周五行动单**　小麦上午 **11 点** 发定稿，单独标出素馅。阿青下午印菜单，准备两块立牌。

### 上周的事，这周怎么跟进？

阿青把菜单印好了吗？下次开会前，打开「周末市集」专题，就能看到这件事由谁负责、何时到期，还能回到当时的纪要核对原话。

1. **把旧纪要放进笔记库。** 导入 DOCX、可搜索的 PDF、Markdown 或 TXT，也能粘贴正文。要补回旧版导入时遗漏的图片或排版，请从 Word 原件重新导入。
2. **核对后再记住。** 生成纪要时默认同时提取记忆和热词，两项可分别关闭。旧笔记可在专题内一次选择最多 20 份交给模型提取。核对出处、负责人和期限后再保存。
3. **跟进到下一场会。** 在「任务决策」跨专题查临期事项、改派或调期。下次从专题发起会议，先看会前简报，再决定哪些背景需要带入新纪要。

| 笔记库 · 看项目进展和决议出处 | 任务决策 · 查期限、改派和完成 |
| :---: | :---: |
| [![专题概览与项目时间线](docs/screenshots/topic-overview.png)](docs/screenshots/topic-overview.png) | [![跨专题查看待办和逾期事项](docs/screenshots/tasks.png)](docs/screenshots/tasks.png) |

### 每周的纪要想用同一套格式？

在「设置 → 模板中心」选一种起点。没有样例也可以直接写要求：**“先列本周决定，再用表格列出任务、负责人和期限。没有明确期限就写待确认。”**

| 你的需求 | 选这个方式 |
| :--- | :--- |
| 以后每周都用同一套格式 | **AI 提炼**：一次多选或分次添加 1–3 份脱敏的 DOCX、PDF、MD 或 TXT，选智能、精简、深度或仅格式。可以继续用自然语言改稿，也能切回上一稿。 |
| 只想参照一份现有文件 | **直接参考**：保存样例，生成前单独确认。保留 PDF 原件时，OpenAI 或 Claude 接口还会收到完整文件。 |
| 已有明确的栏目和表格 | **自由编写**：编辑 Markdown，预览排版，用已有会议试写。保存后可设为专题或全局默认，手动选择优先。 |

### 从会前用词到会后校对

1. **把会议归到一起。** 在「笔记库」新建「周末市集 → 出摊例会」两级专题，批量移入往期会议，选好纪要模板。删除专题不会删除会议或录音。
2. **会前核对专有名词。** 在「智能词库」预览本场、专题和全局用词，排除本场不用的词。百炼热词和 AI 校对分别授权。会中新词不会追加到已开始的百炼任务。
3. **边开会边核对。** 按场开启「实时纪要与校对」，分批整理定稿。暂停录音后可回听最近 3 分钟内的短段，逐条采纳或忽略建议。会中草稿与正式纪要分开保存。
4. **需要重做时保留纪要。** 在「优化转写」中可同时运行本机说话人精校。新原文会替换旧原文，已有纪要不会自动改写。仅能撤销最近一次优化，撤销前请备份后续校对。

**怎么看段落旁的圆点？** 有识别分数时显示模型置信度；没有分数时可显示 AI 校对风险和理由。灰色空心表示两者都没有。悬停查看来源，风险等级不是识别正确率。

### 会中 · 收到双方的声音，跟上讨论

| 01　麦克风和电脑音频 | 02　边说边记 |
| :--- | :--- |
| [![首页录制坞，收音选择同时采集](docs/screenshots/home.png)](docs/screenshots/home.png) | [![分段显示阿青和小麦的发言](docs/screenshots/live-transcription.png)](docs/screenshots/live-transcription.png) |
| 戴耳机开线上会，选「同时采集」。只录现场讨论，选「麦克风」。录音中也能切换来源。 | CPU 轻量版在停顿后分段出字。支持增量预览的模型会先显示临时文字，定稿时可能调整。 |

### 校对 · 分清谁说的，听清怎么改的

| 03　区分说话人 | 04　查找、回听和编辑 |
| :--- | :--- |
| [![管理本场会议的说话人名称与发言段数](docs/screenshots/speaker-recognition.png)](docs/screenshots/speaker-recognition.png) | [![从第 24 秒播放，原文高亮显示改期的提议](docs/screenshots/transcript-playback.png)](docs/screenshots/transcript-playback.png) |
| 内置 CAM++ 在本机按声音分组。点说话人标签改正归属，或给本场会议的发言人起名。 | 搜人名或关键词，点时间戳定位，按需调速。可以改字、拆段、合并段落，保留原声供复核。 |

### 会后 · 把决定落实到人和时间

| 05　智能纪要 | 06　自定义模板 |
| :--- | :--- |
| [![转写与纪要并排，右侧列出周五行动单](docs/screenshots/ai-summary.png)](docs/screenshots/ai-summary.png) | [![模板管理中的项目推进会、学术组会、每日站会](docs/screenshots/templates.png)](docs/screenshots/templates.png) |
| 对照原文检查决议、负责人和期限，直接修改纪要。模型也会出错，尤其要留意临时改动。 | 组会关注证据和后续实验，项目会关注分工和风险。可导入 Markdown 大纲，用 JSON 分享模板。 |

### 随时问小包记

| 07　围绕这场会提问 | 08　桌面助手 |
| :--- | :--- |
| [![小包记回答菜单交稿时间和打印分工](docs/screenshots/meeting-chat.png)](docs/screenshots/meeting-chat.png) | [![小包记的环绕菜单](docs/screenshots/mascot.png)](docs/screenshots/mascot.png) |
| 打开会议再问「最后定了几点？谁去印？」小包记使用配置的纪要模型或 Agent。 | 点小包记展开菜单，可快速开录、进入对话、查找笔记。录音时它也会提示当前状态。 |

**还有一段旧录音？** 首页点「导入已有音频」，把课程转成能搜索的笔记，或在访谈中逐句核对引语。已保存的会议可用「优化转写」换模型重做，先备份手工校对的内容。

## 第一次使用

首次启动可按本机配置选择模型。以后可从「小包记 → 新手引导」重新查看推荐。

1. **安装应用。** 下载上方 `.exe`，也可去 [Releases](https://github.com/wang329856/shengjianbao/releases) 找安装包。`Source code` 是源码。安装包包含 CAM++，转写和纪要模型另行下载，需额外磁盘空间。
2. **选转写模型。** 打开「设置 → 语音转写」，普通办公本先下载 **Qwen3-ASR 0.6B CPU**，点「测试」。有兼容 NVIDIA 独显可按提示安装 CUDA 12 加速组件，测试通过再切换 GPU 模型。
3. **选纪要模型。** 在「设置 → 智能纪要」下载并测试内置模型。只想录音转写，可以先关闭「会后自动生成纪要」。想用云端，可分别配置[百炼转写](docs/bailian-meeting-asr.md)和纪要服务。
4. **试录半分钟。** 需要回听时，先在「录音与设备」开启「自动保存会议录音」。选收音来源，告知参会人并取得同意后开始录音。停止并保存后，点一句话的时间戳检查声音。

[![语音转写设置，切换本地与联网，选择 CPU 轻量版并测试](docs/screenshots/model-settings.png)](docs/screenshots/model-settings.png)

<details>
<summary><strong>怎样升级？如何核对安装包和更新签名？</strong></summary>

v0.11.4 及更早版本请手动安装。新版在「关于生煎包 → 检查更新」查看 GitHub 稳定版。启动检查默认关闭，确认后才下载并安装。应用内更新会验证文件大小、SHA-256 和 Ed25519 签名。

本版没有 Windows Authenticode 发布者签名，系统可能显示未知发布者。手动下载时只需 `.exe`，不必打开 `.sig`。在下载目录打开 PowerShell 运行：

```powershell
Get-FileHash .\Shengjian_0.16.2_x64-setup.exe -Algorithm SHA256
```

与同版本的 [SHA256SUMS.txt](https://github.com/wang329856/shengjianbao/releases/download/v0.16.2/SHA256SUMS.txt) 逐字比对，大小写不限。不一致时请勿运行。哈希可核对文件内容，不能验证发布者身份。

</details>

## 我的电脑适合哪种模型？

### 语音转写

| 模型 | 运行位置和硬件建议 | 出字方式 | 需要密钥 |
| :--- | :--- | :--- | :--- |
| Qwen3-ASR 0.6B CPU | 本机，建议 8 GB 内存 | 分段 | 否 |
| Qwen3-ASR 1.7B CPU | 本机，建议 16 GB 内存、8 核以上 | 分段 | 否 |
| Qwen3-ASR 0.6B GPU | 本机，兼容 NVIDIA 独显，约 4 GB 显存起 | 可开实时预览 | 否 |
| Qwen3-ASR 1.7B GPU | 本机，建议 NVIDIA 显存 6 GB 以上 | 可开实时预览 | 否 |
| Whisper | 本机，资源占用随规格变化 | 分段，多语种备选 | 否 |
| 百炼实时转写 | 云端，需要稳定网络 | 边传边显示 | 是 |
| 百炼长录音转写 | 云端，上传整段录音 | 会后处理 | 是 |

硬件建议来自应用内的模型选择提示。实际表现还取决于可用内存、显存、驱动和同时运行的程序。先用短录音测试，再决定是否换大模型。

### 纪要与问答

| 方式 | 处理位置 | 适合谁 |
| :--- | :--- | :--- |
| 内置纪要模型 | 本机，无需 API 密钥 | 希望离线整理会议的人 |
| Ollama | 取决于服务地址和模型 | 已部署模型服务的人 |
| LM Studio / Jan | 取决于服务地址和模型 | 习惯用桌面工具管理模型的人 |
| 云端大模型 API | 服务商，通常需要密钥 | 已获授权使用云服务的团队 |
| 自定义兼容接口 | 指定的服务端 | 使用企业网关或自建推理服务的团队 |
| CLI Agent | 取决于工具权限及上游服务 | 能自行检查工具配置的用户 |

## 隐私与数据安全

**本地转写和联网纪要可以同时开启。** 敏感会议请提前下载模型，选本地转写和内置纪要，并检查自动生成、问答及 Agent 的设置。

| 数据 | 使用内置本地模型 | 启用联网服务后 |
| :--- | :--- | :--- |
| 录音 | 本机处理，是否留存原声取决于录音设置 | 转写服务可能接收音频流、片段或完整录音 |
| 转写、纪要与提问 | 在本机整理和生成 | 纪要或问答服务可能接收原文、背景、模板和问题 |
| 专题记忆 | 候选保存在本机，确认后写入专题或词库。导出的 JSON 为明文 | 生成纪要时用同一次请求提取候选。主动提取旧笔记时只发送正文或节选，长文可能分段调用。历史背景按次选取，最多 6 条 |
| 样例与模板 | 文件在本机解析，提炼前可检查文字 | 提炼、试写使用所选纪要模型。直接参考时，删掉文本框里的信息不会改动保留的 PDF 原件 |
| 会中校对 | 使用选定的内置模型分批处理 | 授权后，外部模型可收到定稿、发言人、上批要点和词条对照，不随附录音 |
| 说话人声纹特征 | CAM++ 在本机分组 | CAM++ 仍在本机运行，联网转写另行发送音频 |
| API 密钥 | 内置模型无需密钥 | 桌面端按当前 Windows 账户用 DPAPI 加密保存，调用时用于鉴权 |

DPAPI 不覆盖录音、原文、纪要或旧备份。同一 Windows 账户下的其他程序仍可能解密密钥。本机运行的 Agent 也可能访问云端。[完整数据处理说明](PRIVACY_POLICY.md)

## 常见问题

<details>
<summary>免费吗？没有独显、没有 API 密钥，也能离线用吗？</summary>

可以。下载 CPU 转写模型和内置纪要模型后，可在本机使用。第三方服务可能收费，模型与组件下载需要联网。

</details>

<details>
<summary>为什么只有我的声音？</summary>

戴耳机时仅录麦克风通常听不到远端。选择「同时采集」，核对「录音与设备」里的系统声音设备和会议软件的输出设备是否一致。

</details>

<details>
<summary>转写成功，为什么没有纪要？</summary>

检查「智能纪要」中的模型是否已下载或服务是否可用，再确认是否打开自动生成。关闭时可以在会议详情里手动生成。

</details>

[全部 14 个问题](docs/FAQ.md) · [第一次开会图文指南](docs/中文使用指南.md) · [路线图](docs/ROADMAP.md) · [版本记录](版本更新记录.md)

## 一起改进生煎包

生煎包原名「声笺」，基于 [Meetily](https://github.com/Zackriya-Solutions/meetily) 开发。欢迎用一段虚构的会议对话，告诉我们哪里还需要多听一遍。

- [报告问题](https://github.com/wang329856/shengjianbao/issues/new?template=bug_report.md) · [提出建议](https://github.com/wang329856/shengjianbao/issues/new) · [参与讨论](https://github.com/wang329856/shengjianbao/issues)。请用虚构数据复现，勿贴原始日志、真实录音、密钥或用户目录。
- [贡献指南](CONTRIBUTING.md) · [Windows 源码构建](docs/BUILDING.md)。前端使用 Next.js 和 TypeScript，桌面端使用 Tauri 和 Rust。

项目沿用 [MIT 许可证](LICENSE.md)，保留 Zackriya Solutions 的版权声明。感谢 [Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR)、[whisper.cpp](https://github.com/ggml-org/whisper.cpp)、[llama.cpp](https://github.com/ggml-org/llama.cpp)、[3D-Speaker](https://github.com/modelscope/3D-Speaker) 和 [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)。第三方模型与组件遵循各自的许可，包括 [CAM++](frontend/src-tauri/assets/campplus.LICENSE)。

<p align="center"><img src="docs/brand/welcome.png" width="88" alt="挥手的小包记"><br>如果小包记帮你记住了一件差点忘掉的事，欢迎给项目一颗 Star。</p>
