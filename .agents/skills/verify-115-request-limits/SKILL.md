---
name: verify-115-request-limits
description: 用 TLA+ 模型与虚拟时钟一致性测试验证 115Master 的 115 接口限流/风控准入不越界（MCP RequestControl 的通道节拍、冷却/探针/恢复、429/405/911/770004、每日预算、分页与 Monkey 多入口绕过）；改动 requestControl、requestPolicy、NodeRequest、session、downloads/uploads 或任何 115 请求入口时使用。
---

# 验证 115 接口限流/风控准入

详细记录、逐条参考限制发现、代码位置、边界与假设在 [features/request-limits.md](features/request-limits.md)。先读它再改模型。

**同步 commit**：`a3d0a6e6fa455d0c1138331febaaeed99e08a02e`。此哈希表示“下列验证、边界和发现已对照该提交核对过”；代码变动后按文末流程重新确认再前进，不要直接改哈希。

## 覆盖的文件和函数

- 形式化模型 `tla/RequestLimits.tla`（TLC 配置在 `tla/configs/*.cfg`）对照：
  - `packages/mcp/src/runtime/requestControl.ts`：`RequestControl.acquire/checkBusiness/clearAuthentication/status/withState`、`admissionTime`、`checkLane`、`recordOutcome`、`normalize`、`retryDeadline`、`recovering`、`activeCount`，以及常量 `queueWaitMs`、`recoveryMs`、`cleanMs`、`windows`、`laneConfig`、`writeIntervalMs`。
  - `packages/mcp/src/runtime/requestPolicy.ts`：`requestPolicy`、`httpOutcome`、`wafPage`、`payloadOutcome`、`retryAfter`（429→rate、405→waf、401→relogin、911→verify、990001→relogin、190044/590075 频繁→rate；**未识别 770004**）。
  - 入口接线检查：`packages/mcp/src/session.ts`（`createDrive`、`Session.business/accept`、`shouldRetryTransfer`）、`packages/mcp/src/runtime/nodeRequest.ts`（逐跳 `acquire`/`complete`）、`packages/mcp/src/downloadSource.ts`（media 通道传输）、`packages/mcp/src/downloads.ts`（下载并发 4）、`packages/mcp/src/uploads.ts`、`packages/drive115/src/clients/upload/multipart-upload.ts`（分片顺序重试）、`packages/drive115/src/core/response.ts`（429/405/911 映射）。
  - 分页/请求次数：`packages/mcp/src/tools/schemas.ts`（`pageLimit`、`defaultPageLimit`、`searchWindow`）、`packages/mcp/src/tools/media.ts:133`（archive `page_count`）、`packages/drive115/src/clients/file/client.ts:148`、`clients/offline/web.ts:17`、`clients/upload/client.ts:121-125`。
- 代码一致性测试 `packages/mcp/src/runtime/requestControlLimits.test.ts`：模型常量双向同步、真实 `RequestControl` 在虚拟时钟下的读写/认证节拍、并发上限、冷却/探针/恢复/清理、认证门控、429/405/911/990001/590075 分类，以及 770004 当前被归为 failure 的同步触发点。
- 静态审计范围（不进入 TLA+ 模型，改到须复核报告）：`apps/monkey/src/utils/drive115Instance.ts`、`apps/monkey/src/utils/request/gmRequest.ts`、`packages/shared/src/request/fetchRequest.ts`、`apps/monkey/src/pages/video/data/videoSourceRequests.ts`、`apps/monkey/src/gallery/media/read.ts`、`apps/monkey/src/gallery/media/scheduler.ts`、`apps/monkey/src/gallery/sources/io.ts`、`apps/monkey/src/mediaLibrary/driveAdapter.ts`、`apps/monkey/src/pages/trash/TrashContent.tsx`、`apps/monkey/src/pages/video/data/useSubtitlesData.ts`、`apps/monkey/src/adapters/movieSource/driveNfoPort.ts`、`apps/monkey/src/adapters/movieSource/oshash.ts`、`apps/monkey/src/hooks/useDriveAction/*`、`apps/monkey/src/pages/drive/usePathMenu.ts`、`apps/monkey/src/hooks/useDriveList/queryCore.ts`、`apps/monkey/src/magnet/service.ts`、`apps/monkey/src/pages/recent/useRecentFeed.ts`、`apps/monkey/src/uploads/runtime.ts`；以及 `packages/movie-source/src/orchestrator/flowPolicy.ts` 中 `drive115:*` 策略与 `apps/monkey/src/adapters/movieSource/service.ts` 的 `hostRateLimiter` 接线。
- 相关既有测试：`packages/mcp/src/runtime/requestControl.test.ts`（跨进程锁、权限、revision 中断），`scripts/verify.sh` 会一并运行。

## 运行（一条命令）

从仓库根目录：

```bash
.agents/skills/verify-115-request-limits/scripts/verify.sh
```

需要先在根目录执行 `pnpm install --frozen-lockfile`；脚本固定并校验 Java Temurin 25.0.5 与 tla2tools 1.7.4（SHA-256 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`），缺失时按提示用 mise 安装固定版本。脚本自动跑 TLC 契约/参考配置、构建 `@115master/mcp` 依赖并执行两个测试文件；单次约 15–20 秒，日志在 `.audit/verify-115-request-limits/<时间>.XXXXXX/`（已忽略）。

退出码：`0` = 契约全通过、参考发现与基线一致；`1` = 契约被违反/测试失败/TLC 异常（真 bug 或有改动）；`2` = 某个参考配置变成 PASS（需要复核并更新验证）。

## 看结果：用 `/statechart` 读每个 TLC 结果

对每次 TLC 日志（`<证据目录>/<cfg>.log`）都用 pstack 的 `/statechart` skill 阅读，不要只看 grep：它会把不变量违反展示成最短路径和状态迁移；通过时画出状态图。本 skill 和脚本不复制 `/statechart` 的命令、选项或路径；按其说明把日志路径交给它即可。

基线预期（2026-12-24，基于 sync commit）：

- `core_biz`、`core_auth`、`core_data_media`、`core_data_oss`、`core_cooldown`、`core_clean`：全部 PASS（模型内契约性质通过）。
- `ref_quiet`→`RefQuietPerLane`、`ref_global_quiet`→`RefGlobalQuiet`、`ref_waf_global`→`RefGlobalWafStop`、`ref_verify`→`RefVerifyStopsTasks`、`ref_serial`→`RefSerial`、`ref_rate1`→`RefOnePerSecond`、`ref_rate2`→`RefTwoPerSecond`、`ref_rate5`→`RefFivePerSecond`、`ref_recovery_a`/`ref_recovery_b`→`RefRecoverySchedule`、`ref_daily`→`RefDailyBudget`：这 11 个参考配置当前代码预期违反各自 invariant（脚本标 `FINDING`）。它们对应任务参考限制 vs 当前实现的具体差距，详见 features 文档；不要把 FINDING 当脚本故障，也不要为了消除 FINDING 去弱化性质或改产品代码。
- `ref_daily.log` 的轨迹是 20002 步线性重复，脚本只保留头尾和省略说明，状态数/深度在尾部摘要；其余日志保留完整 TLC 输出。

## 真 bug、建模错误与发现变化

- **契约配置 TLC 失败 / 同步测试失败**：先看 `git diff a3d0a6e6fa455d0c1138331febaaeed99e08a02e -- <上列文件>`。
  - 若代码删了检查、改了节拍、或把守卫顺序改坏导致真实 `RequestControl` 测试失败，是**真 bug**；保留反例和证据，报告位置，不擅自改产品代码（除非任务要求）。
  - 若代码有意改阈值/通道/新增机制，而模型/测试未跟上，是**模型失步**：按“更新”步骤改模型与说明；不能为了让模型变绿而放宽契约性质。
  - 若 TLC 失败来自模型守卫与代码不一致（例如模型多写/漏写一个条件），是**建模错误**：以 `requestControl.ts` 对应行为修正 `AdmitAllowed`/`ApplyAdmit`/`ApplyOutcome`/`Advance` 与 ghost，而非改代码；再用 `/statechart` 复核最短路径，并确认 `requestControl.test.ts` 也同意。
- **参考配置违反预期 invariant**：是已记录的发现（features 文档逐条给出了最短路径的代码术语版本和代码行）。若报告的是**另一个** invariant，脚本退出 `1`，先按 `/statechart` 路径判断是新的参考违规、配置的时间点/结果集裁剪漏了行为，还是模型错误。
- **参考配置 PASS（脚本退出 `2` 或 `CHANGED`）**：说明该差距可能被修复，或模型/配置漂移。核对对应代码和 `/statechart` 图，确认修复后更新 features 发现、`scripts/verify.sh` 的预期表（转为契约/删除）及模型，再前进 sync commit；不能当作“无关通过”忽略。
- **770004 或每日预算相关测试失败**：`requestControlLimits.test.ts` 把 770004 当前归为 failure 的行为和模型常量作为同步触发器；若开始识别 770004，须同步改 `requestPolicy` 记录、模型、发现文档和测试预期。每日预算在代码中完全没有计数机制；若以后增加，必须新建 TLA 性质/配置（不能只改文档）。
- **Monkey 侧**：本 skill 只对 Monkey 做静态审计，不证明其运行行为；改动 `apps/monkey` 下列出的 115 请求入口后必须人工复核 features 文档的绕过清单，必要时另建模型。

## 更新验证（有意改动之后）

1. 运行 `verify.sh`，按上节判断变化属于真 bug、模型失步还是建模错误；先确认新代码行为是意图。
2. 若改常量/通道/阈值/恢复/冷却：同步修改 `tla/RequestLimits.tla` 的代码常量（`businessInterval/authInterval/writeInterval/recovery/clean/rateWindows/wafWindows/maxConcurrent`）、对应守卫/状态转移与 ghost；保持每一项性质都能对应到代码行和失败变体。
3. 同步修改 `packages/mcp/src/runtime/requestControlLimits.test.ts` 的常量解析与虚拟时钟断言；若新增策略语义（如 770004、每日预算），在测试和模型中都加触发点/性质。
4. 检查 `tla/configs/*.cfg` 的边界是否仍能触发/区分新行为：时间点需包含阈值前后关键 tick（例如恢复 2x/4x 的临界点）、客户端数覆盖并发上限+1、`RequestBound` 足够走到反例、`OutcomeSet` 不遗漏相关结果。若模型只在小范围覆盖，要如实更新 features 文档的“配置与边界”。
5. 若参考发现被修复或参考限制更新：更新 `features/request-limits.md` 与 `scripts/verify.sh` 的参考配置列表/预期 invariant，重新确认基线；不要删除反例来伪造通过。
6. 运行 `verify.sh`、相关包测试以及仓库要求的检查（收口前 `pnpm lint:changed` / 全量检查按仓库规则），确认契约仍通过、剩余发现与文档一致，最后把本文件和 features 文档中的 sync commit 更新到新提交，并记录确认日期。

## 未覆盖与第二目标

模型只覆盖 `RequestControl` 状态机在配置边界内的安全性；不含真实跨进程锁竞争/取消/超时/revision/权限故障、真实 115 服务端阈值与 VIP 每日预算、Monkey 并发与多标签页行为、UI 触发频率、上传分片传输带宽。第二候选目标是 `apps/monkey/src/pages/video/data/videoSourceRequests.ts` 的 source 请求/冷却/认证暂停状态机，以及 `packages/drive115/src/clients/upload/multipart-upload.ts` 的分片重试/凭据刷新状态机。
