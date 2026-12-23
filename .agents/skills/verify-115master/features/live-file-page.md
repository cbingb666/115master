# 只读检查真实文件页

仅复用获准使用的 MCP 快照。按[真实文件页调试文档](../../../../docs/development/playwright-115.md)准备环境，沿用 MCP 的数据目录和快照格式。加密快照示例见下。

```bash
.agents/skills/verify-115master/scripts/verify.sh live --session-format encrypted
```

会话不可用时报告状态。重新登录前按 MCP 授权流程让用户选择本次登录方式。

默认只留状态与退出码。仅应用户要求用 `--screenshot` 保存到私有目录。禁止采集真实 Cookie、请求头、页面快照或 Playwright trace，禁止在真实账号整理文件。

需要交互式多步调试真实账号与脚本猫（配合 `pnpm dev` 热重载）时，改用预热持久化 Profile 与 Playwright CLI 流程，见[真实文件页调试文档](../../../../docs/development/playwright-115.md#用-playwright-cli-交互式调试真实账号与脚本猫)。该模式默认启用防误写护栏，同样禁止执行 `cookie-set` / `cookie-list` / `cookie-get` 或采集真实请求头。
