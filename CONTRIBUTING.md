# 参与生煎包 · Contributing

[项目首页](README.md) · [已有问题](https://github.com/wang329856/shengjianbao/issues) · [English](#english)

## 反馈和建议

- **报告问题**　使用[反馈模板](https://github.com/wang329856/shengjianbao/issues/new?template=bug_report.md)，说明 Windows 和应用版本、所选模型、复现步骤、预期和实际结果。音频问题请注明收音来源。
- **建议功能**　[新建 Issue](https://github.com/wang329856/shengjianbao/issues/new)，说说在什么场景下遇到了困难、现在怎么解决，以及你希望少做哪一步。
- **保护隐私**　Issue、提交历史和附件均可能公开。用虚构对话复现，检查截图、诊断摘要和提交邮箱。请勿上传原始日志、私人路径、真实会议、密钥或数据库。若密钥已泄露，先在服务商处撤销或轮换。

## 修改文档或代码

1. Fork [wang329856/shengjianbao](https://github.com/wang329856/shengjianbao)，从当前 `main` 建立主题分支。一次只处理一件事。
2. 界面或功能有变化时，同步中英文首页和相关说明。将未发布的设想与可下载版本区分开。演示请用隔离环境和虚构数据，明确标注模拟内容。
3. 改动前端时，在 `frontend` 使用 `pnpm@10.28.2`，依次运行 `pnpm install --frozen-lockfile`、`pnpm typecheck` 和 `bun test`。桌面端依赖及打包步骤见 [Windows 构建指南](docs/BUILDING.md)。
4. 修改公开文档或图片时，在仓库根目录运行 `node scripts/export-public.cjs`，核对生成目录中的链接、附件和隐私检查结果。新增展示文件需在导出脚本中明确列出。
5. 向 `main` 提交 Pull Request，说明用户能看到的变化、验证方法和未验证的部分。如涉及外部服务，说明数据去向和触发条件。

## English

Check [existing issues](https://github.com/wang329856/shengjianbao/issues) first. For bugs, include the app and OS versions, model, audio source, steps, expected result and actual result. For feature requests, describe the task and what gets in the way. Use fictional examples. Keep real meetings, database files, secrets, raw logs and personal paths private.

Fork the project and branch from `main`. Keep changes focused and update both READMEs when relevant. For frontend changes run `pnpm install --frozen-lockfile`, `pnpm typecheck` and `bun test` in `frontend`. See the [build guide](docs/BUILDING.md) for Windows dependencies. Check public assets with `node scripts/export-public.cjs` from the root. Open a pull request against `main`, describing tests, limitations and any change in data handling.

Contributions follow the project’s [MIT license](LICENSE.md). Preserve upstream notices and check third-party licenses before adding dependencies or assets.
