# 让 agent 在本地调试 StashDB 读写

开发者启动独立的 Node.js 进程，由它向指定端点发送 GraphQL 请求并添加 `ApiKey` 请求头。agent 只需要本机 Unix socket 的路径，可以执行查询和写入。调试工具不向浏览器、用户脚本或构建任务注入配置。

**能连接 socket 的进程都能使用这把密钥的读写权限。** 建议使用专用测试账号。写入会修改上游数据。不要把 socket 放进公共可访问的目录。

## 开发者配置

以下步骤适用于 Linux。让 agent 使用无提权权限的独立账号。两个账号需加入同一个专用组，示例组名为 `stashdb-debug`。也可以用沙箱隔离开发者的文件和进程，只向 agent 开放 socket。与开发者同账号且能自由访问本机的 agent 仍可直接读文件，Git 忽略规则和仓库指令无法阻止这一点。

1. 在开发者的终端，从可信版本核对服务脚本和空模板。从仓库根目录把它们复制到 agent 无权读写的私有目录。

   ```bash
   dir="$HOME/.config/115master/stashdb"
   mkdir -p "$dir"
   chmod 700 "$dir"
   cp scripts/stashdb-bridge.mjs "$dir/"
   (umask 077 && cp -n scripts/stashdb.env.example "$dir/stashdb.env.local")
   ```

2. 用本地编辑器打开 `$HOME/.config/115master/stashdb/stashdb.env.local`。只在此文件中填写以下变量，不要导出到 agent 的环境中。

   | 变量 | 填写内容 |
   | --- | --- |
   | `STASHDB_ENDPOINT` | 完整的 HTTPS GraphQL 地址，例如 `https://stashdb.example.invalid/graphql`。本机模拟服务可用 `http://127.0.0.1`。 |
   | `STASHDB_API_KEY` | 对应服务的 API Key |

3. 为本次调试创建 socket 目录。以下命令让 socket 继承专用组。如果使用同账号沙箱，删除 `chgrp` 和 `chmod` 两行，保留临时目录的私有权限。

   ```bash
   (
     set -e
     cd "$HOME/.config/115master/stashdb"
     run_dir=$(mktemp -d /tmp/stashdb.XXXXXXXX)
     chgrp stashdb-debug "$run_dir"
     chmod 2710 "$run_dir"
     export STASHDB_SOCKET="$run_dir/bridge.sock"
     printf '%s\n' "$STASHDB_SOCKET"
     node --env-file=stashdb.env.local stashdb-bridge.mjs
   )
   ```

4. 服务启动后，仅把输出的 socket 路径交给 agent。调试结束后按 Ctrl+C 停止服务。修改配置后需重新启动。

## agent 发起请求

在仓库根目录将 `STASHDB_SOCKET` 设为开发者提供的绝对路径。以下查询只验证当前用户的类型。

```bash
export STASHDB_SOCKET=/tmp/stashdb.XXXXXXXX/bridge.sock
pnpm --silent stashdb <<'JSON'
{"query":"query { me { __typename } }"}
JSON
```

每次从标准输入传入一个 JSON 对象，包含 GraphQL 文档 `query`、可选对象 `variables` 和可选字符串 `operationName`。执行写入时，将 `mutation` 文档放入同一个 `query` 字段。请求不能覆盖端点和请求头。

标准输出为 JSON，业务结果在 `data` 中。服务将包含完整端点或 API Key 的字符串替换为 `null`，移除包含这些值的字段名。其他业务数据仍可能含有个人信息。

出现错误时，命令以非零退出码结束，`errors` 中只保留固定错误码。写入超时或只返回部分结果时，先查询实际状态，避免重复写入。

| 错误码 | 排查方向 |
| --- | --- |
| `BRIDGE_UNAVAILABLE` | 确认服务已启动，socket 路径和权限正确 |
| `INVALID_REQUEST` | 检查 JSON 字段和请求大小，最大 64 KiB |
| `UNAUTHORIZED` | 由开发者确认 API Key 和账号权限 |
| `GRAPHQL_ERROR` | 检查操作、变量和上游 schema，可能仍有部分数据 |
| `UPSTREAM_UNREACHABLE` | 检查上游状态、重定向或 10 秒超时 |
| `UPSTREAM_INVALID` | 检查响应格式和大小，最大 4 MiB |
