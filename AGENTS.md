# 115Master

## 规则与强制手段

| 规则                                                                        | 强制手段                                                                                                                  |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `README.md` 终端用户边界、标题层级、链接与 `docs/development.md` 命令真实性 | 架构拆分（[`docs/development.md`](docs/development.md)）+ `pnpm check:docs` + CI（`blocking-ci.yml`、`postmerge-ci.yml`） |
| 静态 CDN 地址与动态远程模块加载统一经由 `@115master/shared/cdn`             | ESLint `115master/cdn-guards`                                                                                             |
| 跨包深路径导入、导出契约、包零依赖与单测虚拟时钟边界                        | ESLint + `pnpm test:scripts`                                                                                              |
| PR 正文结构、非空章节与证据逐项批注                                         | `node .github/scripts/check-pr-body.mjs`                                                                                  |
| 包管理器固定使用 `pnpm`                                                     | `package.json` `preinstall`（`only-allow pnpm`）                                                                          |
| 文档终端用户语义判断、外部应用前提与平台、凭据脱敏与 `pnpm changeset` 归属  | 仅人工/Agent 判断（见下方）                                                                                               |

## 人工与 Agent 判断规则

- **文档归属与用户视角判断**：开发、构建、测试、目录结构与发布细节写入 [`docs/development.md`](docs/development.md)（专题详写放 `docs/development/`，对外接口放 `docs/integrations/`，贡献流程放 [`CONTRIBUTING.md`](CONTRIBUTING.md)，详写一处，其余给摘要和链接）。修改文档后运行 `pnpm check:docs`。脚本无法校验语义漂移，写 [`README.md`](README.md) 时须遵守：
  - 用终端用户能看到的结果和界面入口描述功能，不要用内部实现机制替代。
    - 反例：「单脚本整合站外检测并直调 115 接口」「原画播放回退链条：首选核心 → AvPlayer → HLS」。
    - 正例：「在任意网页点击磁力或电驴链接即可唤起 115 离线下载」「原画无法播放时，播放器会自动尝试其他可用播放方式」。
  - 每项功能用一句话概括，不把开发调试开关或内部模块代号（如 `Mod`、`HOME`/`MASTER` 路由参数）当成用户术语；涉及外部应用须注明安装前提与平台。
- **版本与 Git**：仅用户执行 `pnpm changeset`。默认 fast-forward 或 rebase，用户明确要求才建 merge commit。保留钩子与 CI，无需每次在本地重跑。
- **数据脱敏**：仓库内容只用虚构或脱敏数据。个人信息、Cookie、令牌和密码原文仅限仓库外、Git 忽略的文件或当前会话。
- **StashDB 凭据隔离**：调试 StashDB 仅用 `pnpm --silent stashdb` 执行用户授权的读写。凭据由开发者[配置](docs/development/stashdb.md)。禁止索取、读取、输出真实端点和 API Key，包括通过配置、环境、接口或改写脚本获取。
- **检索与校验节奏**：用 `rg` 和 `rg --files` 检索。迭代先跑相关单测或 `pnpm lint:changed`，收口前做全量检查。
- **Issue 与 PR 流程**：[Issues](https://github.com/cbingb666/115master/issues) 先查重，一事一单；缺陷写明复现步骤、实际与预期、证据和验收条件。创建或更新 PR 前，先读 [PR 模板](.github/pull_request_template.md)，正文以它为准，按[提交流程](CONTRIBUTING.md#提交-pull-request)填写，用 `node .github/scripts/check-pr-body.mjs 正文文件` 校验通过后再提交同一文件，随后回读并检查渲染。
