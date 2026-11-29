# 115 文件评分 API 文档

## 概述

以下示例中的账号、文件、目录及 ID 均为虚构数据。

115 网盘允许为普通文件和目录设置 1 到 5 星评分或清除评分。写操作只使用一个 Web API，支持批量提交。

- `POST https://webapi.115.com/files/score` 用于设置或清除文件与目录评分。
- 评分读取没有独立端点，字段内嵌在文件列表（`GET /files` 等）和单项属性（`GET /category/get`）响应的 `score` 字段中。

文件评分独立于收藏（`/files/star`），也独立于 115 影音库条目的外部媒体评分（`/multimedia/listen` 和 `/multimedia/watch` 中的 `rating[1..6]`）。

> 调研日期为 2026-11-29。范围限定为非 OpenAPI 路径。证据来自 115 官方网页端源码（本地备份及线上 CDN）与社区开源实现（`ChenyangGao/p115client`、`deadblue/elevengo`、`deadblue/py115`、`ww-xb/Notdisk`）。

---

## API 接口

### 1. 设置或清除文件评分 `POST /files/score`

```http
POST https://webapi.115.com/files/score
Content-Type: application/x-www-form-urlencoded
```

请求需要有效的 115 登录 Cookie。

| 参数      | 类型   | 必填 | 说明                                                            |
| --------- | ------ | ---- | --------------------------------------------------------------- |
| `file_id` | string | 是   | 文件 ID（`fid`）或目录 ID（`cid`），批量操作用英文逗号 `,` 拼接 |
| `score`   | number | 是   | 评分值，官方 UI 取值 0 到 5，0 表示取消评分                     |

单项评分（文件或目录）请求体如下。

```text
file_id=201&score=4
```

批量评分（可混传文件与目录 ID）请求体如下。

```text
file_id=201,202,203&score=5
```

取消评分请求体如下。

```text
file_id=201&score=0
```

成功响应示例如下。

```json
{
  "state": true,
  "error": "",
  "errno": ""
}
```

| 字段    | 类型    | 说明                             |
| ------- | ------- | -------------------------------- |
| `state` | boolean | 请求是否成功                     |
| `error` | string  | 错误信息，成功时为空字符串       |
| `errno` | string  | 错误码，成功时为空字符串或数字 0 |

失败时 `state` 为 `false`，`error` 包含错误信息。官方网页端在 `error` 为空时显示 `"设置失败"`。

---

## 评分取值与边界行为

| `score` | 官方 UI 含义       |
| ------- | ------------------ |
| `0`     | 清除评分（不评分） |
| `1`     | 1 星               |
| `2`     | 2 星               |
| `3`     | 3 星               |
| `4`     | 4 星               |
| `5`     | 5 星               |

服务端解析与官方网页端渲染存在两处差异。

1. 社区 `p115client` 的实测记录表明，服务端接受任意整数，不把输入限制在 0 到 5。传入字符串时服务端会尝试解析为整数，解析失败按 0 处理。当 `score <= 0` 时，网页端不显示星星。
2. 官方网页端在更新 DOM 时按 `for (var i = 0; i < score; i++)` 循环拼接星形评分图标，不截断大于 5 的数值。写入调用方应把 `score` 限制在 0 到 5 的整数范围内。

---

## 读取评分

115 不提供单独的评分查询接口，读取评分直接消费现有接口返回的 `score` 字段（整数，0 表示未评分）。

### 1. 文件列表接口

`GET https://webapi.115.com/files`、`aps.115.com/natsort/files.php` 与 `proapi.115.com/{app}/2.0/ufile/files` 响应的 `data[]` 中，文件和目录项均返回 `score` 字段。

```json
{
  "fid": "201",
  "n": "示例文档.docx",
  "score": 4
}
```

```json
{
  "cid": "301",
  "n": "示例目录",
  "score": 5
}
```

### 2. 单项属性接口

`GET https://webapi.115.com/category/get?cid=<fid|cid>` 在返回单个文件或目录属性时同样包含 `score` 字段。官方网页端右侧详情面板通过该接口读取 `_data.score` 初始化评分组件。

---

## 能力边界与适用范围

| 维度                      | 状态          | 说明                                                                                                                                                                                          |
| ------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 适用对象                  | 文件与目录    | 官方前端读取选中项的 `file_id \|\| cate_id` 统一传入 `file_id`，支持文件与目录混合批量评分                                                                                                    |
| 菜单权限范围              | 常规文件/目录 | 官方 `OPTPermission` 对常规单选和多选文件及目录开放 `file_score`，回收站（`rb`、`rbfile`）与违规文件（`illegalfile`）不包含该操作                                                             |
| App 端与 `proapi` 接口    | 未发现        | 官方前端与社区逆向库（含 `proapi.115.com/{app}/2.0/ufile/*`）均未发现独立于 `webapi.115.com/files/score` 的评分写接口                                                                         |
| 按评分排序                | 不支持        | `GET /files`、`GET /files/search`、`POST /files/order` 的 `o` 与 `user_order` 仅支持 `file_name`、`file_size`、`file_type`、`user_utime`、`user_ptime`、`user_otime` 及收藏列表的 `star_time` |
| 按评分筛选                | 不支持        | `GET /files` 与 `GET /files/search`（含 App 端对应接口）均无 `score` 筛选参数，按星级筛选或排序只能在已拉取列表上本地处理                                                                     |
| 操作事件（Life Behavior） | 未发现        | 行为事件枚举包含 `star_image` 与 `star_file`，未见评分事件类型                                                                                                                                |

---

## 工程实践与仓库实现

`POST /files/score` 支持逗号拼接多个 ID。官方网页端直接提交 `ids.join(",")`，社区 `p115client.tool.edit.update_score` 默认按 `batch_size = 1000` 分批。本仓库的 `FileApiClient.scoreFiles()` 同样按 `SCORE_FILES_BATCH_SIZE`（`1000`）顺序分片，在前一批返回 `state = false` 时停止后续批次，并支持通过 `AbortSignal` 取消。写入参数用 `FileScore` 约束在 0 到 5；读取端在 `FileInfoSchema` 与 `FilesItemSchema` 中宽容解析任意整数并把空白字符串归一化为 `undefined`。

相关源码与测试如下。

- Client 实现见 [client.ts](../src/clients/file/client.ts)
- 请求类型与常量见 [req.ts](../src/clients/file/req.ts)
- 响应类型见 [res.ts](../src/clients/file/res.ts)
- 响应校验见 [schema.ts](../src/clients/file/schema.ts)
- 列表实体见 [entity.ts](../src/share/entity.ts)
- 单元测试见 [score.test.ts](../src/__tests__/score.test.ts) 与 [file-info.test.ts](../src/__tests__/file-info.test.ts)
- MCP 工具见 [files.ts](../../mcp/src/tools/files.ts) 与 [tools.test.ts](../../mcp/src/tools/tools.test.ts)

---

## 调研证据与社区实现对照

### 官方前端源码证据

- [core-min.js](../../../backup/115/cdnres.115.com/site/static/js/wl_disk2014/min/core-min.js?_vh=d376e38_91)（与线上 `https://cdnres.115.com/site/static/js/wl_disk2014/min/core-min.js` 一致）定义了 `Core.FileAjax.BatchSetFilesScore(ids, score, callback)`。该方法通过 `UA$.ajax` 向 `PAGE_PATHS.UAPI`（`//webapi.115.com`）发起 `POST /files/score`，表单体为 `{ file_id: ids, score: score }`。
- 同一文件的 `Core.FileConfig.OPTPermission` 为常规单选与多选文件及目录开放 `file_score`，回收站与违规文件不具备该权限。
- 线上 `https://cdnres.115.com/site/static/js/wl_disk2014/min/main-wl-2014-min.js` 的详情面板调用 `Core.FileAPI.getAttributeHtml`，请求 `GET /category/get` 获取 `_data.score`。点击 `star="0"` 到 `"5"` 时拼接 `file_id || cate_id` 调用 `BatchSetFilesScore`，成功后更新列表项 `score` 属性并重新渲染 `.score-stars`。

### 社区开源实现对照（不含 OpenAPI）

| 项目                                 | 评分写接口 | 实现要点                                                                                                                                                                                      |
| ------------------------------------ | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ChenyangGao/p115client`（及衍生仓） | 支持       | `P115Client.fs_score_set` 调用 `POST https://webapi.115.com/files/score`，`p115client.tool.edit.update_score` 默认按 `batch_size=1000` 分批并发提交，`p115client.tool.attr` 透传 `score` 字段 |
| `deadblue/elevengo`（Go）            | 未实现     | 仅实现收藏 `/files/star` 与标签，未封装评分接口                                                                                                                                               |
| `deadblue/py115`（Python）           | 未实现     | 仅实现收藏 `/files/star` 与标签，未封装评分接口                                                                                                                                               |
| `ww-xb/Notdisk`                      | 未实现     | API 映射仅包含收藏，未记录评分接口                                                                                                                                                            |

---

## 未确认项

- 服务端对单次请求中 `file_id` 数量或表单体积的精确硬上限尚未实测确认，目前采用社区验证的分片值 `1000`。
- 失败场景下的具体 `errno` 细分枚举（如无效 ID、无权限、回收站文件）尚未动态采样，通用会话失效与风控码由 `BaseApiClient.handle()` 统一处理。
- 批量提交中部分 `file_id` 无效时，服务端是整体失败还是部分生效尚未动态验证。
