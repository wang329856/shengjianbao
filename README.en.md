<p align="center"><img src="docs/brand/icon.png" width="80" alt="Shengjian logo"></p>
<h1 align="center">Shengjian · 生煎包</h1>
<p align="center">
  <strong>Focus on the meeting. Leave with a plan.</strong><br>
  An open-source Windows app for meetings in Chinese. Record calls, replay quotes and ask about decisions.<br>
  Choose local or cloud models separately for transcripts and minutes.
</p>
<p align="center">
  <img src="https://img.shields.io/badge/Windows-x64-145442" alt="Windows x64">
  <a href="https://github.com/wang329856/shengjianbao/releases/latest"><img src="https://img.shields.io/github/v/release/wang329856/shengjianbao?label=release&amp;color=177058" alt="Latest release"></a>
  <a href="https://github.com/wang329856/shengjianbao/releases"><img src="https://img.shields.io/github/downloads/wang329856/shengjianbao/total?color=b85c1a" alt="Total release asset downloads"></a>
  <a href="LICENSE.md"><img src="https://img.shields.io/badge/license-MIT-145442" alt="MIT license"></a>
  <a href="https://github.com/wang329856/shengjianbao"><img src="https://img.shields.io/github/stars/wang329856/shengjianbao?color=e8ad42" alt="GitHub Stars"></a>
</p>
<p align="center">
  <a href="https://github.com/wang329856/shengjianbao/releases/download/v0.16.2/Shengjian_0.16.2_x64-setup.exe"><strong>↓ Download for Windows x64</strong></a>
  · <a href="#your-first-meeting">Quick start</a> · <a href="docs/中文使用指南.md">Guide (中文)</a> · <a href="README.md">简体中文</a><br>
  <sub>v0.16.2 · About 264 MiB · No Windows publisher signature · <a href="https://github.com/wang329856/shengjianbao/releases/tag/v0.16.2">Release notes and checksums</a></sub>
</p>

> **v0.16.2 · Word imports and task follow-up.** Keep tables and supported embedded images in DOCX notes, extract memories and glossary terms with minutes, and edit owners and deadlines in the project overview. [Release notes](https://github.com/wang329856/shengjianbao/releases/tag/v0.16.2)

![A weekend market team records a conversation, corrects a sentence, checks a deadline and asks the assistant a question](docs/demo/overview.gif)

<p align="center"><sub>Topic and task screenshots show v0.16.0. The 20-second demo and other screenshots show the v0.11.4 frontend. Fictional conversation, simulated transcripts and AI responses, silent playback. Timing and accuracy are illustrative.</sub></p>

## Was the menu due at ten or eleven?

Xiaomai offers to send the menu at ten on Friday. At **00:24**, A-Qing suggests moving it to eleven. Search for “十点” to find the first proposal, click the timestamp to check the change, then ask Xiaobaoji who will print the menus.

> **Friday’s action list** · Xiaomai sends the final menu by **11 a.m.** with the vegetarian option clearly marked. A-Qing prints it that afternoon and brings two signs.

### What still needs doing?

Did A-Qing print the menus? Open the market topic before the next meeting to check the owner, deadline and original notes.

1. **Bring in past minutes.** In 笔记库, import DOCX, searchable PDF, Markdown or TXT, or paste text. To recover images or formatting omitted by earlier imports, import the original DOCX again.
2. **Check the source.** When generating minutes, memory and glossary suggestions are enabled by default. Turn either off independently. You can also select up to 20 notes for extraction. Verify decisions, owners and deadlines before saving.
3. **Follow up.** Use 任务决策 to find due tasks across topics, reassign them or change a deadline. Start the next meeting from the topic to review the briefing.

| Topic overview and timeline | Tasks and decisions |
| :---: | :---: |
| [![Review decisions in context](docs/screenshots/topic-overview.png)](docs/screenshots/topic-overview.png) | [![Check overdue work](docs/screenshots/tasks.png)](docs/screenshots/tasks.png) |

### Need the same format every week?

Open 设置 → 模板中心. No samples? Describe what you need: **“Start with decisions, then list tasks, owners and deadlines in a table. Mark missing deadlines as unconfirmed.”**

| What you need | Where to start |
| :--- | :--- |
| A reusable format | **AI 提炼** · Add 1–3 sanitized DOCX, PDF, Markdown or TXT examples together or one at a time. Choose smart, concise, detailed or format-only extraction. Revise in plain language or return to the previous draft. |
| One reference document | **直接参考** · Save a sample and confirm before generation. If you keep the original PDF, the OpenAI or Claude endpoint also receives the entire file. |
| Your own headings and tables | **自由编写** · Write Markdown, preview it and try it on a saved meeting. A manual selection takes priority over topic and global defaults. |

### From names to review notes

1. **Group the series.** In 笔记库 create a topic and subtopic, move several meetings at once and choose a template. Deleting a topic keeps the meetings and audio.
2. **Check names before the call.** Preview meeting, topic and global terms in 智能词库. Approve Bailian hotwords and AI review separately. New terms do not change a Bailian stream already in progress.
3. **Review as you go.** Opt in to 实时纪要与校对 for each meeting. Pause recording to replay short segments from the last three minutes. Accept or dismiss suggestions individually. Live drafts stay separate from final minutes.
4. **Keep your minutes.** Choose 优化转写 to replace the transcript and optionally refine speakers on this PC. Existing minutes stay unchanged. Only the last run can be undone, so back up subsequent edits first.

**What does the dot mean?** It shows speech recognition confidence when available, otherwise an AI review risk level if available. Hover to check the source. A hollow gray dot means neither is available. Risk is not a percentage.

### During the meeting

| 01 · Record both sides | 02 · Follow the conversation |
| :--- | :--- |
| [![Recording dock with both audio sources selected](docs/screenshots/home.png)](docs/screenshots/home.png) | [![Two speakers in a live transcript](docs/screenshots/live-transcription.png)](docs/screenshots/live-transcription.png) |
| Choose 同时采集 for microphone and system audio on a call. For an in-person meeting, start with the microphone. Switch sources while recording. | The lightweight CPU model adds segments after pauses. Models with live previews may revise the words as a sentence finishes. |

### Check the details

| 03 · Correct speaker labels | 04 · Search, listen and edit |
| :--- | :--- |
| [![Speaker names and segment counts](docs/screenshots/speaker-recognition.png)](docs/screenshots/speaker-recognition.png) | [![The revised deadline highlighted during playback](docs/screenshots/transcript-playback.png)](docs/screenshots/transcript-playback.png) |
| Bundled CAM++ groups voices locally. Rename a speaker for this meeting or reassign a single segment. | Click a timestamp and follow the highlight at your preferred speed. Correct, split or merge transcript segments. |

### After the meeting

| 05 · Review decisions | 06 · Choose a template |
| :--- | :--- |
| [![Transcript and editable action list side by side](docs/screenshots/ai-summary.png)](docs/screenshots/ai-summary.png) | [![Templates for projects, research groups and stand-ups](docs/screenshots/templates.png)](docs/screenshots/templates.png) |
| Check decisions, owners and deadlines against the transcript. Edit the minutes before sharing, especially if plans changed. | Track evidence and next experiments in a lab meeting, or risks and owners in a project review. Import Markdown outlines and share templates as JSON. |

### Meet Xiaobaoji

| 07 · Ask about the meeting | 08 · Desktop companion |
| :--- | :--- |
| [![Xiaobaoji answers a question about the final deadline](docs/screenshots/meeting-chat.png)](docs/screenshots/meeting-chat.png) | [![The companion’s radial menu](docs/screenshots/mascot.png)](docs/screenshots/mascot.png) |
| Open a meeting and ask who agreed to print the menus. Answers use your configured summary model or agent. | Click 小包记 to start a recording, open chat or search your notes. The companion also shows recording status. |

**Already have audio?** Choose 导入已有音频 on the home screen to make a lecture searchable or verify quotes from an interview. Use 优化转写 on a saved recording to try another model. Back up manual edits first.

## Your first meeting

The first-run guide recommends models for your hardware. Reopen it from 小包记 → 新手引导.

1. **Install the app.** Download the `.exe` above or find it under [Releases](https://github.com/wang329856/shengjianbao/releases). The source archives are for developers. CAM++ is bundled. Speech and summary models require additional downloads and storage.
2. **Choose speech recognition.** Open 设置 → 语音转写. Start with **Qwen3-ASR 0.6B CPU**, download it and select 测试. On a compatible NVIDIA computer, install the optional CUDA 12 components in settings and test the GPU model.
3. **Choose a summary model.** Under 设置 → 智能纪要, download and test a built-in model or turn off automatic summaries. For cloud processing, configure [Bailian transcription](docs/bailian-meeting-asr.md) and the summary provider separately.
4. **Try a 30-second recording.** For playback, enable 自动保存会议录音 under 录音与设备. Select your audio source, obtain consent and start recording. Stop, wait for the meeting to save and click a timestamp to check the sound.

[![Local transcription settings with Qwen3-ASR 0.6B CPU selected](docs/screenshots/model-settings.png)](docs/screenshots/model-settings.png)

<details>
<summary><strong>How do I upgrade and verify the installer?</strong></summary>

Install manually from v0.11.4 or earlier. Then use 关于生煎包 → 检查更新 for stable releases. Startup checks are off by default. The app asks before downloading and installing, then checks the file size, SHA-256 and Ed25519 signature before launching the installer.

The update signature is not a Windows Authenticode signature. Windows may show an unknown publisher. For manual installation download the `.exe`; you do not need to open the `.sig`. In PowerShell, from your download folder, run:

```powershell
Get-FileHash .\Shengjian_0.16.2_x64-setup.exe -Algorithm SHA256
```

Compare the result with [SHA256SUMS.txt](https://github.com/wang329856/shengjianbao/releases/download/v0.16.2/SHA256SUMS.txt), ignoring case. If they differ, do not run the installer. A matching hash checks file contents but cannot authenticate the publisher.

</details>

## Which models fit my computer?

### Speech recognition

| Model | Setup and output | Key |
| :--- | :--- | :--- |
| Qwen3-ASR 0.6B CPU | Local, 8 GB RAM, segments | No |
| Qwen3-ASR 1.7B CPU | Local, 16 GB RAM and 8+ cores, segments | No |
| Qwen3-ASR 0.6B GPU | Local, NVIDIA with about 4 GB VRAM, optional live preview | No |
| Qwen3-ASR 1.7B GPU | Local, NVIDIA with 6+ GB VRAM, optional live preview | No |
| Whisper | Local, varies by size, multilingual segments | No |
| Bailian live | Cloud, streams audio over a stable connection | Yes |
| Bailian file | Cloud, uploads the entire recording | Yes |

These are starting points from the model picker. Available memory, drivers and other apps affect performance. Test a short clip before moving to a larger model.

### Minutes and questions

| Option | Where your text goes |
| :--- | :--- |
| Built-in model | Stays on your PC. Works offline without an API key. |
| Ollama | Uses your existing model server. Check the endpoint and model. |
| LM Studio / Jan | Uses your desktop model setup. Check where the model runs. |
| Cloud API | Goes to your chosen provider. Use an authorized account and key. |
| Custom API | Goes to the server you specify, such as an internal gateway. |
| CLI agent | Depends on the tool’s permissions and upstream providers. |

## Privacy and data

**Local transcription can coexist with cloud summaries.** For sensitive meetings, download models beforehand, choose local speech recognition and built-in summaries, and check automatic summaries, Q&A and agent settings.

| Data | Local and network use |
| :--- | :--- |
| Audio | Local retention depends on recording settings. Cloud transcription may send a stream, chunks or an entire file. |
| Text | Built-in models process text locally. A remote service may receive transcripts, context, templates and questions. |
| Topic memory | The same request can produce minutes and suggestions. Confirm entries before adding them to a topic or glossary. On-demand extraction sends text only and may split long notes across requests. Select up to six prior memories per run. JSON exports are unencrypted. |
| Samples | Files are parsed locally. Extraction and trials use the selected model. Editing extracted text does not redact a retained PDF. |
| Live review | With permission, a remote model may receive finalized segments, speakers, previous notes and glossary entries, without audio. |
| Voice features | CAM++ groups voices on your PC even when a cloud service receives audio for transcription. |
| API keys | Built-in models need none. The desktop app stores service keys using Windows DPAPI for the current user and uses them to authenticate requests. |

DPAPI protection excludes recordings, transcripts, minutes and old backups. Other processes under the same Windows account may decrypt keys. An agent installed locally may contact cloud services. [Data handling details](PRIVACY_POLICY.md)

## Frequently asked questions

<details>
<summary>Can I use this offline for free without a GPU or API key?</summary>

Yes. Download a CPU speech model and built-in summary model first. Downloads need a connection, and third-party services may charge fees.

</details>

<details>
<summary>Why do I only hear myself?</summary>

Select 同时采集 and check that the system audio device matches your call’s playback device. A microphone alone usually misses the other side when you wear headphones.

</details>

<details>
<summary>Why is the transcript ready but the summary missing?</summary>

Test the summary model separately. Check whether automatic generation is enabled, or generate the minutes manually from the meeting.

</details>

[All 14 questions](docs/FAQ.md#english) · [Roadmap](docs/ROADMAP.md#english) · [Changelog (中文)](版本更新记录.md)

## Contribute

Shengjian, formerly 声笺, builds on [Meetily](https://github.com/Zackriya-Solutions/meetily). If you spot a problem, a short fictional conversation makes a useful test case.

- [Report a bug](https://github.com/wang329856/shengjianbao/issues/new?template=bug_report.md) · [Suggest a feature](https://github.com/wang329856/shengjianbao/issues/new) · [Browse issues](https://github.com/wang329856/shengjianbao/issues). Use fictional examples. Keep recordings, credentials, raw logs and user paths private.
- [Contributing](CONTRIBUTING.md#english) · [Windows build guide](docs/BUILDING.md). The frontend uses Next.js and TypeScript. The desktop application uses Tauri and Rust.

Released under the [MIT license](LICENSE.md), retaining the copyright notice for Zackriya Solutions. Thanks to [Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR), [whisper.cpp](https://github.com/ggml-org/whisper.cpp), [llama.cpp](https://github.com/ggml-org/llama.cpp), [3D-Speaker](https://github.com/modelscope/3D-Speaker) and [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx). Third-party components and models have separate licenses, including [CAM++](frontend/src-tauri/assets/campplus.LICENSE).

<p align="center"><img src="docs/brand/welcome.png" width="88" alt="Xiaobaoji waving"><br>If Xiaobaoji helped you catch a detail you nearly missed, consider starring the project.</p>
