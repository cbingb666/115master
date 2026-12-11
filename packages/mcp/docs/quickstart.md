# 快速开始

## 安装

需要 Node.js 22.19 或更高版本，推荐 Node.js 24。在运行 MCP 客户端的机器上全局安装并检查版本。[npm 包](https://www.npmjs.com/package/@115master/mcp)

```bash
npm install -g @115master/mcp
115master-mcp --version
```

升级时再次运行 `npm install -g @115master/mcp`，然后重启 MCP 客户端。

### 从源码安装

开发 MCP 时，在仓库根目录构建并打包。

```bash
pnpm install
pnpm exec turbo run build --filter=@115master/mcp
pnpm --dir packages/mcp pack --pack-destination /tmp
```

将 `pnpm pack` 输出的 `.tgz` 路径传给 `npm install -g`。安装包包含 MCP 服务端和登录页面。

## 登录

```bash
115master-mcp login --method page
115master-mcp status
```

在打开的页面中扫码或输入账号密码，完成必要的验证。登录成功后可关闭页面。无法自动打开浏览器时，使用终端显示的链接；也可传入 `--no-open`。

浏览器在另一台局域网设备时，运行 `115master-mcp login --method bridge`，MCP 会自动选择局域网地址和空闲端口。打开返回的链接即可，无需配置网络参数或 SSH 转发。权限和特殊网络配置见[局域网跨设备 bridge](authentication.md#局域网跨设备-bridge)。

## MCP 客户端配置

Codex、Claude Code、Claude Desktop、DeepSeek Harness 的具体命令和配置位置见[客户端接入指南](clients.md)。不同客户端格式不同，以下 JSON 仅适用于使用 `mcpServers` 格式的客户端。

在客户端的 MCP 配置中添加 stdio 服务：

```json
{
  "mcpServers": {
    "115master": {
      "command": "115master-mcp",
      "args": []
    }
  }
}
```

如果客户端找不到全局命令，填写 `115master-mcp` 的绝对路径，或使用 `node` 加已安装包的 `dist/cli.js` 绝对路径。源码开发时：

```json
{
  "mcpServers": {
    "115master": {
      "command": "node",
      "args": ["/your/repository/packages/mcp/dist/cli.js", "--read-only"]
    }
  }
}
```

默认命令等同于 `serve`。服务使用 stdin/stdout 交换 MCP 消息，诊断写入 stderr。没有远程 MCP HTTP 端点；回环 HTTP 承载独立登录、本机 bridge 和临时下载代理，发起 bridge 登录时按需开启的局域网端口仅用于加密配对。

要上传或保存文件，在启动参数中授权对应目录，例如：

```bash
115master-mcp --upload-root /your/uploads --download-root /your/downloads
```

这两个参数均可重复指定。目录须已存在，下载路径必须在授权目录内且不能覆盖已有文件。`files_download_to` 立即返回任务标识；使用 `downloads_status` 查询到 `completed` 且 `verified: true` 后，才表示文件已通过大小与 SHA-1 校验。`downloads_cancel` 可取消当前连接创建的任务。下载路径和临时链接均位于 MCP 主机；远程客户端需另行取回主机上的文件。

## 多个独立账号

每个数据目录保存一个账号。不同账号配置不同 `--data-dir`，登录命令与客户端启动参数必须一致：

```bash
115master-mcp login --data-dir /your/private/account-a
115master-mcp serve --data-dir /your/private/account-a
```

POSIX 上该目录须仅当前用户可访问；不要使用公共 `/tmp` 本身作为数据目录。
