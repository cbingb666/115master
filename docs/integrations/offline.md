# 通过 URL 唤起离线下载

其他插件、书签小工具或外部应用可以通过 URL 唤起 115Master 的离线下载窗口并预填链接。

使用前，需[安装 115Master](../../README.md#安装)并登录 115。

## URL

- 直接唤起（推荐用于书签小工具、扩展按钮等主动触发，不受自动磁力接管开关影响）：
  `https://115.com/web/lixian/master/#/drive?offline_url=${encodeURIComponent(downloadUrl)}`
- 协议中转入口（供浏览器 `magnet:` 协议处理器使用，遵循偏好设置中的接管开关）：
  `https://115.com/web/lixian/master/magnet/?url=${encodeURIComponent(downloadUrl)}`

## 查询参数

| 参数 | 入口 | 必填 | 说明 |
| --- | --- | --- | --- |
| `offline_url` | `/#/drive` | 是 | 经过 URL 编码的下载链接，直接打开离线下载窗口并预填 |
| `url` | `/magnet/` | 是 | 经过 URL 编码的下载链接，支持 `magnet:`、`ed2k:`、`http:`、`https:` 与 `ftp:` |

## 行为说明

- 通过 `/magnet/?url=` 进入且用户在偏好设置「离线下载」中关闭了磁力接管时，会展示停用确认页而非自动弹窗，用户可选择仅本次下载、复制链接或解除浏览器接管；通过 `/#/drive?offline_url=` 主动进入时不受该开关拦截。
- 传入未编码的 `magnet:` 参数可能导致 `&dn=`、`&tr=` 被截断，调用方务必对整个链接执行 `encodeURIComponent`。
- 未登录状态下会先跳转登录页，登录完成后自动回到网盘并预填原链接。
