<div align="center">

<p align="center"><img src="./apps/monkey/src/assets/logo-wordmark.svg" alt="115Master" width="360" /></p>

**适用于 115 网盘的浏览器脚本**<br/>
支持独立文件管理、在线播放和页面增强

[![GitHub Release](https://img.shields.io/github/v/release/cbingb666/115master?logo=github)](https://github.com/cbingb666/115master/releases/latest)
[![GitHub Downloads](https://img.shields.io/github/downloads/cbingb666/115master/115master.user.js?displayAssetName=false&logo=Github)](https://github.com/cbingb666/115master/releases)
[![Last Commit](https://img.shields.io/github/last-commit/cbingb666/115master?logo=github)](https://github.com/cbingb666/115master/commits/main)
[![License](https://img.shields.io/github/license/cbingb666/115master)](LICENSE)
[![Ask DeepWiki](https://img.shields.io/badge/Ask-DeepWiki-6758cc)](https://deepwiki.com/cbingb666/115master)
[![通过爱发电赞助 115Master][afdian-badge]](https://afdian.com/a/115Master)

[afdian-badge]: https://img.shields.io/badge/爱发电-已有26人发电-d34878?logo=githubsponsors&logoColor=ff92bd

</div>

https://github.com/user-attachments/assets/28da651a-f960-46c6-b386-74f6722be092

## <a id="安装"></a><img src="./.github/img/install.svg" width="24" height="24" align="absmiddle" alt="" /> 安装

推荐使用 **Chrome + ScriptCat（脚本猫）**。

1. 在 Chrome 130 及以上版本中安装[脚本猫扩展](https://chromewebstore.google.com/detail/scriptcat/ndcooeababalnlpkfedmmbbbgkljhpjf)。
2. 打开 `chrome://extensions/`。根据 Chrome 版本[启用用户脚本](https://docs.scriptcat.org/docs/use/open-dev/)。
   - 如果使用 Chrome 138 及以上版本，在脚本猫的详情页开启 **允许运行用户脚本**。
   - 如果使用 Chrome 130 至 137，在扩展程序页面开启 **开发者模式**。
3. 打开 [115Master 安装链接](https://github.com/cbingb666/115master/releases/latest/download/115master.user.js)。在脚本猫中确认安装。
4. 打开或刷新 [115 网盘文件列表](https://115.com/storage/allfiles?cid=0&mode=wangpan)。页面右下角出现 **进入 Space** 按钮，表示脚本已生效；新版 115 页面可通过该浮窗进入 [115Master Space](https://115.com/web/lixian/master/#/drive) 使用文件管理与 XPlayer。

115Master 也支持 115 浏览器 35 及以上版本，但**可能无法获得最佳体验**。

脚本管理器也可选用[篡改猴（Tampermonkey）](https://www.tampermonkey.net/) v5.3.3 及以上版本。

## <img src="./.github/img/features.svg" width="24" height="24" align="absmiddle" alt="" /> 功能

### XPlayer 视频播放器

在 [115Master Space](https://115.com/web/lixian/master/#/drive) 中点击视频，或在**旧版** 115 官方文件列表（`?ct=` / `?aid=`）中点击视频文件名，即可打开 XPlayer。

- 原画播放（Ultra）
- 进度条悬停与拖动预览
- 支持多种视频格式，详见[播放格式](#xplayer-播放格式)
- 倍速播放、画中画、画面缩放与平移
- 单帧截图、快速录制 GIF 与 A-B 片段截取
- 色彩调整与人像美颜
- 未转码视频加速转码
- 调用本地 [IINA](https://iina.io/) 播放器（仅 macOS，需安装）
- 播放列表与自动连播
- 影片外部源
- 支持识别评论中的时间、番号和磁力链接
- 自定义快捷键与控制栏
- 在线字幕搜索与本地字幕导入
- 字幕时间轴与台词跳转
- 字幕时间与外观调整

### 网盘文件管理

独立的 115 网盘界面，用于浏览文件和管理任务。

安装脚本后，在新版或旧版 115 网盘右下角点击 **进入 Space**，打开 [115Master Space](https://115.com/web/lixian/master/#/drive)。收起后点击 **115Master** 即可重新展开。

- 列表与卡片视图
- 分页或无限滚动
- 文件搜索、标签管理、评分与条件筛选
- 最近播放列表
- 快捷入口与拖拽排序
- 文件管理、批量操作与拖拽移动
- 图片预览与文件信息查看
- 打开 NFO 文件查看影片详情、同目录海报和剧照，支持切换到原文
- 文件与文件夹上传，支持断点续传
- 多选文件下载（不支持文件夹）
- 磁力链接与种子离线下载
- 离线任务管理
- 压缩包云解压
- 回收站

### Mod 官方页面增强

仅适用于**旧版** 115 官方文件列表（`?ct=` / `?aid=`），为其补充视频封面、目录导航与下载功能。新版 115 页面请通过右下角浮窗进入 115Master Space。

- 视频封面
- 标签页标题显示当前文件夹路径
- 返回上级文件夹按钮
- 记忆滚动位置
- 打开云下载窗口不刷新页面
- 单文件下载
- 中键点击文件夹，在新标签页打开

### 站外磁力与电驴（ED2K）下载

安装单脚本即可在任意网页点击 `magnet:`、`ed2k:` 链接或正文裸哈希，弹出核对浮层后直调 115 接口完成「一键下载」或「选择位置下载」。

可在「偏好设置 → 磁力下载 → 站外检测」开关「点击磁力/电驴（ED2K）链接一键离线」总开关（关闭后不再拦截站外磁力、电驴链接和裸哈希，交回浏览器或默认应用处理，并同时停用裸哈希识别），并管理一键下载目录与已停用网站。脚本管理器扩展菜单提供「全局停用/开启站外磁力检测」及当前网站的停用/恢复开关，均免刷新生效。

> 旧版浏览器 `magnet:` 协议处理程序已停用并在访问 [115 首页](https://115.com/) 时自动尝试注销；若点击磁力链接仍意外跳转到旧接管页，请参考[手动移除步骤](docs/retire-magnet.md)。

### MCP：通过 AI 助手管理网盘

将 115 网盘接入 AI 助手，通过对话管理文件和离线任务。

MCP 服务可通过 [npm](https://www.npmjs.com/package/@115master/mcp) 安装，需要 Node.js 22.19 或更高版本。详见 [MCP 安装与使用](packages/mcp/README.md)。

## <a id="xplayer-播放格式"></a><img src="./.github/img/formats.svg" width="24" height="24" align="absmiddle" alt="" /> XPlayer 播放格式

支持的播放格式如下。能否正常播放还取决于音视频编码、文件完整性和浏览器能力。

| 格式                | 兼容情况                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| MP4、MOV            | 支持                                                                                                                     |
| MKV、AVI            | 支持                                                                                                                     |
| RM、RMVB            | 支持                                                                                                                     |
| WMV、ASF            | 支持                                                                                                                     |
| HLS（M3U8）         | 支持（转码流）；独立 `.ts` 文件原画未启用 AvPlayer，取决于浏览器原生支持或可用转码流                                     |
| ISO（蓝光/DVD）     | 支持未加密的光盘镜像，默认播放其中时长最长的可播放内容。暂不支持手动选择播放内容、光盘菜单、BD-J（蓝光交互功能）或解密。 |
| 其他格式（如 WebM） | 取决于浏览器原生支持                                                                                                     |

原画无法播放时，播放器会自动尝试其他播放方式，包括可用的转码视频。

## <img src="./.github/img/faq.svg" width="24" height="24" align="absmiddle" alt="" /> 常见问题

遇到安装或使用问题，可到[问答区](https://github.com/cbingb666/115master/discussions/categories/q-a)查找答案或提问。

## <img src="./.github/img/contributing.svg" width="24" height="24" align="absmiddle" alt="" /> 贡献

欢迎贡献代码！开发环境搭建、本地调试和工作流程见[贡献指南](CONTRIBUTING.md)。

其他插件或应用接入播放器，见 [URL 唤起说明](docs/integrations/player.md)。

## <img src="./.github/img/acknowledgments.svg" width="24" height="24" align="absmiddle" alt="" /> 鸣谢

[@zhaohappy](https://github.com/zhaohappy) 提供了 [AvPlayer](https://zhaohappy.github.io/libmedia/docs/guide/player)

## <img src="./.github/img/sponsor.svg" width="24" height="24" align="absmiddle" alt="" /> 赞助

<!-- afdian-sponsors:start -->
<p align="center">
  <a href="https://afdian.com/a/115Master?tab=sponsor" title="查看完整赞助名单">
    <picture>
      <source media="(prefers-reduced-motion: reduce) and (max-width: 760px)" srcset="./.github/img/sponsors-mobile.svg#still" />
      <source media="(prefers-reduced-motion: reduce)" srcset="./.github/img/sponsors.svg#still" />
      <source media="(max-width: 760px)" srcset="./.github/img/sponsors-mobile.svg" />
      <img src="./.github/img/sponsors.svg" alt="感谢 26 位朋友为 115Master 发电，图中展示最近 24 位公开赞助者，查看爱发电公开赞助名单" />
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://afdian.com/a/115Master"><img src="./.github/img/sponsor-button.svg" alt="成为赞助者" /></a>
</p>
<!-- afdian-sponsors:end -->

## <img src="./.github/img/license.svg" width="24" height="24" align="absmiddle" alt="" /> 许可证

[MIT](LICENSE)

## <img src="./.github/img/disclaimer.svg" width="24" height="24" align="absmiddle" alt="" /> 免责声明

使用 115Master 时，请遵守以下使用约定：

- 本软件仅供技术研究、学习和交流使用，不得用于商业用途或非法活动。
- 在合法合规的环境中使用，并取得相关系统或软件所有者的明确授权。
- 尊重知识产权，不得侵犯第三方权益。如软件功能可能违反法律法规或第三方权益，应立即停止使用并删除软件。

开发者不对使用本软件造成的直接或间接损失负责，包括数据丢失、系统损坏或法律责任。

使用本软件即表示你已理解并同意以上约定，并自行承担使用过程中产生的后果和法律责任。
