# 生煎包 · 数据处理说明

更新于 2026 年 12 月 15 日，适用于当前源码。已安装版本的日志和诊断字段可能不同。

## 录音前先确认两项设置

**语音转写**决定音频由谁处理，**智能纪要和问答**决定文字由谁处理。请告知参会人录音范围和用途并取得同意。选择「电脑音频」还可能录入其他程序的声音。

| 操作 | 涉及的数据 | 去向 |
| --- | --- | --- |
| 内置 Qwen3-ASR、Whisper、CAM++ | 音频、转写、区分发言人所需的声纹特征 | 在本机推理。编号仅用于本场会议，结果可能分错 |
| 联网实时或分段转写 | 音频流或音频片段、模型和语言参数 | 所选服务地址 |
| 百炼实时热词 | 仅本次明确授权的人名和术语，不自动附带历史会议 | 百炼官方实时接口 |
| 检查应用更新 | 手动检查或开启启动检查后请求发布信息，确认安装后下载安装包与签名，不附带会议数据 | GitHub 及其发布资源服务 |
| 百炼长录音转写 | 完整录音、任务参数 | 录音上传至服务方提供的存储地址，再提交识别任务并获取结果 |
| 内置纪要 | 原文、模板、背景和问题 | 本机模型 |
| 网络 API、外部服务或 Agent | 转写文字、模板、提示词、背景、问题及相关对话 | 所选服务或工具。工具可能保留记录、写入本地文件或访问远程服务 |
| 下载模型、加速包和测试连接 | 网络请求、设备发出的请求信息，按需携带鉴权信息或测试输入 | 对应下载站、镜像或模型服务 |

敏感会议建议会议前下载好模型，选用内置本地转写与纪要，核对自动生成和问答设置。已有会议的重新转写、导入和重新生成也需确认目标服务。使用 Ollama、LM Studio、Jan 或 CLI 工具时，请确认实际服务地址、模型运行位置和工具权限。第三方的保留时间、训练用途和删除方式由其服务规则决定。

## 本机保留哪些数据

- 会议目录可能含录音、转写、元数据和修改前的备份。应用还使用 SQLite、浏览器本地存储和 IndexedDB 保存设置、会议记录及恢复数据。
- 自 v0.11.4 起，Windows 桌面端使用当前登录用户的 DPAPI 加密 `meeting-ai.json` 和应用 SQLite 数据库中的 API 密钥。转写、纪要、自定义接口、百炼长录音和两种转写模式草稿均在范围内。加密由使用者电脑上的 Windows 完成，不使用开发者账户或应用内置的共用密钥。
- 首次打开时迁移当前使用的旧配置和数据库。加密失败时不会改用明文保存；迁移失败的原文件可能仍含明文。旧版独立 Python 后端、导入源文件、旧备份、历史日志和同步副本不在此次迁移范围内。曾经分享过这些文件的用户应当轮换相应密钥。
- 同一 Windows 账户下运行的其他程序可能解密密钥。多人共用电脑请分别建立 Windows 账户。更换电脑、重装系统或换账户后通常需要重新填写密钥。应用调用模型时仍需要在内存中使用密钥。录音、会议原文、纪要和服务地址不属于这项加密的范围。
- 备份、重新转写、卸载时保留数据或删除单条记录，都可能留下独立副本。清理时分别检查录音目录、应用数据、导出文件、剪贴板历史、备份和第三方服务端副本。
- 请使用独立系统账号并保护设备和备份。若密钥误发到公开渠道，请先向提供方撤销或轮换密钥，再处理公开记录和历史副本。

## 诊断与反馈

当前源码的复制功能只输出固定类别、后端、结果、耗时和部分环境信息，省略自定义模型名、服务响应和 CUDA 探测原文。界面、旧版本和其他日志仍可能含路径、设备名或服务错误。公开提交前请逐项检查，使用虚构对话复现。不要上传原始日志、应用目录或含真实会议的截图。

## English summary

Transcription, summaries and chat have separate settings. Cloud transcription can send live audio, chunks or an entire recording to the chosen service. Remote summary tools may receive transcripts, prompts and questions. Desktop agents may contact cloud services. Choose built-in local models for sensitive meetings and check automatic processing. Downloads and service tests may still use the network.

The Windows desktop app uses current-user DPAPI to encrypt API keys in its active settings and database starting with v0.11.4. Other processes running as that user may also decrypt them. Changing accounts or computers may require re-entering keys. This does not encrypt meeting content, old backups or the separate legacy Python backend. Check diagnostics before sharing and rotate any exposed credentials.
