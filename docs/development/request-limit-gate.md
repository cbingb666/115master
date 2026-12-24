# 115 请求限制闸门、凭据位置与绕过边界

本文面向维护者与在本地运行 Agent 的开发者，记录当前仓库对 115 账号级请求限制的强制点、Agent 可触达的 115 凭据/请求入口，以及仓库内强制与环境级协作的边界。功能参数见 [MCP 请求频控与分页保护](../../packages/mcp/docs/request-control.md)；形式化模型与复跑方法见 [verify-115-request-limits skill](../../.agents/skills/verify-115-request-limits/SKILL.md)。

> 威胁模型：防止 Agent（包括调试、测试、Playwright 驱动和脚本）通过仓库内正常入口或调试工具短时间内发出超限 115 请求。**不承诺**阻止拥有同一 OS 用户权限的 Agent 直接读取凭据文件、解密钥匙串、删除状态文件、运行任意 curl/其他浏览器，或从另一台设备/官方客户端访问同一账号。这些需要沙箱、独立 OS 用户、文件权限与网络出口策略配合，见下文“环境协作”。

## 账号级限制在哪强制生效

| 入口 | 强制点 | 覆盖范围与行为 |
| --- | --- | --- |
| MCP 服务 | `packages/mcp/src/runtime/requestControl.ts` + `nodeRequest.ts` | 同一 `--data-dir` 的多个 MCP 进程共享持久化状态（目录锁）；全部 115 API、认证、OSS 上传/分片、下载与媒体流经 `NodeRequest`；全局 1 req/s 默认（可配 2）、burst=1 单许可、UTC 每日预算 10,000/15,000、429/770004/405 全局 45 分钟冷却、405 WAF 下限 60 秒、911/99/990001/401 全局停止任务仅保留认证流程、冷却后 4×→2×→1× 恢复曲线。旧 version 1/损坏/权限不安全状态失败关闭。 |
| Monkey 浏览器用户脚本 | `apps/monkey/src/utils/request/accountGate.ts` + `installMonkeyAccountGate.ts` | `main.ts` 在动态加载任何入口前安装；状态存 GM storage（跨标签页共享、带存储锁/租约）。`gmRequest.ts`、`magnet/request.ts`、`UploadTest` 显式经 `withAccountGate`；全局 `fetch` 被包装，直接 fetch 的影库 `driveAdapter`、`galleryBridge`、`oshash`、字幕/图片预览、clipper、`GMRequest`（含 MP4 Range 回退）均经闸门。支持与 MCP 相同的限速、日预算、429/770004/405/911/99/990001 分类、45 分钟全局冷却、恢复曲线、人工验证/登录成功后清除认证阻塞。媒体流持有唯一在途许可直到 body 消费/取消。 |
| Playwright 调试与真实页面测试 | `packages/playwright115/src/requestGate.ts` | `initLiveDebugPage`（`playwright:115-debug` 的 `initPage`）以及 `PlaywrightBrowser` 的无痕/持久化上下文、`debugSetup` 预热 profile 均安装 `installPlaywrightRequestGate`。按 URL/host 拦截所有非 document/script/stylesheet/font 的 115 API、媒体/OSS 请求；发网络前检查全局节拍、并发、冷却、认证阻塞与日预算；XHR/fetch 响应经 `classify115Payload`/WAF 分类并回填结果；流式响应在 request 完成/失败前保持占用。状态持久化在 `~/.config/115master/playwright-request-gate.json`（`0600`），同一 Playwright 进程内上下文共享。 |
| 通用限制源 | `packages/shared/src/request/limits.ts` | 常量、host 识别、lane 分类、速率/预算归一化、恢复倍率、770004/911/99/990001/WAF 分类。MCP、Monkey、Playwright 与 TLA+ 常量同步测试都以它为准。 |
| 调试/运维脚本 | `scripts/dev-setup.ts`、`pnpm stashdb` 等 | `dev:setup` 只读写/校验本地凭据，不发送 115 请求（Cookie 仅做格式与过期校验）；仓库没有直接 curl 115 的 helper。`playwright:115-live/debug` 是唯一会驱动真实 115 的调试命令，已安装上述闸门与默认只读写保护。 |

## Agent 可触达的 115 凭据与状态位置

| 位置 | 内容 | 权限/使用方 | 绕过风险 |
| --- | --- | --- | --- |
| `~/.config/115master/credentials.env`（`XDG_CONFIG_HOME` 覆盖） | `MASTER_115_COOKIE`（仅 `UID/CID/SEID/KID`）及 StashDB / ThePornDB / TMDB 密钥 | `0600`，目录 `0700`；`dev:setup` 写入，Playwright debug 读取并注入 HttpOnly Cookie；不注入 Vite 客户端模块 | 同一 OS 用户可直接读取；Agent 可绕闸门直接用 Cookie 发请求。必须靠文件所有者/用户隔离和网络策略限制 |
| `MASTER_115_COOKIE`、`MASTER_115_CREDENTIALS_FILE` 环境变量 | 临时覆盖 Cookie / 文件路径 | 由调用进程环境提供 | 进程环境可被同用户/子进程读取；调试 CLI 会清理 `DEBUG`/`DEBUG_FILE`/`PWDEBUG`，不清理凭据变量以外的父环境 |
| MCP `--data-dir`（默认 `~/.local/share/115master-mcp`；macOS/Windows 各自默认目录） | `cookies`/加密会话快照、`uploads/`、下载记录、`request-control-state.json`（无凭据）、锁文件 | POSIX 目录 `0700`、文件 `0600`；`plain` 模式快照为明文，`encrypted` 用系统钥匙串加密 | 同 OS 用户可读 plain 快照或调用钥匙串；`--data-dir` 指向共享目录可被其他进程复用；删除 `request-control-state.json` 会重置 MCP 闸门状态 |
| Monkey GM storage 与浏览器 Profile | `115master.account.requestGate.v1` 闸门状态（无 Cookie）；登录 Cookie 由脚本管理器/115 站点持有 | 浏览器用户配置目录；跨标签页共享 | Agent 若控制同一浏览器 Profile、DevTools 或脚本管理器可清 storage、直接 XHR/fetch；原生 `<video>`/页面自身背景请求不经过 Monkey fetch 包装 |
| Playwright debug 持久 Profile | `~/.cache/115master-playwright/live-debug/managers/<name>/profile`、`cli.config.json`、`.playwright-cli/` 快照/日志 | `profile` `0700`、配置 `0600`；Cookie 仅运行时注入 HttpOnly，调试 CLI 禁止 `cookie-*`/`request`/trace 等回显命令 | 同 OS 用户可直接读 Profile/Cookie；Playwright 闸门状态文件独立于 MCP/Monkey，删除即重置；Agent 可改用自带 Playwright/curl 绕开 |
| 旧路径（已移除且不再读取） | `~/.config/115master/live-cookie.env`、仓库 `.env.local`、`MASTER_115_COOKIE_FILE`、`pnpm playwright:115-debug:cookie` | — | 若开发者本机仍手工保留旧文件，仓库不会读取但 Agent 仍可能读到；应自行删除 |
| 仓库文件与测试 | 仅虚构样例；测试用临时目录、内存 storage、假时钟和 mock 响应 | — | 严禁把真实 Cookie/凭据写入仓库、fixture、日志、截图或 PR |

## 调试入口如何被要求走闸门

- **MCP**：工具实现、`createDrive`、上传客户端和下载代理都通过 `NodeRequest`；不存在第二个 `fetch` 传输（静态审计只有 `nodeRequest.ts` 直接调用 `fetch`）。Agent 调用 MCP 工具时不能关闭闸门。
- **Monkey**：`main.ts` 在 `bootstrap115`/站外磁力入口动态 import 之前安装闸门和全局 fetch 包装。新增 115 请求必须使用 `GMRequestInstance`/`fetch`/`withAccountGate`，不得直接裸调 `GM_xmlhttpRequest` 或绕过 `accountGate`。`accountGate.test.ts`、`gmRequestGate.test.ts` 验证冷却/阻塞时不会调用底层网络函数；`verify.sh` 会自动运行。
- **Playwright**：`requestGate.test.ts` 验证 770004 响应后下一次请求直接返回 429/`errno` 且不再调用 `route.fetch`/`route.continue`，并覆盖冷却 45 分钟、405、911/登录阻塞、恢复曲线、日预算、状态文件 `0600` 与损坏状态失败关闭。`writeGuard` 继续默认阻止写接口，除非显式 `MASTER_115_ALLOW_WRITES=1`。
- **脚本**：不要为调试新增直连 115 的 curl/Node `fetch` 脚本；需要请求 115 时通过 MCP 工具或带闸门的 Playwright/Monkey 入口。

## 环境级强制措施（仓库无法单独完成的部分）

同一 OS 用户下，仓库内的任何文件/状态都可能被 Agent 读取或删除；要真正防绕过，需要运行环境配合：

1. **隔离凭据所有者**：创建独立受信任 OS 用户（或服务账号）运行 MCP/Playwright 调试，`~/.config/115master` 与 MCP 数据目录归该用户且 `0700`；Agent 以另一个低权限用户运行，只允许调用 MCP stdio/受控代理接口，不授予读取凭据目录或钥匙串的权限。
2. **限制网络出口**：在 Agent 所在沙箱/网络命名空间用 egress allowlist 或 nftables/cgroup 按 UID 阻断到 115 API/媒体/OSS 域名的直连，只允许回环上的受信任 gate/MCP 服务；DNS 解析也不对 Agent 暴露 115 凭据即可。
3. **浏览器与调试器管控**：Agent 只使用受控的 Playwright/Monkey profile；禁止它启动自带浏览器或开发端口；Playwright 使用独立 `HOME`/用户，确保 `credentials.env` 不可读；不把 `--remote-debugging-port` 暴露给 Agent；对允许的浏览器上下文强制启用 `installPlaywrightRequestGate`。
4. **避免共享状态可写**：`request-control-state.json`、Playwright gate 状态与 Monkey storage 需只允许受信任进程写入；如果 Agent 能删除/改写它们，冷却和预算可被清除（当前实现只能失败关闭损坏/非法内容，不能防直接删除或写入合法新状态）。
5. **跨入口统一出口**：若要求 MCP、Monkey、Playwright 共享同一账号状态，需要把三者都接到同一个受信任本地 gate 服务（或统一数据目录）并保持 agent 无法直连 115；当前仓库实现是 **MCP 同 data-dir 共享、Monkey 同浏览器 profile 共享、Playwright 同 debug 状态文件共享**，三者之间尚未共享状态，这是已知残余缺口。
6. **不要用真实账号做高流量验证**：仓库单测只使用虚构数据/本地 mock/手动时钟；真实凭据下的验证需由账号所有者按受控流程进行。

## 残余风险清单

- 同一 OS 用户可直接读取 `credentials.env`、MCP plain 快照、浏览器 Profile/钥匙串，或直接发 curl/自己启动浏览器，绕过所有仓库内闸门。
- 删除/替换本地状态文件可重置冷却、恢复阶段和日预算；损坏状态会失败关闭，但“合法格式的新状态”无法与首次使用区分。
- MCP、Monkey、Playwright 三个运行时的闸门状态互不共享；同时打开多个入口/设备时总账号请求量可能超过单入口限制。
- Monkey 无法拦截 115 官方页面自身后台请求、浏览器原生 `<video>`/媒体加载、其他扩展或 DevTools 直接网络请求；Playwright 闸门只覆盖其受控 BrowserContext，且对非文本流响应只在状态响应阶段分类（无法读取正文识别 770004）。
- Playwright 闸门状态文件无跨进程锁（同一调试流程多进程并发可能竞争）；单独运行多个 Playwright 进程时不共享内存队列。
- 115 服务端真实阈值未知，且账号可能已有历史风控/验证状态；本仓库保护是基于任务参考限制的保守客户端约束，不保证从零开始不触发任何风控。
