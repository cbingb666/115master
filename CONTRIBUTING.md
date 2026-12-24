# 贡献指南

感谢你对 115Master 的关注！欢迎提交 Issue 和 Pull Request。完整的仓库目录结构、开发命令与专题文档索引见[开发与贡献指南](docs/development.md)。

## 环境要求

| 要求                     | 版本                                      | 说明                 |
| ------------------------ | ----------------------------------------- | -------------------- |
| Node.js                  | >= 22.19，推荐 24（与 CI 一致）           | 运行时环境           |
| pnpm                     | >= 9.15.9                                 | 包管理器（强制使用） |
| ScriptCat / Tampermonkey | ScriptCat（推荐）或 Tampermonkey >= 5.3.3 | 用户脚本管理器       |
| Browser                  | Chrome 130+ 或 115Browser 35+             | 目标浏览器           |

## 快速开始

播放器使用固定版本的 npm 发布包，安装依赖后即可开发和构建。

```bash
# 安装依赖（必须使用 pnpm）
pnpm install

# 启动开发环境（热重载）
pnpm dev

# 构建
pnpm build
```

无需登录 115 或安装用户脚本的本地开发方式，见[本地调试 MASTER 页面](docs/development/local-mock.md)。其中包含演示数据、场景参数、浏览器冒烟检查和素材生成说明。

使用已有 MCP 会话验证真实账号，见[用 Playwright 测试真实 115Master 文件页](docs/development/playwright-115.md)。

### 开发环境凭据配置

在仓库根目录运行统一凭据配置助手（交互菜单或指定单项；也可在未安装 `node_modules` 时直接运行 `node scripts/dev-setup.ts`）：

```bash
pnpm dev:setup                                  # 交互菜单，查看状态并逐项配置
pnpm dev:setup cookie|stashdb|theporndb|tmdb    # 配置单项（非交互模式从 stdin 读取，不回显密钥）
pnpm dev:setup --status                         # 查看各项状态、来源与作用（加 --json 输出纯 JSON）
pnpm dev:setup --check                          # 验证所有已配置项（格式/过期或连接测试）
```

凭据统一保存在仓库外的用户级文件 `~/.config/115master/credentials.env`（`XDG_CONFIG_HOME` 为绝对路径时优先；可用 `MASTER_115_CREDENTIALS_FILE` 或 `--file PATH` 覆盖），目录权限 `0700`、文件权限 `0600`，按需原子合并写入，不会影响其它键。同名进程环境变量优先于凭据文件。

各配置项及配置后的用途：

| 配置项      | 对应环境变量                          | 配置后的用途                                                                                                                                                       |
| ----------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `cookie`    | `MASTER_115_COOKIE`                   | 为 `pnpm playwright:115-debug*` 持久调试 Profile 自动注入 `.115.com` 登录态（仅保留白名单键 `UID`/`CID`/`SEID`/`KID`，严禁注入 Vite 前端模块）                     |
| `stashdb`   | `STASHDB_ENDPOINT`、`STASHDB_API_KEY` | 用于 `pnpm --silent stashdb` 授权 GraphQL 请求，以及 `pnpm dev` 下偏好设置、长廊/影库与播放器直接使用（见 [StashDB 调试说明](docs/development/stashdb.md)）        |
| `theporndb` | `THEPORNDB_API_KEY`                   | 用于 `pnpm --silent theporndb` 令牌校验与指纹查询，以及 `pnpm dev` 下播放器、长廊/影库与偏好设置直接使用（见 [ThePornDB 调试说明](docs/development/theporndb.md)） |
| `tmdb`      | `TMDB_API_KEY`                        | 用于长廊/影库和播放器的 TMDB 影片信息查询（按片名与年份或电影 ID），以及 `pnpm dev` 下偏好设置中的 TMDB 连接测试与自动启用                                         |

旧版仓库内 `.env.local`、`~/.config/115master/live-cookie.env`、`MASTER_115_COOKIE_FILE` 与 `pnpm playwright:115-debug:cookie` 已移除且不再读取，请直接重新运行 `pnpm dev:setup` 配置。

同一系统账号下的 Agent 或进程仍可能直接读取凭据文件；仓库只保证自身入口经账号级请求闸门（MCP 共享数据目录状态、Monkey 跨标签 GM storage 闸门、Playwright 调试上下文闸门）。真正隔离需独立 OS 用户/权限与网络出口限制，清单和边界见[请求限制闸门与出口边界](docs/development/request-limit-gate.md)。

请勿给密钥加上 `VITE_` 前缀。`pnpm dev` 下，偏好设置、长廊/影库与播放器优先使用用户脚本管理器中已保存的密钥，缺少时自动回退使用 `credentials.env` 或进程环境中的 `STASHDB_API_KEY`、`THEPORNDB_API_KEY` 与 `TMDB_API_KEY`（StashDB 的 Endpoint 须与配置一致）。启用开发密钥后，开发服务仅监听 `127.0.0.1` 并限制 CORS 原点为 `https://115.com` 和 `https://dl.115cdn.net`。

## libmedia 播放内核

播放器使用 [@cbingb666/libmedia](https://www.npmjs.com/package/@cbingb666/libmedia) 的固定版本 `1.3.4`。`pnpm install` 会安装单文件 ESM 内核和配套 WASM，无需准备相邻仓库。

115Master 首次初始化 AvPlayer 时从 jsDelivr 下载内核 JS，并通过 Blob 模块地址在页面中加载。主线程和 Worker 使用同一份内核。解码、重采样和变速 WASM 也按需从同版 npm 包下载。本地演示使用 `pnpm install` 安装的内核和 WASM。

上游 `@libmedia/*` 包提供固定版本的类型和编码器常量。升级 `@cbingb666/libmedia` 时，更新 `packages/player-drivers/package.json` 中的依赖版本，同步更新 `packages/player-drivers/src/vite.ts` 中的产物版本标识和源码提交，以及 `packages/player-drivers/src/libmedia.ts` 中的 `avPlayerIntegrity`（`avplayer.js` 的 SHA-256 摘要，由 `packages/player-drivers/tests/libmedia.test.ts` 校验）。Vite 插件以该依赖的版本作为发布版本。

ISO 原画使用 AvPlayer，默认由内核选择最长的可用标题。支持未加密蓝光/DVD 镜像，不提供标题选择、光盘菜单、BD-J 或解密；音视频支持取决于现有解码器。网络来源须支持 HTTP Range，并正确返回和暴露 `Content-Range`、`Content-Length`、`Accept-Ranges`。完整范围见 [libmedia 的 ISO 光盘镜像说明](https://github.com/cbingb666/libmedia/blob/4360e097c921db02c51a25e8dea3a6f1472e64d8/packages/avplayer/README.md#iso-光盘镜像)。

## 常用命令

```bash
pnpm type-check       # TypeScript 类型检查
pnpm lint             # Oxlint 与 ESLint 检查
pnpm lint:fix         # Oxlint 与 ESLint 自动修复
pnpm check:docs       # 文档视角边界、链接与命令校验
pnpm test             # 运行测试
pnpm test:coverage    # 测试覆盖率报告
pnpm analyze          # 构建分析
```

## 验证

需要分析单测覆盖情况时，可运行 `pnpm test:coverage`，在相应包的 `coverage/` 目录查看报告。

### CI 检查

- **PR Preview**（[`.github/workflows/pr-preview.yml`](.github/workflows/pr-preview.yml)）：改动影响 `@115master/monkey` 或其上游 workspace 依赖时独立极速构建 PR 测试包并上传 Artifact，不等待全仓 CI 与单测；完成后由 **PR Build Comment** 上传 R2 并在 PR 中发布安装链接。
- **Blocking CI**（[`.github/workflows/blocking-ci.yml`](.github/workflows/blocking-ci.yml)）：PR 阻塞门禁。纯文档与发版说明（`README.md`、`CHANGELOG.md`、`docs/**`、`.changeset/**`、`apps/monkey/release-notes/**`、`.github/ISSUE_TEMPLATE/**`、`CONTRIBUTING.md`、`AGENTS.md`、`CLAUDE.md`）走快通，检查变更文档并执行 `pnpm check:docs`；代码改动按受影响范围运行 Lint、`pnpm check:docs`、Type Check、Build 与 `packages/*` 单测，根配置或 CI 变更自动回退全量。`@115master/monkey` 单测在 Draft PR 期仅运行变更相关用例（`--changed`），转 Ready 后以 4 分片并行跑全量；`video-beauty` 回归与 `verify:cdn` 仅在命中相关路径时触发。
- **Postmerge CI**（[`.github/workflows/postmerge-ci.yml`](.github/workflows/postmerge-ci.yml)）：合入 `main` 后执行全量兜底，涵盖全仓 Lint、Type Check、Build（含 `build:cdn` 与 `cdn-vendor.sh --check`）、`packages/*` 与 `apps/monkey` 4 分片全量单测、`video-beauty` 回归、`verify:cdn` 与 UI Storybook 全部浏览器测试，同时保留 `workflow_dispatch` 触发 `Storybook Build`；`Build` 成功后自动触发 **Preview Release** 发布滚动预览版。

## 版本管理

本项目使用 [Changesets](https://github.com/changesets/changesets) 管理版本和 CHANGELOG。

### 工作流

1. 开发完功能或修复后，运行：

   ```bash
   pnpm changeset
   ```

2. 按提示选择受影响的包（对外发布目标为用户脚本 `@115master/monkey` 与 npm 包 `@115master/mcp`，其余为内部 workspace 包）

3. 选择版本类型：
   - `patch` — Bug 修复
   - `minor` — 新功能
   - `major` — 破坏性变更

4. 填写变更描述，会在 `.changeset/` 下生成一个 markdown 文件

5. **将生成的 changeset 文件与代码一起提交**

> **Note**: `pnpm version-packages`（消费 changesets、更新版本号和 CHANGELOG）由发布工作流自动处理，无需手动运行：[Release workflow](.github/workflows/release.yml) 负责用户脚本等非 MCP 包（通过 `--ignore @115master/mcp` 显式跳过 MCP）；`@115master/mcp` 由独立的 [Release MCP workflow](.github/workflows/release-mcp.yml) 消费 changeset、升版并发布至 npm。

## 提交 Pull Request

Fork 仓库并在新分支上完成开发。新增功能或修复问题时，由贡献者按[版本管理](#版本管理)生成并提交变更记录。

创建 PR 时用简体中文写清变更内容、验证情况和影响范围，提交后关注 CI 检查与评审反馈。

### 标题与正文格式

PR 标题使用 Conventional Commits 格式 `type(scope): subject`：`scope` 可选，`type` 使用 `feat`、`fix`、`docs`、`refactor`、`test`、`chore`、`perf`、`build`、`ci`、`style` 或 `revert`；`subject` 非空、简短、使用祈使语气且末尾不加句号。

PR 正文按 [`.github/pull_request_template.md`](.github/pull_request_template.md) 使用以下二级标题并保持顺序，不要用加粗段落代替二级标题：

- `## Why`（必填）：问题与做法，1–3 句话。
- `## What changed`（必填）：改动内容，1–3 条短列表。
- `## Scope`（必填）：覆盖范围与明确不包含的事项。
- `## Tradeoffs`（可选）：真实取舍或被否决的替代方案，没有时删除本节。
- `## Blast Radius`（必填）：影响范围以及安全或风险说明，1–2 句话。
- `## Verification`（必填）：1–3 条非空列表项，写明实际运行的验证路径与结果。

CI 的 [PR Format](.github/workflows/pr-format.yml) 工作流会校验标题和正文，草稿 PR 与机器人 PR 跳过。提交前可在本地运行：

```bash
node .github/scripts/check-pr-format.mjs --event path/to/event.json
node .github/scripts/check-pr-format.mjs --title "chore(pr): 示例标题" --body-file pr-body.md
```

### 下载 PR 测试包

创建或更新 PR 后，若改动影响 `@115master/monkey`（或其上游 workspace 依赖、构建配置），独立工作流 **PR Preview** 会直接复用主干构建缓存，注入 `PR_BUILD_NUMBER`、`PR_BUILD_RUN_NUMBER`、`PR_BUILD_SHA`、`PR_BUILD_BASE_VERSION` 环境变量构建测试包并上传完整测试包 ZIP（保留时长遵循仓库 Actions 默认配置，到期自动删除），无需等待全仓构建或单测结束。

**PR Preview** 结束后，独立工作流 **PR Build Comment** 会提取测试包中的 `115master.user.js` 并托管到对象存储，在 PR 的 **Conversation** 中维护一条 **PR 测试脚本** 评论，提供安装链接、完整测试包 ZIP、提交信息与构建日志入口；后续构建更新同一条评论，不重复发帖。

1. 在 PR 的 **PR 测试脚本** 评论中点击 **安装 115master.user.js**，脚本管理器会直接打开安装或更新确认页。
2. 需要 `115master.meta.js` 时，可点击评论或 **PR Preview** 任务摘要中的 **下载完整测试包（ZIP）** 链接，或下载名为 `115master-pr-<PR编号>-<构建SHA>` 的产物，解压获取 `115master.user.js` 和 `115master.meta.js`。

构建 SHA 对应工作流检出的 PR 合并提交。更新 PR 后，请选择最新运行的产物。测试包在构建成功后即可下载，使用前请检查 **Blocking CI** 结果。

仅修改纯文档、发版说明或未影响 `@115master/monkey` 的独立包（如 `packages/mcp`）时，**PR Preview** 会跳过构建，不生成测试包。测试包沿用正式版的 `@name`、`@namespace` 和更新地址，但采用 `X.Y.Z-pr.<PR编号>.<运行号>` 版本号、带 `[PR #<PR编号> · <sha7>]` 前缀的 `@description` 和琥珀色带 `PR` 徽章的脚本图标。
