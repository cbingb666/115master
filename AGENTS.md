# 115Master

- 仅用户执行 `pnpm changeset`。默认 fast-forward 或 rebase，用户明确要求才建 merge commit。保留钩子与 CI，无需每次在本地重跑。
- 仓库内容只用虚构或脱敏数据。个人信息、Cookie、令牌和密码原文仅限仓库外、Git 忽略的文件或当前会话。
- 调试 StashDB 仅用 `pnpm --silent stashdb` 执行用户授权的读写。凭据由开发者[配置](docs/development/stashdb.md)。禁止索取、读取、输出真实端点和 API Key，包括通过配置、环境、接口或改写脚本获取。
- 用 `rg` 和 `rg --files` 检索。迭代先跑相关单测或 `pnpm lint:changed`，收口前做全量检查。
- [Issues](https://github.com/cbingb666/115master/issues) 先查重，一事一单。缺陷写明复现步骤、实际与预期、证据和验收条件。
- 创建或更新 PR 前，先读当前仓库的 [PR 模板](.github/pull_request_template.md)，正文以它为准，覆盖通用技能格式。按[提交流程](CONTRIBUTING.md#提交-pull-request)填写，用 `node .github/scripts/check-pr-body.mjs 正文文件` 校验通过后再提交同一文件，随后回读并检查渲染。
- [README](README.md) 面向用户，每项功能用一句话，外部应用注明安装前提和平台。贡献流程放 [CONTRIBUTING](CONTRIBUTING.md)，开发与[发版](docs/development/release-notes.md)放 `docs/development/`，对外接口放 `docs/integrations/`。详写一处，其余给摘要和链接。
- 所有静态 CDN 地址和动态远程模块加载必须统一通过 `@115master/shared/cdn`（由 ESLint `115master/cdn-guards` 强制约束）。
