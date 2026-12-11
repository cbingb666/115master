# 115Master MCP

通过 MCP 客户端使用 115 网盘。支持本地 stdio、独立网页登录、115Master 浏览器登录态导入，以及文件、离线任务、上传、解压、标签和媒体接口。

从 npm 安装需要 Node.js 22.19 或更高版本，推荐 Node.js 24。[npm 包](https://www.npmjs.com/package/@115master/mcp)

```bash
npm install -g @115master/mcp
115master-mcp login --method page
115master-mcp status
```

- [快速开始与客户端配置](docs/quickstart.md)
- [接入 Codex、Claude 与 DeepSeek Harness](docs/clients.md)
- [登录、浏览器 bridge 与凭据管理](docs/authentication.md)
- [工具使用、上传与本机下载](docs/tools.md)
- [请求频控与分页保护](docs/request-control.md)
- [现有 API 覆盖表](docs/api-coverage.md)
- [兼容性与故障排查](docs/troubleshooting.md)
- [真实服务联调记录](docs/live-integration.md)

默认开放读写能力。使用 `--read-only` 只开放读取网盘的业务工具；认证管理仍然可用。请在客户端确认工具调用对象和操作内容。

上传需通过 `--upload-root` 授权读取本机目录；下载到 MCP 主机需通过 `--download-root` 授权写入目录。两者都可重复指定，默认不开放本机文件传输。下载使用后台任务，大小与 SHA-1 校验通过后才生成最终文件。
