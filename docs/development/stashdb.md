# 在本地调试 StashDB

通过 `pnpm dev:setup stashdb` 在用户级凭据文件 `~/.config/115master/credentials.env` 配置一次后，每次运行 `pnpm --silent stashdb` 就能直接发送一次 GraphQL 请求，同时 `pnpm dev` 下偏好设置、长廊/影库与播放器也会自动使用该密钥查询影片信息。命令执行完即退出，修改配置后下次调用生效。

## 配置

运行 `pnpm dev:setup stashdb`（或 `pnpm dev:setup` 菜单，详见[开发环境凭据配置](../../CONTRIBUTING.md#开发环境凭据配置)），按提示填写 `STASHDB_API_KEY` 与可选的 `STASHDB_ENDPOINT`。留空端点时使用默认端点 `https://stashdb.org/graphql`。自定义服务需要完整的 HTTPS GraphQL 地址；本机模拟服务可用 `http://127.0.0.1`。

凭据文件默认位于 `~/.config/115master/credentials.env`（支持 `XDG_CONFIG_HOME` 与 `MASTER_115_CREDENTIALS_FILE` 覆盖，权限 `0600`）。旧版仓库根目录 `.env.local` 已不再读取，请直接重新运行 `pnpm dev:setup stashdb` 配置。

同名进程环境变量优先。如果通过进程环境指定端点，必须同时提供对应的密钥，防止将文件中的密钥发给另一个服务。请勿把密钥写入命令行、聊天记录或 agent 的环境。

## 发起请求

在仓库根目录运行以下命令验证连接。这个查询只返回当前用户的类型。

```bash
pnpm --silent stashdb <<'JSON'
{"query":"query { me { __typename } }"}
JSON
```

标准输入接受一个 JSON 对象，包含 GraphQL 文档 `query`、可选对象 `variables` 和可选字符串 `operationName`。请求不能覆盖端点和请求头。执行写入时，将 `mutation` 文档放入 `query` 字段。写入会修改上游数据，agent 只能执行用户授权的操作。

命令在内部添加 `ApiKey` 请求头，只向标准输出写入 JSON。业务结果在 `data` 中。包含完整端点或 API Key 的字符串会被替换为 `null`，包含这些值的字段名会被移除。其他业务数据仍可能含有个人信息。

同一系统账号下，能读 `~/.config/115master/credentials.env` 的进程依然有权访问文件。需要强制隔离时，应通过操作系统权限或沙箱限制 agent 的文件访问，并让受信任的命令单独获得读取权限。

## 排查错误

命令出错时以非零状态退出，`errors` 中只保留固定错误码。写入超时或只返回部分结果时，先查询实际状态，避免重复写入。

| 错误码 | 排查方向 |
| --- | --- |
| `MISSING_API_KEY` | 由开发者确认已填写并保存 `STASHDB_API_KEY` |
| `INVALID_CONFIG` | 检查文件读取权限、端点格式和进程环境变量是否配套 |
| `INVALID_REQUEST` | 检查 JSON 字段和请求大小，最大 64 KiB |
| `UNAUTHORIZED` | 由开发者确认 API Key 和账号权限 |
| `GRAPHQL_ERROR` | 检查操作、变量和上游 schema，可能仍有部分数据 |
| `UPSTREAM_UNREACHABLE` | 检查上游状态、重定向或 10 秒超时 |
| `UPSTREAM_INVALID` | 检查响应格式和大小，最大 4 MiB |
