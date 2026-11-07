---
name: verify-full
description: 执行用户明确请求的 115master 跨层完整验证；仅 Story 全量矩阵使用 verify-ui。
---

# 完整验证

1. 按根 `AGENTS.md` 确认范围并预告命令，不触发远程 CI 或发布。
2. 核对范围内各包脚本，依次执行静态检查、单测、全部 Story 环境、生产构建及 Storybook 构建。全仓用 `pnpm lint`、`pnpm type-check`、`pnpm test`、`pnpm build`、`pnpm build-storybook`；限定包时用对应 Turbo 任务及 `--filter=<pkg>`，仅准备必要上游产物，不自动扩至下游。
3. 静态检查按 [verify-static](../verify-static/SKILL.md) 补齐无脚本包。全仓另运行 `pnpm exec eslint .github README.md package.json turbo.json packages/eslint-config` 和 `node --test .github/scripts/*.test.mjs`。
4. 按 [verify-ui](../verify-ui/SKILL.md) 逐包执行范围内的全部 Story 环境。默认不以 `pnpm verify` 代替上述流程；用户指定该命令时说明它缺少 lint、生产构建且不保证 Monkey 跨主题串行。
5. 行为覆盖缺口按 [verify-behavior](../verify-behavior/SKILL.md) 处理，产物准备、构建互斥与 Turbo 缓存处理按 [verify-build](../verify-build/SKILL.md) 执行。汇总各项结果及原因，不把缺失脚本或零执行算作通过。
