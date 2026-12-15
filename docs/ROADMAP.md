# 生煎包 · 路线图

[返回首页](../README.md) · [版本记录](../版本更新记录.md) · [English](#english)

## 已发布

以 [v0.12.1](https://github.com/wang329856/shengjianbao/releases/tag/v0.12.1) 为准。

- **录制与导入**　可同时采集麦克风与电脑声音，也可以导入已有音频。
- **转写与校对**　支持本地和联网转写、CAM++ 说话人分组、原文搜索、回听、修改和重新转写。
- **纪要与问答**　可用内置模型或外部服务整理纪要，自定义模板，向小包记提问。
- **本机密钥**　Windows 桌面端使用当前用户的 DPAPI 加密保存 API 密钥。
- **专题与词表**　两级专题支持批量归类、模板和词库，百炼实时热词按次授权。
- **回听与精校**　显示模型置信度或未评分标记。优化转写时可同时精校说话人，支持撤销最近一次优化。
- **应用更新**　在「关于生煎包」检查 GitHub 稳定版，安装前验证文件大小、摘要和 Ed25519 签名。

## 正在开发

下一版正在筹备，下方计划尚未发布。实际功能以 [Releases](https://github.com/wang329856/shengjianbao/releases) 为准。

## 后续更新计划 · v0.13.0（拟）

**AI 校对风险提示**　与实时纠错配合，即使转写模型未提供置信度，也能帮助用户找到值得回听的段落。

- 结合专题词库、会议上下文、同音字和语义异常，标出可能听错的人名、术语或句子，说明疑点并提供候选写法。
- 每段共用一个圆点。优先显示转写模型提供的有效置信度；仅在缺少分数时，用同一圆点显示 AI 校对风险。两者都不可用时保留灰色空心圆，表示未评分。
- 悬停或聚焦圆点可查看判断来源。模型置信度显示百分比，AI 校对风险显示风险等级和原因，不换算成置信度百分比。
- 支持会中和会后逐条回听、采纳或忽略。默认不改原文，不覆盖人工校对。

## 未来探索

以下是待讨论的使用场景，未排期，也不承诺上线。欢迎[描述你的需求](https://github.com/wang329856/shengjianbao/issues/new)，请用虚构例子说明现在要多做哪一步。

| 使用场景 | 可以探索的方向 |
| --- | --- |
| 讨论持续很久，想知道已有结论 | 会中滚动整理纪要、从纪要条目跳到原声 |
| 人名和项目术语常被听错 | 扩展专题词表的适用范围、专有名词纠错 |
| 看共享屏幕时不想切窗口 | 独立悬浮字幕、多语言与双语字幕 |
| 会议室同时接入远程参会者 | 混合会议回声处理 |
| 会后向不同团队分发记录 | 更多导出格式与内容选择 |

## English

**Shipped through v0.12.1** — Record or import audio, transcribe locally or online, group voices with CAM++, replay segments and create minutes. Organize meetings by topic, approve Bailian terms per session, review confidence markers and undo the latest transcription rerun. Windows protects saved API keys with current-user DPAPI. In-app updates verify signed downloads.

**In development** — The next release is in preparation. The plans below have not shipped.

**Planned for v0.13.0 (tentative)** — Each segment will use one dot. It shows the transcription model’s confidence when available, otherwise the AI review risk, or a hollow gray circle if neither is available. Hover or focus to see the source and either a confidence percentage or a risk level with reasons. AI review uses topic glossaries, meeting context, homophones and unusual phrasing. Replay the audio, accept a suggestion or dismiss it during or after a meeting. Manual edits are preserved.

**Ideas under consideration** — Live minutes, links from decisions to audio, broader glossary support, name corrections, floating bilingual captions, echo handling and more export options. These ideas have no committed schedule. [Tell us what you need](https://github.com/wang329856/shengjianbao/issues/new).
