# 只读检查真实文件页

仅复用获准使用的 MCP 快照。按[真实文件页调试文档](../../../../docs/development/playwright-115.md)准备环境，沿用 MCP 的数据目录和快照格式。加密快照示例见下。

```bash
.agents/skills/verify-115master/scripts/verify.sh live --session-format encrypted
```

会话不可用时报告状态。重新登录前按 MCP 授权流程让用户选择本次登录方式。

默认只留状态与退出码。仅应用户要求用 `--screenshot` 保存到私有目录。禁止采集真实 Cookie、请求头、页面快照或 Playwright trace，禁止在真实账号整理文件。
