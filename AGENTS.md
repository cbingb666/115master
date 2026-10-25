# AGENTS.md

## 工作方式

- 先定位需求对应的行为或界面状态，阅读相关实现与测试；例如区分菜单“启用态”和鼠标“按下态”。有影响验收结果的歧义时才询问。
- 编码前读 [.agents/STYLE_GUIDE.md](.agents/STYLE_GUIDE.md)；UI 改动再读 [UI 规范](docs/agents/ui-conventions.md) 的相关章节。
- 禁止在面向用户的界面和文档中使用内部维护术语或编写实现说明（如重构、兼容分支、组件封装、状态同步机制）；文案只描述用户可理解的功能、操作、结果与必要限制。维护与实现细节写入代码注释或开发文档。
- 验证范围统一按 [验证平台](docs/agents/verification.md#验证范围) 选择；全量 Storybook 矩阵须用户明确同意。新增或修复公开行为遵循其中的 Red-Green-Refactor；通过所选检查后即可交付，追加验证须有新改动、失败或未解决风险。
- 只读取当前改动所属包的指引和相关主题。架构、组件参数与历史决策按需查阅，不预读所有文档。
- 同一任务复用已准备的 workspace 构建产物和开发服务；使用 Turbo 构建缓存或已有 watch build。同一输出目录不能同时运行多个构建。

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
| `packages/ui`：公共主题、组件、浮层与 Storybook | [CONTEXT.md](packages/ui/CONTEXT.md) 的相关主题 |
| `packages/drive115`：115 API 门面 | [AGENTS.md](packages/drive115/AGENTS.md) |
| `packages/shared`：错误、缓存、日志与 HTTP | [AGENTS.md](packages/shared/AGENTS.md) |
| `packages/utils`：通用工具 | [AGENTS.md](packages/utils/AGENTS.md) |
| `packages/subtitle-source`：字幕来源 | [AGENTS.md](packages/subtitle-source/AGENTS.md) |
| `packages/tsconfig`：共享 TypeScript 配置 | [AGENTS.md](packages/tsconfig/AGENTS.md) |
| `packages/eslint-config`：共享 ESLint 配置 | [AGENTS.md](packages/eslint-config/AGENTS.md) |

- 修改或新增 Story 时读 [组件 Stories 规范](docs/agents/component-stories.md)；验证命令仍由验证平台统一定义。
- 涉及跨包职责、领域术语或架构决策时，从 [CONTEXT-MAP.md](CONTEXT-MAP.md) 查找相关 context 与 ADR；使用规则见 [Domain Docs](docs/agents/domain.md)。
- 处理 issue 时使用 [GitHub Issues](https://github.com/cbingb666/115master/issues)，一个问题一个 issue。格式见 [Issue tracker](docs/agents/issue-tracker.md)，分诊见 [Triage labels](docs/agents/triage-labels.md)；五种 triage label 同时只保留一种。spec 与研究材料可放 `.scratch/<feature>/`，已有本地 issue 文件保留为历史记录。

## Git

- 默认保持线性历史：fast-forward / rebase，不产生 merge commit，除非用户明确要求。
- Pre-commit hook 自动执行 `pnpm type-check && pnpm lint-staged`；lint-staged 仅对暂存文件运行 `eslint --fix`。
