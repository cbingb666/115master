# 验证平台

面向 AI agent 的操作手册：验证链路、命令速查、并行规约、扩展指南与已知限制。

## 链路概览

```mermaid
flowchart TD
  GATE["pnpm verify 总闸门"]
  TC["pnpm type-check<br/>vue-tsc / tsc --noEmit（turbo 全包）"]
  T1["pnpm test<br/>单元 + Storybook 浏览器测试（vitest，turbo 全包）"]
  SB["pnpm build-storybook<br/>两套静态 Storybook + 显式测试索引校验"]

  GATE --> TC
  GATE --> T1
  GATE --> SB
```

平台架构与并行工作流的详细图解见 [verification-architecture.md](./verification-architecture.md)。

## Red-Green-Refactor

新增或改变可通过公共接口观察的行为，或修复可通过公共接口复现的缺陷时，必须使用 Red-Green-Refactor：先与用户确认要保护的测试接缝，再以一个纵向切片为单位写出能表达目标行为的失败测试（Red），完成使其通过的最小实现（Green），所有切片通过后再重构（Refactor）。测试必须通过公共接口验证行为，mock 仅用于系统边界。

### ① 单元 + Storybook 浏览器测试（`pnpm test`）

- monkey：`test` = `test:inertness` + `vitest run`。vitest projects：`unit`（node 环境，匹配 `**/__tests__/**/*.test.ts`）、`storybook-dark`、`storybook-light`（chromium headless 真实浏览器，见 `apps/monkey/vitest.config.ts`）。
- ui：`unit` + storybook projects（light / dark / reduced-motion / mobile）。
- a11y：storybook addon-a11y 已接入。monkey 侧 `a11y.test: 'todo'`（存量违规，见「已知限制」），ui 侧 `'error'`。
- inertness：两套 `.storybook/inertness.json` 登记的 story 会被 Playwright 实际访问（含 reload / 路由切换），断言无 pageerror、无可交互元素发出输入事件、声明的 outcomes 匹配。

### ② Storybook 静态构建（`pnpm build-storybook`）

- 构建 `packages/ui/storybook-static` 与 `apps/monkey/storybook-static`，验证两套 Storybook 能作为静态站点交付。
- 构建后通过 `scripts/storybook-explicit-tests.mjs index` 校验父 Story、附着的 `.test()` 子项、模块归属、tags、docs 与 component metadata。
- `storybook-static/` 是共享构建产物且已 gitignore；构建不可并行写入同一输出目录。

## 命令速查

| 命令 | 作用 | 备注 |
| ---- | ---- | ---- |
| `pnpm test` | 单测 + Storybook 浏览器测试（全包） | 按包分工：`pnpm --filter @115master/ui test` |
| `pnpm build-storybook` | 构建两套静态 Storybook 并校验索引 | 共享输出目录，不可并行构建 |
| `pnpm verify` | 总闸门 | `type-check && test && build-storybook` |

## 并行 agent 规约

多个 agent 同时在本仓库工作时，按以下规约避免互相干扰。

### 串行准备（任一 agent 先做一次）

测试依赖的 workspace 包先完成构建。根 `pnpm test` 通过 Turbo 的 `dependsOn: ["^build"]` 准备依赖；UI 包还会先构建自身。

直接按包运行测试前，先准备测试需要的 workspace 构建产物。构建产物共享，不可并行写入同一输出目录。

### 并行执行

| 支柱 | 并行方式 |
| ---- | ---- |
| 单测 / Storybook | 按包分工：`pnpm --filter <pkg> test` |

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
