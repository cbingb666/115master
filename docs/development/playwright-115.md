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

## 用 Playwright CLI 交互式调试真实账号与脚本管理器

需要反复导航、快照、查控制台或配合 `pnpm dev` 热重载调试真实 115 账号时，使用仓库内置 `@playwright/cli` 与统一封装命令 `pnpm playwright:115-debug`。该流程通过适配器注册表支持任意 MV3 脚本管理器（默认内置零配置的 `scriptcat`，也支持 Tampermonkey、Violentmonkey MV3 等自定义解包扩展），每个管理器在 `~/.cache/115master-playwright/live-debug/managers/<name>/` 下拥有独立的持久化 `profile/`、`extension/` 与 `cli.config.json`，可跨分支、跨工作树与任意 Agent/Shell 环境复用。

### 一次性准备

1. 执行统一凭据配置命令并粘贴浏览器导出的 115 Cookie（支持 DevTools `Cookie` 请求头字符串或 Cookie-Editor 导出的 JSON 数组；交互粘贴不回显明文）：

```bash
pnpm dev:setup cookie
```

命令会自动校验格式与过期时间，仅保留 `.115.com` 的白名单登录键（`UID`、`CID`、`SEID`、`KID`），创建 `0700` 目录并以原子合并方式写入 `0600` 权限的用户级凭据文件 `~/.config/115master/credentials.env`（`MASTER_115_COOKIE` 键，支持 `XDG_CONFIG_HOME`）。需要临时指定其他路径时可传 `--file PATH`，或在运行时通过 `MASTER_115_CREDENTIALS_FILE` 环境变量覆盖。旧版 `pnpm playwright:115-debug:cookie`、`live-cookie.env` 与 `MASTER_115_COOKIE_FILE` 已移除，请直接运行 `pnpm dev:setup cookie` 重新配置。

2. 启动固定端口与固定脚本名的开发服务（默认端口 `5247`）：

```bash
BRANCH_PORT=5247 MONKEY_DEV_NAME=115M-live pnpm dev
```

固定 `MONKEY_DEV_NAME=115M-live` 可确保跨分支、跨工作树复用同一预热 Profile 时 `GM_*` 通道持续匹配。

3. 初始化脚本管理器（零配置默认 `scriptcat`，或通过 `--manager <name> --extension-dir <path>` 接入任意解包 MV3 脚本管理器）：

```bash
# 默认零配置：自动解包脚本猫 1.5.2、开启允许用户脚本、安装 dev-loader 并清理欢迎页
pnpm playwright:115-debug:setup --port 5247

# 自定义 MV3 脚本管理器（例如 Tampermonkey、Violentmonkey MV3；如安装界面需人工点按确认可加 --headed）
pnpm playwright:115-debug:setup --manager tampermonkey --extension-dir /path/to/unpacked-extension --port 5247 --headed
```

初始化命令会在 `~/.cache/115master-playwright/live-debug/managers/<name>/` 下生成独立的 `profile/`（`0700`）与 `cli.config.json`（`0600`）。管理器名称仅允许 `[a-z0-9-]+`，可用 `--cache-dir PATH` 覆盖默认缓存目录。

### 日常交互式调试

保持 `BRANCH_PORT=5247 MONKEY_DEV_NAME=115M-live pnpm dev` 运行后，在任意终端或 Agent 环境中直接调用统一的 `pnpm playwright:115-debug` 命令（无需安装外部全局 CLI 或手动传递配置文件）：

```bash
# 查看已配置的脚本管理器列表（JSON 输出；通过管道解析 JSON 时建议加 --silent 去掉 pnpm 横幅）
pnpm --silent playwright:115-debug --list-managers

# 使用默认管理器（scriptcat，可通过 MASTER_115_DEBUG_MANAGER 环境变量覆盖默认选择）
pnpm playwright:115-debug open 'https://115.com/web/lixian/master/#/drive'
pnpm playwright:115-debug snapshot
pnpm playwright:115-debug console warning
pnpm playwright:115-debug requests
pnpm playwright:115-debug close

# 按次切换已配置的其他脚本管理器（独立会话 -s=115-live-<manager>，互不冲突）
pnpm playwright:115-debug --manager tampermonkey open 'https://115.com/web/lixian/master/#/drive'
pnpm playwright:115-debug --manager tampermonkey snapshot
pnpm playwright:115-debug --manager tampermonkey close

# 调试结束后清理本地 .playwright-cli/ 页面快照与控制台日志产物
pnpm clean:artifacts
```

- **跨工作树自动同步 `initPage`**：每次 `open` 前会自动将对应管理器的 `cli.config.json` 中 `browser.initPage` 同步到当前仓库/工作树的 `packages/playwright115/src/initLiveCookies.cjs`，避免旧工作树删除后失效。
- **冷启动零手工操作**：`initPage` 在首次上下文初始化时会自动以幂等方式通过 CDP 为 `https://115.com` 与 `https://dl.115cdn.net` 授予 `loopback-network` 权限（兼容 Chromium 151 Local Network Access）、等待已加载扩展 Service Worker 的 `chrome.userScripts.getScripts()` 就绪（管理器无关），并关闭残余脚本猫欢迎页，确保首次 `open` 即可直接挂载 115Master UI。
- **自动注入 `HttpOnly` Cookie 与免重启刷新**：`initPage` 在 Playwright CLI 的 Node daemon 内直接读取 `0600` 权限的 `~/.config/115master/credentials.env`（或 `MASTER_115_CREDENTIALS_FILE`）中的 `MASTER_115_COOKIE` 并写入上下文 `HttpOnly` `.115.com` Cookie，零临时文件、不进前端 JS、不回显明文。中途重新运行 `pnpm dev:setup cookie` 更新文件后，执行 `pnpm playwright:115-debug tab-new 'https://115.com/web/lixian/master/#/drive'` 即可重新触发注入。
- **默认防误写护栏**：`initPage` 会自动拦截 115 网盘写接口（新建、移动、重命名、删除、回收站、离线写、上传、转码提交与 OSS 写入）并返回 HTTP 403；仅在明确需要写操作调试时显式设置 `MASTER_115_ALLOW_WRITES=1`。
- **账号级请求闸门**：`initPage`、`PlaywrightBrowser` 与 `debugSetup` 会在上下文安装 `installPlaywrightRequestGate`，所有受控的 115 API/媒体/OSS 请求共享默认 1 req/s 串行、每日预算、45 分钟 429/770004/405 冷却、911/登录阻塞与 4×→2×→1× 恢复曲线；状态保存在 `~/.config/115master/playwright-request-gate.json`（`0600`）。该状态与 MCP/Monkey 分开，边界与残余风险见[请求限制闸门](request-limit-gate.md)。

### 安全约束

- Cookie 仅保存在仓库外的 `~/.config/115master/credentials.env`（`0600`），严禁写入仓库、添加 `VITE_` 前缀或注入 Vite 客户端模块 / 页面 UI。
- `pnpm playwright:115-debug` 内置拦截并拒绝 `cookie-set`、`cookie-list`、`cookie-get`、`state-save`、`request-headers`、`request` 与 `tracing-start`，防止真实账号 `HttpOnly` Cookie、原始 `Cookie` 请求头或 trace 被回显或落盘。
- 调试结束后运行 `pnpm clean:artifacts` 清理仓库下生成的 `.playwright-cli/` 快照与日志产物，避免将含真实账号信息的截图/快照留存或提交到仓库。
