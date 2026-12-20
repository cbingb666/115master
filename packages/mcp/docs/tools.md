# 工具使用

服务提供 72 个业务工具，以及登录、请求状态、上传恢复和本机下载工具（默认共 82 个）。客户端通过 `inputSchema` 获取参数约束。[覆盖表](api-coverage.md)列出 API 与工具的对应关系。

## 常见流程

- 浏览与搜索：`files_list`、`files_search`、`files_info`。保留分页、排序及过滤参数，目录和文件 ID 使用字符串，根目录为 `"0"`。
- 文件整理：新建目录、移动、重命名、收藏、评分、快捷入口、标签管理和回收站操作。
- 离线任务：查询列表及配额，添加链接或 BT 任务、删除或清理任务；签名在服务内部获取。
- 压缩文件：查看状态、预解压、浏览目录、提交解压任务、查询进度及获取内部文件下载链接。
- 媒体：图片列表与信息、视频和字幕信息、加速转码、HLS 信息及原文件下载。

业务工具返回 `structuredContent.result`，并附带等价 JSON 文本。业务错误标记 `isError`；异常包含适用的 `code`、`action` 和 `retryable`。`retryable` 不代表已经自动重试；写操作失败应先查询远端结果。原始凭据字段不会进入结果。

分页工具在 `result` 之外提供可选 `pagination`；搜索短页或不可靠计数不代表已读完。默认启用共享请求间隔与冷却，`request_status` 可查看本地状态。参数边界、恢复规则及错误字段见[请求频控与分页保护](request-control.md)。

## 视频加速转码

`video_transcode_accelerate` 对单个视频提交 VIP 加速。传入视频 `pickcode` 和 `video_info` 返回的 `sha1`。`video_transcode_accelerate_paid` 使用相同参数，提交一次消耗 100 枫币的加速。

`video_transcode_candidates` 接收视频的 `pickcode`，返回同目录待转码总数 `count` 和可加速时的文件 ID 列表 `data`。将选中的 ID 以字符串数组 `file_ids` 传给 `video_transcode_accelerate_batch`，单次最多 50 个。只读模式保留候选查询。

提交成功后，通过 `video_info` 查看视频的转码状态。

## 安全密码确认

`trash_delete`（提供回收站项目 `ids`）和 `trash_empty` 不接收密码。调用后返回 `status: "pending"`、`operationId` 和本地确认页链接，此时尚未执行删除。

在运行 MCP 的同一台电脑打开链接，核对删除范围并输入六位安全密码。确认后仅执行一次；取消、过期、退出或切换账号后不能继续使用该请求。链接有效期为 5 分钟，MCP 进程必须保持运行。`archive_extract` 需要压缩包密码时设置 `passwordRequired: true`，也使用本地页面输入。

密码只用于该次 115 请求，不写入凭据或恢复文件，不进入 MCP 参数和响应。请勿把密码发送到聊天。客户端通过 `operation_status`（参数为 `operationId`）查询结果，可能返回 5 种 `status`：`pending` 为等待确认，`running` 为执行中，`complete` 的 `response` 包含成功结果或 `isError` 错误，`cancelled` 为已在确认页取消，`expired` 为请求已超时、被撤销或进程退出重启后不再保留原执行记录（作为正常响应返回，提示记录已过期或已撤销）。失败或网络中断时先核对网盘，再决定是否重新发起；写操作不会自动重放。

## 上传本地文件

启动时明确授权目录，可重复指定：

```bash
115master-mcp serve --upload-root /your/uploads --upload-root /your/another-folder
```

调用 `files_upload`：

```json
{ "path": "/your/uploads/example.mp4", "cid": "0" }
```

只允许读取授权目录内的普通文件，拒绝通过符号链接跳到目录外。上传文件内容会发送至 115 的上传服务。服务支持分片、进度通知及取消；客户端取消保留可恢复记录。

调用 `uploads_list` 找到 `resumeId`，再提供原文件、同一账号和同一目标目录：

```json
{ "path": "/your/uploads/example.mp4", "cid": "0", "resumeId": "00000000-0000-4000-8000-000000000001" }
```

以上恢复标识仅是格式示例，请使用真实工具返回值。恢复会校验文件大小和内容摘要，不允许替换文件或目标目录。失败保留 `resumeId`，同时返回脱敏后的 `code`、`action` 和 `retryable`。遇到 `relogin` / `verify` 先完成登录或安全验证；文件变化等不可重试错误需要先纠正原因。取消的任务可恢复，但不自动重试。成功后自动删除本地恢复记录；恢复文件位于数据目录的 `uploads/`，其中包含上传会话资料，应保持私密。

## 下载到 MCP 主机

启动时通过 `--download-root /your/downloads` 授权保存目录，可重复指定。默认没有本地写入权限，`--read-only` 不开放创建和取消下载工具。路径属于运行 MCP 的电脑；远程 MCP 的保存目录不在聊天客户端电脑上。

```json
{ "pickcode": "example-pickcode", "path": "/your/downloads/example.bin" }
```

将上述参数传给 `files_download_to`，工具立即返回 `downloadId`。用 `downloads_status({ downloadId })` 查询阶段、已下载字节和总大小；只有 `phase: "completed"` 且 `verified: true` 才表示文件大小、SHA-1 均已校验并保存。后台任务不依赖最初的工具调用持续连接，但 MCP 进程必须保持运行。

目标父目录必须已存在，目标文件不能存在，路径不能经过符号链接或进入 MCP 数据目录。下载先写临时文件，校验失败不会留下最终文件。使用 `downloads_cancel({ downloadId })` 取消当前连接发起的任务并清理临时文件；不删除已经完成的文件。退出登录会取消本进程活动下载。进程异常退出的任务显示 `interrupted`，不自动续传；确认旧任务结束后，用新的目标路径重新发起。

同时最多运行四个任务。下载长时间没有收到数据会失败，错误中保留适用的限流等待信息；遵守 `retryAfterSeconds` / `resumeAt`，不要循环重新发起任务。任务记录不保存下载签名链接或 Cookie。

## 下载链接

`files_download`、`files_download_pro`、`files_download_web` 与 `archive_download_file` 保留链接接口，均返回 `accessScope: "mcp-host"` 的本机短期代理链接。获取上游链接和实际传输使用一致的 User-Agent；所需下载 Cookie 由服务端保管，不会进入聊天。链接最长有效 5 分钟，且不超过上游认证期限。

保持 MCP 服务运行，在同一台电脑访问，支持单段 HTTP Range 和 HEAD。跨设备直接打开 `127.0.0.1` 链接不可用；AI 下载优先使用 `files_download_to`。不要把链接当永久地址。

## 只读模式

`--read-only` 不注册修改网盘的业务工具，保留账号登录、验证、本地退出和查询恢复记录。默认读写模式会标记破坏性操作，客户端应根据用户意图授权调用，尤其删除和清空回收站。
