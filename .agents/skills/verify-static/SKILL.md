---
name: verify-static
description: 对 115master 改动执行定向 lint、类型或文档检查。
---

# 静态检查

1. 按根 `AGENTS.md` 确定范围和检查项。
2. 文件 lint：包内用 `pnpm --filter <pkg> exec eslint <file...>`，根文件用 `pnpm exec eslint <file...>`；未要求修复时不加 `--fix`。无 lint 脚本的包也用文件级检查，不能因缺少脚本而视为通过。`AGENTS.md` 和 `docs/**` 被 ESLint 排除，人工检查格式与链接。
3. 类型检查：复用就绪产物，已有 watcher 时等待其构建完成；产物缺失或构建输入变化时按 [verify-build](../verify-build/SKILL.md) 准备，再运行 `pnpm --filter <pkg> type-check`。缺少任务时说明不适用或未执行，不将跳过算作通过。
4. 记录命令、结果及缺口。包级命令中的路径相对该包；根目录暂存 lint 不覆盖 Monkey 的包级扩展规则，自动修复后旧结果失效。
