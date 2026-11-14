<div align="center">

<p align="center"><img src="./apps/monkey/src/assets/logo-wordmark.svg" alt="115Master" width="360" /></p>

<br/>

[![GitHub Release](https://img.shields.io/github/v/release/cbingb666/115master?logo=github)](https://github.com/cbingb666/115master/releases/latest)
[![GitHub Downloads](https://img.shields.io/github/downloads/cbingb666/115master/115master.user.js?displayAssetName=false&logo=Github)](https://github.com/cbingb666/115master/releases)
[![Last Commit](https://img.shields.io/github/last-commit/cbingb666/115master?logo=github)](https://github.com/cbingb666/115master/commits/main)
[![License](https://img.shields.io/github/license/cbingb666/115master)](LICENSE)
[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/cbingb666/115master)

<br/>

![preview](https://github.com/user-attachments/assets/b0106128-ccb1-429f-8c4e-43b9f3d9d81d)

</div>

## 功能

**播放器:**

- Ultra 画质
- 悬停预览
- 拖拽预览
- 在线字幕
- [IINA](https://iina.io/) 播放
- 画中画
- 播放列表
- 自定义快捷键
- 视频色彩调整

**文件列表:**

- 视频封面
- 标题显示路径
- 返回目录按钮
- 记忆滚动位置
- 离线任务免刷新重定向
- 文件下载（官方页面增强支持单文件；独立网盘支持批量文件下载，跳过文件夹）
- 文件夹鼠标中键新标签页打开

**Magnet:**

支持 [任何网站的 Magnet 链接一键唤起离线任务](https://github.com/cbingb666/115master/discussions/238)。

## XPlayer 播放格式

XPlayer 根据视频源格式自动选择播放核心：

| 格式                              | 播放核心                  |
| --------------------------------- | ------------------------- |
| MP4、MOV                          | xgplayer-mp4 / 浏览器原生 |
| MKV、AVI、RM、RMVB、WMV、ASF、ISO | libmedia（AvPlayer）      |
| HLS（M3U8）                       | hls.js / 浏览器原生       |
| 其他格式（如 WebM）               | 浏览器原生                |

文件扩展名表示封装格式，能否播放还取决于其中的音视频编码、文件完整性和浏览器能力。原画播放失败且有可用转码源时，会自动尝试 HLS。

ISO 支持未加密蓝光/DVD 镜像，默认播放最长的可用标题，网络源需要支持 HTTP Range。当前未提供标题选择、光盘菜单、BD-J 或解密功能。

## 安装

1. 使用 `Chrome 130+` 或 `115Browser 35+` 浏览器。

2. 安装 [Tampermonkey v5.3.3+](https://www.tampermonkey.net/) 或 [ScriptCat](https://github.com/scriptscat/scriptcat/blob/main/README_zh-CN.md#-%E5%AE%89%E8%A3%85%E6%89%A9%E5%B1%95)。

3. 开启 [浏览器扩展开发者模式](https://www.tampermonkey.net/faq.php#Q209)。

4. 安装 [115Master](https://github.com/cbingb666/115master/releases/latest/download/115master.user.js)。

## 开放功能

支持其他插件或应用通过 URL 唤起 115Master 的播放器

**示例:**

`https://115.com/web/lixian/master/video/?pick_code=${pick_code}`

**参数:**

| Query     | Required | Description |
| --------- | -------- | ----------- |
| pick_code | 是       | 文件提取码  |

## 常见问题

[Q&A](https://github.com/cbingb666/115master/discussions/categories/q-a)

## 贡献

欢迎贡献代码！请查阅 [CONTRIBUTING.md](CONTRIBUTING.md) 了解开发环境搭建和工作流程。

## 鸣谢

[@zhaohappy](https://github.com/zhaohappy) 提供了 [AvPlayer](https://zhaohappy.github.io/libmedia/docs/guide/player)

## 赞助

[为爱发电~ 为 Master 添把柴火🔥](https://afdian.com/a/115Master)

## 许可证

[MIT](LICENSE)

## 免责声明

本软件仅供技术研究、学习和交流目的使用。使用者应遵守以下条款：

本软件仅作为编程技术探讨与计算机安全研究的示例工具，不得用于任何商业用途或非法活动。

使用者需在合法、合规的环境下使用本软件，并需获得相关系统或软件所有者的明确授权。

开发者不对使用者因使用本软件造成的任何直接或间接损失负责，包括但不限于数据丢失、系统损坏或法律责任。

使用本软件即表示您已完全理解并同意本免责声明的全部内容，并承担因使用本软件产生的一切后果和法律责任。

如本软件功能可能违反任何法律法规或第三方权益，请立即停止使用并删除。

请尊重知识产权，遵守相关法律法规，合法、合理地开展技术研究活动。
