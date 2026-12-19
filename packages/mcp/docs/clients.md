# 接入 Codex、Claude 与 DeepSeek Harness

以下配置于 2026-11-10 按客户端官方文档核对。115Master MCP 使用本地 **stdio**，由客户端启动进程，不需要另开终端运行 `serve`。网页登录地址和 bridge 地址都不是 MCP 服务端点，不能填入客户端的 HTTP URL。

## 先安装并登录

从 npm 全局安装 `@115master/mcp`。[安装步骤](quickstart.md#安装)

检查 CLI 版本并登录 115。

```bash
115master-mcp --version
115master-mcp login --method page
115master-mcp status
```

浏览器已经登录 115 时，也可以用 `115master-mcp login --method bridge`，并在新版 115Master 用户脚本页面确认授权。两种方式选其一，详见[登录与凭据管理](authentication.md)。

在实际运行 MCP 子进程的机器和系统用户下安装、登录。桌面客户端、SSH 执行环境、容器可能位于不同机器；独立登录页（`page`）默认要求浏览器与 MCP 在同一台机器（或通过 SSH 转发），而 `bridge` 默认使用 `--bridge-host auto`，支持同一局域网内跨设备配对（无可用局域网地址时回退本机回环），详见[局域网跨设备 bridge](authentication.md#局域网跨设备-bridge)。

下面先用 `--read-only` 验证读取能力。需要完整读写工具时移除此参数；上传另需添加 `--upload-root`，下载到 MCP 主机另需添加 `--download-root`，见[文件传输工具](tools.md)。客户端配置不需要 Cookie、密码或 115 API Key。

## Codex

通过 CLI 添加本地服务：

```bash
codex mcp add 115master -- 115master-mcp --read-only
codex mcp list
```

也可以在 `~/.codex/config.toml` 中追加以下配置；如果已有同名条目，修改原条目即可：

```toml
[mcp_servers.115master]
command = "115master-mcp"
args = [ "--read-only" ]
```

CLI 与手动编辑选一种。重新打开 Codex 会话，CLI 中用 `/mcp` 查看连接。需要指定凭据目录时，将参数改为 `args = ["--read-only", "--data-dir", "/absolute/private/115master"]`，并先用相同目录完成登录。

115 登录使用本包的 `login` 命令或 `auth_login` 工具，不使用 `codex mcp login` 的 OAuth 流程。配置依据：[Codex 官方 MCP 文档](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)。

## Claude Code

添加为当前用户的跨项目服务：

```bash
claude mcp add --transport stdio --scope user 115master -- 115master-mcp --read-only
claude mcp get 115master
```

重新打开 Claude Code，在会话中输入 `/mcp` 查看状态。`--scope user` 配置保存在用户配置中；如果希望项目共享，可使用 `--scope project`，由 CLI 写入项目的 `.mcp.json`。

等价的项目配置如下。与已有 `mcpServers` 合并，不要覆盖其他服务：

```json
{
  "mcpServers": {
    "115master": {
      "type": "stdio",
      "command": "115master-mcp",
      "args": ["--read-only"]
    }
  }
}
```

项目配置可以共享命令，但不应包含个人凭据、真实 Cookie 或账号数据。配置依据：[Claude Code 官方 MCP 文档](https://code.claude.com/docs/en/mcp)。

## Claude Desktop

在应用的 Settings → Developer → Edit Config 打开配置文件，合并以下条目后完全退出并重新打开应用：

```json
{
  "mcpServers": {
    "115master": {
      "command": "115master-mcp",
      "args": ["--read-only"]
    }
  }
}
```

这是桌面应用的本地 MCP 配置，不是 Claude 网页的远程连接器。桌面应用找不到命令时，使用下文的绝对路径配置。操作依据：[MCP 官方本地服务接入指南](https://modelcontextprotocol.io/docs/develop/connect-local-servers)。

## DeepSeek Harness

这里指 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)。

### Web / Desktop 设置界面

在 Settings 中找到 MCP 服务管理，新增一个服务：

| 字段                | 值                                                              |
| ------------------- | --------------------------------------------------------------- |
| 服务名 / serverName | `115master`                                                     |
| transport           | `stdio`                                                         |
| command             | `115master-mcp`                                                 |
| args                | `["--read-only"]`，若是逐项输入界面则添加一个参数 `--read-only` |
| enabled             | 开启                                                            |
| env                 | 无需添加 115 Cookie 或密码                                      |

保存后查看连接状态，可使用管理界面的 probe / restart 操作检查或重启。Settings 修改由内置 MCP manager 管理，详见[官方 manager 文档](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-manager/README.md)。

### Cordis YAML 配置

没有管理界面、或需要手动维护配置时，在所用 profile 的 `cordis.patch.yml` 中追加一个客户端条目：

```yaml
- id: mcp-115master
  name: '@deepseek-ai/dsh-mcp-client'
  config:
    serverName: 115master
    transport: stdio
    command: 115master-mcp
    args: [--read-only]
```

profile 目录位于 `$DSH_HOME/profiles/<profile>`；例如 Web profile 使用其中的 `web/cordis.patch.yml`。保留原有 YAML 条目，保存后重新启动该 profile。层级与目录依据：[官方 CLI profile 文档](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/README.md#profiles)。

不要同时通过 Settings 和 YAML 注册同名服务。上述独立客户端条目避免替换 manager 的整张 `servers` 映射。连接成功后工具名带有服务器前缀，例如 `mcp__115master__files_list`。配置依据：[官方 MCP client 文档](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md)。

## 桌面客户端找不到命令

使用 fnm、nvm 等管理 Node 时，桌面客户端可能不继承终端的 PATH。即使填写了 `115master-mcp` 的绝对路径，其启动脚本仍可能找不到 `node`；可以直接用 Node 的绝对路径启动 CLI。

在已经安装本包的 Node 环境中运行：

```bash
node -p 'process.execPath'
npm root -g
115master-mcp status
```

第一项是 Node 路径；第二项目录下的 `@115master/mcp/dist/cli.js` 是 CLI 文件。第三项显示实际使用的数据目录。将下列示例中的占位路径全部替换为这些实际路径；不要原样复制占位路径，也不要假设配置文件会展开 `~` 或 `$HOME`。

```json
{
  "mcpServers": {
    "115master": {
      "command": "/absolute/path/to/node",
      "args": [
        "/absolute/global/node_modules/@115master/mcp/dist/cli.js",
        "--read-only",
        "--data-dir",
        "/absolute/private/115master"
      ]
    }
  }
}
```

Codex 的 TOML、DeepSeek Harness 的 YAML 或设置界面同样填写这组 `command` 和 `args`。Windows JSON 路径可使用正斜杠，或将反斜杠写成 `\\`。登录命令与客户端必须指向相同数据目录，否则会连接成功但显示未登录。

## 验证实际工具调用

连接后向客户端发送：

> 请使用 115master MCP，依次调用 auth_status、user_info，以及 files_list（cid 为字符串 "0"，limit 为 1）。仅汇报各项成功或失败，不展示账号、文件名或完整响应，也不要修改网盘内容。

检查客户端确实出现工具调用记录，而不是只输出文字回答。`auth_status` 应返回 `authenticated: true`；另外两项应成功返回。客户端可能给工具名添加前缀，这是正常的。上述提示限制最终展示内容，但工具响应仍会进入客户端会话；不要把原始响应、截图或会话日志提交进仓库。

登录状态检查成功只证明凭据可用；工具被发现并实际调用成功，才证明客户端接入完成。仓库的[真实联调记录](live-integration.md)记录了官方 SDK stdio 调用结果，不代表已在上述每个客户端分别完成端到端验收。
