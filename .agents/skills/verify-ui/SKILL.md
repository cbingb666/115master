---
name: verify-ui
description: 验证 115master 页面、组件或 Story 的视觉、交互和浏览器矩阵。
---

# UI 验证

1. 按根 `AGENTS.md` 选择目标、环境和检查方式。
2. 复用同一 worktree 的服务和产物。UI 自身与依赖准备：`pnpm exec turbo run build --filter=@115master/ui`；Monkey 依赖准备：`pnpm exec turbo run build --filter='@115master/monkey^...'`。仅在产物缺失或输入变化时构建，不与 watcher 同写。Chromium 缺失时运行 `pnpm --filter <pkg> exec playwright install chromium`，缺系统依赖时追加 `--with-deps`。
3. 视觉用真实浏览器目检，交互变化运行相关 Story 测试并检查 a11y 结果；UI 的 a11y 为 `error`，Monkey 为 `todo`，后者不代表无违规。Story ID 或显式 `.test()` 变化时检查父子附着；改写场景与断言前读 [Story 规范](../../../docs/agents/component-stories.md)。
4. 定向命令：`VITEST_STORYBOOK=false pnpm --filter <pkg> exec vitest run --project=<project> <story-file>`。路径相对包；Monkey 追加 `--browser.fileParallelism=false`，多个 project 分次串行，不用多进程绕过。
5. UI 环境为 `storybook-light`、`storybook-dark`、`storybook-reduced-motion`、`storybook-mobile`；Monkey 为 `storybook-dark`、`storybook-light`。UI 全量用 `VITEST_STORYBOOK=false pnpm --filter @115master/ui test:stories`；Monkey 全量按上述单 project 命令串行且省略文件过滤。核对请求的环境均有执行结果；UI 环境变量为 `true` 时仅注册 light，退出成功不等于全量通过。
6. 页面与源码不符时先核对 worktree、返回模块及产物，再按证据重启；不默认重装依赖或清缓存。报告实际观察与结果，打包问题另用 [verify-build](../verify-build/SKILL.md)。
