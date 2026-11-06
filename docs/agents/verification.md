# 验证平台

## 验证范围

本节统一定义验证范围；其他指引引用本节，不另设验证范围。

**每轮修改只验证当前变化，交付前统一收尾。** 已通过且相关源码、依赖、配置和运行环境未变的检查直接复用。只有新改动、失败或明确的未覆盖风险才扩大范围。验收行为与明确风险已有验证证据、下表所选检查通过后即可交付，停止追加测试与检查。

| 改动 | 迭代中 | 交付前 |
| --- | --- | --- |
| 文档 | 检查差异与链接 | 适用的格式检查；`AGENTS.md` 与 `docs/**` 被 ESLint 排除，人工检查格式即可 |
| 逻辑或缺陷修复 | 运行相关回归测试 | 改动文件 lint、受影响包类型检查 |
| UI | 在已有开发页面或相关 Story 中目检；交互变化运行相关 Story 测试，业务逻辑变化运行相关单测 | 改动文件 lint；涉及 TS/Vue 时检查受影响包类型 |
| 脚本或构建配置 | 用相关脚本测试或构建验证实际变化 | 改动文件 lint、适用的类型检查 |

- UI 只检查受影响的主题、尺寸或动画环境。共享接口或公共机制变更增加相关消费者的类型或行为验证，不自动扩大到整包。
- 修改 Story ID 或显式 `.test()` 子项时，检查父子附着关系。只有影响 Storybook 加载、打包或导出解析时，才构建受影响包的 Storybook。
- 提交钩子只运行暂存文件 lint，不运行类型检查；交付前仍按上表完成受影响包类型检查。钩子 lint 成功可复用，但不覆盖 Monkey 的包级扩展规则。只复用已检查的文件和版本，自动修复改变代码后重跑受影响检查。提交 PR 后等待仓库要求的 CI。

发布前、升级 Storybook / 浏览器测试依赖或修改全局 Story 执行机制时，评估完整验证。全仓库或整包的全量 Storybook 矩阵（含 `pnpm verify`、手动完整 CI 及等效拆分执行）须说明原因、范围和命令，并取得用户明确同意；已有授权按其范围执行。复用结果同样遵循上述条件。

## 测试编写范围

- 新增测试必须对应本次需求的公开行为、已确认缺陷，或触发条件与后果明确的独立风险；“更稳妥”“防止未来回归”或提高覆盖率不能单独作为理由。不以测试数量或代码行数比例衡量充分性。
- 先检查已有覆盖，优先复用或调整现有用例；已有测试能发现目标错误时可以零新增，不因新增文件、函数或分支自动配套测试。不顺带补齐无关模块的历史覆盖，也不为减少数量删除仍有独立价值的测试。
- 每个风险默认选择能可靠发现它且维护成本较低的层级；跨单测、组件与浏览器测试重复覆盖时，须说明各自能发现的不同错误。按等价类和关键边界选择代表输入，仅在组合产生独立风险时增加组合，不穷举属性与环境矩阵。
- 通过公开接口断言可观察结果，不复制实现逻辑作为预期值，不断言私有结构或 CSS 实现细节；仅当调用次数、顺序或参数本身属于契约时断言交互。mock 仅用于系统边界。
- 不测试由类型和运行时边界共同保证不会进入的非法状态，不重复证明框架或第三方库本身的行为；自有适配、转换和错误处理仍需按风险验证。
- 缺陷修复，以及本次涉及的外部数据校验、异步竞态、取消、状态一致性或破坏性操作等实际风险，必须有能发现相应错误的回归测试；不能以精简测试为由省略。

## Red-Green-Refactor

新增、改变或修复公开行为时，先检查既有覆盖，按「测试编写范围」复用、调整或补充最小回归用例，确认测试因目标行为缺失或缺陷存在而失败，再完成最小实现，最后按需重构。按一个行为切片推进，不要求新增测试文件或用例。

纯文档、不改变公开行为的重构或机械调整、纯视觉变化默认不新增行为测试，也不制造失败测试；复用已有检查，视觉变化用真实浏览器目检。

## 开发与准备

- 包级命令不自动准备 workspace 产物。复用已有服务和产物；产物缺失或其构建输入变化时，用 Turbo 构建所需包，或等待已有 watch build 完成。UI 的测试与 Story 也读取自身 `dist`，UI 自身改动后同样要刷新产物。
- UI：`pnpm exec turbo run build --filter=@115master/ui`；Monkey 依赖：`pnpm exec turbo run build --filter='@115master/monkey^...'`。
- 开发页面与源码不一致时，先核对服务所属 worktree 和实际返回的模块，再按证据重启。不要每轮安装依赖或清缓存。
- `pnpm dev` 端口以启动输出为准；固定端口用 `BRANCH_PORT=5260 pnpm dev`。

## 命令速查

命令从仓库根目录运行，`<pkg>` 使用完整包名，例如 `@115master/monkey`；带 `--filter` 的命令中文件路径相对于该包。

| 用途 | 命令 |
| --- | --- |
| 相关单测 | `pnpm --filter <pkg> test <test-file>` |
| 相关 Story、单一环境 | `pnpm --filter <pkg> exec vitest run --project=storybook-dark <story-file>` |
| 包内改动文件 lint | `pnpm --filter <pkg> exec eslint <file...>` |
| 根目录改动文件 lint | `pnpm exec eslint <file...>` |
| 受影响包类型检查 | `pnpm --filter <pkg> type-check` |
| 受影响包 Storybook 构建 | `pnpm --filter <pkg> build-storybook` |
| 完整验证（需授权） | `pnpm verify` |

Monkey 的 Story 测试追加 `--browser.fileParallelism=false`，避免原生指针与滚轮用例互相干扰。

可选环境：UI 为 `storybook-light`、`storybook-dark`、`storybook-reduced-motion`、`storybook-mobile`；Monkey 为 `storybook-dark`、`storybook-light`。包级 `test:stories <file>` 会跑该文件的全部环境，定向验证优先使用表中命令。

UI / Monkey 的 `test` 仅运行单测。完整验证为 `type-check → test → test:stories → build-storybook`；根 Turbo 命令不接收单测文件过滤参数。

## 并行 agent 规约

- 主 agent 统一调度依赖准备；所需产物就绪后，按包、文件和受影响环境分配测试。
- 同一 worktree 内安装依赖必须串行；同一输出目录不能并发构建，也不能与已有 watcher 同时写入。不同包的独立输出可并行构建。
- Monkey 浏览器测试保持串行，不用多个进程绕过串行限制。

## CI 分层

- PR：lint、类型检查、单测和生产构建，不运行 Storybook；测试包获取见[下载 PR 测试包](../../CONTRIBUTING.md#下载-pr-测试包)。
- main 推送：基础检查加 UI light / Monkey dark 浏览器测试。
- 手动完整 CI：基础检查、全部浏览器环境和两套 Storybook 构建，授权要求见「验证范围」。
- 仅修改 `README.md`、`CHANGELOG.md`（含子目录）和 `docs/` 下 Markdown 时，日常 CI 只运行 Changes / Lint job（含 CI 脚本测试）。`AGENTS.md` 不在豁免范围；无法确定比较基线或手动运行完整 CI 时也不跳过基础检查。

CI 实现与缓存细节按需查阅 [ci.yml](../../.github/workflows/ci.yml)。PR CI 不覆盖浏览器交互，相关 UI 验证需在本地完成。

## 按需查阅

- Story 场景、断言与编写规范：[组件 Stories 规范](./component-stories.md)。
- Monkey 的 a11y 当前为 `todo`，UI 为 `error`；处理可访问性问题时检查相关 Story 的实际违规。
