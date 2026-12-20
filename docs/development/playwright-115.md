# 用 Playwright 测试真实 115Master 文件页

测试命令从独立的 `@115master/playwright115` 包启动 Chromium。在保存了 MCP 会话的设备上，从仓库根目录运行以下命令。已有构建产物时可直接运行测试。

```bash
pnpm --filter @115master/playwright115 exec playwright install chromium
pnpm exec turbo run build --filter=@115master/monkey
pnpm playwright:115-live --case open-space
```

命令在临时 Chromium 数据目录里加载脚本猫 1.5.2，开启「允许用户脚本」和「在无痕模式下启用」，并导入 `apps/monkey/dist/115master.user.js`。首次运行下载并校验官方脚本猫发布包，随后使用缓存。用 `--scriptcat-dir` 指定已解包的脚本猫时，命令从该目录加载扩展。 [脚本猫 1.5.2 发布包](https://github.com/scriptscat/scriptcat/releases/tag/v1.5.2)

测试脚本预先缓存构建声明的固定版本 jsDelivr 依赖，并按原顺序打包进本次导入的脚本。导入副本使用原始脚本正文。

测试命令与 MCP 使用相同的 `--session-format`。若 MCP 配置了自定义数据目录，给测试命令传入同一个 `--data-dir`。测试已有的 `cookies.enc` 时，从能访问原数据目录和系统钥匙串的系统账号运行。 [MCP 会话快照](../../packages/mcp/docs/authentication.md#保存会话快照)

```bash
pnpm playwright:115-live --case open-space --session-format encrypted
```

测试命令以只读方式加载 MCP 会话快照。命令将 Cookie 注入无痕上下文，测试结束后关闭浏览器并清理临时目录。只要会话有效，后续测试可以直接复用快照。命令输出 JSON 状态。`loaded` 对应退出码 0，`cancelled` 对应退出码 130，其余状态对应退出码 1。

- `loaded` 表示 115 文件接口请求成功，且 115Master 文件区可见。
- `screenshot_failed` 表示文件区已加载，但页面截图或写入 `--screenshot` 目标路径失败（例如路径已存在或无写权限）。
- `login_required` 表示缺少可用 Cookie，或浏览器显示了 115Master 登录页。通过原 MCP 授权流程更新会话后重试。
- `invalid_arguments` 表示命令行参数无效，例如未知选项、`--case` 非 `open-space`、`--session-format` 非 `plain` 或 `encrypted`、选项值为空或 `--scriptcat-dir` 路径包含逗号。
- `session_unavailable` 表示读取会话失败。检查数据目录、快照格式和系统钥匙串。
- `userscript_unavailable` 表示构建产物无法读取或缺少用户脚本元数据。检查构建结果或 `--script` 路径。
- `profile_unavailable` 表示创建临时 Chromium 配置目录失败。
- `browser_unavailable` 表示浏览器或无痕上下文无法启动。确认已安装当前 Playwright 版本的 Chromium。
- `scriptcat_unavailable` 表示发布包获取或解包失败。也可以用 `--scriptcat-dir` 指定已解包的扩展。
- `scriptcat_setup_failed` 或 `extension_not_ready` 表示扩展设置失败，或 115Master 未在目标页启动。
- `dependency_not_ready` 表示 115Master 的外部依赖未加载。
- `unconfirmed` 表示本次运行未能确认文件区已加载。
- `cancelled` 表示进程收到 `SIGINT` 或 `SIGTERM` 中断，退出码为 130。
- `unavailable` 表示发生未预期异常时的兜底失败状态。

用 `--script PATH` 测试另一个可信构建。用 `--screenshot PATH` 在成功后保存页面截图，目标路径须不存在。截图可能包含账号和文件信息，保存到你控制的目录。
