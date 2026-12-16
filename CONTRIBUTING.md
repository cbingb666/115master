# 贡献指南

感谢你对 115Master 的关注！欢迎提交 Issue 和 Pull Request。

## 环境要求

| 要求         | 版本                            | 说明                 |
| ------------ | ------------------------------- | -------------------- |
| Node.js      | >= 22.19，推荐 24（与 CI 一致） | 运行时环境           |
| pnpm         | >= 9.15.9                       | 包管理器（强制使用） |
| Tampermonkey | >= 5.3.3                        | 用户脚本管理器       |
| Browser      | Chrome 130+ 或 115Browser 35+   | 目标浏览器           |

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

### 影片外部源调试

在仓库根目录运行以下命令，按需填写 `.env.local` 中的变量。已有该文件时，参照 [`.env.example`](.env.example) 补齐缺少的字段。旧版用户目录下的配置需手动迁移。

```bash
(umask 077 && cp -n .env.example .env.local)
```

- [StashDB](docs/development/stashdb.md) 通过 `pnpm --silent stashdb` 执行授权的 GraphQL 查询和写入。
- [ThePornDB](docs/development/theporndb.md) 可在命令行验证令牌或按视频指纹查询影片。

同名进程环境变量优先。`.env.local` 已由 Git 忽略。请勿给密钥加上 `VITE_` 前缀。

`pnpm dev` 下，偏好设置和播放器优先使用已保存的密钥，缺少时直接使用 `STASHDB_API_KEY` 或 `THEPORNDB_API_KEY`，无需手动保存。StashDB 的 Endpoint 需与本地配置一致。配置密钥后，开发模块会包含密钥，开发服务仅监听本机。

## libmedia 播放内核

播放器使用 [@cbingb666/libmedia](https://www.npmjs.com/package/@cbingb666/libmedia) 的固定版本 `1.3.3`。`pnpm install` 会安装单文件 ESM 内核和配套 WASM，无需准备相邻仓库。

115Master 首次初始化 AvPlayer 时从 jsDelivr 下载内核 JS，并通过 Blob 模块地址在页面中加载。主线程和 Worker 使用同一份内核。解码、重采样和变速 WASM 也按需从同版 npm 包下载。本地演示使用 `pnpm install` 安装的内核和 WASM。

上游 `@libmedia/*` 包提供固定版本的类型和编码器常量。升级 `@cbingb666/libmedia` 时，更新 `packages/player-drivers/package.json` 中的依赖版本。同步更新 `packages/player-drivers/src/vite.ts` 中的产物版本标识和源码提交。Vite 插件以该依赖的版本作为发布版本。

ISO 原画使用 AvPlayer，默认由内核选择最长的可用标题。支持未加密蓝光/DVD 镜像，不提供标题选择、光盘菜单、BD-J 或解密；音视频支持取决于现有解码器。网络来源须支持 HTTP Range，并正确返回和暴露 `Content-Range`、`Content-Length`、`Accept-Ranges`。完整范围见 [libmedia 的 ISO 光盘镜像说明](https://github.com/cbingb666/libmedia/blob/4360e097c921db02c51a25e8dea3a6f1472e64d8/packages/avplayer/README.md#iso-光盘镜像)。

## 常用命令

```bash
pnpm type-check       # TypeScript 类型检查
pnpm lint             # ESLint 检查
pnpm lint:fix         # ESLint 自动修复
pnpm test             # 运行测试
pnpm test:coverage    # 测试覆盖率报告
pnpm analyze          # 构建分析
```

## 验证

需要分析单测覆盖情况时，可运行 `pnpm test:coverage`，在相应包的 `coverage/` 目录查看报告。

### CI 检查

- PR 运行 lint、类型检查、单测和生产构建。
- 推送到 `main` 时，额外运行 UI Storybook 的全部浏览器测试。
- 手动运行完整 CI 时，在 PR 检查的基础上运行 UI Storybook 的全部浏览器测试和构建。
- 日常 CI 对仅修改 `README.md`、`CHANGELOG.md`（含各级子目录）或 `docs/` 下 Markdown 的变更保留 Changes 和 Lint（含 CI 脚本测试）。`main` 还保留 Storybook Tests 状态汇总。`AGENTS.md` 变更或无法确定比较基线时执行常规检查。

详细配置见 [CI 工作流](.github/workflows/ci.yml)。

## 版本管理

本项目使用 [Changesets](https://github.com/changesets/changesets) 管理版本和 CHANGELOG。

### 工作流

1. 开发完功能或修复后，运行：

   ```bash
   pnpm changeset
   ```

2. 按提示选择受影响的包（`@115master/monkey`、`@115master/shared`）

3. 选择版本类型：
   - `patch` — Bug 修复
   - `minor` — 新功能
   - `major` — 破坏性变更

4. 填写变更描述，会在 `.changeset/` 下生成一个 markdown 文件

5. **将生成的 changeset 文件与代码一起提交**

> **Note**: `pnpm version-packages`（消费 changesets、更新版本号和 CHANGELOG）已由 [Release workflow](.github/workflows/release.yml) 自动处理，无需手动运行。

## 提交 Pull Request

1. Fork 本仓库并创建分支
2. 完成开发
3. 运行 `pnpm changeset` 添加变更记录
4. 提交 PR，说明已运行或未运行的验证，并查看 CI 结果

### 下载 PR 测试包

创建或更新 PR 后，CI 会在普通版构建成功时，通过独立任务 **Upload PR Test Build** 上传测试包。产物使用仓库 Actions 的默认保留时长，到期自动删除。该任务复用 Build 的 Turbo 缓存恢复构建文件；缓存不可用时自动重新构建。

机器人会在 PR 的 **Conversation** 中维护一条 **PR 测试脚本** 评论，提供脚本直链、ZIP、提交信息与 CI 入口；后续构建更新同一条评论，不重复发帖。同仓库 PR 在上传成功后评论，Fork 与 Dependabot PR 在 CI 结束后由独立通知工作流评论。

1. 登录 GitHub，进入 PR 的 **Checks**，选择 **Upload PR Test Build**，通过 **PR 测试脚本** 提示中的链接直接下载 `115master.user.js`。
2. 也可以打开对应的 **CI** 运行概览，通过任务摘要中的 **直接下载 115master.user.js** 链接，或在 **Artifacts** 中下载同名文件；脚本以单文件形式上传，下载后无需解压。
3. 在 Tampermonkey 中安装下载的 `115master.user.js`。需要元数据文件时，可通过摘要中的 **下载完整测试包（ZIP）** 链接，或下载名为 `115master-pr-<PR编号>-<构建SHA>` 的产物，解压获取 `115master.user.js` 和 `115master.meta.js`。

构建 SHA 对应 CI 检出的 PR 合并提交。更新 PR 后，请选择最新运行的产物。测试包在构建成功后即可下载，使用前请检查其他 CI 测试结果。

仅修改 `README.md`、`CHANGELOG.md`（含各级子目录）或 `docs/` 下 Markdown 文档时，CI 会跳过构建，不生成测试包。测试包沿用正式版的脚本标识、版本和更新地址。
