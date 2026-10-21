# Triage Labels

triage 等技能用五个标准 triage 角色说话。本文件把这些角色映射到本仓库实际使用的 GitHub labels。

本仓库使用 [GitHub Issues](https://github.com/cbingb666/115master/issues)（见 [issue-tracker.md](./issue-tracker.md)）。每个 issue 同时只保留下面一种 triage label；其他用途的已有 labels 可并存。

| mattpocock/skills 中的角色 | GitHub label      | 含义                         |
| -------------------------- | ----------------- | ---------------------------- |
| `needs-triage`             | `needs-triage`    | 维护者需要评估此 issue       |
| `needs-info`               | `needs-info`      | 等待提交者补充更多信息       |
| `ready-for-agent`          | `ready-for-agent` | 已完整规约，可交给 AFK agent |
| `ready-for-human`          | `ready-for-human` | 需要人工实现                 |
| `wontfix`                  | `wontfix`         | 不会处理                     |

当某 skill 提到一个角色（如 "apply the AFK-ready triage label"），添加上表同名 GitHub label，并移除该 issue 原有的其他 triage labels；不要再写本地 `Status:` 行。保留 `bug` 等无关 labels。

## Lifecycle

- 新 issue 未经评估时使用 `needs-triage`。
- 缺少复现条件、影响范围或其他必要信息时使用 `needs-info`，评论说明需要补充什么。
- 只有问题、工作范围和验收条件已足够清晰，且无待确认的关键决策时，才使用 `ready-for-agent`。
- 需要人工判断或执行时使用 `ready-for-human`，在正文或评论解释原因。
- 决定不处理时使用 `wontfix`，评论记录原因，并以 `not planned` 关闭 issue。
- 领取通过 assignee 和评论记录，完成通过验证结果和 `completed` 关闭状态记录；不新增 `claimed` / `resolved` labels，也不把 `wontfix` 用于已修复的问题。

切换角色时先读取当前 labels。例如由 `needs-triage` 切换为 `ready-for-agent`：

```bash
gh issue edit 123 --repo cbingb666/115master \
  --remove-label needs-triage \
  --add-label ready-for-agent
```

这些标签必须存在于目标仓库；缺失时先创建同名标签。更改角色映射时，同步更新本表与仓库 labels。
