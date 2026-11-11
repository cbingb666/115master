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

当前播放器依赖相邻的 libmedia 仓库。首次启动前，先完成下方的 [libmedia 本地开发准备](#libmedia-本地开发)。

```bash
# 安装依赖（必须使用 pnpm）
pnpm install

# 启动开发环境（热重载）
pnpm dev

# 构建
pnpm build
```

## libmedia 本地开发

当前使用 `libmedia: link:../../../libmedia`，路径相对于 `apps/monkey`。两个仓库需要保持同级：

```text
code/
├── 115master/
└── libmedia/
```

libmedia 工作目录需包含本项目使用的 AVI 修复、RM/RMVB、ASF/WMV 和蓝光/DVD ISO 支持、`libmedia/avplayer` 包入口和单文件构建命令，并提供 `dist/decode` 下配套的 `rv-simd.wasm`、`ra-simd.wasm`、`wmv-simd.wasm`、`wma-simd.wasm`。这是本地开发依赖；新机器或 CI 也需要准备对应源码和产物，不能仅安装 115master。以后改为已发布的包时，应将本地链接替换为固定版本。

### 首次准备

使用 Node.js 24，在 115master 根目录执行：

```bash
cd ../libmedia

git submodule update --init --recursive
npm ci --ignore-scripts --no-audit --no-fund
(cd packages/common && npm ci --ignore-scripts --no-audit --no-fund)
(cd packages/cheap && npm install --ignore-scripts --no-package-lock --no-audit --no-fund)
npm exec -- simple-git-hooks
npm run build:avplayer:single

cd ../115master
pnpm install
```

`cheap` 子模块的锁文件与依赖声明存在不一致，使用上述安装方式保留现有锁文件和子模块版本。`pnpm install` 会建立或恢复本地链接，不需要复制内核文件。

### 日常迭代

在 libmedia 根目录运行：

```bash
npm run watch:avplayer:single
```

在另一个终端的 115master 根目录运行：

```bash
pnpm dev
```

libmedia 编译成功后，刷新播放器页面，让主线程和 Worker 加载新模块。watch 和单次构建写入同一输出目录，不要同时运行。

`libmedia/avplayer` 导出对应 `dist/avplayer-single/avplayer.js`。115master 通过 `libmedia/avplayer?raw` 读取它，并将内容打入用户脚本，再通过 Blob 模块地址加载。开发时可以使用 libmedia 尚未提交的修改，不校验固定 HEAD。

构建 115master 前应先完成 libmedia 构建；115master 不会自动编译相邻仓库。由于链接产物位于 Turbo 工作区之外，Monkey 消费内核的构建和测试任务暂时禁用缓存，其他包保留缓存。

上游 `@libmedia/*` 包仍提供固定版本的类型和编码器常量。RealVideo、RealAudio、WMV/VC-1 和 WMA 使用本地 `dist/decode` 下的配套 SIMD WASM，构建时内嵌到用户脚本，运行时直接向内核提供字节；其余 WASM 资源仍使用上游 `v1.3.1`。单文件内核构建不会重新编译 WASM，更新解码器时需同时准备对应的 WASM 产物。

ISO 原画使用本地 AvPlayer，默认由内核选择最长的可用标题。支持未加密蓝光/DVD 镜像，不提供标题选择、光盘菜单、BD-J 或解密；音视频支持取决于现有解码器。网络来源须支持 HTTP Range，并正确返回和暴露 `Content-Range`、`Content-Length`、`Accept-Ranges`。本地内核的完整范围见相邻仓库 `packages/avplayer/README.md` 的「ISO 光盘镜像」。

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

本地验证的触发条件、范围和 skill 入口见[验证指引](AGENTS.md#验证)。

需要分析单测覆盖情况时，可运行 `pnpm test:coverage`，在相应包的 `coverage/` 目录查看报告。

### CI 检查

- PR 运行 lint、类型检查、单测和生产构建。
- 推送到 `main` 时，额外运行 UI light 和 Monkey dark 的 Storybook 浏览器测试。
- 手动运行完整 CI 时，在 PR 检查的基础上运行两套 Storybook 的全部浏览器测试和构建。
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
4. 按[验证指引](AGENTS.md#验证)确定所需的本地检查
5. 提交 PR，说明已运行或未运行的验证，并查看 CI 结果

### 下载 PR 测试包

创建或更新 PR 后，CI 会在普通版构建成功时，通过独立任务 **Upload PR Test Build** 上传测试包。产物使用仓库 Actions 的默认保留时长，到期自动删除。该任务复用 Build 的 Turbo 缓存恢复构建文件；缓存不可用时自动重新构建。

机器人会在 PR 的 **Conversation** 中维护一条 **PR 测试脚本** 评论，提供脚本直链、ZIP、提交信息与 CI 入口；后续构建更新同一条评论，不重复发帖。同仓库 PR 在上传成功后评论，Fork 与 Dependabot PR 在 CI 结束后由独立通知工作流评论。

1. 登录 GitHub，进入 PR 的 **Checks**，选择 **Upload PR Test Build**，通过 **PR 测试脚本** 提示中的链接直接下载 `115master.user.js`。
2. 也可以打开对应的 **CI** 运行概览，通过任务摘要中的 **直接下载 115master.user.js** 链接，或在 **Artifacts** 中下载同名文件；脚本以单文件形式上传，下载后无需解压。
3. 在 Tampermonkey 中安装下载的 `115master.user.js`。需要元数据文件时，可通过摘要中的 **下载完整测试包（ZIP）** 链接，或下载名为 `115master-pr-<PR编号>-<构建SHA>` 的产物，解压获取 `115master.user.js` 和 `115master.meta.js`。

构建 SHA 对应 CI 检出的 PR 合并提交。更新 PR 后，请选择最新运行的产物。测试包在构建成功后即可下载，使用前请检查其他 CI 测试结果。

仅修改 `README.md`、`CHANGELOG.md`（含各级子目录）或 `docs/` 下 Markdown 文档时，CI 会跳过构建，不生成测试包。测试包沿用正式版的脚本标识、版本和更新地址。
