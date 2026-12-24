---
name: verify-115-request-limits
description: 用 TLA+ 模型与虚拟时钟一致性测试验证 115Master 的 115 账号级请求闸门不越界（MCP RequestControl、Monkey accountGate、Playwright debug requestGate 的全局节拍/并发、429/770004/405 冷却、911/99/990001 认证阻塞、恢复曲线、每日预算与绕过拒绝）；改动 requestControl、requestPolicy、NodeRequest、session、uploads/downloads、Monkey 请求入口或 Playwright 调试入口时使用。
---

# 验证 115 接口限流/风控准入

详细模型范围、边界、参考限制映射、证据与残余风险在 [features/request-limits.md](features/request-limits.md)。先读它再改模型。

**同步 commit**：`8ebf02004c904c871359a3a2d50b866b55b3779f`（`feat(request-limits): enforce account-wide 115 request gates`，基于 `main` `40320959`；此后的文档/说明更新不改变模型与实现，若代码变动必须按文末流程重新核对并前进；日期 2026-12-24）。

## 覆盖的文件和函数

- 共享限制源 `packages/shared/src/request/limits.ts`：`REQUEST_LIMITS`、`REQUEST_RECOVERY_MULTIPLIERS`、host/URL 判定、`classifyRequestLane`、`normalizeRatePerSecond`、`minIntervalMsForRate`、`normalizeDailyBudget`、`recoveryMultiplier`、`isWafPageText`、`classify115Payload`、`budgetDayKey`、`nextBudgetResetAt`。
- 形式化模型 `.agents/skills/verify-115-request-limits/tla/RequestLimits.tla` 及 `tla/configs/*.cfg` 对照：
  - `packages/mcp/src/runtime/requestControl.ts`：`RequestControl.acquire/complete/checkBusiness/clearAuthentication/status/withState`、`checkBlock`、`recordOutcome`、`normalize`、`nextAdmissionTime`、`retryDeadline`，以及全局单许可、45 分钟冷却、恢复倍率、认证阻塞与 UTC 日预算；状态 schema version 2 失败关闭。
  - `packages/mcp/src/runtime/requestPolicy.ts`、`packages/drive115/src/core/response.ts`、`packages/movie-source/src/orchestrator/flowPolicy.ts`：429/770004→rate、405/WAF→waf、911→verify、99/990001/401→relogin、590075 频繁与 190044 分享接收分类。
  - 入口接线：`packages/mcp/src/runtime/nodeRequest.ts`（每跳 acquire/complete、失败关闭）、`packages/mcp/src/session.ts`、`packages/mcp/src/server.ts`、`packages/mcp/src/cli.ts`、`packages/mcp/src/cliStatus.ts`、上传/下载/媒体入口。
- 浏览器入口闸门 `apps/monkey/src/utils/request/accountGate.ts`：`installAccountGate`、`withAccountGate`、`installFetchAccountGate`、`clearGateAuthentication`、跨标签 storage 锁/租约、响应分类、日预算/恢复曲线；接线 `installMonkeyAccountGate.ts`、`main.ts`、`gmRequest.ts`、`magnet/request.ts`、`UploadTest.tsx`、`drive115Instance.ts`、`LoginPage.tsx`。
- Playwright 调试入口闸门 `packages/playwright115/src/requestGate.ts`：`PlaywrightRequestGate`、`installPlaywrightRequestGate`、`classifyGateResponse`、`shouldGatePlaywrightRequest`；接线 `liveInit.ts`、`playwrightBrowser.ts`、`debugSetup.ts`。
- 代码一致性与抗绕过测试：`packages/mcp/src/runtime/requestControlLimits.test.ts`（TLA/shared 常量同步、通道共享 1 req/s、并发、冷却/恢复/认证/预算/分类）、`packages/mcp/src/runtime/requestControl.test.ts`（真实 RequestControl 虚拟时钟状态机与跨进程锁）、`apps/monkey/src/utils/request/__tests__/accountGate.test.ts`、`gmRequestGate.test.ts`、`packages/playwright115/src/requestGate.test.ts`。

## 运行（一条命令）

从仓库根目录执行：

```bash
.agents/skills/verify-115-request-limits/scripts/verify.sh
```

需要先执行 `pnpm install --frozen-lockfile`；脚本固定并校验 Java Temurin 25.0.5 与 tla2tools 1.7.4（SHA-256 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`），缺失时按提示安装或设置 `TLA115_JAVA` / `TLA115_TLA_JAR`。脚本会跑全部 17 个 TLC 配置、构建 `@115master/mcp` 依赖、MCP 虚拟时钟一致性测试、Playwright 闸门测试和 Monkey 闸门测试；日志在 `.audit/verify-115-request-limits/<时间>.XXXXXX/`（已忽略）。

退出码：`0` = 全部契约与强制参考配置 PASS、代码一致性与闸门/抗绕过测试通过；`1` = 契约或参考性质被违反、模型/代码失步、测试失败或 TLC 异常；`2` = 缺少依赖/工具/参数（脚本无法启动）。

## 看结果：用 `/statechart` 读每个 TLC 结果

对每次 TLC 日志（`<证据目录>/<cfg>.log`）都用 pstack 的 `/statechart` skill 阅读结果，不要只看 grep：它会把不变量违反展示成最短路径与状态迁移，通过时画出状态图。本 skill 与脚本不复制 `/statechart` 的命令、选项或路径；按其说明把日志路径交给它即可。

## 基线预期（2026-12-24）

- **6 个契约配置** `core_biz`、`core_auth`、`core_data_media`、`core_data_oss`、`core_cooldown`、`core_clean`：全部 PASS，检查 8 个模型契约不变量（`ContractSerial`、`ContractMinGap`、`ContractSpacing`、`ContractCooldownGate`、`ContractAuthGate`、`ContractProbeNeedsCooldown`、`ContractWafFloor`、`ContractBudget`）。
- **11 个参考限制配置** 全部 PASS（已由原先 FINDING 实现为当前强制行为）：
  - `ref_quiet`→`RefQuietPerLane`、`ref_global_quiet`→`RefGlobalQuiet`、`ref_waf_global`→`RefGlobalWafStop`、`ref_verify`→`RefVerifyStopsTasks`、`ref_serial`→`RefSerial`；
  - `ref_rate1`→`RefOnePerSecond`（`ConfiguredInterval=10`，1000ms）、`ref_rate2`→`RefTwoPerSecond`（`ConfiguredInterval=5`，500ms 可配上限）、`ref_rate5`→`RefFivePerSecond`（`ConfiguredInterval=1` 被钳制到 200ms 硬下限）；
  - `ref_recovery_a` / `ref_recovery_b`→`RefRecoverySchedule`（4×→2×→1× 恢复曲线）；`ref_daily`→`RefDailyBudget`（10,000 次/UTC 日）。
- **代码与闸门测试**：`requestControlLimits.test.ts` + `requestControl.test.ts`、`requestGate.test.ts`、`accountGate.test.ts` + `gmRequestGate.test.ts` 全部通过。

## 真 bug、建模错误与破坏性证明

- **契约配置失败 / 同步测试失败**：先看 `git diff <sync-commit> -- <覆盖文件>`。若代码削弱节拍、冷却、认证阻塞、预算或无锁状态导致真实 `RequestControl`/Monkey/Playwright 测试失败，是**真 bug**；保留反例，不要通过删检查或放宽不变式让它变绿。若代码有意改动，则按“更新验证”同步模型、配置、测试与文档。
- **参考配置失败**：说明参考限制退化。用 `/statechart` 找最短路径，核对是模型条件与代码不一致还是真实退化；不能把失败当成无关噪声，也不能为了通过删掉反例。
- **建模错误**：以 `requestControl.ts` 与 `shared/request/limits.ts` 的实际行为修正 `AdmitAllowed`/`ApplyAdmit`/`ApplyOutcome`/`Advance` 或常量映射；保持每项性质都能对应到代码位置与失败变体。
- **破坏性证明（2026-12-24 已在临时 scratch 做过并恢复基线）**：
  - 临时将 `RequestControl` 构造中的 `minIntervalMs` 改为 `0`（产品代码回归）：`verify.sh` 退出 `1`，MCP 一致性测试 6 项失败。
  - 临时将模型 `NextAllowed` 改为恒为 `0`（模型允许不等待间隔）：`verify.sh` 退出 `1`，多个参考配置（`ref_rate2`、`ref_rate5`、`ref_recovery_a/b` 等）被 TLC 报告违反。
  - 两处临时改动均已恢复，未提交；不要跳过破坏性证明直接相信绿灯。

## 更新验证（有意改动之后）

1. 运行 `verify.sh`；先判断变化属于真 bug、模型失步还是有意行为变更。
2. 若改常量、通道、速率/预算、冷却/恢复、认证或分类：同步修改 `packages/shared/src/request/limits.ts`、`tla/RequestLimits.tla` 的代码常量与守卫/状态转移、`requestControlLimits.test.ts` 的常量/虚拟时钟断言，以及 `requestControl.test.ts`、Monkey/Playwright 闸门测试。
3. 检查 `tla/configs/*.cfg` 边界仍可触发/区分行为：时间点覆盖冷却前后与恢复 4×/2× 临界点，客户端数覆盖并发上限+1，`OutcomeSet` 不遗漏新增结果，`ConfiguredInterval` 覆盖 1/s、2/s 与 5/s 硬下限钳制。
4. 更新 `features/request-limits.md`、[请求限制闸门与出口边界](../../../docs/development/request-limit-gate.md) 与 MCP/Playwright 文档，重新确认基线。
5. 运行 `verify.sh`、相关包测试以及仓库检查（`pnpm lint:changed`、`pnpm check:docs`、`pnpm test:scripts`，收口前按仓库规则做全量检查）；最后把本文件与 features 文档的 sync commit 更新到已确认的提交/日期，再做 scratch 破坏性证明并恢复。

## 未覆盖与第二目标

模型只覆盖 `RequestControl` 全局状态机在配置边界内的安全性；不含真实跨进程锁竞争、取消/超时/revision/权限故障的完整证明（由单测覆盖部分），也不含真实 115 服务端阈值、VIP 每日预算与历史风控状态。Monkey 的 `accountGate.ts` 与 Playwright 的 `requestGate.ts` 由虚拟时钟/路由测试覆盖主要行为，但**未**纳入 TLA+ 状态机；各自状态文件与 MCP 不共享。官方 115 页面后台请求、Monkey 无法拦截的原生媒体/其他扩展、同一 OS 用户的直连/文件读取/状态删除绕过，以及 Playwright 未受控浏览器，均属于环境边界与残余风险，详见 features 与出口清单文档。
