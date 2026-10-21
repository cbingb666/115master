# 验证平台

面向 AI agent 的操作手册：验证链路、命令速查、并行规约、扩展指南与已知限制。

## 链路概览

```mermaid
flowchart TD
  GATE["pnpm verify 总闸门"]
  TC["pnpm type-check<br/>vue-tsc / tsc --noEmit（turbo 全包）"]
  T1["pnpm test<br/>单元测试（vitest，turbo 全包）"]
  STORIES["pnpm test:stories<br/>完整 Storybook 浏览器矩阵"]
  INERT["pnpm test:inertness<br/>父 Canvas 无交互副作用检查"]
  SB["pnpm build-storybook<br/>两套静态 Storybook + 显式测试索引校验"]

  GATE --> TC
  GATE --> T1
  GATE --> STORIES
  GATE --> INERT
  GATE --> SB
```

平台架构与并行工作流的详细图解见 [verification-architecture.md](./verification-architecture.md)。

## Red-Green-Refactor

新增或改变可通过公共接口观察的行为，或修复可通过公共接口复现的缺陷时，必须使用 Red-Green-Refactor：先与用户确认要保护的测试接缝，再以一个纵向切片为单位写出能表达目标行为的失败测试（Red），完成使其通过的最小实现（Green），所有切片通过后再重构（Refactor）。测试必须通过公共接口验证行为，mock 仅用于系统边界。

### ① 单元测试（`pnpm test`）

- 日常迭代默认运行单测；UI / monkey 的包级 `test` 使用 `vitest run --project=unit`，其他包沿用各自的单测配置。
- UI / monkey 的 `test:watch` 也仅运行 unit project；monkey 的 `test:ui` / `test:coverage` 同样限定为单测。
- 定向运行：`pnpm --filter @115master/monkey test src/app/__tests__/captcha.test.ts`。过滤参数追加到包级脚本；根命令由 Turbo 调度，不接收 Vitest 文件过滤参数。
- 默认测试不会运行 Storybook 浏览器矩阵或父 Canvas 检查。

### ② Storybook 浏览器测试（`pnpm test:stories`）

- monkey：`storybook-dark`、`storybook-light`。
- monkey 的浏览器文件串行运行，避免原生指针与滚轮用例在多页面并发下偶发超时；仍执行两个主题的完整矩阵，不放宽断言或测试超时。
- ui：`storybook-light`、`storybook-dark`、`storybook-reduced-motion`、`storybook-mobile`。
- 两个包均使用 `vitest run --project="storybook-*"`，不会重复运行 unit project。
- 日常 CI 使用独立的 `test:stories:ci`：ui 仅运行 `storybook-light`，monkey 仅运行 `storybook-dark`，并保留 monkey 的浏览器文件串行限制。完整命令与矩阵不变。
- a11y：monkey 侧 `a11y.test: 'todo'`（存量违规，见「已知限制」），ui 侧 `'error'`。
- 定向运行可在包级 `test:stories` 后追加 Story 文件；单个主题用 `pnpm --filter <pkg> exec vitest run --project=storybook-dark <story>`。

### ③ 父 Canvas 检查（`pnpm test:inertness`）

- 两套 `.storybook/inertness.json` 登记的 story 会被 Playwright 实际访问（含 reload / 路由切换），断言无 pageerror、无可交互元素发出输入事件、声明的 outcomes 匹配。
- 浏览器因布局变化产生的原生指针边界通知不单独判为输入；真实移动、点击、键盘和脚本合成事件仍会报错。`node --test scripts/storybook-input-observer.test.mjs` 验证这一区分，CI 在 Canvas 检查前运行。
- 每个场景的三次访问都保留至少三秒观察窗口，按四个场景一批执行，并输出批次进度。
- 检查单独运行，不阻塞日常单测；仅手动完整 CI 与本地完整 `verify` 执行，日常 push / PR 不执行。

### ④ Storybook 静态构建（`pnpm build-storybook`）

- 构建 `packages/ui/storybook-static` 与 `apps/monkey/storybook-static`，验证两套 Storybook 能作为静态站点交付。
- 构建后通过 `scripts/storybook-explicit-tests.mjs index` 校验父 Story、附着的 `.test()` 子项、模块归属、tags、docs 与 component metadata。
- `storybook-static/` 是共享构建产物且已 gitignore；构建不可并行写入同一输出目录。

## 命令速查

| 命令 | 作用 | 备注 |
| ---- | ---- | ---- |
| `pnpm test` | 单元测试（全包） | 日常默认；按包过滤 `pnpm --filter @115master/ui test` |
| `pnpm test:watch` | 单元测试监听模式 | Turbo 常驻任务，不缓存 |
| `pnpm test:stories` | 完整 Storybook 浏览器矩阵 | 按包过滤 `pnpm --filter @115master/ui test:stories` |
| `pnpm test:stories:ci` | UI light / Monkey dark 浏览器测试 | 独立 Turbo 缓存；CI 按包拆成两个 job |
| `pnpm test:inertness` | 两套 Storybook 父 Canvas 检查 | 包含真实浏览器与固定观察窗口 |
| `pnpm build-storybook` | 构建两套静态 Storybook 并校验索引 | 共享输出目录，不可并行构建 |
| `pnpm verify` | 总闸门 | `type-check && test && test:stories && test:inertness && build-storybook` |

## CI 分层

`.github/workflows/ci.yml` 提供两种验证范围：

| 触发方式 | 验证范围 |
| -------- | -------- |
| push main / pull_request | Lint、类型检查、单测、生产构建；UI light 与 Monkey dark 分别在独立 job 运行 |
| workflow_dispatch | 上述基础检查、UI 四种环境与 Monkey 两种主题的完整矩阵、父 Canvas 检查、两套静态 Storybook 构建及索引校验 |

完整 CI 的入口是 GitHub Actions → CI → Run workflow；可选择待验证分支。它不会自动发布，也不会被同一分支的日常 CI 取消。发布前或调整主题、响应式布局、动画、Story 展示行为后，应手动执行完整 CI。

仅修改 `README.md`、`CHANGELOG.md`（含各级子目录）或 `docs/` 下 Markdown 文档时，日常 CI 只执行变更检测和 Lint。源码、MDX、依赖、配置、脚本与工作流变化仍执行全部日常检查；无法确定比较基线时也执行全部检查。手动完整 CI 不受文档过滤影响。

`Storybook Tests` 汇总两个包的结果，保留原有检查名称；任一包失败或变更检测失败时，汇总检查失败。日常 CI 跳过 `Storybook Inertness`，手动 CI 才实际运行。

精简浏览器测试、完整浏览器测试、单测和父 Canvas 检查使用独立的 Turbo 任务缓存。setup action 使用 `actions/cache` 保存 `.turbo`，按系统、架构、Node 版本、workflow、job、矩阵包和事件类型隔离，按提交保存并恢复同一命名空间的历史缓存；同一次冷启动的并行 job 不共享尚未保存的结果。

共享 ESLint / TypeScript 配置纳入全局缓存输入；`CI` / `NODE_ENV`、构建的 `VITE_*` / `ANALYZE`、浏览器测试的 `VITEST_STORYBOOK` 参与相应任务哈希。父 Canvas 与静态 Storybook 构建的缓存还包含根 `scripts/storybook-*.mjs`。依赖安装使用冻结锁文件。

日常 CI 不再拦截其他主题、窄屏、减弱动画专属问题和父 Canvas 自动交互问题；这些保障保留在手动完整 CI 与本地 `pnpm verify` 中。

## 并行 agent 规约

多个 agent 同时在本仓库工作时，按以下规约避免互相干扰。

### 串行准备（任一 agent 先做一次）

测试依赖的 workspace 包先完成构建。根 `pnpm test` 通过 Turbo 的 `dependsOn: ["^build"]` 准备依赖；UI 包还会先构建自身。

直接按包运行测试前，先准备测试需要的 workspace 构建产物。构建产物共享，不可并行写入同一输出目录。

### 并行执行

| 支柱 | 并行方式 |
| ---- | ---- |
| 单测 | 按包分工：`pnpm --filter <pkg> test` |
| Storybook 浏览器测试 / 父 Canvas 检查 | 按包分工：`pnpm --filter <pkg> test:stories` / `test:inertness` |

### 独占操作（不可并行）

- `pnpm add` / `pnpm install` —— 锁文件。
- userscript / Storybook 构建 —— 共享输出目录。

输出目录（`coverage/`、`storybook-static/`、`__diffs__/`）已 gitignore，不会污染提交。

## 扩展指南

### 新增 story

- 编写与评审规则见 [组件 Stories 规范](./component-stories.md)。
- Storybook 浏览器测试按各包 `.storybook/main.ts` 动态发现 story；新增后无需维护集中式用例清单。
- `pnpm build-storybook` 会验证静态索引中的父 Story 与显式 `.test()` 子项仍保持正确关联。
- 纯展示（无交互）的 story 可登记进所属 Storybook 的 `.storybook/inertness.json`，获得 inertness 检查保证。

## 已知限制与后续路线

- monkey 13 个 story 存在 a11y 违规（select-name / button-name / label / image-alt / color-contrast），`a11y.test` 暂为 `'todo'`；修复后切回 `'error'`（ui 侧已是）。

后续路线：

修复 monkey 侧 13 个 a11y 违规，`a11y.test` 切回 `'error'`。
