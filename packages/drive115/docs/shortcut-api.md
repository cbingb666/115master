# 115 快捷入口 API 文档

## 概述

115 网盘的“快捷入口”用于把常用文件夹显示在“全部文件”列表上方，点击入口后直接进入对应文件夹。

新版和仍可访问的旧版网页使用同一个资源处理读取和修改：

- `GET https://webapi.115.com/category/shortcut`：读取快捷入口列表
- `POST https://webapi.115.com/category/shortcut`：添加、取消、重排或置顶快捷入口

新版“全部文件”页只暴露读取和添加/取消；[旧版文件设置页](https://115.com/?tab=file_set&mode=wangpan) 仍提供快捷入口拖拽排序和置顶，并调用同一个 POST 接口的 `sort` / `top` 操作。

它不是“星标文件”或“文件置顶”：后两者分别使用 `/files/star` 和 `/files/top`。

> 调研时间：2026-09-05。证据来自 115 新版与旧版网页的实际网络请求、实时 DOM 及第一方前端代码。添加/取消使用一个原本不在快捷入口中的文件夹完成“添加后立即取消”验证，并确认列表已恢复；旧版排序/置顶调查保持只读，没有拖动或点击操作。本文没有记录用户的真实文件夹名称或 ID。

---

## API 接口

### 1. 获取快捷入口列表 `GET /category/shortcut`

```http
GET https://webapi.115.com/category/shortcut?offset=0&limit=115
```

新版“全部文件”页和旧版文件设置页都会自动请求该接口，并直接按后端返回的数组顺序渲染快捷入口。新版默认 `limit=115`，旧版默认 `limit=1150`。

| 参数     | 类型 | 必填 | 说明                              |
| -------- | ---- | ---- | --------------------------------- |
| `offset` | int  | 否   | 偏移量；新版和旧版都默认 `0`      |
| `limit`  | int  | 否   | 返回数量；新版 `115`，旧版 `1150` |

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

`sort` 的具体单位没有第一方说明。只读样本里的值按降序排列且形似带小数精度的 Unix 秒时间戳，但这只是观测，不应把它建模为已确认的时间字段。旧版网页把它作为可写的数值排序键，并通过相邻项目的值计算新的 `sort`，详见下文。

**证据**：

- [当前“全部文件”页面](https://115.com/storage/allfiles?cid=0&mode=wangpan) 的实际资源请求包含 `https://webapi.115.com/category/shortcut?offset=0&limit=115`。
- [页面主逻辑构建产物](https://115.com/_next/static/chunks/77941-9c802b254fc33dcf.js) 定义了 `webApiClient.get("/category/shortcut", { params: { offset: ... || 0, limit: ... || 115 } })`，并直接遍历 `data.list`，用 `file_id` 跳转、用 `file_name` 显示。
- [旧版文件设置页](https://115.com/?tab=file_set&mode=wangpan) 的实际资源请求包含 `https://webapi.115.com/category/shortcut?offset=0&limit=1150`；返回项目的 `file_id` 和 `sort` 被渲染为可拖动列表项的属性。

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

### 4. 重排快捷入口 `POST /category/shortcut`

旧版文件设置页通过拖拽重排快捷入口。拖拽结束后，它为被移动的单个项目计算新的数值排序键并立即提交：

```http
POST https://webapi.115.com/category/shortcut
Content-Type: application/x-www-form-urlencoded; charset=UTF-8

file_id=1234567890&op=sort&sort=1756697472.225
```

| 参数      | 类型   | 必填 | 说明                                 |
| --------- | ------ | ---- | ------------------------------------ |
| `file_id` | string | 是   | 被移动的快捷入口文件夹 ID            |
| `op`      | string | 是   | 固定为 `sort`                        |
| `sort`    | number | 是   | 根据拖动后相邻项目计算的新数值排序键 |

旧版页面按服务端返回的降序排序值计算 `sort`：

| 拖动后的位置 | 新 `sort`                         |
| ------------ | --------------------------------- |
| 第一项       | `next.sort + 0.01`                |
| 最后一项     | `previous.sort - 0.01`            |
| 两项之间     | `(previous.sort + next.sort) / 2` |

调用链是 `dragsort.dragEnd` → `listSort(item)` → `listSortFn({ file_id, op: "sort", sort })` → `POST /category/shortcut`；成功时再执行 GET 刷新列表。该页面使用 jQuery 1.7.2 默认的 `processData: true` 和 `application/x-www-form-urlencoded; charset=UTF-8`，因此对象参数被编码为表单体。

**证据**：

- [旧版文件设置页](https://115.com/?tab=file_set&mode=wangpan) 实际显示“快捷入口排序”和“拖拽设置完成以后将自动保存”，实时 DOM 中每个列表项都有 `file_id`、数值字符串 `sort` 和 `.js-move` 拖拽手柄。
- [旧版设置 iframe](https://115.com/?ac=file_set&ct=tpl&tpl=index&tab=file_set) 的第一方内联脚本注册 `jquery.dragsort` 的 `dragEnd`，包含上述三种排序值算法，并把 `file_id`、`op: "sort"`、`sort` 提交到 `/category/shortcut`。
- [115 CDN 上的拖拽插件](https://cdnres.115.com/site/static/plug/dragsort/jquery.dragsort-0.5.2.js?_vh=e6e822e_92) 是该页实际加载的拖拽实现。

本次遵循只读约束，没有实际拖动项目，因此没有动态采样 `op=sort` 的成功响应；第一方页面的实时 DOM 和当前服务端返回的内联调用代码确认了完整请求形状。

---

### 5. 置顶快捷入口 `POST /category/shortcut`

旧版页面还为每个快捷入口提供“置顶”按钮：

```http
POST https://webapi.115.com/category/shortcut
Content-Type: application/x-www-form-urlencoded; charset=UTF-8

file_id=1234567890&op=top
```

| 参数      | 类型   | 必填 | 说明                      |
| --------- | ------ | ---- | ------------------------- |
| `file_id` | string | 是   | 要置顶的快捷入口文件夹 ID |
| `op`      | string | 是   | 固定为 `top`              |

[旧版设置 iframe](https://115.com/?ac=file_set&ct=tpl&tpl=index&tab=file_set) 的 `toTop(item)` 直接提交 `{ file_id: item.file_id, op: "top" }`，成功后重新读取列表。本次没有点击该按钮，因此没有动态采样成功响应，也没有验证批量置顶。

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

## 排序能力结论

### 新版页面

新版“全部文件”页没有提供快捷入口拖拽排序或排序菜单，也没有调用旧版的排序操作：

1. 刷新[新版“全部文件”页面](https://115.com/storage/allfiles?cid=0&mode=wangpan)，实际网络请求为 `GET https://webapi.115.com/category/shortcut?offset=0&limit=115`。响应中的每个项目都有 `sort`，返回数组顺序与页面顶部的显示顺序一致；加载过程没有发出快捷入口写请求。
2. 新版快捷入口项目是只有点击导航行为的 `div`，容器只提供横向滚动；项目和容器都没有 `draggable` 属性，也没有拖拽手柄、排序按钮、排序菜单或上下文菜单。文件列表行显示的“拖拽移动”属于文件移动功能，不是快捷入口重排。
3. 新版页面在不同预取阶段分别观测到 139 个和 192 个不重复的第一方 JavaScript 资源。`/category/shortcut` 的精确路径只有两个调用点：[页面主逻辑构建产物](https://115.com/_next/static/chunks/77941-9c802b254fc33dcf.js) 的 GET，以及[文件操作 API 构建产物](https://115.com/_next/static/chunks/35983-5200512c804f117e.js) 中只接受 `file_id`、`op` 的 POST 包装。
4. [快捷入口操作构建产物](https://115.com/_next/static/chunks/54966-742a52d00f4590c3.js) 的新版调用方只会传 `op: "add"` 或 `op: "delete"`；没有传 `sort` 或 `top`。
5. 对 GET 做了两组只读参数探测：`sort=sort&order=asc`（标签接口风格）和 `o=sort&asc=1`（文件接口风格）。两次请求都成功，但项目顺序与无排序参数时完全相同，响应中的 `sort` 仍为降序。这说明 GET 至少没有响应这两组参数；快捷入口重排由 POST 完成，不是改变 GET 排序方式。

同一批新版构建产物中存在 `POST /files/order`，但它提交的是 `file_id`、`user_order`、`user_asc`、`fc_mix`，前端错误文案为“设置文件排序失败”。这是文件列表的排序偏好接口，与快捷入口组件和 `/category/shortcut` 排序调用链无关。

### 旧版页面

[旧版文件设置页](https://115.com/?tab=file_set&mode=wangpan) 仍明确提供快捷入口排序：

- 实际页面显示“快捷入口排序”“拖拽设置完成以后将自动保存”；实时 DOM 的每个项目都有 `file_id`、`sort` 和 `.js-move` 手柄，并提供“置顶”“删除”操作。
- 页面实际 GET 请求使用 `offset=0&limit=1150`，返回数组中的 `sort` 为降序，DOM 顺序与响应顺序一致。
- 旧版 iframe 共加载 35 个 `115.com` 第一方外部脚本；快捷入口业务逻辑不在这些通用库中，而是由当前服务端直接返回在[设置 iframe](https://115.com/?ac=file_set&ct=tpl&tpl=index&tab=file_set) 的内联脚本里。它加载 115 自有 CDN 上的 `jquery.dragsort-0.5.2.js`，并注册 `dragEnd` 自动保存。
- 拖拽结束后的调用链与参数是 `dragEnd` → `listSort()` → `POST /category/shortcut`，表单为 `file_id=<target>&op=sort&sort=<computed>`；置顶则提交 `file_id=<target>&op=top`。成功回调都会重新 GET 列表。

**结论**：快捷入口重排接口确实存在。它不是独立 URL，而是复用 `POST https://webapi.115.com/category/shortcut`：`op=sort` 携带 `file_id` 和新的 `sort`，`op=top` 携带 `file_id`。新版没有暴露这些操作，但旧版当前仍提供完整 UI 和调用代码。本次没有执行会修改顺序的 POST，因此已确认请求形状和调用链，尚未动态采样排序/置顶的成功响应。

---

## 约束与未确认项

- 需要有效的 115 登录 Cookie；前端客户端统一使用 `credentials: "include"`。
- 新版请求 `limit=115`，旧版请求 `limit=1150`；没有找到服务端最大 `limit` 或快捷入口总数上限的第一方说明，两者都不能当作已确认上限。
- GET 与单项添加/取消的成功响应已用实际请求确认；批量写入和失败响应没有动态采样，批量参数来自当前第一方前端代码。
- 旧版已确认 `sort` 是可写的数值排序键及其相邻值计算规则；它的单位、服务端精度、重复值处理、长期插值后的重新编号策略仍未确认。
- 排序和置顶 POST 的成功响应没有动态采样；批量排序、批量置顶以及服务端是否还接受其他排序操作未确认。
- 后端是否接受普通文件 ID 未确认；当前网页产品行为明确限制为文件夹。
- 没有独立的快捷入口排序 URL；旧版通过 `/category/shortcut` 的 `sort` / `top` 操作完成排序。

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

interface SortShortcut {
  /** 旧版页面只对单个快捷入口执行重排 */
  file_id: string
  sort: number
}

interface TopShortcut {
  /** 旧版页面只对单个快捷入口执行置顶 */
  file_id: string
}
```

客户端公开 `getShortcuts()`、`setShortcuts()`、`sortShortcut()` 和 `topShortcut()`；后两个方法分别补充固定的 `op=sort` / `op=top` 后复用同一个写请求。快捷入口置顶使用 `/category/shortcut`，不复用文件置顶 `/files/top`。
