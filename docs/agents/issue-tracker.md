# Issue tracker: GitHub Issues

[cbingb666/115master 的 GitHub Issues](https://github.com/cbingb666/115master/issues) 是问题、任务及其处理状态的主记录。

## Conventions

- 一个问题一个 GitHub issue；独立缺陷或任务分别建单，通过 `#编号` 或完整 URL 关联。
- 新建前检索已有 open / closed issues，避免重复；相关问题已有记录时，补充证据或评论。
- 标题说明触发条件与用户可见影响；需要优先级时使用 `[P1]` / `[P2]` 等标题前缀，并在正文解释，不强制新增优先级 labels。
- 缺陷正文包含影响、复现步骤、实际行为、预期行为、代码或测试证据、验收条件。区分已验证结果与尚未验证的推测；源码链接优先指向审查时的 commit。
- Triage 使用 GitHub labels（见 [triage-labels.md](./triage-labels.md)）；负责人使用 assignee，生命周期使用 open / closed，后续讨论使用 issue comments。
- spec（即 PRD）和研究材料可继续放在 `.scratch/<feature-slug>/`，如 `spec.md`。Issue 中保留足以执行的上下文；本地路径仅作辅助，不应成为协作者唯一可用的规约。
- 已有 `.scratch/<feature-slug>/issues/*.md`、`map.md` 等文件保留为历史记录，不批量迁移或删除。明确继续处理某个历史 issue 时，先检查是否已有对应的 GitHub issue；需要迁移时，保留原记录并补上 GitHub 链接。迁移后以 GitHub 状态为准。

## When a skill says "publish to the issue tracker"

在 `cbingb666/115master` 创建 GitHub issue，不再新建本地 issue 主记录。发布前可在临时文件中准备 Markdown 正文；发布完成后返回 issue URL。

使用可用的 GitHub 工具或 `gh`。CLI 显式指定仓库，多行正文通过 `--body-file` 传入：

```bash
gh issue list --repo cbingb666/115master --state all --search "关键词"
gh issue create --repo cbingb666/115master \
  --title "[P1] 触发条件导致的用户影响" \
  --body-file /tmp/115master-issue.md \
  --label needs-triage
```

根据已完成的评估选择 triage label；未经评估的新 issue 默认使用 `needs-triage`。

## When a skill says "fetch the relevant ticket"

通过 GitHub issue URL 或 `#编号` 读取正文、labels、assignees、open / closed 状态及评论。裸编号默认属于 `cbingb666/115master`；跨仓库引用使用完整 URL。

```bash
gh issue view 123 --repo cbingb666/115master --comments
```

用户引用旧的本地路径时先读历史文件；存在 GitHub 链接则继续读取对应 issue，不用旧 `Status:` 覆盖 GitHub 状态。

## Wayfinding operations

供 `/wayfinder` 使用。**map** 与每个 **child ticket** 都使用 GitHub issue，不额外引入 `claimed` / `resolved` labels。

- **Map**：创建协调 issue，正文保留 `Notes` / `Decisions-so-far` / `Fog`，并列出 child issue 链接。
- **Child ticket**：一个问题一个 issue；正文使用 `Map: #123` 回链 map，使用 `Type: research` / `prototype` / `grilling` / `task` 记录类型。
- **Blocking**：在 child 正文中写明 `Blocked by: #123, #456` 及依赖条件。依赖完成且条件满足后才解阻塞；依赖以 `not planned` 关闭时需重新评估，不能直接视为满足。
- **Frontier**：从 map 关联的 children 中选择 open、未阻塞、未被领取且适合当前执行者的 issue，按 issue 编号最小的优先。Agent 仅自动领取 `ready-for-agent`；`needs-triage` / `needs-info` / `ready-for-human` 不进入 agent 执行队列。
- **Claim**：开始前重新读取状态，确认没有其他执行者；设置 assignee 并评论记录执行者及工作范围。多个 agent 共用同一 GitHub 身份时，评论中注明各自任务标识，避免重复领取。
- **Resolve**：以评论记录 `Answer`、实现或研究结果及验证证据；完成后以 `completed` 关闭 child，并把结论摘要与链接补充到 map 的 `Decisions-so-far`。未完成或仅产生中间结果时保持 open。
