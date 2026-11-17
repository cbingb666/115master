# 打开真实文件页

在 Playwright 自带的 Chromium 中启动脚本猫和 115Master，用 MCP 已保存的真实会话进入文件页。

## Sub-features

- `live-userscript` 在独立的 Chromium 数据目录中安装并启动当前构建。
- `live-existing-session` 复用已有 MCP 会话进入 115Master。
- `live-file-list` 115 文件接口响应成功，115Master 文件区可见。

## How to get to it (user POV)

- 在启用了脚本猫和 115Master 的浏览器访问 `https://115.com/web/lixian/master/#/drive`。
- 在开发环境用 `pnpm playwright:115-live` 运行同一入口。

## Driving it with Playwright

从仓库根目录执行。使用已获准复用的 MCP 快照，以及能访问其数据目录和系统钥匙串的系统账号。按 MCP 配置选择 `--session-format`，有自定义目录时传同一个 `--data-dir`。[数据目录与故障状态](../../../../docs/development/playwright-115.md)

```bash
pnpm --filter @115master/playwright115 exec playwright install chromium
pnpm exec turbo run build --filter=@115master/monkey
```

已有对应当前源码的构建时可复用。运行前检查构建文件和独立命令入口。

```bash
test -s apps/monkey/dist/115master.user.js &&
pnpm playwright:115-live --help
```

以下命令使用已有加密会话。格式为 `plain` 的快照可省略 `--session-format encrypted`。

```bash
"$verify_runner" "$verify_output/live-file-page.log" \
  pnpm playwright:115-live --case open-space --session-format encrypted
```

退出码 0 和 `{"status":"loaded"}` 同时出现才通过。命令检查 115 文件接口的成功响应及页面可见的文件内容。按用户请求提供截图时，使用 `--screenshot` 并指定私有目录中尚未存在的路径。结束后浏览器和临时数据目录由命令清理。

## Gotchas

- `login_required` 时报告当前会话无法验证。需要更新会话时，按 MCP 授权流程让用户选择登录方式。
- `session_unavailable` 时检查数据目录、格式和钥匙串权限。文件存在只能证明本机保存过会话。
- 命令输出状态即可证明文件页。真实账号 Cookie、请求头、页面快照以及 Playwright trace 留在证据范围之外。
