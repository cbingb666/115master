# 115 快捷入口 API 文档

## 概述

115 网盘的“快捷入口”用于把常用文件夹显示在“全部文件”列表上方，点击入口后直接进入对应文件夹。

当前网页使用同一个资源处理读取和修改：

- `GET https://webapi.115.com/category/shortcut`：读取快捷入口列表
- `POST https://webapi.115.com/category/shortcut`：添加或取消快捷入口

它不是“星标文件”或“文件置顶”：后两者分别使用 `/files/star` 和 `/files/top`。

> 调研时间：2026-09-05。证据来自 115 当前网页的实际网络请求及其第一方前端构建产物。写接口使用一个原本不在快捷入口中的文件夹完成“添加后立即取消”验证，并确认列表已恢复；本文没有记录用户的真实文件夹名称或 ID。

---

## API 接口

### 1. 获取快捷入口列表 `GET /category/shortcut`

```http
GET https://webapi.115.com/category/shortcut?offset=0&limit=115
```

当前网页在“全部文件”页加载时自动请求该接口，并直接按后端返回的数组顺序渲染快捷入口。

| 参数     | 类型 | 必填 | 说明                         |
| -------- | ---- | ---- | ---------------------------- |
| `offset` | int  | 否   | 偏移量；当前网页默认 `0`     |
| `limit`  | int  | 否   | 返回数量；当前网页默认 `115` |

分页已用只读请求验证：`limit=1` 只返回 1 项，`offset=1&limit=1` 返回下一项。响应中没有 `total` 或 `count`，调用方只能根据本页 `list` 判断结果。

**响应**：

```json
{
  "state": true,
  "error": "",
  "errno": "",
  "data": {
    "list": [
      {
        "file_name": "示例文件夹",
        "file_id": "1234567890",
        "sort": "1756697472.2309"
      }
    ]
  }
}
```

| 字段                    | 类型    | 说明                                     |
| ----------------------- | ------- | ---------------------------------------- |
| `state`                 | boolean | 请求是否成功                             |
| `error`                 | string  | 错误信息；成功时为空串                   |
| `errno`                 | string  | 错误码；本次成功响应为空串               |
| `data.list`             | array   | 快捷入口数组                             |
| `data.list[].file_name` | string  | 文件夹名称                               |
| `data.list[].file_id`   | string  | 文件夹 ID；网页用它构造 `cid` 导航       |
| `data.list[].sort`      | string  | 后端排序值；当前样本是带小数的数字字符串 |

`sort` 的具体单位和写入规则没有在当前前端中定义。只读样本里的值按降序排列且形似带小数精度的 Unix 秒时间戳，但这只是观测，不应把它建模为已确认的时间字段。

**证据**：

- [当前“全部文件”页面](https://115.com/storage/allfiles?cid=0&mode=wangpan) 的实际资源请求包含 `https://webapi.115.com/category/shortcut?offset=0&limit=115`。
- [页面主逻辑构建产物](https://115.com/_next/static/chunks/77941-9c802b254fc33dcf.js) 定义了 `webApiClient.get("/category/shortcut", { params: { offset: ... || 0, limit: ... || 115 } })`，并直接遍历 `data.list`，用 `file_id` 跳转、用 `file_name` 显示。

---

### 2. 添加快捷入口 `POST /category/shortcut`

```http
POST https://webapi.115.com/category/shortcut
Content-Type: application/x-www-form-urlencoded

file_id=1234567890&op=add
```

| 参数      | 类型   | 必填 | 说明                                       |
| --------- | ------ | ---- | ------------------------------------------ |
| `file_id` | string | 是   | 文件夹 ID；批量设置时用英文逗号拼接多个 ID |
| `op`      | string | 是   | 固定为 `add`                               |

**批量示例**：

```text
file_id=123,456,789&op=add
```

当前网页先从选中项依次读取 `fid || cid || id`，过滤空值后用 `,` 连接，再提交一次请求。

**成功响应**：

```json
{
  "state": true,
  "error": "",
  "errno": ""
}
```

网页仅检查 `state` 判断成功，失败提示使用 `error`。实际单项添加请求确认成功响应还包含空字符串 `errno`，且没有 `data` 字段；失败响应尚未采样。

**证据**：

- [文件操作 API 构建产物](https://115.com/_next/static/chunks/35983-5200512c804f117e.js) 使用 `new URLSearchParams({ file_id, op })` 调用 `webApiClient.post_form("/category/shortcut", body)`。
- [快捷入口操作构建产物](https://115.com/_next/static/chunks/54966-742a52d00f4590c3.js) 在添加时传入 `op: "add"`，并将多项 ID 用逗号连接。
- [Web API 客户端构建产物](https://115.com/_next/static/chunks/44772-704d9cf7783595ae.js) 将 `webApiClient` 的基地址设为 `https://webapi.115.com`，且 `post_form()` 固定设置 `Content-Type: application/x-www-form-urlencoded`。
- 当前网页实际单项添加请求为 `POST https://webapi.115.com/category/shortcut`，表单体为 `file_id=<folder_id>&op=add`，成功响应为上方 JSON；随后网页重新请求快捷入口列表，新项目出现在列表中。

---

### 3. 取消快捷入口 `POST /category/shortcut`

取消快捷入口不是 HTTP `DELETE`，而是复用同一 POST 接口并设置 `op=delete`。

```http
POST https://webapi.115.com/category/shortcut
Content-Type: application/x-www-form-urlencoded

file_id=1234567890&op=delete
```

| 参数      | 类型   | 必填 | 说明                                       |
| --------- | ------ | ---- | ------------------------------------------ |
| `file_id` | string | 是   | 文件夹 ID；批量取消时用英文逗号拼接多个 ID |
| `op`      | string | 是   | 固定为 `delete`                            |

成功响应与添加接口相同：`{"state":true,"error":"","errno":""}`。网页读取 `state` 和失败时的 `error`；失败响应尚未采样。

**证据**：

- [快捷入口操作构建产物](https://115.com/_next/static/chunks/54966-742a52d00f4590c3.js) 在取消时传入 `op: "delete"`，成功提示为“取消快捷入口成功”。
- [文件操作 API 构建产物](https://115.com/_next/static/chunks/35983-5200512c804f117e.js) 表明添加和取消最终都进入 `POST /category/shortcut`。
- 当前网页实际单项取消请求为 `POST https://webapi.115.com/category/shortcut`，表单体为 `file_id=<folder_id>&op=delete`，成功响应与添加接口一致；随后重新读取的列表已恢复到添加前的项目集合。

---

## 状态字段与适用对象

普通文件列表中的文件夹对象使用 `issct` 表示快捷入口状态：

```json
{
  "cid": "1234567890",
  "n": "示例文件夹",
  "issct": 1
}
```

当前网页同时兼容数字 `1` 和字符串 `"1"`：

- `issct === 1` 或 `issct === "1"`：已是快捷入口，显示“取消快捷入口”
- 其他值：不是快捷入口，显示“设为快捷入口”

只读响应验证到 `/files` 返回的一个快捷文件夹含数字型 `issct: 1`。

当前网页只对文件夹开放该操作：单项菜单会排除普通文件，批量菜单也要求所有选中项都是文件夹。虽然操作层的提示文字写作“文件(夹)”，没有证据表明后端正式支持普通文件，因此客户端 API 应先按“仅文件夹”建模。

**证据**：

- [文件列表逻辑构建产物](https://115.com/_next/static/chunks/4957-87546b2fbc428701.js) 将 `issct` 的数字/字符串 `1` 视为已设置，并只为文件夹显示快捷入口操作。
- [批量操作构建产物](https://115.com/_next/static/chunks/54966-742a52d00f4590c3.js) 要求批量项全部为文件夹，并根据每项 `issct` 分流添加和取消。

---

## 排序

当前 115 网页没有提供快捷入口拖拽排序或排序菜单，也没有发现独立的排序请求：

- 当前“全部文件”页观测到的 139 个第一方 JavaScript 资源中，`/category/shortcut` 只有读取和添加/取消两个调用点。
- 页面直接按 `data.list` 的顺序渲染，没有读取 `sort` 后再做客户端排序。
- 写接口只提交 `file_id` 和 `op`，未提交 `sort`、`order` 或位置参数。

因此目前可确认“后端返回了 `sort` 并决定显示顺序”，但不能确认存在可公开调用的重排接口。添加既有快捷入口是否会刷新排序、`sort` 是否允许写入，也都没有在不修改用户数据的前提下验证。

---

## 约束与未确认项

- 需要有效的 115 登录 Cookie；前端客户端统一使用 `credentials: "include"`。
- 当前网页请求 `limit=115`，但没有找到服务端最大 `limit` 或快捷入口总数上限的第一方说明，不能把 `115` 当作已确认上限。
- GET 与单项添加/取消的成功响应已用实际请求确认；批量写入和失败响应没有动态采样，批量参数来自当前第一方前端代码。
- `sort` 的语义、精度及变更时机未确认。
- 后端是否接受普通文件 ID 未确认；当前网页产品行为明确限制为文件夹。
- 没有发现独立排序接口或 UI，但这不等同于证明服务端绝对不存在未被当前网页使用的内部接口。

---

## 建议的 drive115 建模

```ts
interface GetShortcuts {
  offset?: number
  limit?: number
}

interface ShortcutItem {
  file_name: string
  file_id: string
  sort: string
}

interface SetShortcuts {
  /** 一个文件夹 ID，或以逗号分隔的多个文件夹 ID */
  file_id: string
  op: 'add' | 'delete'
}
```

建议把读取与修改分别公开为 `getShortcuts()`、`setShortcuts()`，并由更高层提供 `addShortcuts()` / `removeShortcuts()` 便利方法；不要复用星标或置顶接口。
