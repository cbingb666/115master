# 打开真实文件页

仅复用已获准使用的 MCP 快照，只读检查。按[真实文件页调试文档](../../../../docs/development/playwright-115.md)准备 Chromium、当前脚本构建、系统账号和数据目录。沿用 MCP 的 `--session-format` 和 `--data-dir`。从[技能入口](../SKILL.md)取得日志目录和脚本，以下示例用于加密快照。

```bash
"$verify_runner" "$verify_output/live-file-page.log" \
  pnpm playwright:115-live --case open-space --session-format encrypted
```

退出码 0 且状态为 `loaded` 才通过。会话不可用时如实报告，按文档排查。更新登录前按 MCP 授权流程让用户选择登录方式。

默认仅保留状态和退出码。仅在用户要求时用 `--screenshot` 指定私有目录下未占用的路径。不要采集真实 Cookie、请求头、页面快照或 Playwright trace，不在真实账号上运行整理文件场景。
