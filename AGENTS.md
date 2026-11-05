# AGENTS.md

## 工作方式

- 先定位需求对应的行为或界面状态，阅读相关实现与测试。有影响验收结果的歧义时才询问。
- 编码前读 [.agents/STYLE_GUIDE.md](.agents/STYLE_GUIDE.md)；UI 改动按相关主题阅读 [UI/UX 设计原则](docs/agents/ui-ux-principles.md)。
- 涉及主题、颜色、尺寸、材质、动效或层叠时，按 [Design Token 规范](docs/agents/design-tokens.md)选择和扩展现有样式。
- 面向用户的界面和文档遵循[界面文案原则](docs/agents/ui-ux-principles.md#界面文案)。
- 验证范围与 Red-Green-Refactor 按[验证平台](docs/agents/verification.md#验证范围)执行；全量 Storybook 矩阵须用户明确同意，通过所选检查后即可交付。
- 按需读取改动涉及的包及其受影响消费者的指引、源码和测试，不预读所有文档。
- 同一任务复用已准备的 workspace 构建产物和开发服务；使用 Turbo 构建缓存或已有 watch build。

## Subagent 协作

- 有多个可独立推进的调查、实现或审查子任务，且分工有助于缩短耗时或覆盖不同风险时，使用 subagent；简单局部修改或步骤紧密依赖的任务由主 agent 完成。
- 优先委派只读调查。并行编码前明确接口与文件归属，同一文件不能由多个 agent 同时修改。
- 主 agent 明确验收条件，核实子任务结果，完成集成与交付。
- 构建、依赖安装、开发服务与验证由主 agent 统一调度，资源互斥要求见[并行 agent 规约](docs/agents/verification.md#并行-agent-规约)。
- 子任务返回结论、证据位置、验证状态和未解决问题。

## 环境与命令

Node >= 22.19，推荐 Node 24（与 CI 一致）；pnpm 9.x。

```bash
pnpm install                       # 安装 workspace 依赖
pnpm dev                           # 启动应用与 workspace watch build
pnpm dev:plus                      # VITE_PLUS_VERSION=true
pnpm exec turbo run build --filter=@115master/ui  # 按包构建，复用缓存
pnpm --filter @115master/monkey test <file>       # 定向单测
pnpm storybook:ui                   # UI Foundation，6006
pnpm storybook:monkey               # Monkey 集成，6007
pnpm verify                        # 完整验证；范围与授权见验证平台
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

- 修改或新增 Story 时读 [组件 Stories 规范](docs/agents/component-stories.md)；验证命令仍由验证平台统一定义。
- 处理 issue 时使用 [GitHub Issues](https://github.com/cbingb666/115master/issues)，一个问题一个 issue；新建前检索已有记录，避免重复。缺陷记录包含复现步骤、实际与预期行为、相关证据和验收条件。

## Git

- 默认保持线性历史：fast-forward / rebase，不产生 merge commit，除非用户明确要求。
- Pre-commit 只运行 `pnpm lint-staged`，从根目录对暂存文件执行 `eslint --fix`；类型检查按验证范围在交付前完成，包级扩展 lint 规则仍需包内检查。
