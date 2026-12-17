# 生煎包 · 路线图

[返回首页](../README.md) · [版本记录](../版本更新记录.md) · [English](#english)

## 已发布

以 [v0.16.2](https://github.com/wang329856/shengjianbao/releases/tag/v0.16.2) 为准。

- **录制与导入**　可同时采集麦克风与电脑声音，也可以导入已有音频。
- **转写与校对**　支持本地和联网转写、CAM++ 说话人分组、原文搜索、回听、修改和重新转写。
- **纪要与问答**　可用内置模型或外部服务整理纪要，自定义模板，向小包记提问。
- **本机密钥**　Windows 桌面端使用当前用户的 DPAPI 加密保存 API 密钥。
- **专题与词表**　两级专题支持批量归类、模板和词库，百炼实时热词按次授权。
- **回听与精校**　显示模型置信度或未评分标记。优化转写时可同时精校说话人，支持撤销最近一次优化。
- **应用更新**　在「关于生煎包」检查 GitHub 稳定版，安装前验证文件大小、摘要和 Ed25519 签名。

## v0.16.2 · Word 图文纪要与任务跟进

新导入的 Word 纪要保留结构化排版与可用的内嵌图片。纪要和转写可返回进入笔记前的列表位置。项目概览支持原位处理事项，任务与决策优先呈现按期限分组的待办清单。

不再从纪要用关键词规则生成记忆。主动提取由专题模型同时生成记忆和热词。正式生成纪要时由纪要模型一次返回正文及勾选的候选项，两项默认开启、可独立关闭。核对后才会写入专题及词库。

## v0.16.1 · 历史纪要编辑与模板样例追加

没有录音或转写的历史纪要也能打开、修改并保存。模板中心的 AI 提炼支持分次添加最多 3 份样例，保留已校订的文字和草稿。

## v0.16.0 · 专题记忆、会前回顾与任务跟进

固定菜单中的「笔记库」打开完整主页面，支持按时间浏览、连续卡片、正文搜索和批量整理。选中专题后可回顾已确认的决议、待办和待确认事项。导入历史纪要无需录音，支持 DOCX、可搜索 PDF、Markdown、TXT 和粘贴文字。

进入专题可查看项目概览、按会议日期排列的重要节点、到期工作及建议议题。选定专题后可查看会前简报。导入时按专题名和词库推荐归类，可在专题内一次分析最多 20 份笔记。打开纪要会自动在本机筛选记忆和推荐相关背景，按需另行调用 AI 提取。待办可校正负责人和推算日期；合并相似项会归档旧记录。人名术语可随确认写入专题词库。

专题记忆仅从用户确认的候选或手动输入积累。默认不引用历史记忆，可在生成前逐项选择本次背景。跨会议问答不在本版范围内。

任务与决策支持跨专题跟进、改派、调期、完成和恢复。专题记忆、项目概览与会前回顾可按需调用「设置 → 智能助手」选择的内置模型或当前纪要服务。模板中心与数据管理有独立入口。

## v0.15.0 · 自由模板与会中校对

**自由模板**　在「设置 → 模板中心」导入 DOCX、PDF、MD 或 TXT。可直接参考一份样例、用一至三份样例提炼可编辑的 Markdown，或只描述要求来创建。使用已保存会议试写不会覆盖正式纪要。手选优先于专题和全局默认。保留旧版固定章节与 JSON 交换。

**长篇提炼**　智能、精简、深度、仅格式四种偏好；合并同类占位表格行，检查雷同段落及历史事实。按需自动精炼一次（可关闭），也可用自然语言改稿、切回上一稿。模板的建议字数不限制正式纪要的篇幅。

**稳定性**　会中按新增定稿量调整校对间隔，支持筛选风险、恢复校对草稿；更新支持进度、失败后重试及跳过此版本。

**实时纪要**　按场授权后，使用当前纪要模型分批整理新增定稿。草稿与正式纪要分开，可在会议详情继续检查。暂停录音可回听最近 3 分钟内的短段。

**智能词库**　会前、会中和会后共用一份本场用词。预览按本场、专题、全局分组，可搜索和本场排除；百炼按 5、4、3 分级使用正确写法。会中新增词只供后续校对，不更新进行中的百炼任务。

**专题记忆**　采纳短词纠错后本场记住，手动编辑产生的候选需确认；可主动记入专题或全局。开启本地关键词匹配后，会中推荐专题，保存或导入时自动归类，手选优先。不会自动学习历史全文。

**AI 校对风险提示**　与实时纠错配合，即使转写模型未提供置信度，也能帮助用户找到值得回听的段落。

- 结合专题词库、会议上下文、同音字和语义异常，标出可能听错的人名、术语或句子，说明疑点并提供候选写法。
- 每段共用一个圆点。优先显示转写模型提供的有效置信度；仅在缺少分数时，用同一圆点显示 AI 校对风险。两者都不可用时保留灰色空心圆，表示未评分。
- 悬停或聚焦圆点可查看判断来源。模型置信度显示百分比，AI 校对风险显示风险等级和原因，不换算成置信度百分比。
- 支持会中和会后逐条回听、采纳或忽略。默认不改原文，不覆盖人工校对。

## 未来探索

以下是待讨论的使用场景，未排期，也不承诺上线。欢迎[描述你的需求](https://github.com/wang329856/shengjianbao/issues/new)，请用虚构例子说明现在要多做哪一步。

| 使用场景 | 可以探索的方向 |
| --- | --- |
| 讨论持续很久，想知道已有结论 | 从纪要条目跳到原声、专题内跨会议问答 |
| 团队有自己的纪要格式 | 扩展复杂版式、扫描件与更多文档类型支持 |
| 看共享屏幕时不想切窗口 | 独立悬浮字幕、多语言与双语字幕 |
| 会议室同时接入远程参会者 | 混合会议回声处理 |
| 会后向不同团队分发记录 | 更多导出格式与内容选择 |

## English

**Shipped through v0.16.2** — Record or import audio, transcribe locally or online, group voices with CAM++, replay segments and create minutes. Organize meetings by topic, approve Bailian terms per session, review confidence markers and undo the latest transcription rerun. Windows protects saved API keys with current-user DPAPI. In-app updates verify signed downloads.

**In v0.16.2** — Import Word tables and embedded images, review memory and glossary suggestions alongside minutes, and edit tasks in the project overview.

**Fixed in v0.16.1** — Reopen and edit imported minutes without a transcript. Add template examples in stages while keeping edits and the draft.

**In v0.16.0** — Import past minutes without audio. Confirm topic memories against source notes, review a briefing before recording and follow up on tasks across topics. New minutes exclude past memories by default.

**In v0.15.0** — Import DOCX, PDF, Markdown or text. Generate an editable template from examples, use a direct reference, or write Markdown from scratch. Trial runs do not overwrite saved minutes. Preview meeting, topic and global terms before recording. Opt in separately for Bailian hotwords and incremental drafts and review.

**One dot per segment** — The dot shows transcription confidence when available, otherwise AI review risk with a reason, or a hollow gray circle if neither is available. AI risk is not a confidence percentage.

**Ideas under consideration** — Links from decisions to audio, cross-meeting questions, more template formats, floating bilingual captions, echo handling and more export options. These ideas have no committed schedule. [Tell us what you need](https://github.com/wang329856/shengjianbao/issues/new).
