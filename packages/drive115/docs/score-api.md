# 115 文件评分 API 文档

## 概述

以下示例中的账号、文件、目录及 ID 均为虚构数据。

115 网盘的文件评分功能允许用户为普通文件和目录设置 1–5 星评分或清除评分，写操作通过单一 Web API 完成，支持批量提交：

- `POST https://webapi.115.com/files/score`：设置或清除文件/目录评分
- 评分读取不提供独立查询端点，而是内嵌在文件列表（`GET /files` 等）与单项属性（`GET /category/get`）的 `score` 字段中

它不是“星标”（`/files/star`），也不是 115 影音库条目的外部媒体评分（`/multimedia/listen`、`/multimedia/watch` 中的 `rating[1..6]`）。

> 调研时间：2026-11-29。调研范围限定为非 OpenAPI 路径，证据来自 115 官方网页端源码（本地备份及线上 CDN）与社区开源实现（`ChenyangGao/p115client`、`deadblue/elevengo`、`deadblue/py115` 等）。

---

## API 接口

### 1. 设置 / 清除文件评分 `POST /files/score`

```http
POST https://webapi.115.com/files/score
Content-Type: application/x-www-form-urlencoded
```

需要有效的 115 登录 Cookie。

| 参数      | 类型   | 必填 | 说明                                                            |
| --------- | ------ | ---- | --------------------------------------------------------------- |
| `file_id` | string | 是   | 文件 ID（`fid`）或目录 ID（`cid`）；批量操作用英文逗号 `,` 拼接 |
| `score`   | number | 是   | 评分值；官方 UI 取值 `0`–`5`，`0` 表示取消/清除评分             |

**单项评分（文件或目录）**：

```text
file_id=201&score=4
```

**批量评分（可混传文件与目录 ID）**：

```text
file_id=201,202,203&score=5
```

**取消评分**：

```text
file_id=201&score=0
```

**成功响应**：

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
| `error` | string  | 错误信息；成功时为空字符串       |
| `errno` | string  | 错误码；成功时为空字符串或数字 0 |

失败时 `state` 为 `false`，`error` 包含错误信息；官方网页端在 `error` 为空时回退提示 `"设置失败"`。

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

**服务端与官方前端行为差异**：

1. **服务端宽容解析**（社区 `p115client` 实测注释）：`score` 在服务端实际接受任意整数，并非硬性限制在 `0`–`5`；传入字符串时服务端会尝试解析为整数，解析失败则按 `0` 处理；`score <= 0` 时网页端不显示星星。
2. **官方前端渲染假设**：官方网页端在更新 DOM 时按 `for (var i = 0; i < score; i++)` 直接循环拼接星标元素，不截断大于 `5` 的值。因此调用方应自行将 `score` 约束在 `0`–`5` 的整数范围内。

---

## 读取评分

115 未提供单独的评分查询接口，读取评分复用以下现有接口中的 `score` 字段（整数，`0` 表示未评分）：

### 1. 文件列表接口

`GET https://webapi.115.com/files`（以及 `aps.115.com/natsort/files.php`、`proapi.115.com/{app}/2.0/ufile/files`）响应的 `data[]` 中，文件和目录项均包含 `score` 字段：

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

`GET https://webapi.115.com/category/get?cid=<fid|cid>` 在返回单个文件或目录属性时同样包含 `score` 字段。官方网页端右侧详情面板即通过该接口读取 `_data.score` 来初始化评分组件。

---

## 能力边界与适用范围

| 维度                          | 状态          | 说明                                                                                                                                                                                          |
| ----------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **适用对象**                  | 文件与目录    | 官方前端收集选中项的 `file_id \|\| cate_id` 统一传入 `file_id`，支持文件与目录混合批量评分                                                                                                    |
| **菜单权限范围**              | 常规文件/目录 | 官方 `OPTPermission` 中，常规文件与目录的单选/多选均包含 `file_score`；回收站（`rb` / `rbfile`）与违规文件（`illegalfile`）不可评分                                                           |
| **App 端 / `proapi` 接口**    | 未发现        | 官方前端与社区逆向库（含 `proapi.115.com/{app}/2.0/ufile/*`）均未发现独立于 `webapi.115.com/files/score` 的评分写接口                                                                         |
| **按评分排序**                | 不支持        | `GET /files`、`GET /files/search`、`POST /files/order` 的 `o` / `user_order` 仅支持 `file_name`、`file_size`、`file_type`、`user_utime`、`user_ptime`、`user_otime`（及星标列表 `star_time`） |
| **按评分筛选**                | 不支持        | `GET /files` 与 `GET /files/search`（含 App 端对应接口）均无 `score` 筛选参数；如需按星级筛选或排序，只能在已拉取列表上本地处理                                                               |
| **操作事件（Life Behavior）** | 未发现        | 行为事件枚举存在 `star_image` / `star_file`，未见评分对应的独立事件类型                                                                                                                       |

---

## 工程实践与仓库实现

- **批量分片**：`POST /files/score` 原生支持逗号拼接多个 ID，官方网页端直接 `ids.join(",")` 提交；社区 `p115client.tool.edit.update_score` 默认按 `batch_size = 1000` 分批提交，超大规模批量评分建议分片请求。
- **参数校验**：调用前将 `score` 限定为 `0`–`5` 的整数，避免写入超出官方 5 星范围的数值影响网页端展示。
- **本仓库封装**：
  - Client 方法：[FileApiClient.scoreFiles()](../src/clients/file/client.ts)
  - 请求类型：[Req.FilesScore](../src/clients/file/req.ts)
  - 响应类型：[Res.FilesScore](../src/clients/file/res.ts)
  - 实体字段：[FileItemBase.score](../src/share/entity.ts)
  - 单元测试：[score.test.ts](../src/__tests__/score.test.ts)

---

## 调研证据与社区实现对照

### 官方前端源码证据

- **请求定义**：[core-min.js](../../../backup/115/cdnres.115.com/site/static/js/wl_disk2014/min/core-min.js?_vh=d376e38_91)（线上同步版 `https://cdnres.115.com/site/static/js/wl_disk2014/min/core-min.js`）中 `Core.FileAjax.BatchSetFilesScore(ids, score, callback)` 通过 `UA$.ajax` 发送 `POST /files/score`（`UA$` 桥接至 `PAGE_PATHS.UAPI`，即 `//webapi.115.com`），表单体为 `{ file_id: ids, score: score }`。
- **权限配置**：同一文件的 `Core.FileConfig.OPTPermission` 为常规单/多选文件及目录开放 `file_score`，回收站与违规文件不包含该项。
- **交互与读取**：线上 `https://cdnres.115.com/site/static/js/wl_disk2014/min/main-wl-2014-min.js` 中，详情面板通过 `Core.FileAPI.getAttributeHtml` 请求 `GET /category/get` 获取 `_data.score`；点击 `star="0"`–`"5"` 时拼接 `file_id || cate_id` 调用 `BatchSetFilesScore`，成功后更新列表项 `score` 属性并重新渲染 `.score-stars`。

### 社区开源实现对照（不含 OpenAPI）

| 项目                                 | 评分写接口 | 实现要点                                                                                                                                                                                          |
| ------------------------------------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ChenyangGao/p115client`（及衍生仓） | 支持       | `P115Client.fs_score_set` 封装 `POST https://webapi.115.com/files/score`；`p115client.tool.edit.update_score` 提供默认 `batch_size=1000` 的分批并发写入；`p115client.tool.attr` 透传 `score` 字段 |
| `deadblue/elevengo`（Go）            | 未实现     | 仅实现星标 `/files/star` 与标签，未封装评分接口                                                                                                                                                   |
| `deadblue/py115`（Python）           | 未实现     | 仅实现星标 `/files/star` 与标签，未封装评分接口                                                                                                                                                   |
| `ww-xb/Notdisk`                      | 未实现     | API 映射仅包含星标，未记录评分接口                                                                                                                                                                |

---

## 未确认项

- 服务端对单次请求中 `file_id` 数量或表单体积的精确硬上限尚未实测确认（社区经验分片值为 `1000`）。
- 失败场景下的具体 `errno` 细分枚举（如无效 ID、无权限、回收站文件等）尚未动态采样；通用会话失效与风控码可参考 `BaseApiClient.handle()` 统一处理机制。
- 批量提交中若部分 `file_id` 无效，服务端是整体失败还是部分生效尚未动态验证。
