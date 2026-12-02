# AGENTS.md

## 文档边界

| 文档 | 读者 | 收录内容 |
| --- | --- | --- |
| 根 [README.md](README.md) | 普通用户 | 功能简介、安装前提与步骤、首次使用、兼容性、关键限制和求助入口 |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 贡献者 | 开发环境配置和贡献流程 |
| `docs/development/` | 项目开发者 | 本地调试、测试方法、模拟数据和素材生成 |
| `docs/integrations/` | 其他插件和应用的开发者 | 集成接口和参数 |

根 README 的功能列表每项用一句用户能理解的话概括。功能需要调用第三方应用时，写明所需应用、安装前提和适用平台。

每项完整说明只在对应文档中维护。其他入口提供摘要和链接。

### 发布日志

115Master 用户脚本按版本维护两套发布日志。

- **维护日志**由 Changesets 汇总到 [apps/monkey/CHANGELOG.md](apps/monkey/CHANGELOG.md)，记录受影响的包、技术变更、兼容性和 PR 链接。
- **用户日志**按 [GitHub Release 正文模板](docs/development/release-notes-template.md)编写。使用普通用户能理解的中文，说明主要变化、问题修复和升级操作。

稿件路径和工作流接入方案见[双发布日志设计](docs/development/release-notes.md)。

## 环境与命令

Node >= 22.19 且 < 25（`.node-version` 已锁定为 24，与 CI 一致）；pnpm 9.x。

```bash
pnpm install                       # 安装 workspace 依赖
bash scripts/bootstrap-worktree.sh # 新 worktree 静默安装并预构建上游包 dist
pnpm dev                           # 启动应用与 workspace watch build
pnpm exec turbo run build --filter=@115master/ui  # 按包构建，复用缓存
pnpm storybook:ui                   # UI Foundation，6006
pnpm lint:changed                  # 仅检查当前变更文件（含 ESLint 缓存）
pnpm clean:artifacts               # 按需清理 .audit/、output/playwright/、.playwright-cli/ 与根 dist/
```

其他命令见 [package.json](package.json)，包括全包 build / type-check / lint、Storybook 与测试入口、缓存清理。`pnpm changeset` 仅由用户执行。

- 代码检索统一使用 `rg` / `rg --files`（`.rgignore` 仅屏蔽已跟踪的 `backup/115/` 与 `pnpm-lock.yaml`，构建与临时产物由 `.gitignore` 过滤），避免裸 `find` / `grep -r` 扫进 `node_modules` 或 `.audit/`；需要排查锁文件、115 官方备份或构建产物时，显式传入路径（如 `rg <pattern> pnpm-lock.yaml`）或加 `-u`。
- 迭代验证优先跑受影响的单测文件或 `pnpm lint:changed`，收口前再跑全量检查。

## 包边界与文档入口

依赖方向：`monkey → player-ui, player-features, player-session, ui, drive115, subtitle-source, shared, utils`。播放器由 `player-ui → player-features, player-drivers, player-session` 组装，功能和内核适配各自依赖 `player-session`。115 片源、历史、偏好存储和用户脚本能力由 Monkey 接入。构建通过 `player-drivers/vite` 读取内核版本。UI Foundation 不持有应用业务逻辑。

| 改动区域 | 指引或按需查阅的上下文 |
| --- | --- |
| `apps/monkey`：Vue 用户脚本、网盘 SPA、播放器 | [AGENTS.md](apps/monkey/AGENTS.md) |
| `packages/player-*`：XPlayer 界面、功能、内核适配与会话 | 各包 `src/index.ts` 和 [播放页接入](apps/monkey/src/pages/video/VideoPage.tsx) |
| `packages/ui`：公共主题、组件、浮层与 Storybook | [公开导出](packages/ui/src/index.ts)、相关组件源码与 Stories |
| `packages/drive115`：115 API 门面 | [AGENTS.md](packages/drive115/AGENTS.md) |
| `packages/shared`：错误、缓存、日志与 HTTP | [AGENTS.md](packages/shared/AGENTS.md) |
| `packages/utils`：通用工具 | [AGENTS.md](packages/utils/AGENTS.md) |
| `packages/subtitle-source`：字幕来源 | [AGENTS.md](packages/subtitle-source/AGENTS.md) |
| `packages/tsconfig`：共享 TypeScript 配置 | [AGENTS.md](packages/tsconfig/AGENTS.md) |
| `packages/eslint-config`：共享 ESLint 配置 | [AGENTS.md](packages/eslint-config/AGENTS.md) |

- 涉及主题、颜色、尺寸、材质、动效或层叠时，按 [Design Token 规范](docs/agents/design-tokens.md)选择和扩展现有样式。
- 处理 issue 时使用 [GitHub Issues](https://github.com/cbingb666/115master/issues)，一个问题一个 issue；新建前检索已有记录，避免重复。缺陷记录包含复现步骤、实际与预期行为、相关证据和验收条件。

## 自动约束

| 规则 | 执行机制 | 历史回归证明 |
| --- | --- | --- |
| 模块使用显式导出或命名空间导出 | 共享 ESLint `no-restricted-syntax` | `node .github/scripts/check-export-boundaries.mjs`；覆盖 `874d8f56`、`60ff3a32` 修正或引入的星号导出 |
| 生产源码中的纯类型使用 `export type` 导出 | 共享 ESLint `ts/consistent-type-exports`，通过项目类型解析识别类型 | 同一导出约束命令；覆盖 `0f4c2970d`、`f357dbbf7` 引入、`fb7bc9d8` 修复的错误 |
| 单元测试禁止真实长等待与放大超时（> 5000ms），`packages/mcp` 测试统一注入虚拟时钟 | 共享 ESLint `no-restricted-imports` 与 `no-restricted-syntax`（`115master/test-timing-guards`、`115master/mcp-test-virtual-clock`），配套 [clock.ts](packages/mcp/src/testing/clock.ts) | `node .github/scripts/check-test-timing-boundaries.mjs`；覆盖 `packages/mcp` 单测被动触发真实节流等待并用大 timeout 兜底的历史问题 |

导出与测试时序约束回归均由 CI Lint 执行，本地使用表中的对应命令。

## Git

- 默认保持线性历史：fast-forward / rebase，不产生 merge commit，除非用户明确要求。
- Pre-commit 只运行 `pnpm lint-staged`，从根目录对暂存文件执行 `eslint --fix`；保留既有钩子和 CI，不将其扩展为每次交付前的本地验证要求。

## 隐私与脱敏

- 代码、注释和文档不得包含真实用户的隐私数据，包括个人信息、Cookie、访问令牌和密码。测试与示例使用虚构或脱敏数据。
- 项目目录外的文件和 Git 忽略的文件均可保留原始数据。
- 在当前会话中向用户汇报的内容可保留原始数据。
