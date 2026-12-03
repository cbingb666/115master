# 115Master 双发布日志设计

115Master 用户脚本的每个版本有一份供维护者追溯变更的 `CHANGELOG`，以及一份供用户查看的 GitHub Release 正文。以下是现行流程。

| 日志 | 谁维护 | 写什么 | 在哪里看 |
| --- | --- | --- | --- |
| 维护日志 | 贡献者随改动提交 `.changeset/` 条目，Changesets 在升版时汇总 | 受影响的包、变更原因、兼容性、PR 和提交链接 | [`apps/monkey/CHANGELOG.md`](../../apps/monkey/CHANGELOG.md) |
| 用户日志 | 发布维护者按版本整理一份中文 Markdown | 用户能做什么、旧问题怎样修了、升级时要做什么 | GitHub Release 正文，Telegram 通知复用同一份正文 |

Changeset 记录每项变更，用户日志合并同一功能的多项改动。维护日志与其他仓库文件使用相同的访问权限。

## 每版准备

1. 确认本次发布范围和目标版本，核对待发布的 `@115master/monkey` changesets。
2. 复制[用户发布日志模板](release-notes-template.md)到 `apps/monkey/release-notes/v<版本>.md`。例如，`v2.0.0` 的稿件名为 `v2.0.0.md`。
3. 对照上一个正式版和本次候选，填写主要变化、问题修复和升级步骤。保留有内容的章节，替换全部占位文字。用界面中的名称描述入口和操作。例如写「点击『恢复上次播放位置』即可继续观看」，让用户知道去哪里操作。
4. 把用户稿件随本次发布代码一起合入 `main`。维护者在发布前核对稿件文件名、附件名称和需要提示用户的权限或兼容性变化。

## Release 工作流说明

维护者仍从 GitHub Actions 手动触发 [Release](../../.github/workflows/release.yml)。`pnpm version-packages` 消费 changesets 并更新版本和维护日志。

在获取新版本号之后、推送版本提交之前，[extract-release-notes.mjs](../../.github/scripts/extract-release-notes.mjs) 会先确认本次 Changesets 已更新 `@115master/monkey` 版本，再读取同名用户稿件。用户脚本版本未变化时，报错提示补充 `@115master/monkey` 的 changeset。只有稿件存在、正文非空且已填完模板占位文字才继续。稿件检查失败时，工作流会在推送版本提交前退出，并在 Actions 日志里给出期望的文件路径。

检查通过后，稿件内容写入 `notes` 输出，供 GitHub Release 和 Telegram 通知使用。构建、打标签和上传附件沿用现有步骤。这样每份日志都有一个来源，用户稿件可以在发布前按整版审阅。
