# 115 接口限流/风控不越界验证记录

本页记录 `verify-115-request-limits` skill 验证了什么、发现了什么、证据在哪里，以及下一步怎么维护。覆盖代码确认提交（sync commit）：

`a3d0a6e6fa455d0c1138331febaaeed99e08a02e`（2026-12-24，`fix(media-library): 修复大规模影库刮削时界面卡死 (#589)`）。

> 参考限制来自任务说明（建议单账号 1 req/s、上限 2 req/s、硬上限 5 QPS、burst=1、每次文件操作计一次访问、每日预算约 1 万/1.5 万、429/770004 静默约 45 分钟、恢复后 1 小时 4x/2x、405/阻断至少 60 秒、911 停任务等）。仓库的 `packages/mcp/docs/request-control.md:3` 明确说明项目当前数值是“客户端保守策略”，并非 115 官方阈值；所以下面把「代码自身契约」与「任务参考限制」分开验证，不能把前者通过当成后者通过。

## 为什么选这个目标、为什么用 TLA+

- **目标**：115 请求越界是账号级风险，真正难的是多个客户端/多个入口、任意顺序的 `acquire`、完成结果（成功/失败/限流/验证）、时间推进交错时，准入状态机是否守得住承诺。仓库唯一成体系的跨进程准入状态机是 `packages/mcp/src/runtime/requestControl.ts` 的 `RequestControl`；Monkey 侧没有统一限流器（见下文审计），因此用 TLA+ 对 `RequestControl` 建模，对其余入口做逐文件代码审计和可复跑的契约/同步测试。
- **工具**：TLA+ / TLC（`tla2tools 1.7.4`，Java `Temurin 25.0.5`）。问题是有限状态机在并发交错下的安全性，TLC 能穷举给定边界内所有交错并给出最短反例；TLC 日志可由 pstack `/statechart` skill 读成可读路径。SMT/证明助手对这个 500ms 离散 tick 的状态机成本更高，收益不明显。
- **两层检查**：
  1. `tla/RequestLimits.tla` + `tla/configs/*.cfg`：对状态机做有界模型检查。契约性质应全部通过，参考限制性质按当前代码应被违反（即可复现的发现）。
  2. `packages/mcp/src/runtime/requestControlLimits.test.ts`：在虚拟时钟下验证模型常量与源码同步，并对真实 `RequestControl` / `requestPolicy` 做契约一致性测试；`scripts/verify.sh` 一条命令运行 TLC、构建依赖和测试。

## 模型到什么代码、什么没建进模型

模型逐事件映射 `packages/mcp/src/runtime/requestControl.ts`：

| 模型动作/状态                                                                                          | 对应真实代码                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | --------------------------------------------------------------------------------------------------- |
| `Acquire(c, lane, write)`                                                                              | `RequestControl.acquire`（`requestControl.ts:287-343`）成功写入 permit 的那次 `withState`：调用 `checkLane`、计算 `admissionTime`、检查 `activeCount >= maxConcurrent            |     | nextAt > now`，更新 `lastBusiness/lastWrite/lastAuth` 并 push permit（`requestControl.ts:297-313`） |
| `Complete(c, outcome)`                                                                                 | `complete()`/`release()` 的 `recordOutcome`（`requestControl.ts:220-258`）：verify/relogin 设全局认证、rate/waf 计 strike 与冷却、probe 成功清冷却并进入恢复、probe 失败延长冷却 |
| `Advance(t)`                                                                                           | 时间推进；代码每次 `withState` 都先 `normalize`（`requestControl.ts:168-184`），模型在到达观察点时清理过期的恢复状态（`cleanMs`）                                                |
| `ClearAuthentication`                                                                                  | `clearAuthentication`（`requestControl.ts:355-362`）清除认证阻塞                                                                                                                 |
| 常量 `businessInterval/authInterval/writeInterval/recovery/clean/rateWindows/wafWindows/maxConcurrent` | `requestControl.ts:43-54`（1 tick = 500ms；模型用 `\div 500` 与 `* 2` 换 ticks）                                                                                                 |
| 轮询等待 `queueWaitMs=30_000`、100ms sleep                                                             | 未建模；`acquire` 轮询相当于模型里的重复 `Acquire` 尝试，超时只会拒绝请求，不会让请求越过准入检查                                                                                |
| 进程 PID 清理、取消信号释放                                                                            | 未建模（清理是移除 permit，不会让守卫放行被禁止的请求）；删除锁/PID 异常的约定由 `requestControl.test.ts` 交叉进程用例覆盖                                                       |
| `authenticationRevision` / `businessRevision`                                                          | 未建模；`requestControl.test.ts` 覆盖 revision 中断与过期验证清除                                                                                                                |
| `Retry-After`/`retryAfterMs`                                                                           | 未建模，模型只用最短窗口；`Retry-After` 只延长冷却，因此在模型里出现的违规（更短冷却）在真实代码里同样成立                                                                       |
| 文件锁、原子替换、权限、schema                                                                         | 未建模；由已有测试覆盖。模型假设同一数据目录只有一个共享状态                                                                                                                     |
| `NodeRequest` 的请求策略分类与重定向逐跳 `acquire`                                                     | 策略由 `requestPolicy.ts` 和 `requestControlLimits.test.ts` 覆盖；重定向每跳都会重新准入，因此一次逻辑操作可能消耗多次请求（模型按每次准入计一次）                               |
| 每日预算计数                                                                                           | 代码中不存在该机制，无法作为代码状态建模；`ref_daily.cfg` 用 `RequestBound=10001` 实际跑出 10001 次准入的反例                                                                    |

## TLA+ 配置与边界

所有配置都使用同一个 `RequestLimits.tla`，只改变常量（`Clients`、`ActiveLanes`、`MaxTime`、`TimePoints`、`RequestBound`、`OutcomeSet`）。`TimePoints` 是模型可观察的 tick（1 tick = 500ms）集合；`Advance` 可跳到任意更晚的观察点，`startsA/startsB` 按是否跨 1 tick 统计 1 秒内起始数。每个配置都是**有界**的：只检查列出的客户端数、通道、时间点、准入次数；不证明无界运行或活性（liveness）。

| cfg               | 通道     | 客户端 | 时间点（ticks）                         | 准入上界 | 返回结果                 | 用途                                                                                   |
| ----------------- | -------- | ------ | --------------------------------------- | -------- | ------------------------ | -------------------------------------------------------------------------------------- |
| `core_biz`        | business | 2      | 0..8                                    | 12       | 六种                     | 读写节拍、写间隔、业务并发 1、认证门控、冷却/探针                                      |
| `core_auth`       | auth     | 2      | 0..8                                    | 8        | 六种                     | 认证 2 秒节拍、auth 并发 1、auth 冷却/探针                                             |
| `core_data_media` | media    | 5      | {0}                                     | 5        | success/failure/rate/waf | media 并发 4、冷却/探针                                                                |
| `core_data_oss`   | oss      | 3      | {0}                                     | 3        | success/failure/rate/waf | oss 并发 2、冷却/探针                                                                  |
| `core_cooldown`   | business | 1      | {0,119,120,123,126,132,138,180,183,186} | 4        | success/failure/rate/waf | 冷却阻断到 120、探针失败延长到 180、恢复期 2x 读写间隔（123/132 应被拒，126/138 允许） |
| `core_clean`      | business | 1      | {0,120,3720,3726}                       | 2        | success/failure/rate     | 恢复后 3600 ticks 清空 strike 与 recoveredAt                                           |
| 11 个 `ref_*` cfg | 按性质   | 1..6   | 0..3723 的必要点                        | 2..10001 | 按性质                   | 只检查一个参考限制不变量；预期当前代码违反                                             |

注意：

- 对 `OutcomeSet` 做配置级裁剪只针对与对应通道无关的结果；例如数据通道配置不返回 verify/relogin，因为认证状态只影响 business 通道，而该配置没有业务通道。业务/认证契约配置保留全部结果。
- `Advance` 只在 `TimePoints` 上观察状态；所有代码阈值都是 500ms 的整数倍。如果将来出现非 500ms 倍数阈值，必须同时更新模型与 `requestControlLimits.test.ts` 的同步检查（同步检查会因常量变化失败）。
- `core_cooldown` 的 `123`/`132` 是崩溃敏感的边界点：若删掉恢复期 2x 降速，TLC 会分别通过 123（business 间隔 3 ticks）或 132（write 间隔 6 ticks）违反 `ContractBusinessSpacing` / `ContractWriteSpacing`。

## 契约性质（当前代码通过）

模型将代码自身规则作为守卫，并用 ghost 观察器重述同一承诺。TLC 在下列配置中全部找到 `No error has been found`：

- `ContractLaneCap` / `ContractCapacityGate`：每个通道在途数不超过 `laneConfig[lane].maxConcurrent`（business=1、auth=1、oss=2、media=4）。
- `ContractAuthGate` / `ContractBusinessAdmitAuth`：`authentication` 非空时不会准入 business 请求，成功准入时认证状态为空。
- `ContractCooldownGate`：冷却未结束时不会准入；冷却过期后 business 写请求和在途数 >0 时不会准入（单一 probe 规则）。
- `ContractBusinessSpacing` / `ContractWriteSpacing`：business 起点间隔按 1x/2x 与写间隔 3s/6s；auth 2s；普通 1.5s；写额外 3s（恢复期 6s）。
- `ContractProbeSingle` / `ContractProbeNeedsCooldown`：每通道最多一个 probe；probe 只在冷却存在时产生。
- `ContractCooldownFloor`：rate/waf strike 决定的下界（60/300/900/1800 秒与 300/900/1800 秒）始终被 `cdUntil` 覆盖；无冷却时下界归零。
- `ContractClean`：`recovered` 状态在 `cleanMs` 到期时被清理（`core_clean`）。

真实代码侧 `requestControlLimits.test.ts` 也在虚拟时钟下覆盖了同样的读写/认证节拍、并发上限、冷却/探针/恢复降速、认证门控与 revision 过期清除，并验证模型与源码常量同步。现有 `requestControl.test.ts` 继续覆盖跨进程锁、权限失败、revision 中断与状态文件防护。

### 证明检查能失败（2026-12-24）

在 scratch 中把 `packages/mcp/src/runtime/requestControl.ts:299` 的 `|| nextAt > now` 删除（即删掉起点间隔校验），运行 `verify.sh`：

- 脚本退出码 `1`，`requestControlLimits.test.ts` 与 `requestControl.test.ts` 共 5 个用例失败（节拍、恢复降速相关断言失败）；
- 随后 `git checkout -- packages/mcp/src/runtime/requestControl.ts` 丢弃 scratch，未提交任何产品代码；
- 基线重跑（见下）恢复为契约全 PASS、11 个参考发现全部复现。

TLC 侧也同样能失败：开发模型时故意保留过错误的 `RequiredGap`，TLC 曾给出 `ContractBusinessSpacing` 的 5 步反例；恢复正确模型后契约配置全通过。这个反例说明模型不是空转。

## 参考限制逐条结果（当前代码均可突破）

以下每项都有 TLC 作弊反例（最短路径可由 `/statechart` 从日志读出）和代码位置。除非特别说明，都是「任务参考限制」与「当前实现」的差异，不是模型假设造成的。

1. **burst=1 串行无并发突发：突破。**
   - `RefSerial`（`ref_serial.cfg`）反例：同一 tick 内 `c1` 在 business 通道、`c2` 在 auth 通道同时获得 permit，`TotalActive=2 > 1`。
   - 代码根因：`activeCount` 和 `laneConfig` 都按单通道统计（`requestControl.ts:46-54,205-218,299`），四个通道各自独立；通道上限相加可得 business 1 + auth 1 + oss 2 + media 4 = 8 个同时在途请求。真实入口确实会并行使用这些通道：业务工具经 `session.business`，下载传输用 `NodeRequest(..., media: true)`（`packages/mcp/src/downloadSource.ts:58`），OSS 上传经 oss 通道（`packages/mcp/src/session.ts:18-27` 的 `createDrive` + `packages/drive115/src/clients/upload/multipart-upload.ts`），登录/验证码走 auth 通道。

2. **单账号 1 req/s 建议、2 req/s 上限、5 QPS 硬上限：突破。**
   - `RefOnePerSecond`：同一 tick 内 business+auth 两个不同客户端各发起一次（2 次/0.5s），超过 1 req/s。
   - `RefTwoPerSecond`：同一 tick 内 business+auth+media 各发起一次（3 次/0.5s），超过 2 req/s；media 自身并发就是 4。
   - `RefFivePerSecond`：同一 tick 内 1 个 business + 1 个 auth + 4 个 media 同时准入，6 次起始 > 5 QPS 硬上限（若再加 2 个 oss 可到 8 次）；这些配置都只使用并发起始，不依赖瞬时完成/零延迟。
   - 代码根因：`oss`/`media` 的 `intervalMs` 为 0（`requestControl.ts:46-54`），每个通道各自只有并发上限而没有全局速率窗口；跨通道不共享 `lastBusiness/lastAuth`。

3. **遇限流（429/770004）立即熔断退避、静默约 45 分钟：突破。**
   - `RefQuietPerLane`：business 在 t=0 完成 `rate` 后，模型冷却 `until = 0 + 120 ticks = 60 秒`；在 t=120 ticks（60 秒）就再次准入一个只读 probe，远小于 45 分钟。代码窗口为 `[60,300,900,1800]` 秒（`requestControl.ts:46`），最长冲刺也只有 30 分钟，连第四次窗口都小于 45 分钟；`recoveryMs=600_000` 是 10 分钟，不是 45 分钟。
   - **770004 完全没有处理**：全仓检索（`rg "770004"`，排除本次新增测试与锁文件）无命中；`payloadOutcome`（`packages/mcp/src/runtime/requestPolicy.ts:185-203`）只识别 911、990001、以及 `190044`/`590075`+频繁文案，`{errno: 770004, error: '操作过于频繁', state: false}` 被归为 `failure`，不会触发任何冷却。`requestControlLimits.test.ts:222-229` 把这一现状固化为同步触发点：以后若开始识别 770004，该测试会失败，应按更新流程修改模型与发现记录。
   - `RefGlobalQuiet`：business 在 t=0 返回 `rate` 后，auth 通道在同一 tick（t=0）就能继续准入，证明冷却只作用于单通道；参考限制“立即熔断静默”若是账号级，则不满足。`RefGlobalQuiet` 反例也证明跨通道请求不受 45 分钟窗口约束。代码冷却状态在 `state.lanes[lane].cooldown`（`requestControl.ts:220-258`），`checkLane` 只看 `state.lanes[policy.lane]`（`requestControl.ts:205-218`）。
   - 对比 `packages/mcp/docs/request-control.md:21,27`：项目文档本身也声明 OSS/媒体冷却独立，与账号级静默参考不符。

4. **恢复策略：1 小时内先 4 倍间隔 30 分钟、再 2 倍间隔 30 分钟：突破。**
   - 代码事实：`recoveryMs=600_000`（10 分钟，`requestControl.ts:44`）；`admissionTime` 在恢复期后统一乘 `slowdown = 2`（`requestControl.ts:194-203`）而不是 4；`writeIntervalMs=3000` 乘 2 得 6 秒；恢复期结束后直接回到基础 1.5s/3s。`docs/request-control.md:29` 也写明项目自选的是“3000/6000 毫秒，持续 10 分钟”。没有 4x 阶段，也没有 60 分钟总恢复期。
   - `RefRecoverySchedule` / `ref_recovery_a`：business 在 t=0 返回 `rate`，t=120 ticks 冷区到期后 probe 成功，随后在 t=120+6=126 ticks（3 秒）就准入下一次读；而参考 4x 要求读方向至少 `4×1500ms=6 秒`（12 ticks），违反。
   - `RefRecoverySchedule` / `ref_recovery_b`：probe 成功在 t=120 ticks，t=3720 ticks（恢复后 3600 ticks = 30 分钟）是参考的第二个 30 分钟阶段；此时代码早已退出恢复期，读请求在 3720+3=3723 ticks（1.5 秒）就被准入，而参考 2x 要求至少 3 秒（6 ticks），违反。
   - 另外 `cleanMs=1_800_000`（30 分钟，`requestControl.ts:45,179`）在恢复后 30 分钟就清零 strike，与“恢复期 1 小时”不同步。

5. **遇 405/阻断至少停 60 秒：单通道满足，跨通道/跨入口不满足。**
   - MCP 内 `httpOutcome` 把 405 映射为 `waf`（`requestControl.ts:46` 的 waf 窗口 `[300,900,1800]` 秒，最少 300 秒 ≥ 60 秒），同通道冷却时间足够；WAF 页面识别在 `requestPolicy.ts:180-184`（`wafPage`）与 `nodeRequest.ts:416-417` 同样映射为 waf。
   - `RefGlobalWafStop` / `ref_waf_global` 反例：business 在 t=0 收到 405/waf 后，auth 在同一 tick 获准请求（间隔 0 < 60 秒），说明“阻断”不跨通道生效。oss/media 同样不感知。
   - Monkey 的媒体库适配器默认只停 30 秒：`driveAdapter.ts:72-79` 的 `clampDrive115RetryAfterMs` 缺省取 `getMemberFlowPolicy('drive115:list').circuitBreaker.baseCooldownMs`，该策略在 `packages/movie-source/src/orchestrator/flowPolicy.ts:454-475` 为 30_000ms；`classifyDrive115Error` 把 405/429 归为 `rateLimited`，`callWithRetry`（`driveAdapter.ts:384-425`）按该值等待。没有 Retry-After 时 405 后只等 30 秒，小于 60 秒。

6. **遇 911 停任务等待人工验证：突破。**
   - `RefVerifyStopsTasks` / `ref_verify` 反例：business 请求在 t=0 返回 `verify`（911）后，全局 `authentication="verify"`，但另一个客户端的 media 请求在同一 tick 仍被准入，`taskAdmitSeq > taskEventSeq`。代码 `checkLane` 只在 `business && state.authentication` 时抛错（`requestControl.ts:205-207`），而 `recordOutcome` 对 verify/relogin 设置的是全局 `authentication`（`requestControl.ts:220-225`）；auth/oss/media 通道不检查认证阻塞。模型把任务通道定义为 business/oss/media（排除 auth，因为验证本身可能需要 auth 通道），仍被违反：下载/上传任务不会在 911 后停下等待人工。
   - Monkey：`videoSourceRequests.ts:202-205` 对 relogin/verify 只设 `authPause.until = Date.now() + RATE_BACKOFF`（`RATE_BACKOFF=60_000`，第 24 行），并在 `get` 中只对 `!isBackground && mode !== 'playback'` 检查（第 162 行）：播放模式不受 `authPause` 影响，60 秒后其他模式也自动恢复，并未“等待人工验证”。`handleDrive115Error` 在 `drive115Instance.ts:11` 只负责弹登录/验证 UI，不构成请求阻断。媒体库 `driveAdapter` 虽把 captcha 标为不可重试，但其他组件与后续调用不受全局停止。

7. **每日预算（普通 VIP ~1 万 / 永久 VIP ~1.5 万，每次文件操作计一次访问）：未实现，可突破。**
   - 全仓没有每日请求计数器；`RequestControl` 状态只有 lane 时间、strike、冷却、recovered 等（`requestControl.ts:153-160` 的 stateSchema），`acquire`/`recordOutcome` 不按天计数，也没有 10_000/15_000 上限。
   - `ref_daily.cfg`：media 通道、单客户端、`TimePoints={0}`、`RequestBound=10001`，TLC 找到 `RefDailyBudget`（`admitSeq <= 10000`）被违反，最短路径为同一时刻连续 10001 次 `Acquire`/`Complete`（media 的 `intervalMs=0` 且允许完成后再准入）。日志因轨迹为 20002 步线性重复，`verify.sh` 保留头尾和状态统计（见 `.audit/verify-115-request-limits/<run>/ref_daily.log`）。
   - 真实网络下瞬时完成速度受限，但代码没有任何按日累计/封顶逻辑；持续播放、取元数据、扫片头尾、下载、重命名等请求（含 Monkey 所有入口）都会继续消耗账号预算，且重定向/上传分片/分页会额外放大请求数。

### 分页 page_size 参考偏差（不是 TLA 反例）

- MCP：`pageLimit = positiveInteger.max(1150)`、`defaultPageLimit = 115`、`searchWindow = 10_000`（`packages/mcp/src/tools/schemas.ts:11-13,18,21-27`）；archive 的 `page_count` 上限 999、默认 100（`packages/mcp/src/tools/media.ts:133`）；`files_move_targets` 缺省 50（`packages/drive115/src/clients/file/client.ts:75`），`getPlaylist` 和 offline 目录硬编码 `limit: 1150`（`file/client.ts:148`，`clients/offline/web.ts:17`），上传登记搜索 `limit: Math.min(100,...)` 且最多 100 页（`clients/upload/client.ts:121-125`、`upload/pagination.ts:1`）。
- Monkey：`PAGINATION_DEFAULT_PAGE_SIZE=30`、可选 `[30,50,100,200,500,1000]`（`apps/monkey/src/constants/index.ts:10-12`）；文件列表可传任意 size（`hooks/useDriveList/queryCore.ts:75-82`）；影库适配器 `DRIVE115_PAGE_LIMIT=1150`（`mediaLibrary/driveAdapter.ts:30`）；NFO 目录 `size: 200`（`adapters/movieSource/driveNfoPort.ts:41`）；媒体库分页 200、标签 200、磁力 `PAGE_SIZE=100`、最近历史单批最多 200、路径菜单 100、偏好文件夹 `limit:1` 等。
- 对照参考“默认 1000、建议 100–1000、大目录可到 1500 但须减少总请求数”：没有单页超过 1500，但默认值普遍不是 1000（MCP 115、Monkey 30、部分端点 1/50/100/200）；小页会显著增加总请求次数，和每日预算/1 req/s 目标相反。这一条是配置偏差与请求数放大风险，不是硬性 1500 越界。

## 多入口、独立限流器与绕过路径调查

### MCP（唯一集中的 115 请求入口）

- 所有 MCP 发的 HTTP 都经过 `NodeRequest`：`packages/mcp/src/runtime/nodeRequest.ts:258-275` 每一跳（包括重定向）先 `control.acquire(policy)`，`finishResponse` 再 `complete(outcome)`；重定向时 `complete()` 默认 failure（第 299、338 行附近），每跳重新排队。`rg` 检查 `packages/mcp/src` 非测试代码只有 `nodeRequest.ts:296` 一处 `fetch(`，没有旁路 HTTP 客户端。
- 工具层：`packages/mcp/src/server.ts:63-84` 把除 `request_status` 等本地工具外的工具包在 `session.business(..., !tool.readOnly)` 中，`Session.business` 先 `checkBusiness(write)` 取 revision，再串行执行并用 `runWithBusinessRevision` 固定 revision（`session.ts:60-67`）。`downloads.start` 不直接包 `session.business`，但 `prepareDownload` 内部用 `session.business(..., false)` 取下载地址，实际传输 `openDownloadResource` 用 `new NodeRequest(..., { control: session.control, media: true })`（`downloadSource.ts:58`）；下载并发上限 4 在 `downloads.ts:202-241` 一带调度。上传走 `Drive115` 注入的 `NodeRequest`，OSS 主机被 `requestPolicy` 归到 oss 通道（`requestPolicy.ts:60-61`），分片在 `multipart-upload.ts:340-365` 顺序发送，单分片在传输错误时最多额外重试 2 次（250/500ms）。
- MCP 内的结论：**单进程/同 data-dir 请求都过同一控制器，但控制器是四通道独立限流、按 data-dir 文件锁共享**。不同 `--data-dir`、其他 MCP 进程、Monkey、官方客户端不在同一控制器内（`docs/request-control.md:9` 也声明）。因此对“账号级”参考限制，MCP 即使全部入口受控也可能越界（见上面发现）。

### Monkey（没有全局 115 限流器，多个局部节流且相互独立）

- 根构造：`apps/monkey/src/utils/drive115Instance.ts:31-36` 直接 `new Drive115({ fetchRequest: new FetchRequest(), proApiRequest: new GMRequest(), ... })`；`FetchRequest`（`packages/shared/src/request/fetchRequest.ts:16`）和 `GMRequest`（`apps/monkey/src/utils/request/gmRequest.ts:19,100,217`）只是 fetch/GM_xmlhttpRequest 薄封装，无全局限速、429 计数或每日预算。`handleDrive115Error`（`drive115Instance.ts:11`）只做提示/登录验证 UI。
- 局部 115 节流（彼此不共享状态，也不覆盖全部调用）：
  1. `apps/monkey/src/pages/video/data/videoSourceRequests.ts`：模块变量 `cooldownUntil/backgroundCooldownUntil/authPause`（24-31 行），`recordCooldown` 只处理 `RateLimited`（47-62 行）：playback 按 `max(retryAfterMs, 60_000)`、background 按 `drive115:oshash` 策略的 30 秒 base/5 分钟 retryAfterClamp；`authPause` 仅 60 秒且只在非 playback 的非后台模式检查（162-163、204-205 行）。请求按 `pickCode` 合并 in-flight（`requests`/`backgroundRequests` Map），不同 pickCode 可同时发出；`prefetch` 只有单飞（168 行左右），但不是全通道节流；`originalSourceRequests` 失败回退仅对非 RateLimited/非 relogin/verify/非 playback 进行（249-269 行）。
  2. `apps/monkey/src/gallery/media/read.ts` 的 `GalleryPool`（138-235 行）：解码≤2；115 I/O 总并发≤4（directory≤2、nfo≤2、segment≤2 且同视频互斥）；外部 metadata≤8；图片并发≤6、单 origin≤3；**没有最小请求间隔**。429 仅按 origin 记录 `retryAt`，`Retry-After` 解析失败时默认 30 秒（165-179 行），并非 45 分钟。`gallery/media/scheduler.ts:43-80` 的 `pump` 会为多个可见行同时启动 `row.step`，多行叠加可同时占用 4 个 115 I/O 槽并请求 115。
  3. `apps/monkey/src/gallery/sources/io.ts:27-69` 又有一套独立的每 origin `limited` Map（429 后重试），与 `GalleryPool` 的 `retryAt` 不互通；`gallery/sources/directory.ts:47` 目录页 `limit: '200'`。
  4. `apps/monkey/src/mediaLibrary/driveAdapter.ts`：`DRIVE115_PAGE_LIMIT=1150`（30 行）；`pacePageRequest`（359-383 行）仅串行分页并维持默认 `listPolicy.pacing.backgroundMinIntervalMs=200ms`（343-344 行，约 5 req/s）；`callWithRetry`（384-425 行）最多额外 2 次（共 3 次），失败等待 `classified.retryAfterMs ?? attempt*400`；限流后翻倍页间隔至 2000ms 但不会暂停全局；`classifyDrive115Error`（84-165 行）把 429/405/590075 归为 rateLimited 且缺省 30 秒、911 为 captchaRequired；`listSubfolders` 有 page pacing 但没有 `callWithRetry`；`getFolderInfo`（711 行起）和数据请求不经过 `pacePageRequest`；`getAncestorNames`（745 行起）通过 `ancestorInFlight` 合并但可并发调用 `getFolderInfo`；`readBytes`/`computeOshash`（898-945 行）直接 `getFileDownloadUrl` + `GMRequestInstance`/`originalSourceRequests`，无统一节流。声明的 `drive115:list/meta/sidecar/oshash/playback` 策略（`packages/movie-source/src/orchestrator/flowPolicy.ts:454-565`）只被读取个别数值（如 `driveAdapter.ts:343` 读 interval、72 行读 cooldown clamp），并没有把这些 115 请求挂到 `hostRateLimiter`（该 pool 在 `apps/monkey/src/adapters/movieSource/service.ts:80,329` 只用于外部影片源查询）。
  5. `apps/monkey/src/pages/trash/TrashContent.tsx:141-170`：infinite 模式 `Promise.all(numbers.map(value => fetch(value, limit)))`，一次并发多个 `drive115.file.getRbList`（每页 `limit` 页大小）且无节流/重试限制。
  6. `apps/monkey/src/pages/video/data/useSubtitlesData.ts:13,149-159`：独立 `new FetchRequest()`；`getMoviesSubtitle` 后用异步 map 并发 `fetchRequest.get(url)` 下载多个字幕，无共享节流。
  7. 其他直接 `drive115.*` 的写/读入口同样走裸请求：`hooks/useDriveAction/*`（移动/删除/重命名/标签/转码/离线下载种子、`useTorrentDownload.ts:63-135` 先取 aq 再上传种子并添加任务）、`hooks/useDriveList/queryCore.ts` 分页列表、`pages/drive/usePathMenu.ts:40-46`（limit 100）、`components/Preferences/MagnetPreferences.tsx:62`（limit 1）、`hooks/useDriveFolderNames/index.ts:17-22`（limit 1）、`magnet/service.ts:406-411`（PAGE_SIZE 100）、`pages/recent/useRecentFeed.ts:262-263`（单批最多 200）、`uploads/runtime.ts:33`（limit 1150）、`adapters/movieSource/driveNfoPort.ts:65,117`（下载地址、图片）、`adapters/movieSource/oshash.ts:30`（原始片源直链 + Range 探测，走 `originalSourceRequests`/裸 fetch/GM）。
- 结论：Monkey 存在多个局部限流/重试器（videoSourceRequests、GalleryPool、gallery io、driveAdapter、各组件自身）且互不共享；大量 115 调用完全绕过任何限流器；浏览器多标签页各自模块状态独立，`localStorage` 仅覆盖 videoSourceRequests 的 playback 冷却（第 60 行）。因此 Monkey 对 1 req/s、burst=1、45 分钟静默、恢复 4x/2x、911 停任务和每日预算均可能突破，且与 MCP 的控制器完全不协调。上述是源码审计结论（未做 Monkey 运行时联调/真实 115 请求）。

### 其他协议/客户端层观察

- `packages/drive115/src/core/response.ts:54-67` 将 HTTP 405 和 429 都映射为 `RateLimited` 并解析 `Retry-After`，`checkWafResponse`（70 行附近）识别 WAF 文案；`packages/mcp/src/runtime/requestPolicy.ts` 的 `httpOutcome` 区分 429→rate、405→waf。两层在 405 上是一致的，但 Monkey 适配器缺省只等 30 秒。
- `video` 下载地址回退：`packages/drive115/src/clients/video/client.ts:262-269` 在 `allowDownloadFallback` 未拒绝时回退 webApiFilesDownload；Monkey 未设置 `allowDownloadFallback`，但显式把 rate/relogin/verify 排除了回退，MCP 的 `session.ts:24-25` 则把两个 fallback 都设为 false，避免绕过降级。
- `auth/client.ts:372-379` 对 `40101060` 立即 `loginWithKey(params, false)` 重试一次；认证通道最小间隔 2000ms 仅由 MCP RequestControl 对 auth 请求生效，Monkey 生产登录同样裸请求。
- `upload/multipart-upload.ts:346-361` 分片重试按 250ms、500ms 指数退避，最多 3 次尝试；`shouldRetryTransfer` 在 MCP 里由 `session.ts:27` 接到 `findRequestControlError`，但 OSS 通道本身没有间隔限制（并发 2、interval 0）。

## 假设、边界与未覆盖

- TLA+ 覆盖的是 `RequestControl` 抽象状态机在配置边界内的安全性，不是整个 115Master 系统。Monkey、UI 组件、上传分片内部重试、Drive115 客户端端点分类细节只有源码审计/单元片段覆盖。
- 未建模：真实跨进程文件锁竞争、PID crash 清理、AbortSignal/取消、队列 30s 超时、100ms 轮询、revision 中断、权限/损坏状态失败关闭、`Retry-After`（模型用最短窗口，违规结论更保守）。现有 `requestControl.test.ts` 覆盖其中多项，但不是形式化模型的一部分。
- 模型把一次 `acquire` 当作一个不可分割事件，一个 permit 在同一客户端上最多一个；真实进程可有多个请求上下文，但可映射为多个 `Clients`（我们最多用了 6 个客户端）。
- `ref_daily` 的 10001 次准入只在 `TimePoints={0}` 的配置下证明“无每日计数上限”；它不代表真实网络能在一秒内完成 10001 次，只说明准入层没有任何按日预算拦截。
- 未验证真实 115 服务端限流阈值、账号 VIP 类型、`Retry-After` 行为；`docs/request-control.md` 说明没有官方保证。
- 分页参考偏差是配置/审计事实，不是 TLA 反例；Monkey 的请求审计没有运行真实扩展抓包。

## 判断真 bug 还是建模错误

1. **同步测试失败**（`requestControlLimits.test.ts` 第一个用例）：源码常量或策略引脚变了，或模型常量没跟上。先看 `git diff a3d0a6e6 -- packages/mcp/src/runtime/requestControl.ts packages/mcp/src/runtime/requestPolicy.ts`，确认是有意改变还是回归；有意改变则按更新流程改模型与记录，无意则修复代码。
2. **契约配置（core\_\*）TLC 失败**：先看日志中的动作名与 `/statechart` 最短路径，对照 `RequestLimits.tla` 的 `AdmitAllowed/ApplyAdmit/ApplyOutcome/Advance` 与 `requestControl.ts` 对应行。能复现为真实代码路径被守卫放行的，是**真 bug**；若模型漏了一个代码检查/写错转换，是**建模错误**，修模型后重跑，并核对 `requestControl.test.ts` 是否也失败。
3. **参考配置（ref\_\*）违反预期 invariant**：在基线这是预期发现；若违反的是**另一个** invariant，脚本报 FAIL，先按 `/statechart` 路径定位是新的参考违规还是模型配置裁剪/时间点遗漏。
4. **参考配置突然 PASS（CHANGED）**：说明该参考差距可能已被修复，或模型/配置漂移；核对代码和日志，不要直接删除发现；确认修复后更新文档、校验清单和 sync commit。
5. **Monkey 侧审计结论**：本 skill 不能形式化证明 Monkey 的行为；若修改了 `apps/monkey` 下相关文件，需要重新按上面清单审查，必要时另建模型（见下）。

## 如何运行

从仓库根目录：

```bash
.agents/skills/verify-115-request-limits/scripts/verify.sh
```

- 依赖固定：Java `Temurin 25.0.5`（默认 `$HOME/.local/share/mise/installs/java/temurin-25/bin/java`，可用 `TLA115_JAVA` 覆盖但会校验版本）和 `tla2tools 1.7.4`（SHA-256 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`，可用 `TLA115_TLA_JAR` 覆盖但会校验哈希）。缺少时按错误提示用 mise 安装固定版本；仓库依赖需先 `pnpm install --frozen-lockfile`。
- 脚本自动：跑 6 个契约配置（要求 PASS）、11 个参考配置（要求当前代码违反指定 invariant）、构建 `@115master/mcp` 的工作区依赖、运行 `requestControlLimits.test.ts` 与 `requestControl.test.ts`。单次在当前机器约 15–20 秒，证据在 `.audit/verify-115-request-limits/<timestamp>/`（`.audit/` 已忽略）。
- 退出码：`0` = 契约全通过且参考发现与基线一致；`1` = 契约违反/测试失败/TLC 配置错误；`2` = 有参考发现变成 PASS（需要复核更新 skill）。
- 读 TLC 结果时，使用 pstack `/statechart` skill 读取 `.audit/verify-115-request-limits/<run>/<cfg>.log`；它会把违反的不变量显示为最短路径。`ref_daily.log` 因线性 20002 步轨迹较大，脚本只保留头 60 行、尾 60 行和中间省略说明，状态数/深度仍在尾部摘要里。

## 如何更新验证与前进 sync commit

- 只有确认模型、配置、测试仍然描述新 commit 的代码后，才把 SKILL.md 和本页的 sync commit 改成新提交哈希。
- 改变代码行为但属于有意设计（例如调整通道间隔/冷却窗口/恢复期）：
  1. 更新 `RequestLimits.tla` 的常量、`AdmitAllowed`/`NextAllowedTime`/`ApplyOutcome`/`Advance` 与 ghost 性质，保持每条性质对应一条代码片段。
  2. 更新 `packages/mcp/src/runtime/requestControlLimits.test.ts` 的同步断言与虚拟时钟断言。
  3. 复核 `tla/configs/*.cfg` 的时间点/客户端/结果集边界，必要时加入能区分新旧行为的观察点（例如恢复期临界 tick），并确认契约配置仍能通过。
  4. 若修复了某个参考差距，把 `scripts/verify.sh` 中对应 `ref_*` 条目移出或改为契约配置，同时在本文记录变更与证据；不得为了让检查通过而弱化性质或删除反例。
  5. 更新 `packages/mcp/docs/request-control.md`（如策略变化），然后运行 `verify.sh`、相关包测试和 `pnpm lint:changed`（收口前按仓库规则做全量检查）；最后前进 sync commit。
- 若新增了 Monkey 全局/局部限流器：应在 `apps/monkey` 侧审查它是否覆盖全部 `drive115` 入口、是否与 MCP 共享/独立、是否处理 770004/每日预算；若需要形式化，优先给 Monkey 的统一状态机另建小模型，而不是把这个 TLA 模型硬套到没有共享状态的组件上。

## 未覆盖范围与建议的第二个目标

- 未覆盖：Monkey 的真实运行时网络行为和多标签页并发、MCP 服务器多进程真实锁竞争与崩溃恢复、真实 115 服务端阈值/VIP 预算、UI 重试触发频率、下载分片带宽与连接复用。
- 建议的第二个形式化目标：`apps/monkey/src/pages/video/data/videoSourceRequests.ts` 的播放/预览/后台 source 请求状态机（pickCode in-flight 合并、60 秒 `authPause`、playback/background 冷却隔离、prefetch 单飞）或 `packages/drive115/src/clients/upload/multipart-upload.ts` 的凭据刷新+分片重试状态机；两者都有多个入口、清晰状态和跨权限重试风险，且正好位于当前发现的重灾区。
