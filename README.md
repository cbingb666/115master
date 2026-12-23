<p align="center">
  <img src="./docs/assets/logo-wordmark.svg" alt="115Master" width="360" />
</p>

# 115Master

115Master 是适用于 115 网盘的浏览器脚本，装上后可以在浏览器里直接看原画视频、用更顺手的独立界面管理文件，还能在逛网页时随手建离线任务。

[![GitHub Release](https://img.shields.io/github/v/release/cbingb666/115master?logo=github)](https://github.com/cbingb666/115master/releases/latest)
[![GitHub Downloads](https://img.shields.io/github/downloads/cbingb666/115master/115master.user.js?displayAssetName=false&logo=Github)](https://github.com/cbingb666/115master/releases)
[![Last Commit](https://img.shields.io/github/last-commit/cbingb666/115master?logo=github)](https://github.com/cbingb666/115master/commits/main)
[![License](https://img.shields.io/github/license/cbingb666/115master)](LICENSE)
[![通过爱发电赞助 115Master][afdian-badge]](https://afdian.com/a/115Master)

[afdian-badge]: https://img.shields.io/badge/爱发电-已有26人发电-d34878?logo=githubsponsors&logoColor=ff92bd

https://github.com/user-attachments/assets/28da651a-f960-46c6-b386-74f6722be092

## 安装

推荐使用 **Chrome 130 及以上版本**搭配 **ScriptCat（脚本猫）**：

1. 安装[脚本猫浏览器扩展](https://chromewebstore.google.com/detail/scriptcat/ndcooeababalnlpkfedmmbbbgkljhpjf)。
2. 打开 `chrome://extensions/`，按 Chrome 版本[开启用户脚本权限](https://docs.scriptcat.org/docs/use/open-dev/)（Chrome 138 及以上在脚本猫详情页开启 **允许运行用户脚本**；Chrome 130 至 137 在扩展程序页面开启 **开发者模式**）。
3. 打开 [115Master 脚本安装地址](https://github.com/cbingb666/115master/releases/latest/download/115master.user.js)，确认安装。
4. 打开或刷新 [115 网盘文件列表](https://115.com/storage/allfiles?cid=0&mode=wangpan)。页面右下角出现 **进入 Space** 按钮，说明已生效。

也支持 115 浏览器 35 及以上版本（部分页面体验可能不如 Chrome），脚本管理器可选用[篡改猴（Tampermonkey）](https://www.tampermonkey.net/) v5.3.3 及以上版本。

## 功能

装上 115Master 后，日常看视频、管文件和存资源都能直接在浏览器里完成。

### 在线看原画视频

点开网盘里的视频就能直接播放，不用下载到本地。看片时可以拖动进度条预览画面、在线找字幕和自动连播；macOS 用户也可以唤起本地 [IINA 播放器](https://iina.io/)（需提前安装）。

### 独立的网盘文件管理

点页面右下角的 **进入 Space** 即可打开独立文件管理界面，搜文件、看图、上传、批量整理和离线下载都更顺手。如果你还在用旧版 115 页面，脚本也会自动补上视频封面和快捷导航。

### 网页里顺手建离线下载

在任意网页点击磁力或电驴链接，就能直接把任务提交到 115 离线下载，省去来回复制粘贴。不想在某个网站弹出提示时，在脚本管理器菜单里一键关闭即可。

### 用 AI 助手管理网盘

通过 [npm 上的 `@115master/mcp`](https://www.npmjs.com/package/@115master/mcp) 把 115 接入 AI 助手，直接用对话帮你找文件和管理离线任务。该服务需要本地安装 Node.js 22.19 或更高版本。

## 常见问题

- 遇到安装或使用问题，可以到 [GitHub Discussions 问答区](https://github.com/cbingb666/115master/discussions/categories/q-a) 查找解答或提问。
- 想了解具体支持哪些视频格式，见[播放器格式支持说明](docs/playback-formats.md)。
- 如果点击磁力链接仍跳转到旧版页面，见[旧版磁力清理步骤](docs/retire-magnet.md)。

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
      <img src="./.github/img/sponsors.svg" alt="感谢 26 位朋友为 115Master 发电，图中展示最近 24 位公开赞助者，查看爱发电公开赞助名单" />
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

需要搭建本地环境、配置开发凭据、了解仓库架构、运行测试或参与代码贡献，请阅读[开发者与贡献者指南](docs/development.md)。
