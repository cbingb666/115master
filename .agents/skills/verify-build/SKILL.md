---
name: verify-build
description: 验证 115master 的生产构建、Storybook 打包及导出解析。
---

# 构建验证

1. 按根 `AGENTS.md` 选择包和构建目标，核对对应脚本；无任务时说明不适用或未执行。
2. 从根目录运行 `pnpm exec turbo run build --filter=<pkg>`；Storybook 打包用 `pnpm exec turbo run build-storybook --filter=<pkg>`。Turbo 准备上游产物，UI Storybook 还依赖自身构建；直接包级命令不自动准备这些产物。
3. 复用 Turbo 缓存；用户要求重新构建时加 `--force`。不与已有 watcher 写同一输出目录；不同包独立输出可并行。
4. 报告命令、结果与产物；构建通过不代表行为通过，不自动追加测试矩阵。
