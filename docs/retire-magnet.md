# 移除旧版 115Master 磁力链接处理程序

更新脚本后，在每个曾使用旧版的浏览器配置中打开 [115 首页](https://115.com/)。脚本首次在匹配的 HTTPS 顶层页面运行时，会自动尝试注销本站的旧处理程序，无需登录。清除站点数据后可能再次尝试。

[浏览器注销接口](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/unregisterProtocolHandler)没有成功回执。浏览器拒绝时，脚本会在之后访问时再试，最多共三次。若浏览器不支持此接口，或点击磁力链接仍打开 115，请手动检查。

1. 在出现问题的浏览器配置中打开设置，搜索「协议处理程序」。Chrome 可在地址栏输入 `chrome://settings/handlers`，Edge 可输入 `edge://settings/content/handlers`。
2. 在 `magnet` 分组中找到 `115.com`。如果旧页面来自 `dl.115cdn.net`，请检查对应站点。只移除旧版 115Master 的条目，保留其他网站和本机下载软件。同一站点有多个无法区分的条目时请勿批量移除。若能查看地址，核对路径为 `/web/lixian/master/magnet/?url=%s`。
3. 如果没有对应条目，无需更改其他协议或系统默认应用。若仍遇到旧页面，请确认脚本管理器中没有同时启用旧版 115Master。

旧中转页不会提交或转发链接。如需下载，请从原网页复制链接，打开 [115Master 文件列表](https://115.com/web/lixian/master/#/drive)，点击「离线下载」，粘贴链接并确认保存目录。
