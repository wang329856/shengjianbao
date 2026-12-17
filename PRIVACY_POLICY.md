# 生煎包 · 数据处理说明

更新于 2026 年 12 月 15 日，适用于当前源码。已安装版本的日志和诊断字段可能不同。

## 录音前先确认两项设置

**语音转写**决定音频由谁处理，**智能纪要和问答**决定文字由谁处理。请告知参会人录音范围和用途并取得同意。选择「电脑音频」还可能录入其他程序的声音。

| 操作 | 涉及的数据 | 去向 |
| --- | --- | --- |
| 内置 Qwen3-ASR、Whisper、CAM++ | 音频、转写、区分发言人所需的声纹特征 | 在本机推理。编号仅用于本场会议，结果可能分错 |
| 联网实时或分段转写 | 音频流或音频片段、模型和语言参数 | 所选服务地址 |
| 百炼实时热词 | 仅本次授权的正确写法及权重，不附带误听对照或历史会议。会中新词不会追加到已启动的转写任务 | 百炼官方实时接口 |
| 实时纪要与 AI 校对 | 单独按场同意后，分批处理本场定稿、发言人、上批要点、入选词条与误听对照，包含本场随后确认的新纠错，不附带录音 | 当前选择的纪要模型或 Agent。停止处理会阻止后续批次，但不能撤回已经发出的请求 |
| 检查应用更新 | 手动检查或开启启动检查后请求发布信息，确认安装后下载安装包与签名，不附带会议数据 | GitHub 及其发布资源服务 |
| 百炼长录音转写 | 完整录音、任务参数 | 录音上传至服务方提供的存储地址，再提交识别任务并获取结果 |
| 内置纪要 | 原文、模板、背景和问题 | 本机模型 |
| 历史纪要和专题记忆 | 导入在本机保存可编辑正文、排版、标题、日期与归类；Word 内嵌图片作为本机笔记附件保存，随笔记删除。不保存原件或下载外链图。浏览、专题推荐、期限推算与已确认的背景匹配在本机进行。删除来源会议或专题会清理关联记忆；移出专题不会转移已有记忆，另存的词库条目需单独删除。 | 本机数据库 |
| 笔记资料导出 | 用户可导出未加密的 JSON，包含所选范围的纪要与记忆（含归档），不含模型密钥或录音。请妥善保管。 | 本机文件 |
| 可选记忆提取与引用 | 生成纪要时默认用同一次模型请求提取记忆和热词，可分别关闭。候选随纪要保存在本机，确认后才写入专题记忆或专题词库。导入或打开笔记不会自动调用模型。单篇或批量主动提取只发送纪要正文或节选，不发送内嵌图片；长文可能分段调用，使用外部服务前会提示请求次数。AI 概览和会前简报使用最多 40 条已确认记忆（含负责人及期限）。带入背景生成需另行确认，最多 6 条，仅限当次；默认生成不附带记忆。 | 纪要模型或选定的专题模型，外部服务或 Agent 可能联网、留存及计费 |
| 模板提炼、修改、试写 | 提炼使用可预览的样例文字与要求；本地检查发现疑点时默认可再调用一次，发送初稿、要求和检查提示，不另附样例，可在提炼前关闭。初稿仍可能含旧事实。手动修改或精简发送当前模板和本次要求；试写使用模板和选定的试写原文，不覆盖正式纪要 | 当前纪要模型。外部服务和 Agent 可能联网、保留内容或产生费用 |
| 直接参考样例 | 生成时需要确认。保留 PDF 原件时，OpenAI、Claude 接口还会接收完整 PDF，包含未显示或从文本框删除的部分；其他接口仅使用文字 | 当前纪要模型。请先检查该模型是否支持 PDF 输入 |
| 网络 API、外部服务或 Agent | 转写文字、模板、提示词、背景、问题及相关对话 | 所选服务或工具。工具可能保留记录、写入本地文件或访问远程服务 |
| 下载模型、加速包和测试连接 | 网络请求、设备发出的请求信息，按需携带鉴权信息或测试输入 | 对应下载站、镜像或模型服务 |

敏感会议建议会议前下载好模型，选用内置本地转写与纪要，核对自动生成和问答设置。已有会议的重新转写、导入和重新生成也需确认目标服务。使用 Ollama、LM Studio、Jan 或 CLI 工具时，请确认实际服务地址、模型运行位置和工具权限。第三方的保留时间、训练用途和删除方式由其服务规则决定。

## 本机保留哪些数据

- Word、PDF、Markdown、TXT 在本机解析。提炼模板只保存编辑后的正文，直接参考模板会保留样例文本及选择保留的 PDF 原件。导出和复制 JSON 包含这些材料，分享前请核对。自动检测只能发现部分旧事实，不能替代人工脱敏。
- 会中短段回听使用最近 3 分钟的内存音频缓存，不另存音频文件。校对记录和本场用词在变更后异步写入 IndexedDB 恢复副本，异常退出可能丢失最后一次未写入的修改。正常保存到本机数据库后清除恢复副本中的校对数据。可在校对面板清除记录和草稿，不会撤销已采纳的原文修改。
- 自动归类默认关闭，开启后在本机匹配会议前 100 段与专题名称、词库，会中推荐、保存时归类。手动选择优先。
- 本场补充、排除项、会前授权的热词清单、纠错记忆与待确认候选随本场会议保存，即使没有开启 AI 校对。手动修改产生的候选未确认前不作为词库发送，但修改后的原文仍可按授权参与处理。清除本场记录不会删除已另存的专题或全局词条，请在「智能词库」按范围管理。把正确写法带入「补充纪要背景」后，生成时将按该文本框的内容发送。
- 会议目录可能含录音、转写、元数据和修改前的备份。应用还使用 SQLite、浏览器本地存储和 IndexedDB 保存设置、会议记录及恢复数据。
- 自 v0.11.4 起，Windows 桌面端使用当前登录用户的 DPAPI 加密 `meeting-ai.json` 和应用 SQLite 数据库中的 API 密钥。转写、纪要、自定义接口、百炼长录音和两种转写模式草稿均在范围内。加密由使用者电脑上的 Windows 完成，不使用开发者账户或应用内置的共用密钥。
- 首次打开时迁移当前使用的旧配置和数据库。加密失败时不会改用明文保存；迁移失败的原文件可能仍含明文。旧版独立 Python 后端、导入源文件、旧备份、历史日志和同步副本不在此次迁移范围内。曾经分享过这些文件的用户应当轮换相应密钥。
- 同一 Windows 账户下运行的其他程序可能解密密钥。多人共用电脑请分别建立 Windows 账户。更换电脑、重装系统或换账户后通常需要重新填写密钥。应用调用模型时仍需要在内存中使用密钥。录音、会议原文、纪要和服务地址不属于这项加密的范围。
- 备份、重新转写、卸载时保留数据或删除单条记录，都可能留下独立副本。清理时分别检查录音目录、应用数据、导出文件、剪贴板历史、备份和第三方服务端副本。
- 请使用独立系统账号并保护设备和备份。若密钥误发到公开渠道，请先向提供方撤销或轮换密钥，再处理公开记录和历史副本。

## 诊断与反馈

当前源码的复制功能只输出固定类别、后端、结果、耗时和部分环境信息，省略自定义模型名、服务响应和 CUDA 探测原文。界面、旧版本和其他日志仍可能含路径、设备名或服务错误。公开提交前请逐项检查，使用虚构对话复现。不要上传原始日志、应用目录或含真实会议的截图。

## English summary

Templates are parsed locally. Extraction sends sample text and instructions to the selected model. Trial runs use the chosen transcript. Direct references may include full PDF attachments for OpenAI or Claude, including information not visible in extracted text. Template JSON exports include saved attachments. Check for sensitive details before sending or sharing. Live review checkpoints are stored in IndexedDB for interruption recovery.

Live drafts and review require per-meeting approval. Finalized text, speaker labels, recent notes, terms and confirmed corrections go to the selected summary model or agent. Bailian hotword consent is separate and covers correct spellings and weights only. Stopping cannot recall sent requests. A three-minute in-memory buffer supports paused replay. Meeting words, exclusions, authorized hotwords, candidates, corrections and completed drafts are stored locally when the meeting is saved. Topic and global glossaries are managed separately. Optional topic matching runs locally.

Transcription, summaries and chat have separate settings. Cloud transcription can send live audio, chunks or an entire recording to the chosen service. Remote summary tools may receive transcripts, prompts and questions. Desktop agents may contact cloud services. Choose built-in local models for sensitive meetings and check automatic processing. Downloads and service tests may still use the network.

The Windows desktop app uses current-user DPAPI to encrypt API keys in its active settings and database starting with v0.11.4. Other processes running as that user may also decrypt them. Changing accounts or computers may require re-entering keys. This does not encrypt meeting content, old backups or the separate legacy Python backend. Check diagnostics before sharing and rotate any exposed credentials.
