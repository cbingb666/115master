---
name: verify-115master
description: 验证 115Master 用户脚本的 MASTER 网盘界面。用 Playwright 操作本地演示的文件、回收站和媒体，或用 playwright:115-live 检查脚本猫、已有 115 登录态和真实文件页。
---

# 验证 115Master

先读[功能地图](features/README.md)，按需求选入口。本地演示运行真实 MASTER 界面，使用虚构的 115 服务数据。检查扩展注入、真实登录态或 115 文件接口时，使用 [playwright:115-live](features/live-file-page.md)。官方 115 首页增强（HOME 模式）和 MCP CLI 的独立功能需另按对应需求验证。

## Launch

从仓库根目录运行。首次准备环境时，使用 Node ≥ 22.19 和 pnpm 9。

```bash
pnpm install
pnpm --filter @115master/monkey exec playwright install chromium
```

为本次验证创建独立证据目录。跨终端运行时复用同一个 `verify_output` 值，并设置 `verify_runner`。

```bash
mkdir -p output/playwright
verify_output=$(mktemp -d "$PWD/output/playwright/verify-115master.XXXXXX")
verify_runner=.agents/skills/verify-115master/scripts/run-with-log.sh
printf '%s\n' "$verify_output"
```

复用当前 checkout 已启动的本地演示。需要启动时，用一个保持打开的终端运行以下命令。若 5262 已占用，选择空闲端口并同步修改后续 URL。

```bash
"$verify_runner" "$verify_output/mock-launch.log" \
  pnpm dev:mock -- --host 127.0.0.1 --port 5262 --strictPort
```

看到 Vite 的 `Local:` 后运行 Doctor。本地演示在新浏览器上下文中自动提供默认账户和文件数据。真实账号路径的构建、启动和退出由[真实文件页](features/live-file-page.md)说明。

## Doctor

在 Linux 上用 `ss -ltnp '( sport = :5262 )'` 找监听进程。复用服务时，用 `ps` 核对它运行 `vite.mock.config.ts`，再用 `readlink /proc/<PID>/cwd` 核对工作目录是当前 checkout 的 `apps/monkey`。以实际端口为准。若依赖包源码已改，先确认服务使用对应 workspace 构建产物。

```bash
verify_url=http://127.0.0.1:5262
"$verify_runner" "$verify_output/mock-doctor.log" \
  .agents/skills/verify-115master/scripts/mock-browser.mjs doctor "$verify_url"
```

退出码 0 表示 Chromium 进入 `/#/drive/0`，文件列表显示「欢迎使用本地演示.txt」，且链接指向本地素材。出现白屏、假就绪或错误实例时，先运行这项只读检查。真实会话的在线检查以独立命令的 `loaded` 为准。

## Drive

按目标功能页的命令定向运行。默认使用新 Chromium 上下文和桌面尺寸。一次运行一个 Monkey 浏览器场景。用户要求整套本地冒烟时，运行以下命令。

```bash
"$verify_runner" "$verify_output/mock-all.log" \
  pnpm --filter @115master/monkey verify:mock "$verify_url" --output-dir "$verify_output/mock-all"
```

## Evidence

在 `$verify_output` 保留入口、操作和结果。`run-with-log.sh` 在日志末尾记录 `exit=<退出码>`，并将命令的失败状态传回调用方。需要关联当前改动时记录 `git rev-parse HEAD` 及工作树是否有改动。用操作前后截图、ARIA 快照或命令断言证明状态变化。涉及移动、还原或下载时，再检查目标目录、回收站或下载内容。遇到缺失的数据或不可达的入口，记下失败步骤和缺失条件。

真实账号运行默认只保留 `playwright:115-live` 的状态和退出码。真实截图仅按用户请求保存到私有目录。把 Cookie 留在现有 MCP 快照及测试进程的浏览器上下文中。

## Cleanup

在启动终端按 Ctrl+C 停止本次启动的 Vite。复用的服务继续运行。验证脚本在退出时关闭各自的 Chromium，`playwright:115-live` 同时清理生成的浏览器数据目录。清理后确认 `$verify_output` 中的证据仍在。

## Helpers

- `scripts/run-with-log.sh LOG COMMAND [ARG ...]` 保存终端输出和命令退出码。
- `scripts/mock-browser.mjs doctor URL` 检查本地演示是否可用。
- `scripts/mock-browser.mjs browse URL OUTPUT_DIR` 打开图片目录、刷新并返回根目录。完整命令见[浏览网盘](features/browse-drive.md)。
- 两个子命令都使用 Monkey 已安装的 Playwright，只接受回环地址。使用系统 Chromium 时可设置 `CHROME_PATH`。
