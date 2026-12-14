<p align="center">
  <img src="docs/brand/preview.png" alt="生煎包 · 开会时专心聊，会后有份行动单。小包记正在记录一场虚构的周末市集碰头会。" width="100%">
</p>

<p align="center">
  <a href="docs/中文使用指南.md"><b>上手指南</b></a> ·
  <a href="PRIVACY_POLICY.md"><b>隐私说明</b></a> ·
  <a href="版本更新记录.md">版本记录</a> ·
  <a href="docs/BUILDING.md">源码构建</a> ·
  <a href="README.en.md">English</a>
</p>

# 生煎包 · Shengjian

**Windows x64 · 中文会议助手 · 本地转写与纪要 · MIT**

“菜单周五谁去印？”在生煎包里搜「菜单」，点击原句回听，再把确认过的分工整理进纪要。你可以从一场线上会议开始，也可以导入已有录音。生煎包原名「声笺」，桌面上挥手的伙伴叫「小包记」。

> **v0.11.4**　[下载 Windows x64 安装包](https://github.com/wang329856/shengjian/releases/tag/v0.11.4) · [查看更新记录](版本更新记录.md)
>
> 本版使用当前 Windows 账户加密桌面端 API 密钥。下载源码后，可用浏览器打开 `docs/index.html`，切换虚构会议的原文与纪要。

## 从录音到行动单

| | 你可以做什么 |
| :-- | :-- |
| **01　收音** | 单独录制麦克风、电脑声音，或同时收录两路。录音中也可以切换来源。 |
| **02　转写** | 在本机使用 Qwen3-ASR、Whisper，或按需切换到百炼实时转写等联网服务。 |
| **03　校对** | 搜索关键词，逐句回听，修改、拆分或合并原文。用 CAM++ 在本机区分说话人，手动纠正发言归属。 |
| **04　纪要** | 按模板提取决议、负责人和时间，围绕会议继续提问。模板支持 JSON 导入导出和 Markdown 大纲导入。 |

### 试读一份纪要

> **周末市集 · 虚构示例**
>
> 周六第一批出三锅生煎，鲜肉两锅，素馅一锅。
>
> - [ ] 小麦在周五中午前把新版菜单发给阿青。
> - [ ] 阿青在周五下午印好菜单，取回立牌。

## 第一次使用

1. **准备模型**　使用可信来源的 Windows 桌面构建。在「设置 → 语音转写」中下载模型并测试。内置 CAM++ 可单独启用，无需安装 Python。
2. **决定数据去向**　在「设置 → 智能纪要」单独选择模型。需本机处理时，选本地转写和内置纪要，同时检查自动生成、问答和 Agent 的配置。
3. **试录半分钟**　确认参会人同意后，检查收音来源。先用虚构内容试录，停止后点击一句话回听，确认音频和文字都已保存。

| 使用场景 | 可以先试 | 注意事项 |
| :-- | :-- | :-- |
| 日常轻薄本 | Qwen3-ASR 0.6B CPU + CAM++ | 处理速度取决于硬件和录音长度 |
| NVIDIA 独显 | 按需安装 CUDA 12 加速包，先试 0.6B，再考虑 1.7B | 先在设置里测试驱动和可用显存 |
| 已获授权的联网会议 | [百炼实时转写与长录音转写](docs/bailian-meeting-asr.md) | 实时模式发送音频流，长录音模式会上传整段音频 |

> [!IMPORTANT]
> **本地转写与联网纪要可以同时开启。** 云端纪要或问答会把相关文字发给所选服务。本机安装的 CLI Agent 也可能调用远程模型。Windows 密钥加密不覆盖录音和文字；请先阅读[数据处理说明](PRIVACY_POLICY.md)。

## 给开发者

前端使用 Next.js 与 TypeScript，桌面端使用 Tauri 与 Rust。`qwen-helper` 和 `llama-helper` 分别承担部分转写与纪要推理工作。

```powershell
cd frontend
pnpm install --frozen-lockfile
pnpm typecheck
bun test
```

Windows 通用安装包的构建入口为 `scripts/build-windows-slim.ps1`，需要额外准备原生依赖与辅助程序。详见[构建指南](docs/BUILDING.md)。发布源码前可运行 `node scripts/export-public.cjs`，导出不带 Git 历史的候选目录。

**反馈问题**　请提供版本、模型类别和虚构数据的复现步骤。如需诊断摘要，在设置里测试对应模型，复制后先自行核对。请勿提交原始日志、录音、数据库、密钥或真实会议截图。

## 致谢与许可

生煎包基于 [Meetily](https://github.com/Zackriya-Solutions/meetily) 开发，遵循 [MIT 许可证](LICENSE.md)，保留 Zackriya Solutions 的版权声明。感谢 [Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR)、[whisper.cpp](https://github.com/ggml-org/whisper.cpp)、[llama.cpp](https://github.com/ggml-org/llama.cpp)、[3D-Speaker](https://github.com/modelscope/3D-Speaker) 和 [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)。第三方模型和组件适用各自的许可，包括随附的 [CAM++ 许可](frontend/src-tauri/assets/campplus.LICENSE)。
