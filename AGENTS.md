# 115Master

## 规则与强制手段

| 规则                                                                                   | 强制手段                                                                                                                                            |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR 标题与正文遵循 pstack opening-a-pr 规范                                             | [`.github/workflows/pr-format.yml`](.github/workflows/pr-format.yml) + [`.github/scripts/check-pr-format.mjs`](.github/scripts/check-pr-format.mjs) |
| `README.md` 终端用户边界、总览预算、去机械复读、通俗用语、标题层级、链接与真实命令校验 | 架构拆分（[`docs/development.md`](docs/development.md)）+ `pnpm check:docs` + CI（`blocking-ci.yml`、`postmerge-ci.yml`）                           |
| 静态 CDN 地址与动态远程模块加载统一经由 `@115master/shared/cdn`                        | ESLint `115master/cdn-guards`                                                                                                                       |
| 跨包深路径导入、导出契约、包零依赖与单测虚拟时钟边界                                   | ESLint + `pnpm test:scripts`                                                                                                                        |
| 包管理器固定使用 `pnpm`                                                                | `package.json` `preinstall`（`only-allow pnpm`）                                                                                                    |
| `README.md` 语义与总览取舍、外部应用前提与平台、凭据脱敏与 `pnpm changeset` 归属       | 仅人工/Agent 判断（见下方）                                                                                                                         |

## 人工与 Agent 判断规则

- **文档归属与总览视角判断**：开发、构建、测试、目录结构与发布细节写入 [`docs/development.md`](docs/development.md)（专题详写放 `docs/development/`，对外接口放 `docs/integrations/`，贡献流程放 [`CONTRIBUTING.md`](CONTRIBUTING.md)，详写一处，其余给摘要和链接）。修改文档后运行 `pnpm check:docs`。脚本无法替代自然语言语义判断，写 [`README.md`](README.md) 时须遵守：
  - `README.md` 功能区只回答「装了这个插件有什么用」，让普通用户十来秒看懂核心价值；不要把细碎小功能、次要开关或操作手册塞进总览。
    - 反例（`50e98635`）：在 `## 功能` 堆砌 38 条「支持……」「支持……」流水账，列出「分页加载或无限滚动」「快捷入口与拖拽排序」「记忆列表滚动位置」「偏好设置 → 磁力下载 → 站外检测」「单帧截图与 A-B 片段截取」等细节。
    - 正例：按核心价值用 3–5 个小节、每节 1–2 句大白话概括（「点开网盘里的视频就能直接播放，不用下载到本地」「在任意网页点击磁力或电驴链接，就能直接把任务提交到 115 离线下载，省去来回复制粘贴」）。
  - 用普通用户能看懂的话描述结果，不用内部实现机制、产品黑话或模块代号替代；涉及外部应用须注明安装前提与平台。
- **版本与 Git**：仅用户执行 `pnpm changeset`。默认 fast-forward 或 rebase，用户明确要求才建 merge commit。保留钩子与 CI，无需每次在本地重跑。
- **数据脱敏**：仓库内容只用虚构或脱敏数据。个人信息、Cookie、令牌和密码原文仅限仓库外、Git 忽略的文件或当前会话。
- **StashDB 凭据隔离**：调试 StashDB 仅用 `pnpm --silent stashdb` 执行用户授权的读写。凭据由开发者[配置](docs/development/stashdb.md)。禁止索取、读取、输出真实端点和 API Key，包括通过配置、环境、接口或改写脚本获取。
- **检索与校验节奏**：用 `rg` 和 `rg --files` 检索。迭代先跑相关单测或 `pnpm lint:changed`，收口前做全量检查。
- **Issue 与 PR 流程**：[Issues](https://github.com/cbingb666/115master/issues) 先查重，一事一单；缺陷写明复现步骤、实际与预期、证据和验收条件。
- **PR 标题与正文**：遵循 pstack opening-a-pr 规范，按 [`.github/pull_request_template.md`](.github/pull_request_template.md) 填写，由 [`.github/workflows/pr-format.yml`](.github/workflows/pr-format.yml) 校验；提交前用 `node .github/scripts/check-pr-format.mjs --event <事件 JSON>` 或 `--title`、`--body-file` 在本地自检，格式说明见 [CONTRIBUTING.md](CONTRIBUTING.md)。
