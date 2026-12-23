<p align="center">
  <img src="./docs/assets/logo-wordmark.svg" alt="115Master" width="360" />
</p>

# 115Master

115Master 是适用于 115 网盘的浏览器用户脚本，提供独立文件管理界面、在线视频播放器和旧版官方页面增强功能。

[![GitHub Release](https://img.shields.io/github/v/release/cbingb666/115master?logo=github)](https://github.com/cbingb666/115master/releases/latest)
[![GitHub Downloads](https://img.shields.io/github/downloads/cbingb666/115master/115master.user.js?displayAssetName=false&logo=Github)](https://github.com/cbingb666/115master/releases)
[![Last Commit](https://img.shields.io/github/last-commit/cbingb666/115master?logo=github)](https://github.com/cbingb666/115master/commits/main)
[![License](https://img.shields.io/github/license/cbingb666/115master)](LICENSE)
[![通过爱发电赞助 115Master][afdian-badge]](https://afdian.com/a/115Master)

[afdian-badge]: https://img.shields.io/badge/爱发电-已有25人发电-d34878?logo=githubsponsors&logoColor=ff92bd

https://github.com/user-attachments/assets/28da651a-f960-46c6-b386-74f6722be092

## 安装

推荐使用 **Chrome 130 及以上版本**与 **ScriptCat（脚本猫）**。按以下步骤安装：

1. 安装[脚本猫浏览器扩展](https://chromewebstore.google.com/detail/scriptcat/ndcooeababalnlpkfedmmbbbgkljhpjf)。
2. 打开 `chrome://extensions/`，按 Chrome 版本[启用用户脚本权限](https://docs.scriptcat.org/docs/use/open-dev/)。
   - Chrome 138 及以上版本：在脚本猫详情页开启 **允许运行用户脚本**。
   - Chrome 130 至 137：在扩展程序页面开启 **开发者模式**。
3. 打开 [115Master 脚本安装地址](https://github.com/cbingb666/115master/releases/latest/download/115master.user.js)，在脚本猫中确认安装。
4. 打开或刷新 [115 网盘文件列表](https://115.com/storage/allfiles?cid=0&mode=wangpan)。页面右下角出现 **进入 Space** 按钮，表示安装完成。

115Master 也支持 115 浏览器 35 及以上版本，部分页面体验可能不如 Chrome。脚本管理器也可以选用[篡改猴（Tampermonkey）](https://www.tampermonkey.net/) v5.3.3 及以上版本。

## 功能

### XPlayer 视频播放器

在 [115Master Space](https://115.com/web/lixian/master/#/drive) 中点击视频，或在旧版 115 官方文件列表中点击视频文件名，即可打开 XPlayer。

- 支持原画播放（Ultra）
- 支持进度条悬停与拖动预览
- 支持多种视频格式，详见[XPlayer 播放格式](#xplayer-播放格式)
- 支持倍速播放、画中画、画面缩放与平移
- 支持单帧截图、快速录制 GIF 与 A-B 片段截取
- 支持色彩调整与人像美颜
- 支持未转码视频加速转码
- 支持调用本地 [IINA 播放器](https://iina.io/)（仅 macOS，需预先安装 IINA）
- 支持播放列表与自动连播
- 支持接入外部影片信息源
- 支持识别评论中的时间点、番号和磁力链接
- 支持自定义快捷键与控制栏
- 支持在线字幕搜索与本地字幕导入
- 支持字幕时间轴浏览与台词跳转
- 支持字幕时间偏移与外观调整

### 网盘文件管理

独立的 115 网盘界面，用于浏览文件和处理日常任务。在 115 网盘页面右下角点击 **进入 Space** 可打开 [115Master Space](https://115.com/web/lixian/master/#/drive)；收起后点击 **115Master** 按钮即可重新展开。

- 支持列表视图与卡片视图
- 支持分页加载或无限滚动
- 支持文件搜索、标签管理、评分与条件筛选
- 支持查看最近播放列表
- 支持快捷入口与拖拽排序
- 支持文件管理、批量操作与拖拽移动
- 支持图片预览与文件信息查看
- 支持打开 NFO 文件查看影片详情、同目录海报和剧照，并可切换至原文
- 支持文件与文件夹上传，支持断点续传
- 支持多选文件下载（不支持文件夹）
- 支持磁力链接与种子离线下载
- 支持离线任务管理
- 支持压缩包云解压
- 支持回收站管理

### 旧版官方页面增强

仅适用于旧版 115 官方文件列表，为其补充封面预览、目录导航与下载能力。使用新版 115 页面时，请通过右下角浮窗进入 115Master Space。

- 显示视频封面
- 在标签页标题中显示当前文件夹路径
- 提供返回上级文件夹按钮
- 记忆列表滚动位置
- 打开云下载窗口时不刷新页面
- 支持单文件下载
- 中键点击文件夹时在新标签页打开

### 站外磁力与电驴（ED2K）下载

在任意网页点击 `magnet:` 链接、`ed2k:` 链接或选中正文中的裸哈希，页面会弹出核对浮层，可直接提交 **一键下载** 或 **选择位置下载**。

- 在 **偏好设置 → 磁力下载 → 站外检测** 中可以管理总开关、裸哈希识别、一键下载目录与已停用网站。关闭总开关后，浏览器会将链接交回系统默认应用处理。
- 在脚本管理器扩展菜单中可以全局停用或开启站外检测，也可以停用或恢复当前网站，修改后免刷新生效。

> 旧版浏览器 `magnet:` 协议接管已停用，访问 [115 首页](https://115.com/) 时会自动尝试注销。如果点击磁力链接仍跳转到旧页面，请查看[手动移除旧版磁力处理程序步骤](docs/retire-magnet.md)。

### 通过 AI 助手管理网盘（MCP）

通过 MCP 将 115 网盘接入 AI 助手，用对话方式管理文件和离线任务。服务需通过 [npm 上的 `@115master/mcp` 包](https://www.npmjs.com/package/@115master/mcp) 安装，要求本地安装 Node.js 22.19 或更高版本，具体配置见 npm 包页面说明。

## XPlayer 播放格式

以下为在线播放的格式兼容情况。实际能否正常播放取决于音视频编码、文件完整性和浏览器能力。

| 格式                | 兼容情况                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------- |
| MP4、MOV            | 支持                                                                                                           |
| MKV、AVI            | 支持                                                                                                           |
| RM、RMVB            | 支持                                                                                                           |
| WMV、ASF            | 支持                                                                                                           |
| HLS（M3U8）         | 支持转码流；独立 `.ts` 文件原画播放取决于浏览器原生支持或可用转码流                                            |
| ISO（蓝光/DVD）     | 支持未加密的光盘镜像，默认播放时长最长的可播放内容。暂不支持手动选择标题、光盘菜单、BD-J（蓝光交互功能）或解密 |
| 其他格式（如 WebM） | 取决于浏览器原生支持                                                                                           |

原画无法播放时，播放器会自动尝试其他可用播放方式，包括已生成的转码视频。

## 常见问题

遇到安装或使用问题，可以前往 [GitHub Discussions 问答区](https://github.com/cbingb666/115master/discussions/categories/q-a) 查找解答或发起提问。

## 鸣谢

[@zhaohappy](https://github.com/zhaohappy) 提供了 [AvPlayer](https://zhaohappy.github.io/libmedia/docs/guide/player)。

## 赞助

<!-- afdian-sponsors:start -->
<p align="center">
  <a href="https://afdian.com/a/115Master?tab=sponsor" title="查看完整赞助名单">
    <picture>
      <source media="(prefers-reduced-motion: reduce) and (max-width: 760px)" srcset="./.github/img/sponsors-mobile.svg#still" />
      <source media="(prefers-reduced-motion: reduce)" srcset="./.github/img/sponsors.svg#still" />
      <source media="(max-width: 760px)" srcset="./.github/img/sponsors-mobile.svg" />
      <img src="./.github/img/sponsors.svg" alt="感谢 25 位朋友为 115Master 发电，图中展示最近 24 位公开赞助者，查看爱发电公开赞助名单" />
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://afdian.com/a/115Master"><img src="./.github/img/sponsor-button.svg" alt="成为赞助者" /></a>
</p>
<!-- afdian-sponsors:end -->

## 许可证

[MIT](LICENSE)

## 免责声明

使用 115Master 时，请遵守以下约定：

- 本软件仅供技术研究、学习和交流使用，不得用于商业用途或非法活动。
- 请在合法合规的环境中使用，并取得相关系统或软件所有者的明确授权。
- 请尊重知识产权，不得侵犯第三方权益。如果本软件的功能可能违反法律法规或第三方权益，请立即停止使用并删除软件。

开发者不对使用本软件造成的直接或间接损失负责，包括数据丢失、系统损坏或法律责任。使用本软件即表示你已理解并同意以上约定，并自行承担使用过程中的后果和法律责任。

---

需要搭建本地环境、了解仓库架构、运行测试或参与代码贡献，请阅读[开发者与贡献者指南](docs/development.md)。
