# 115Master 开发与贡献指南

本文档面向 115Master 的开发者与维护者，涵盖环境搭建、仓库结构、常用命令、本地调试、发布流程与 CI 检查。终端用户安装与功能说明请查看[用户手册](../README.md)。

## 环境要求

| 工具 | 版本要求 | 说明 |
| --- | --- | --- |
| Node.js | `>= 22.19.0 < 25`（推荐 24） | 运行时版本与 CI 一致 |
| pnpm | `9.15.9`（仓库锁定版本） | 强制使用，`preinstall` 通过 `only-allow pnpm` 拦截其他包管理器 |
| 浏览器 | Chrome 130+ 或 115Browser 35+ | 运行和调试用户脚本的目标浏览器 |
| 脚本管理器 | ScriptCat（推荐）或 Tampermonkey `>= 5.3.3` | 本地联调真实 115 页面时使用 |

## 快速开始

在仓库根目录执行以下命令安装依赖并启动开发环境：

```bash
pnpm install
pnpm dev
```

`pnpm dev` 会通过 Turbo 并行监听 `@115master/monkey#dev` 与 `@115master/mcp#build`。常见入口如下：

- 启动无需登录 115 的本地模拟页面：运行 `pnpm dev:mock`，详细参数与演示数据见[本地调试 MASTER 页面](development/local-mock.md)。
- 复跑影库标题识别对照或更新第三方动画索引，见[影库标题识别](development/title-identity.md)。
- 配置本地调试凭据（115 调试 Cookie 与 StashDB / ThePornDB / TMDB 密钥）：运行 `pnpm dev:setup`，统一写入 `~/.config/115master/credentials.env`（`0600`），详见[开发环境凭据配置](../CONTRIBUTING.md#开发环境凭据配置)。
- 构建全仓应用与 workspace 包：运行 `pnpm build`。
- 启动 `@115master/ui` 组件库预览：运行 `pnpm storybook:ui`。

## 仓库结构

115Master 是基于 `pnpm` Workspace 与 Turborepo 的 Monorepo，由 `apps/*` 和 `packages/*` 组成。你可以运行 `rg --files -g 'package.json' apps packages` 核对最新的包清单。

### 应用（`apps/`）

| 目录 | 包名 | 职责 |
| --- | --- | --- |
| [`apps/monkey`](../apps/monkey/package.json) | `@115master/monkey` | 浏览器用户脚本主应用（Space、XPlayer、旧版页面增强与站外磁力下载） |

### 共享包（`packages/`）

| 类别 | 目录与包名 | 职责 |
| --- | --- | --- |
| 播放器与媒体 | `packages/player-drivers`（`@115master/player-drivers`）、`packages/player-features`（`@115master/player-features`）、`packages/player-session`（`@115master/player-session`）、`packages/player-ui`（`@115master/player-ui`）、`packages/demuxer`（`@115master/demuxer`） | 播放内核驱动、播放功能模块、会话事件、播放器界面与自研解复用器 |
| 界面组件 | `packages/ui`（`@115master/ui`）、`packages/login-ui`（`@115master/login-ui`） | 应用无关的基础 UI 组件库与共享 115 登录视图 |
| 网盘与影库数据 | `packages/drive115`（`@115master/drive115`）、`packages/file-index`（`@115master/file-index`）、`packages/media-library`（`@115master/media-library`）、`packages/offline-catalog`（`@115master/offline-catalog`）、`packages/movie-code`（`@115master/movie-code`）、`packages/movie-source`（`@115master/movie-source`）、`packages/subtitle-source`（`@115master/subtitle-source`） | 115 API 客户端、独立文件索引、独立影库引擎、离线资料索引、番号识别、影片刮削与字幕源 |
| MCP 与本地运行时 | `packages/mcp`（`@115master/mcp`）、`packages/node-runtime`（`@115master/node-runtime`）、`packages/playwright115`（`@115master/playwright115`） | 面向 AI 助手的 MCP 服务、Node 本地文件系统/WebDAV 适配与真实页面 Playwright 校验工具 |
| 基础与工程配置 | `packages/shared`（`@115master/shared`）、`packages/utils`（`@115master/utils`）、`packages/eslint-config`（`@115master/eslint-config`）、`packages/tsconfig`（`@115master/tsconfig`） | CDN 统一入口、公共工具、共享 ESLint 护栏与 TypeScript 配置 |

### 脚本、文档与配置目录

- `scripts/`：仓库级开发与校验脚本，包括变更文件检查（[`scripts/lint-changed.mjs`](../scripts/lint-changed.mjs)）、文档边界校验（[`scripts/check-docs.mjs`](../scripts/check-docs.mjs)）和外部源调试命令。
- `.github/scripts/`：CI 变更分流、导出边界检查、单测时钟边界检查、PR 标题与正文格式校验与发版脚本，以及配套的 `node --test` 单测。
- `docs/`：文档目录，按主题分为 `docs/development/`（专题开发指南）与 `docs/integrations/`（对外集成接口）。
- 仓库架构概览也可查阅 [DeepWiki 上的 115Master 仓库文档](https://deepwiki.com/cbingb666/115master)。

## 常用命令

以下命令均在仓库根目录执行：

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 启动主脚本开发服务并监听 MCP 构建 |
| `pnpm dev:setup` | 交互式配置、查看（`--status`）与校验（`--check`）115 调试 Cookie 与 StashDB / ThePornDB / TMDB 开发凭据 |
| `pnpm dev:mock` | 启动无需登录 115 的本地模拟演示环境 |
| `pnpm build` | 通过 Turbo 构建所有 workspace 包与应用 |
| `pnpm type-check` | 运行全仓 TypeScript 类型检查 |
| `pnpm lint` | 运行全仓 Oxlint 与 ESLint 检查 |
| `pnpm lint:fix` | 自动修复全仓 Oxlint 与 ESLint 问题 |
| `pnpm lint:changed` | 仅对当前 Git 变更文件运行 Lint 检查 |
| `pnpm check:docs` | 校验 `README.md` 与 `docs/development.md` 的视角边界、标题层级、链接与命令真实性 |
| `pnpm test` | 运行所有 workspace 的单元测试 |
| `pnpm test:scripts` | 运行 `.github/scripts/*.test.mjs`、导出边界与单测时钟边界契约校验 |
| `pnpm test:stories` | 运行 Storybook 组件交互测试 |
| `pnpm test:coverage` | 生成单元测试覆盖率报告 |
| `pnpm verify` | 顺序执行类型检查、单测、脚本契约、文档校验、Storybook 测试与 Storybook 构建 |
| `pnpm analyze` | 生成构建产物体积分析报告 |
| `pnpm clean:cache` | 清理 Turbo、Rollup、Vite 与 ESLint 本地缓存 |

### 正式版 CDN 产物校验

正式版用户脚本通过 `@115master/shared/cdn` 统一管理 CDN 依赖。改动打包配置或 CDN 依赖后，运行以下命令核对产物与 SRI 哈希：

```bash
pnpm build
pnpm --filter @115master/monkey build:cdn
bash .github/scripts/cdn-vendor.sh --check
pnpm --filter @115master/monkey verify:cdn
```

## 专题开发与调试文档

每项专题流程只在对应文档中维护完整细节，以下提供摘要与入口：

- [本地调试 MASTER 页面](development/local-mock.md)：`pnpm dev:mock` 场景参数、模拟数据、Playwright 冒烟校验与素材生成脚本。
- [影库融合版验收记录](development/library-acceptance.md)汇总原型、旧版与新版的像素比较和导航复验。
- [番号横封面裁切](development/person-crop.md)介绍人物检测、缓存失效、权重来源和离线回退。
- [用 Playwright 测试真实 115Master 文件页](development/playwright-115.md)：使用 `pnpm playwright:115-live` 基于只读 MCP 会话验证，或经由 `pnpm dev:setup cookie` 与 `pnpm playwright:115-debug` 交互式调试真实账号页面。
- [在本地调试 StashDB](development/stashdb.md)：通过 `pnpm dev:setup stashdb` 配置全局凭据，使用 `pnpm --silent stashdb` 发送授权 GraphQL 请求并在 `pnpm dev` 中自动复用。
- [在本地调试 ThePornDB](development/theporndb.md)：通过 `pnpm dev:setup theporndb` 配置全局凭据，使用 `pnpm --silent theporndb` 验证令牌或按视频指纹查询，并在 `pnpm dev` 中自动复用。
- [验证解复用器](development/demuxer.md)：`@115master/demuxer` 兼容测试与性能基准对比。
- [用种子元数据核查影片代码提取](development/movie-code-audit.md)：采集样本并核查番号识别变更。
- [AVBase 番号回退验证](development/avbase.md)说明作品核对方法、两组对照结果和请求开销。
- [离线资料库](development/offline-catalog.md)说明如何共用下载、解压、索引、版本切换与查询流程，以及接入新库需要提供的适配器和测试。
- 用同一批数据复跑刮削匹配和排队方案，见[影库匹配与队列离线对照](development/scrape-replay.md)。
- [初始化美颜回归样本](development/video-beauty-samples.md)：WebGL2 色彩引擎与人像美颜的视觉回归样本及脚本。
- [115Master MCP 包说明](../packages/mcp/README.md)：`@115master/mcp` 的本地开发、客户端接入与工具覆盖文档。
- [通过 URL 唤起 XPlayer](integrations/player.md)：外部插件或应用通过 URL 唤起播放器的公开参数契约。

## 贡献流程与版本发布

- **代码提交、Changesets 与 PR 规范**：完整的环境说明、`libmedia` 内核升级步骤、Changesets 版本记录与 PR 测试包下载方式见[贡献指南](../CONTRIBUTING.md)。
- **版本发布日志**：用户向 Release 正文与维护向 `CHANGELOG.md` 的双轨发布流程见[双发布日志设计](development/release-notes.md)。
- **发布工作流**：用户脚本由 [Release 工作流](../.github/workflows/release.yml) 发布，`@115master/mcp` 由独立的 [Release MCP 工作流](../.github/workflows/release-mcp.yml) 发布至 npm。`pnpm changeset` 仅由开发者或维护者按需执行。

## CI 流水线

仓库通过以下 GitHub Actions 工作流保护主干质量：

- **PR Format**（[`.github/workflows/pr-format.yml`](../.github/workflows/pr-format.yml)）：校验 PR 标题与正文格式，草稿与机器人 PR 跳过。
- **PR Preview**（[`.github/workflows/pr-preview.yml`](../.github/workflows/pr-preview.yml)）：改动影响 `@115master/monkey` 时快速构建 PR 测试包，并由 PR Build Comment 在 PR 中发布安装链接。
- **Blocking CI**（[`.github/workflows/blocking-ci.yml`](../.github/workflows/blocking-ci.yml)）：PR 阻塞门禁。纯文档 PR 走快通，执行变更文档 Lint 与 `pnpm check:docs`；代码 PR 按变更范围执行全仓或受影响包的 Lint、`pnpm check:docs`、脚本契约测试、类型检查、构建、单测及按需触发的美颜与 CDN 校验。
- **Postmerge CI**（[`.github/workflows/postmerge-ci.yml`](../.github/workflows/postmerge-ci.yml)）：合入 `main` 后执行全量兜底，涵盖全仓 Lint、`pnpm check:docs`、脚本契约、类型检查、构建、4 分片全量单测、美颜回归、CDN 验证与 Storybook 浏览器测试。
