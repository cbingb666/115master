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

测试命令以只读方式加载 MCP 会话快照。命令将 Cookie 注入无痕上下文，测试结束后关闭浏览器并清理临时目录。只要会话有效，后续测试可以直接复用快照。命令输出 JSON 状态，并在 `loaded` 时以状态码 0 退出。

- `loaded` 表示 115 文件接口请求成功，且 115Master 文件区可见。
- `login_required` 表示缺少可用 Cookie，或浏览器显示了 115Master 登录页。通过原 MCP 授权流程更新会话后重试。
- `session_unavailable` 表示读取会话失败。检查数据目录、快照格式和系统钥匙串。
- `userscript_unavailable` 表示构建产物无法读取或缺少用户脚本元数据。检查构建结果或 `--script` 路径。
- `browser_unavailable` 表示浏览器或无痕上下文无法启动。确认已安装当前 Playwright 版本的 Chromium。
- `scriptcat_unavailable` 表示发布包获取或解包失败。也可以用 `--scriptcat-dir` 指定已解包的扩展。
- `scriptcat_setup_failed` 或 `extension_not_ready` 表示扩展设置失败，或 115Master 未在目标页启动。
- `dependency_not_ready` 表示 115Master 的外部依赖未加载。
- `unconfirmed` 表示本次运行未能确认文件区已加载。

用 `--script PATH` 测试另一个可信构建。用 `--screenshot PATH` 在成功后保存页面截图，目标路径须不存在。截图可能包含账号和文件信息，保存到你控制的目录。

## 用 Playwright CLI 交互式调试真实账号与脚本猫

需要反复导航、快照、查控制台或配合 `pnpm dev` 热重载调试真实 115 账号时，使用预热的持久化脚本猫 Profile 搭配 `@playwright/cli`。该流程只需配置一次全局 Cookie 与一次预热 Profile，即可跨分支、跨工作树复用，无需每次重新构建和配置扩展。

### 一次性准备

1. 执行一键配置命令并粘贴浏览器导出的 115 Cookie（支持 DevTools `Cookie` 请求头字符串或 Cookie-Editor 导出的 JSON 数组；交互粘贴不回显明文）：

```bash
pnpm playwright:115-debug:cookie
```

命令会自动校验并仅保留 `.115.com` 的白名单登录键（`UID`、`CID`、`SEID`、`KID`），创建 `0700` 目录并写入 `0600` 权限的全局文件 `~/.config/115master/live-cookie.env`（支持 `XDG_CONFIG_HOME`）。需要临时指定其他路径时可传 `--file PATH`，或在运行时通过 `MASTER_115_COOKIE_FILE` 环境变量覆盖。

2. 启动固定端口与固定脚本名的开发服务，并执行一次预热初始化（默认端口 `5247`，可用 `--port` 和 `--cache-dir` 覆盖）：

```bash
BRANCH_PORT=5247 MONKEY_DEV_NAME=115M-live pnpm dev
pnpm playwright:115-debug:setup --port 5247
```

初始化命令会将固定版本脚本猫 1.5.2 解包到 `~/.cache/115master-playwright/live-debug/scriptcat-1.5.2`，创建开启「允许用户脚本」并预装 `115M-live` dev-loader 的独立持久化 `profile/`，同时生成 `0600` 权限的 `cli.config.json`。固定 `MONKEY_DEV_NAME=115M-live` 可确保跨分支、跨工作树复用同一预热 Profile 时 `GM_*` 通道持续匹配。

### 日常交互式调试

保持 `BRANCH_PORT=5247 MONKEY_DEV_NAME=115M-live pnpm dev` 运行后，直接用 `playwright-cli`（或其封装脚本）加载上述配置：

```bash
PWCFG="$HOME/.cache/115master-playwright/live-debug/cli.config.json"

playwright-cli -s=115-live open 'https://115.com/web/lixian/master/#/drive' --config "$PWCFG"
playwright-cli -s=115-live snapshot
playwright-cli -s=115-live console warning
playwright-cli -s=115-live requests
playwright-cli -s=115-live close
```

- **自动注入 `HttpOnly` Cookie**：`cli.config.json` 通过 `browser.initPage` 在 Playwright CLI 的 Node daemon 内调用 `packages/playwright115/src/initLiveCookies.cjs`，直接读取 `0600` 权限的 `~/.config/115master/live-cookie.env`（或 `MASTER_115_COOKIE_FILE`）并写入上下文 `HttpOnly` `.115.com` Cookie，零临时文件、不进前端 JS、不回显明文。
- **中途刷新 Cookie（免重启）**：重新运行 `pnpm playwright:115-debug:cookie` 更新全局文件后，执行 `playwright-cli -s=115-live tab-new 'https://115.com/web/lixian/master/#/drive'` 即可重新触发 `initPage` 注入。
- **默认防误写护栏**：`initPage` 会自动拦截 115 网盘写接口（新建、移动、重命名、删除、回收站、离线写、上传、转码提交与 OSS 写入）并返回 HTTP 403；仅在明确需要写操作调试时显式设置 `MASTER_115_ALLOW_WRITES=1`。

### 安全约束

- Cookie 仅保存在仓库外的 `~/.config/115master/live-cookie.env`（`0600`），严禁写入仓库、添加 `VITE_` 前缀或注入 Vite 客户端模块 / 页面 UI。
- 严禁在真实账号会话中执行 `playwright-cli cookie-set`、`cookie-list` 或 `cookie-get`（这些命令会将明文 Cookie 回显到终端或会话日志）。
- 调试网络时勿对携带 Cookie 的请求导出 `request-headers` 或保存含真实账号信息的 Playwright trace。
