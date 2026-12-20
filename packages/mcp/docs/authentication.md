# 登录与凭据管理

## 在 MCP 客户端选择登录方式

助手每次发起登录前，都必须先询问本次使用独立登录页（`page`），还是从已安装 115Master 的浏览器导入登录态（`bridge`）。等待用户明确选择后，助手才能调用 `auth_login` 并提供浏览器链接。登录失效后重新登录也需要再次询问，不能自动沿用上次选择。

`auth_login` 的 `method` 参数为必填项，无默认值。CLI 的 `login` 命令仍默认使用 `page`。

## 独立登录页

运行 `115master-mcp login --method page`，或者在 MCP 客户端调用 `auth_login`，参数为 `{"method":"page"}`。

独立页面与 115Master 使用同一登录组件，支持扫码、账号密码、图片验证码、短信、异常验证和账号状态处理。账号密码仅在本地页面与 115 认证请求中使用，不进入 MCP 工具参数或结果，也不持久化。手机绑定、找回密码和申诉需在官方页面完成后回到登录页重试。

登录页绑定 `127.0.0.1` 的随机端口，链接有效期 15 分钟。请使用运行 MCP 的同一台电脑打开；刷新已清除令牌的页面后，需要重新发起登录。

## 从当前浏览器导入

1. 在浏览器安装包含 MCP bridge 的新版 115Master 用户脚本，并在 115 登录。
2. 运行 `115master-mcp login --method bridge`，或调用 `auth_login`，参数为 `{"method":"bridge"}`。
3. 打开的 MasterApp 页面显示授权说明；点击确认后才读取和提交登录 Cookie。取消不会提交。
4. Node 验证账号有效后保存登录态；无效导入保留原有会话。

Bridge 只传递 115 域内允许的登录 Cookie：`UID`、`CID`、`SEID`、`KID`。它使用一次性配对链接，默认自动选择 MCP 设备的局域网地址及空闲端口；没有可用局域网地址时使用回环地址。不读取浏览器 Cookie 数据库，不将 Cookie 放入聊天或剪贴板。此方式为一次性导入，不持续监控浏览器登录变化。

ScriptCat 和 Tampermonkey 的 Cookie API 与权限要求不同，尤其 HttpOnly Cookie 访问可能受版本限制。遇到“没有可用的 115 登录凭据”或“无法读取 115 登录凭据”时，检查脚本管理器授权或改用独立登录页。

## 局域网跨设备 bridge

当 MCP 在服务器、浏览器在另一台局域网电脑时，可以直接连接，无需 SSH 转发。需要同时更新 MCP 和 115Master 用户脚本；旧脚本不支持局域网加密配对。

在 **MCP 所在设备**运行，无需填写 IP、端口或回调地址：

```bash
115master-mcp login --method bridge
```

1. 保持命令运行，把终端生成的完整 `https://115.com/web/lixian/master/#/mcp?...` 链接在另一台电脑的浏览器打开。命令不会自动打开服务器上的浏览器。
2. 页面应显示「连接局域网 MCP」和自动选择的目标地址。核对这是 MCP 所在设备后点击「确认发送凭据」，允许脚本管理器读取 115 Cookie 和访问该地址。
3. 终端和页面显示成功后，运行 `115master-mcp status` 验证。凭据保存在 MCP 所在设备；登录和客户端必须使用相同的 `--data-dir`。

MCP 客户端也无需追加网络参数，调用 `auth_login`，参数 `{"method":"bridge"}` 即会返回同样的浏览器登录链接。升级后重启客户端的 MCP 进程即可。服务仅在发起 bridge 登录时监听局域网端口。

### 多网卡与固定端口

自动选择优先使用名称可识别的以太网或 Wi-Fi 网卡，跳过常见 Docker、虚拟机和 VPN 虚拟接口，仅选择私网 IPv4。多块网卡按稳定顺序选择，但无法保证所选网络一定能被浏览器设备访问；容器、特殊网卡名称或多网段环境可以手动覆盖。网络地址变化后重启 MCP，让它重新选择。

以下为可选配置，通常不需要。地址仅为示例：

```bash
# 只固定端口，地址仍自动选择
115master-mcp login --method bridge --bridge-port 45115

# 手动选择可从浏览器访问的网卡地址
115master-mcp login --method bridge --bridge-host 192.168.1.10

# 仅允许同机浏览器连接
115master-mcp login --method bridge --bridge-host loopback
```

`--bridge-host` 支持 `auto`（默认）、`loopback` 或 `10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16` 内的规范 IPv4。手动地址必须属于 MCP 设备；暂不接受域名、IPv6、公网地址或 `0.0.0.0`。`--bridge-port` 范围 1–65535，省略时由系统分配空闲端口。固定端口便于设置防火墙，仅需允许浏览器设备访问该 TCP 端口；它不是 Vite 开发端口，也不是 MCP HTTP 端点。同一固定端口只能供一个正在配对的进程使用。

需要在 MCP 客户端中使用这些可选配置时，将参数追加到现有 stdio `args`，保留 `--data-dir`、`--upload-root` 等参数，再重启 MCP 进程。

局域网 bridge 不会对外开放独立登录页、验证码或下载代理；`page` / `auth_verify` 仍要求同机浏览器或 SSH 转发。

### 配对与传输

局域网端口只提供加密 bridge 和不含账号信息的 `/health` 连通性检查。浏览器在 HTTPS 的 115Master 页面内使用 AES-256-GCM 加密 Cookie；HTTP 请求不包含明文 Cookie 或配对密钥，成功回执也需要通过认证。密钥仅在本次登录链接的 `#` 片段内交付，页面读入后立即移除。请通过可信方式打开链接，不要将完整链接发布、录屏或写入日志。

一次配对有效期 15 分钟。通过消息认证后的提交仅处理一次；验证 115 登录成功后才替换已有凭据，失败保留原凭据。成功或到期后关闭局域网监听；重新发起会撤销该进程的上一次配对，`auth_logout` 也会撤销配对。丢失成功回执时先运行 `status`，不要把网络错误直接当作登录失败。

为兼容用户各自的局域网地址，包含此功能的用户脚本声明 `@connect *`，会扩大脚本管理器允许的跨域目标范围。Bridge 自身只接受上述私网 IPv4 或原有回环地址，要求用户点击确认，禁止请求重定向。更新脚本时需要接受新的权限；浏览器或管理器若继续询问本地网络、目标地址访问权限，也需允许才能连接。

## 检查、验证与退出

- `auth_status` / `115master-mcp status`：检查保存的会话，返回登录状态，不返回 Cookie。
- `auth_verify`：遇到 `action: "verify"` 时打开已有会话的点选验证码页。完成后先核对原操作结果，再决定是否重试。
- `auth_logout` / `115master-mcp logout`：清除 MCP 本机凭据，不调用 115 远程退出，不影响浏览器登录。
- `action: "relogin"`：再次询问用户本次登录方式，明确选择后调用 `auth_login`。

CLI 的 `status` 默认以可读格式显示登录状态、账号 ID、在线验证结果及数据目录。未登录时提供两种登录命令；无法连接 115 或读取凭据时显示“无法确认”，不将网络错误当作退出，也不清除凭据。

自动化脚本可使用 `115master-mcp status --json`：成功时保留 `authenticated` 和可选的 `userId` 字段；检查失败时返回经过脱敏的 `error` 对象并以状态码 1 退出。检查完成（包括未登录）以状态码 0 退出，脚本应读取 `authenticated` 判断是否已登录。`--json` 仅用于 `status`，不改变 MCP stdio 协议输出。

## 保存会话快照

`serve`、`login`、`status` 和 `logout` 支持 `--session-format`。使用同一会话的命令和 MCP 客户端应采用相同的格式与数据目录。

- `plain` 是默认格式。MCP 将 Cookie 明文写入 `cookies.json`。
- `encrypted` 将 Cookie 加密写入 `cookies.enc`，并将密钥保存在系统钥匙串。Linux 需要可访问的 Secret Service。

Linux 的默认数据目录为 `$XDG_DATA_HOME/115master-mcp`，未设置时为 `~/.local/share/115master-mcp`。macOS 的默认目录为 `~/Library/Application Support/115master-mcp`，Windows 为 `%LOCALAPPDATA%/115master-mcp`。加密格式默认使用该目录下的 `playwright` 子目录，以便读取已有的加密快照。用 `--data-dir` 指定其他目录。POSIX 下数据目录和快照文件的权限分别为 `0700` 和 `0600`。请将会话快照保存在自己控制的设备上。

在能访问原数据目录和系统钥匙串的账号下启动 MCP，可直接复用有效的加密快照。

```bash
115master-mcp serve --session-format encrypted
```

同一进程按顺序处理登录。写入时加锁，再原子替换快照文件。登录和配对开始时记录会话代次，提交时在锁内复查。另一进程退出或切换账号后，先前发起的登录及 Cookie 更新会停止写入。退出后保留空快照，用于撤销仍在处理的请求。使用同一目录的 MCP 客户端会在下一次工具调用前重新加载凭据。
