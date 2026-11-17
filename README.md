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

### XPlayer

115 网盘在线播放器，支持多格式原画播放、极速悬停与拖拽预览，以及字幕搜索与台词跳转。

- Ultra 画质
- 悬停与拖拽预览
- 多播放核心与自动回退，详见[播放格式](#xplayer-播放格式)
- 倍速播放、画中画与色彩调整
- [IINA](https://iina.io/) 播放
- 播放列表与自动连播
- 自定义快捷键与控制栏
- 在线字幕搜索与本地字幕导入
- 字幕时间轴与台词跳转，可调整时间与外观

### Space

独立的 115 网盘界面，用于浏览文件和管理任务。

安装脚本后，可从 115 官方页面顶部的 **115Master** 入口进入 [Space](https://115.com/web/lixian/master/#/drive)。

- 列表与卡片视图，支持分页或无限滚动
- 文件搜索、标签管理与条件筛选
- 快捷入口与拖拽排序
- 文件管理、批量操作与拖拽移动
- 图片预览与文件信息查看
- 文件与文件夹上传，支持断点续传
- 多选文件下载（不支持文件夹）
- 磁力链接与种子离线下载、任务管理
- 压缩包云解压与回收站

### Mod

增强 115 官方文件列表，补充视频封面、目录导航与下载功能。

- 视频封面
- 标题显示路径
- 返回目录按钮
- 记忆滚动位置
- 离线任务免刷新重定向
- 单文件下载
- 文件夹鼠标中键新标签页打开

### Magnet

支持 [任何网站的 Magnet 链接一键唤起离线任务](https://github.com/cbingb666/115master/discussions/238)。

### MCP

通过 MCP 将 115 网盘接入 AI 助手。支持独立网页登录，或经授权获取浏览器中已登录 115 的登录态（Cookies）。

安装与使用详见 [MCP 文档](packages/mcp/README.md)。

## 本地调试 MASTER 页面

运行 `pnpm dev:mock`，在普通浏览器打开终端显示的本地地址。无需登录 115 或安装用户脚本。命令复用 workspace 构建缓存，并启动真实 MASTER 路由、页面和上传队列。

默认提供虚构账户、文件树、标签和回收站。`视频与字幕` 目录包含本地视频与字幕，`图片` 目录包含演示图片，`分页示例` 目录包含 125 个文件。文件操作和模拟上传只改变当前页面的数据。刷新页面恢复初始数据，`?reset=1` 同时重置偏好设置。上传名称以 `[fail]` 开头时首次模拟失败，可点击重试。

通过 URL 查询参数选择场景。

| 参数                | 行为                                   |
| ------------------- | -------------------------------------- |
| `?scenario=default` | 默认账户和文件树                       |
| `?scenario=empty`   | 空文件树和标签                         |
| `?scenario=slow`    | API 延迟 1.2 秒                        |
| `?scenario=error`   | 文件列表返回可重试错误                 |
| `?scenario=expired` | 会话失效并显示本地登录页，无需真实凭据 |

视频深链为 `/#/video/mock-video`。开发服务运行后，执行 `pnpm --filter @115master/monkey verify:mock` 重跑浏览器冒烟检查。可在命令后追加服务 URL；系统 Chromium 可通过 `CHROME_PATH` 指定。

本地演示提供原画播放和模拟离线任务，不验证真实登录、OSS 上传、云转码、MCP 会话授权或第三方抓取。未实现的请求会明确报错，开发页禁止外部网络资源。素材均为虚构数据。视频复用仓库 [FFmpeg 测试生成脚本](apps/monkey/src/utils/clipper/__tests__/fixtures/timeline/generate.mjs) 生成的样本，图片和字幕由本地文件提供。

## XPlayer 播放格式

以下为视频在线播放的格式兼容情况，实际播放还取决于音视频编码、文件完整性和浏览器能力。

| 格式                | 兼容情况                                                                          |
| ------------------- | --------------------------------------------------------------------------------- |
| MP4、MOV            | 支持                                                                              |
| MKV、AVI            | 支持                                                                              |
| RM、RMVB            | 支持                                                                              |
| WMV、ASF            | 支持                                                                              |
| TS、M3U8            | 支持                                                                              |
| ISO（蓝光/DVD）     | 支持未加密镜像，默认播放最长的可用标题。暂不支持标题选择、光盘菜单、BD-J 或解密。 |
| 其他格式（如 WebM） | 取决于浏览器原生支持                                                              |

原画播放回退链条：首选核心（可在偏好设置中指定） → 格式对应的可用核心 → HLS 转码源（如有）。不适用或已尝试的核心会跳过。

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
