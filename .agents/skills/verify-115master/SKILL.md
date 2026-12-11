---
name: verify-115master
description: 用 Playwright 验证 115Master 的 MASTER 网盘、本地文件和媒体操作，或检查已有登录态下的真实文件页。
---

# 验证 115Master

本地演示只覆盖 MASTER 的虚构数据。扩展注入、真实登录态或 115 文件接口走[只读真实文件页](features/live-file-page.md)。HOME 增强和 MCP CLI 另行验证。

在仓库根目录为本次证据创建独立目录。跨终端复用同一个目录和日志脚本。

```bash
mkdir -p output/playwright
verify_output=$(mktemp -d "$PWD/output/playwright/verify-115master.XXXXXX")
verify_runner=.agents/skills/verify-115master/scripts/run-with-log.sh
printf '%s\n' "$verify_output"
```

## 本地演示

首次按[本地调试](../../../docs/development/local-mock.md)准备依赖并执行 `pnpm --filter @115master/monkey exec playwright install chromium`。可用 `CHROME_PATH` 指定系统 Chromium。

复用本工作树的演示服务。Linux 上用 `ss -ltnp '( sport = :5262 )'`、`ps` 和 `readlink /proc/<PID>/cwd` 核对端口、`vite.mock.config.ts` 和工作目录。确认依赖构建已更新。需要启动时另开终端，端口冲突时同步修改命令和 URL。

```bash
"$verify_runner" "$verify_output/mock-launch.log" \
  pnpm dev:mock -- --host 127.0.0.1 --port 5262 --strictPort
```

看到 Vite 地址后，先检查回环地址上的默认实例。白屏、缺少默认文件或检查失败时记录具体条件，核对服务和[演示素材](../../../docs/development/local-mock.md#演示范围与素材)。

```bash
verify_url=http://127.0.0.1:5262
browser=.agents/skills/verify-115master/scripts/mock-browser.mjs
"$verify_runner" "$verify_output/mock-doctor.log" "$browser" doctor "$verify_url"
```

按目标运行下列命令之一。浏览目录和刷新深链用第一条。新建、改名、删除、还原和移动用第二条。图片、视频与字幕用第二条并将场景改为 `preview-media`。完整冒烟用 `all`。

```bash
"$verify_runner" "$verify_output/browse.log" "$browser" browse "$verify_url" "$verify_output"

scenario=organize-files
"$verify_runner" "$verify_output/$scenario.log" \
  pnpm --filter @115master/monkey verify:mock "$verify_url" \
  --case "$scenario" --output-dir "$verify_output/$scenario"
```

每次只跑一个场景。刷新会重建虚构文件树，手动复核移动和还原时保留同一标签页，检查目标目录、回收站或下载内容。无头浏览器拦截自动播放时用播放控件或静音。

报告实际入口、退出状态和证据路径，保留日志、截图和 ARIA 快照。需要关联改动时记录提交和工作树状态。只停止本次启动的服务，保留复用的实例和证据。
