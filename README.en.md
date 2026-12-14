<p align="center"><img src="docs/brand/welcome.png" width="124" alt="Xiaobaoji, the Shengjian companion"></p>

# Shengjian · 生煎包

**A Windows x64 meeting assistant for conversations in Chinese.** Record both sides of an online meeting, jump back to a sentence, correct speaker labels and turn decisions into a checklist.

[中文首页](README.md) · [Build guide](docs/BUILDING.md) · [Privacy](PRIVACY_POLICY.md) · [MIT license](LICENSE.md)

[Download v0.11.4 for Windows x64](https://github.com/wang329856/shengjian/releases/tag/v0.11.4). API keys saved by the desktop application are protected by the current Windows account using DPAPI. Open `docs/index.html` locally for an interactive example in Chinese with fictional speakers.

## Choose where processing happens

| Task | On this computer | Optional network services |
| --- | --- | --- |
| Transcription | Qwen3-ASR or Whisper | Live audio streaming, audio chunks or a full recording for file transcription |
| Speaker labels | Bundled CAM++ | No cloud service required for this model |
| Minutes and questions | Built-in model or a verified local inference server | Your provider may receive transcripts, instructions, context and questions |

Configure transcription and summaries separately. An agent installed locally may still send data to remote services. Check automatic summaries before recording sensitive meetings. Obtain consent before recording and confirm speaker names, deadlines and decisions before sharing.

## Development

Use `pnpm@10.28.2` in `frontend`. Run `pnpm install --frozen-lockfile`, `pnpm typecheck` and `bun test`. Desktop packaging requires Rust, the Windows native toolchain and separate runtime binaries. See the [Windows build notes](docs/BUILDING.md).

When reporting problems, use fictional data. Review the diagnostic summary before posting. Keep recordings, raw logs, settings, screenshots with real names and databases private.

Based on [Meetily](https://github.com/Zackriya-Solutions/meetily) by Zackriya Solutions. Model and dependency licenses apply separately, including the [CAM++ license](frontend/src-tauri/assets/campplus.LICENSE).
