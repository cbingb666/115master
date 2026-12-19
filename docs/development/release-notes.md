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

## 发布

维护者手动触发 [Release](../../.github/workflows/release.yml)。推送前若[稿件检查](../../.github/scripts/extract-release-notes.mjs)失败，按 Actions 日志核对版本、changeset 与稿件，再重新发布。

### 检查正式版的 CDN 依赖

1. 运行 `pnpm build` 构建工作区和 PR 测试包。测试包内置 MP4、ASS 和 Zod，可在发布前安装。
2. 运行 `pnpm --filter @115master/monkey build:cdn`。正式版脚本、更新元数据和 `115master.vendor.js` 位于 `apps/monkey/dist/cdn/`。
3. 运行 `bash .github/scripts/cdn-vendor.sh --check`，在本地核对两份脚本头中的 CDN 地址和 SHA-256。

正式版通过一条 `@require` 加载带仓库补丁的 MP4、ASS 和完整的 Zod 模块。两种构建都只在需要检测字幕编码时从 CDN 加载 `chardet`。

Release 工作流用独立标签 `cdn-v<版本>` 发布依赖文件。工作流从 jsDelivr 下载文件，与本地产物逐字节比对，通过后才推送版本提交和正式标签。若 CDN 暂时不可用，可重跑工作流。已发布的依赖文件只能复用，内容变化时须升版。
