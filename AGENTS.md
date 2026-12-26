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
- **敏感数据**：个人信息、Cookie、令牌、密码等真实敏感数据只留在本地，文件仅存于仓库外或 Git 忽略的路径。不得默认会话或工具只在本地处理数据。
  - 经授权的本地内部审查可核对原始文件名和作品元数据，凭据禁令仍适用。盲审时只隐藏已有匹配结果，锁定独立判断后再比对。
  - Mock 页面即使在本地运行也只用虚构或脱敏数据。任何 Git 提交或对外提交均不得包含真实敏感数据，代码、样例、文档、截图等也不例外。
- **StashDB 凭据隔离**：调试 StashDB 仅用 `pnpm --silent stashdb` 执行用户授权的读写。凭据由开发者[配置](docs/development/stashdb.md)。禁止索取、读取、输出真实端点和 API Key，包括通过配置、环境、接口或改写脚本获取。
- **检索与校验节奏**：用 `rg` 和 `rg --files` 检索。迭代先跑相关单测或 `pnpm lint:changed`，收口前做全量检查。
- **Issue 与 PR 流程**：[Issues](https://github.com/cbingb666/115master/issues) 先查重，一事一单；缺陷写明复现步骤、实际与预期、证据和验收条件。
- **PR 标题与正文**：遵循 pstack opening-a-pr 规范，按 [`.github/pull_request_template.md`](.github/pull_request_template.md) 填写，由 [`.github/workflows/pr-format.yml`](.github/workflows/pr-format.yml) 校验；提交前用 `node .github/scripts/check-pr-format.mjs --event <事件 JSON>` 或 `--title`、`--body-file` 在本地自检，格式说明见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 115 接口风控与调试约束

115 按账号维度限制高频请求，多入口叠加、突发并发、失败重试或忽视风控信号会触发静默冷却、人机验证或登录失效。核心原则是**真实 115 账号可以正常使用（包括翻页、拉取与验证），我们控制的是请求频率，不是禁止真实账号**；需遵守既有账号级预算与门控。以下数值是仓库的保守约束，不是 115 官方阈值；接口语义与现有门控见 [MCP 请求频控](packages/mcp/docs/request-control.md)、[Playwright 真实页调试](docs/development/playwright-115.md) 与 [本地模拟调试](docs/development/local-mock.md)。

- **真实账号可用但平滑控频**：单测与页面冒烟优先使用虚拟时钟、mock 响应或 `pnpm dev:mock`（场景见 [local-mock.md](docs/development/local-mock.md)）；正常开发调试与验证可直接使用真实 115 账号，但必须平滑节流、逐页/逐个串行拉取，不得突发并发。压测、并发拉取、大规模批量翻页、循环探测等高频重场景，仅在特别必要或 owner 明确说明时进行，且仍须遵守平滑控频、门控与遇风控信号立即停止。
- **账号级硬上限**：开发/调试实际发出的 115 请求（含翻页、拉取、验证）不得突破以下账号级预算（当前入口未强制时也须自律）：默认 1 req/s（最多配置到 2 req/s，间隔硬下限 200 ms），全局 burst=1、同时仅 1 个在途，每个请求计入 UTC 每日预算（默认 10,000，最高 15,000）。不得为提速调低间隔、放大 burst/并发或新增并发入口。
- **风控信号立即停**：HTTP 429、405（含 WAF 拦截页）、418 及业务码 590075/770004 视为限流或拦截，立即停止当前批次，至少等待 45 分钟或 `Retry-After` 的较长值；911 全局停止任务并走人工点选验证；99/990001/401 全局停任务并走人工登录。不要自动重试、切换工具、改 `--data-dir` 或重新登录绕过；冷却结束后 1 小时内先按 4×（30 分钟）再按 2×（30 分钟）间隔恢复，之后为 1×。
- **只走既有门控入口**：MCP 请求经 `packages/mcp/src/runtime/requestControl.ts`（同一 `--data-dir` 共享间隔、占用与冷却；开始前查 `request_status`，遵守 `retryAfterSeconds`/`resumeAt`；调试优先 `--read-only`）。影库/长廊 115 请求经 `packages/movie-source/src/orchestrator/flowPolicy.ts` 的 `drive115:list/meta/sidecar/oshash/playback` 通道、`@115master/drive115` 与 `apps/monkey/src/mediaLibrary/driveAdapter.ts` 的错误分类，保持 `playback`/`background` 冷却域隔离。真实页面调试只走 `pnpm playwright:115-live` 或 `pnpm playwright:115-debug`。
- **写保护与凭据边界**：Playwright 调试默认由 `packages/playwright115/src/writeGuard.ts` 拦截 115/OSS 写请求并返回 403，仅在用户明确要求写操作时设 `MASTER_115_ALLOW_WRITES=1`。Cookie 只由用户经 `pnpm dev:setup cookie` 写入仓库外 `~/.config/115master/credentials.env`（`0600`），MCP 登录由用户按客户端提示选择 `page`/`bridge` 并完成授权；禁止向用户索取明文凭据，禁止读取或回显 Cookie，禁止把凭据、签名链接或含账号信息的截图、日志写入仓库、fixture 或 PR，调试后运行 `pnpm clean:artifacts`。
- **禁止绕过与新增直连**：不得为调试新增 `curl`、`fetch`、`GM_xmlhttpRequest` 等直连 115 API、媒体或 OSS 的脚本与入口，不得删除或篡改 `request-control-state.json` 等冷却状态、Cookie 快照或调试 Profile，不得换用另一入口、浏览器或设备叠加请求。改动限流、并发、写保护或 115 请求路径时，同步虚拟时钟单测与相关文档。
