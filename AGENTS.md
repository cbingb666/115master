# AGENTS.md

## 工作方式

- 禁止在代码、测试、示例和日志中写入真实用户的隐私数据，包括个人信息、Cookie、访问令牌和密码；测试与示例使用虚构或脱敏数据。
- 先定位需求对应的行为或界面状态，阅读相关实现与测试。有影响验收结果的歧义时才询问。
- 涉及主题、颜色、尺寸、材质、动效或层叠时，按 [Design Token 规范](docs/agents/design-tokens.md)选择和扩展现有样式。
- 是否验证及验证层次按下文「验证」决定。
- 按需读取改动涉及的包及其受影响消费者的指引、源码和测试，不预读所有文档。
- 同一任务复用已准备的 workspace 构建产物和开发服务；使用 Turbo 构建缓存或已有 watch build。

## 文档边界

- 根 [README.md](README.md) 面向普通用户，介绍功能、指导安装和使用、说明兼容性与关键限制，并提供求助入口。新增内容以普通用户判断是否安装、完成使用或解决常见问题的需要为准。使用普通用户能理解的措辞，避免内部术语、空泛宣传和重复说明。功能列表每项用一句简短的话概括，不写长难句或展开为操作教程。必要限制用简短注释说明，详细用法通过链接提供。涉及第三方应用时，明确是调用外部应用，并说明安装前提与适用平台。
- 开发环境与贡献流程由 [CONTRIBUTING.md](CONTRIBUTING.md) 承接，本地调试、测试方法、模拟数据和素材生成说明放入 `docs/development/`，供其他插件或应用使用的接口与参数放入 `docs/integrations/`。根 README 仅保留必要简介和文档入口。
- 每项完整说明只维护在对应文档中，其他入口使用摘要和链接。普通用户首次使用所需的前提、兼容性与关键限制直接写在根 README 中。

## 验证

- 范围明确、影响局部且有把握的小改可直接交付，不自动追加检查或测试；存在明确行为风险或不确定性时，自动选择能发现该问题的最小定向验证。
- 用户指定的目标、环境和检查方式优先；未指定时，定向验证针对当前任务改动，完整验证默认全仓。各层独立，不逐级累加；共享机制变化考虑相关消费者，不自动扩至整包。
- 整包或全仓全量 Story 矩阵、跨层完整验证须由用户明确请求。执行前说明范围和命令，已有授权不重复确认。
- 复用源码、依赖、配置和环境未变的通过结果；用户要求重跑时禁用对应任务缓存。验收行为与明确风险已有证据后停止追加检查。
- 失败时定位原因，修复原修改任务内的问题后重跑受影响项；独立验证不顺带修改产品代码，只读或仅运行请求不新增测试。继续执行不受阻的已请求检查。
- 交付说明实际执行或复用的结果，区分通过、失败、不适用和未执行；未验证不声称通过。

## Subagent 协作

- 有多个可独立推进的调查、实现或审查子任务，且分工有助于缩短耗时或覆盖不同风险时，使用 subagent；简单局部修改或步骤紧密依赖的任务由主 agent 完成。
- 优先委派只读调查。并行编码前明确接口与文件归属，同一文件不能由多个 agent 同时修改。
- 主 agent 明确验收条件，核实子任务结果，完成集成与交付。
- 主 agent 统一调度依赖准备与验证。同一 worktree 安装依赖串行；同一输出目录不能并发构建或与 watcher 同写。Monkey 浏览器测试按进程和 project 串行。
- 子任务返回结论、证据位置、验证状态和未解决问题。

## 环境与命令

Node >= 22.19，推荐 Node 24（与 CI 一致）；pnpm 9.x。

```bash
pnpm install                       # 安装 workspace 依赖
pnpm dev                           # 启动应用与 workspace watch build
pnpm dev:plus                      # VITE_PLUS_VERSION=true
pnpm exec turbo run build --filter=@115master/ui  # 按包构建，复用缓存
pnpm storybook:ui                   # UI Foundation，6006
```

其他命令见 [package.json](package.json)，包括全包 build / type-check / lint、Storybook 与测试入口、缓存清理。`build:plus` 与 `dev:plus` 均通过 `VITE_PLUS_VERSION=true` 启用 Monkey 的实验功能。`pnpm changeset` 仅由用户执行。

## 包边界与文档入口

依赖方向：`monkey → ui, drive115, subtitle-source, shared, utils`；`drive115 / subtitle-source → shared, utils`。UI Foundation 不持有应用业务逻辑。

| 改动区域 | 指引或按需查阅的上下文 |
| --- | --- |
| `apps/monkey`：Vue 用户脚本、网盘 SPA、播放器 | [AGENTS.md](apps/monkey/AGENTS.md) |
| `packages/ui`：公共主题、组件、浮层与 Storybook | [公开导出](packages/ui/src/index.ts)、相关组件源码与 Stories |
| `packages/drive115`：115 API 门面 | [AGENTS.md](packages/drive115/AGENTS.md) |
| `packages/shared`：错误、缓存、日志与 HTTP | [AGENTS.md](packages/shared/AGENTS.md) |
| `packages/utils`：通用工具 | [AGENTS.md](packages/utils/AGENTS.md) |
| `packages/subtitle-source`：字幕来源 | [AGENTS.md](packages/subtitle-source/AGENTS.md) |
| `packages/tsconfig`：共享 TypeScript 配置 | [AGENTS.md](packages/tsconfig/AGENTS.md) |
| `packages/eslint-config`：共享 ESLint 配置 | [AGENTS.md](packages/eslint-config/AGENTS.md) |

- 处理 issue 时使用 [GitHub Issues](https://github.com/cbingb666/115master/issues)，一个问题一个 issue；新建前检索已有记录，避免重复。缺陷记录包含复现步骤、实际与预期行为、相关证据和验收条件。

## 自动约束

| 规则 | 执行机制 | 历史回归证明 |
| --- | --- | --- |
| 模块使用显式导出或命名空间导出 | 共享 ESLint `no-restricted-syntax` | `node .github/scripts/check-export-boundaries.mjs`；覆盖 `874d8f56`、`60ff3a32` 修正或引入的星号导出 |
| 生产源码中的纯类型使用 `export type` 导出 | 共享 ESLint `ts/consistent-type-exports`，通过项目类型解析识别类型 | 同一导出约束命令；覆盖 `0f4c2970d`、`f357dbbf7` 引入、`fb7bc9d8` 修复的错误 |

导出约束回归由 CI Lint 执行，本地使用表中的同一命令。

## Git

- 默认保持线性历史：fast-forward / rebase，不产生 merge commit，除非用户明确要求。
- Pre-commit 只运行 `pnpm lint-staged`，从根目录对暂存文件执行 `eslint --fix`；保留既有钩子和 CI，不将其扩展为每次交付前的本地验证要求。
