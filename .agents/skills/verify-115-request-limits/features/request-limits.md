# 115 接口限流/风控准入验证记录

本页记录 `verify-115-request-limits` skill 的模型范围、参考限制映射、当前基线结果、抗绕过测试、假设与残余风险。代码覆盖确认提交（sync commit）：`8ebf02004c904c871359a3a2d50b866b55b3779f`（`feat(request-limits): enforce account-wide 115 request gates`，2026-12-24；基于 `main` `40320959`，分支 `cbingb666/enforce-115-request-limits`）。

> 参考限制来自任务说明：单账号默认 1 req/s、可配置至 2 req/s、硬上限 5 QPS、burst=1、全局并发 1、每个 115 请求计数、每日预算默认 10,000 / 可配 15,000（永 V）、429/770004 静默约 45 分钟、405/阻断至少 60 秒（本实现统一取 45 分钟与 Retry-After 更长值）、911 与登录失效全局停止任务直到人工处理、冷却后 1 小时内先 4× 30 分钟再 2× 30 分钟。这些仍是保守客户端约束，不是 115 官方阈值。

## 模型到什么代码

TLA+ 模型 `tla/RequestLimits.tla`（tick = 100ms，时限整数）抽象账号级全局状态机，逐事件对应 `packages/mcp/src/runtime/requestControl.ts` 与 `packages/shared/src/request/limits.ts`：

| 模型                                                                                                                                     | 对应代码                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Acquire(c,l,write)` / `AdmitAllowed` / `ApplyAdmit`                                                                                     | `RequestControl.acquire`、`checkBlock`、`nextAdmissionTime`：全局单许可、全局开始间隔、认证阻塞（`auth` 通道例外）、冷却写禁止/读探针、UTC 日预算；`ConfiguredInterval` 经 `Max(HardMinInterval, ...)` 模拟配置钳制 |
| `Complete(c,kind)` / `ApplyOutcome`                                                                                                      | `requestControl.ts` `recordOutcome`/`complete`：`rate`/`waf` 写全局 45 分钟冷却（WAF 下限 60 秒），`verify`/`relogin` 写全局认证阻塞并清冷却/恢复，probe 成功启动恢复、失败延长冷却                                 |
| `Advance(t)`                                                                                                                             | `normalize`/时钟推进：恢复 4×（30 分钟）→2×（30 分钟）→1×，UTC 日切换重置日计数                                                                                                                                     |
| `ClearAuthentication`                                                                                                                    | `clearAuthentication`（人工验证/登录成功后解除认证阻塞）与 revision 语义（由单测覆盖）                                                                                                                              |
| `ContractSerial/MinGap/Spacing/CooldownGate/AuthGate/ProbeNeedsCooldown/WafFloor/Budget`                                                 | 8 个模型契约不变量，6 个 `core_*` 配置                                                                                                                                                                              |
| `RefQuietPerLane/GlobalQuiet/GlobalWafStop/VerifyStopsTasks/Serial/OnePerSecond/TwoPerSecond/FivePerSecond/RecoverySchedule/DailyBudget` | 11 个参考限制性质；`ConfiguredInterval` 在 `ref_rate1/2/5` 覆盖 1/s、2/s 与 5/s 硬下限钳制                                                                                                                          |

模型不包含队列 30 秒超时、100ms 轮询、PID 清理、revision 中断和字节级响应分类这些只会拒绝或由单元测试覆盖的细节；`RequestControl` 跨进程锁、权限、损坏状态失败关闭、HTTP/payload 分类由 `requestControl.test.ts` 与 `requestControlLimits.test.ts` 覆盖。

## 当前验证结果（2026-12-24）

一条命令：

```bash
.agents/skills/verify-115-request-limits/scripts/verify.sh
```

- TLC 2.19（Temurin Java 25.0.5，tla2tools 1.7.4）：6 个 `core_*` 契约配置与 11 个 `ref_*` 参考配置全部 `No error has been found`（退出码 0）。
- `requestControlLimits.test.ts` + `requestControl.test.ts`：TLA/shared 常量同步、虚拟时钟下真实 `RequestControl` 全局 1/2 req/s、并发、45 分钟冷却与 WAF、恢复曲线、911/relogin 阻断与 auth 例外、日预算/UTC 重置、状态权限/版本失败关闭、跨进程锁与 dead-PID 回收。
- `packages/playwright115/src/requestGate.test.ts`：Playwright 调试上下文闸门的 1/2 req/s、45 分钟冷却、恢复 4×/2×/1×、失败探针延长、405、认证阻塞不自动超时、日预算、0600 持久化、损坏状态失败关闭，以及 770004 后下一请求被 route 直接拒绝且不发网络（抗绕过）。
- `apps/monkey/src/utils/request/__tests__/accountGate.test.ts` + `gmRequestGate.test.ts`：跨标签持久化闸门、跨 lane 串行、770004/429/405/911/99/990001 分类、全局冷却/恢复/认证阻塞、日预算、媒体流占用、全局 fetch patch 与 GMRequest 在冷却期不调用底层网络。
- **破坏性证明（scratch，已恢复）**：将 `RequestControl.minIntervalMs` 临时改为 0 → `verify.sh` 退出 1 且 MCP 测试 6 项失败；将模型 `NextAllowed` 临时改为 0 → `verify.sh` 退出 1 且 `ref_rate2`/`ref_rate5`/`ref_recovery_a`/`ref_recovery_b` 等 TLC 参考配置报违反。恢复后重新运行全绿。

## 参考限制 ↔ 实现/模型对照

| 参考限制                                                     | 实现                                                                                                                                                                       | 模型配置/性质                                                    | 当前                 |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------- |
| 默认 1 req/s，可配 2，硬上限 5 以内                          | `shared/request/limits.ts` `baseIntervalMs=1000`、`maxConfiguredRatePerSecond=2`、`hardMinIntervalMs=200`；MCP CLI `--rate-per-second` / env，Monkey gate、Playwright gate | `ref_rate1`/`ref_rate2`/`ref_rate5`；`ConfiguredInterval` 经钳制 | PASS                 |
| burst=1 / 并发 1，跨通道共享                                 | MCP `RequestControl` 全局 `maxConcurrent=1` 与全局 `active`；Monkey 单 active 租约；Playwright 全局队列/单许可                                                             | `ContractSerial`、`RefSerial`、`core_data_media`/`oss`/`auth`    | PASS                 |
| 每日预算 10,000 / 15,000，按请求计数，跨进程共享             | MCP 持久化 `dailyUsed`/`budgetDay`；Monkey GM storage；Playwright gate 文件；UTC 日重置；`normalizeDailyBudget` 上限 15000                                                 | `ContractBudget`、`RefDailyBudget`                               | PASS                 |
| 429/770004 立即熔断约 45 分钟，全局共享                      | MCP `RequestOutcome rate` → `breakerMs=2700000`；Monkey/Playwright 同常量；429/770004/590075 分类                                                                          | `ContractCooldownGate`、`RefQuietPerLane`/`RefGlobalQuiet`       | PASS                 |
| 405/阻断至少 60 秒（本实现取 45 分钟及更长 Retry-After/WAF） | MCP `waf` + `wafMinStopMs=60000`，与 `breakerMs` 取最大；Playwright HTTP 405/WAF HTML；Monkey 405/status/WAF                                                               | `ContractWafFloor`、`RefGlobalWafStop`、`ref_waf_global`         | PASS                 |
| 911/人工验证、99/990001 登录失效全局停任务、不自动超时       | MCP/Playwright/Monkey `authentication` 持久阻塞业务/媒体/OSS，保留 auth 认证通道；人工验证/登录成功清除                                                                    | `ContractAuthGate`、`RefVerifyStopsTasks`                        | PASS                 |
| 静默到期后 1 小时先 4× 30 分再 2× 30 分再恢复 1×             | `recoveryMultiplier`、`recoveredAt`、probe 成功/失败记录；MCP/Monkey/Playwright                                                                                            | `RefRecoverySchedule`、`ref_recovery_a/b`、`ref_recovery_b`      | PASS                 |
| Monkey 全部请求路径纳入账号级 gate                           | `main.ts` 安装 GM gate + global fetch patch；`gmRequest`/`magnet`/`UploadTest` 显式包裹；其他 fetch 入口经 patch                                                           | 虚拟时钟 + 路由/分类测试（不在 TLA+）                            | PASS（见残余风险）   |
| Agent 调试入口只能走 gate                                    | Playwright `installPlaywrightRequestGate` 在 live/debug/setup 上下文安装；Playwright/Bridge/脚本出口清单见 [出口文档](../../../docs/development/request-limit-gate.md)     | `requestGate.test.ts` 冷却后不发网络                             | PASS（受控上下文内） |

## 假设与边界

1. 模型是当前 `RequestControl` 的抽象而非对真实 115 服务端的证明；真实阈值、排队、VIP 配额和账号历史风控状态未知，不能保证绝不触发风控。
2. 模型穷举有界：`MaxTime`/`TimePoints`/`RequestBound`/`Clients`/`OutcomeSet` 由各配置给定；恢复临界点、冷却前后、预算满额与并发上限+1 已覆盖，但更长交错由代码测试与并发语义补充。
3. 代码测试用虚拟时钟，不做真实等待，也不访问 115；真实凭据/高流量测试被禁止。
4. MCP 仅同一 `--data-dir` 跨进程共享；Monkey 仅同一浏览器 profile 跨标签共享 GM storage；Playwright 仅同一进程/状态文件共享。三个运行时状态互不共享，是已知缺口。
5. 仓库内无法阻止同 OS 用户直接读取凭据、删除状态文件、调用 curl/自带浏览器或篡改浏览器 Profile；需要独立 OS 用户/权限、网络出口白名单、受控浏览器与只读挂载等环境配合（详见出口文档）。
6. Monkey 无法拦截 115 官方页面自身后台请求、原生 `<video>` 媒体加载、其他扩展/DevTools 直连；Playwright 只覆盖其受控 BrowserContext，且非文本流响应只能按 HTTP 状态分类，不能读正文捕获 770004。
7. `apps/monkey/src/pages/mcp/sessionBridge.ts` 的 GM 请求只访问本机 MCP，不属于 115 出口；`magnet/natives.ts` 只快照原生函数，实际调用点均经闸门。

## 维护清单

改动 `shared/request/limits.ts`、`packages/mcp/src/runtime/requestControl.ts`/`requestPolicy.ts`、`packages/mcp/src/runtime/nodeRequest.ts`、`session.ts`、上传/下载入口、Monkey `accountGate` 或 Playwright `requestGate` 后：运行 `verify.sh`；同步 TLA/配置/测试/normalize/URL 分类；按 skill 的 scratch 破坏性证明确认检查会失败并恢复；更新本文件、SKILL.md 的同步 commit、MCP 请求控制文档与出口清单。
