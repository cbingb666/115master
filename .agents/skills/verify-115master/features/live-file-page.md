# 只读检查真实文件页

仅复用获准使用的 MCP 快照。按[真实文件页调试文档](../../../../docs/development/playwright-115.md)准备环境，沿用 MCP 的数据目录和快照格式。加密快照示例见下。

```bash
.agents/skills/verify-115master/scripts/verify.sh live --session-format encrypted
```

会话不可用时报告状态。重新登录前按 MCP 授权流程让用户选择本次登录方式。

默认只留状态与退出码。仅应用户要求用 `--screenshot` 保存到私有目录。禁止采集真实 Cookie、请求头、页面快照或 Playwright trace，禁止在真实账号整理文件。

需要交互式多步调试真实账号与脚本管理器（配合 `pnpm dev` 热重载）时，改用仓库内置的统一命令工作流，见[真实文件页调试文档](../../../../docs/development/playwright-115.md#用-playwright-cli-交互式调试真实账号与脚本管理器)：

1. 一次性配置全局 Cookie：`pnpm dev:setup cookie`（保存至 `~/.config/115master/credentials.env`，`0600` 权限，严禁读取或打印该文件）。
2. 初始化脚本管理器：默认零配置 `pnpm playwright:115-debug:setup --port 5247`（`scriptcat`），或自定义 MV3 管理器 `pnpm playwright:115-debug:setup --manager <name> --extension-dir <path> --port 5247`。
3. 统一调用：`pnpm --silent playwright:115-debug --list-managers` 查看已配置管理器（纯 JSON），使用 `pnpm playwright:115-debug [--manager <name>] open|snapshot|console|requests|close` 调试。该入口默认启用防误写护栏，并在 CLI 层直接拒绝 `cookie-set` / `cookie-list` / `cookie-get` / `state-save` / `request-headers` / `request` / `tracing-start`；调试结束后运行 `pnpm clean:artifacts` 清理 `.playwright-cli/` 产物。
