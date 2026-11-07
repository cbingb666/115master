---
name: verify-behavior
description: 验证 115master 逻辑改动、缺陷修复与回归行为。
---

# 行为回归

1. 按根 `AGENTS.md` 确定目标行为和风险，先检查已有覆盖；优先复用用例，缺口才补最小回归。
2. 用例针对公开行为、已确认缺陷或明确风险，尤其外部数据、竞态、取消、状态一致性和破坏性操作。按等价类与关键边界取样，不为覆盖率、私有实现或第三方行为新增测试；mock 仅用于系统边界，跨层重复覆盖须有不同风险依据。
3. 同时承担实现时，先确认目标用例失败，再做最小实现与按需重构。验证已完成修改不回退代码制造红灯；未证明旧版本失败时如实说明。纯视觉、文档和非行为重构不制造行为测试。
4. 复用产物；缺失或过期时运行 `pnpm exec turbo run build --filter='<pkg>^...'`。UI 测试还读取自身 `dist`，改用 `--filter=@115master/ui` 准备自身及依赖。
5. 从根目录运行 `pnpm --filter <pkg> test <test-file>`，路径相对包；CI 脚本用 `node --test <test-file>`。UI / Monkey 的 `test` 仅跑单测，浏览器交互使用 [verify-ui](../verify-ui/SKILL.md)。报告结果和覆盖缺口。
