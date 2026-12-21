# @115master/monkey

## 2.4.0

### Minor Changes

- [#540](https://github.com/cbingb666/115master/pull/540) [`e238c16`](https://github.com/cbingb666/115master/commit/e238c1682acad3cbaacb768c94587ec5466d9ea8) Thanks [@cbingb666](https://github.com/cbingb666)! - feat(monkey): 在 Space 侧栏快捷入口新增「上传到此」和「离线下载到此」（#537）。支持分次添加和逐项移除待上传文件，修复上传目录沿用、部分失败提示、取消后重传和文件夹计数问题，优化批量上传（#500、#526）。播放器默认在缓冲过久时自动尝试其他播放方式，必要时降低画质，可在「偏好设置 → 播放器 → 播放」中关闭「缓冲过久时自动切换」（#536）。优化 GIF 录制与 MP4 抽帧（#505），减少 Space 历史页面的内存占用（#506），改善大文件的 NFO 和字幕原文预览（#527）。统一操作提示，修复浮层遮挡和 A-B 截取手柄越界（#511、#492）。优先由浏览器加载原图，修复翻页花屏并校验原图下载内容（#539）。

## 2.3.1

### Patch Changes

- [#491](https://github.com/cbingb666/115master/pull/491) [`f217126`](https://github.com/cbingb666/115master/commit/f2171262f7510cc0e3d9a8d23cf7990e32d9b13b) Thanks [@cbingb666](https://github.com/cbingb666)! - fix(monkey): 在正式版 CDN vendor 中导出完整 Zod 模块，修复原 v2.3.0 正式版启动时因缺少 `z.int()`、`z.iso.datetime()` 等接口导致加载失败的问题，并补齐 `build:cdn` 产物单测与 Playwright 实机运行时校验（#490）。

## 2.3.0

### Minor Changes

- [#489](https://github.com/cbingb666/115master/pull/489) [`32a3b73`](https://github.com/cbingb666/115master/commit/32a3b73a586615126d6594f67e8a59b1074b191c) Thanks [@cbingb666](https://github.com/cbingb666)! - feat(monkey): 在 Space 新增按天分组的「最近播放」，支持快速续播、定位所在目录、收藏评分打标签与批量管理，并在文件列表同步显示视频播放进度（#477、#486、#488）；支持升级后在 Space 展示本次更新并在「偏好设置 → 发布日志」浏览历史发布日志（#475）。播放器新增单帧截图、快速录制 GIF 与 A-B 片段截取（支持 MP4 无损快切与 GIF 导出）（#484），并将快进提示移至进度条上方、适配文档画中画及按场景延迟显示缓冲动画（#482）。统一全仓第三方静态资源与按需加载模块至 fastly.jsdelivr.net（#487），修复彩色幽灵按钮悬停对比度异常（#486）。

## 2.2.1

### Patch Changes

- [`12487a3`](https://github.com/cbingb666/115master/commit/12487a3dc6cd54168274e1a8ce14b59090c3f9e1) Thanks [@cbingb666](https://github.com/cbingb666)! - fix(monkey): 修复 Tampermonkey 下上传时点击「选择文件」报错的问题（#474）。分片响应缺少 ETag 时，核对服务端分片与本地内容，一致后继续上传。续传时重新核验旧断点中的分片，无法确认一致时提供「重新上传」入口（#469）。正式版通过 jsDelivr 加载 MP4、ASS 和用到的 Zod 接口，按需加载字幕编码检测库（#467）。

## 2.2.0

### Minor Changes

- [`e621382`](https://github.com/cbingb666/115master/commit/e6213826fe54c1081de3b67e0d0b20d099638b83) Thanks [@cbingb666](https://github.com/cbingb666)! - feat(monkey): 支持从 115 网盘主页默认进入 Space（#442、#445），在 Space 和播放页查看 NFO 影片资料（#452、#453），点击评论时间跳转播放（#456）。新增可选的 StashDB 和 ThePornDB 影片源，优先按番号匹配，再按视频指纹查询（#457、#463）。修复搜索结果显示目录编号（#451）、上传暂停或取消后仍继续传输的问题，升级 libmedia 至 1.3.4，修复 macOS 上 Chrome 切换视频时的 GPU 崩溃（#460）。

## 2.1.1

### Patch Changes

- [`ce3cf38`](https://github.com/cbingb666/115master/commit/ce3cf38b4f45f72f6b1b99a25a68c0cc3a94bf6d) Thanks [@cbingb666](https://github.com/cbingb666)! - fix(monkey): 减少 Tampermonkey 下进度条悬停预览卡顿（#429），允许手动播放前定位并避免控制栏遮挡预览（#430）。修复「保存到」弹窗悬停时显示滚动条和短列表多余滚动的问题。

## 2.1.0

### Minor Changes

- [`47feae3`](https://github.com/cbingb666/115master/commit/47feae3ed25a32b96abd564c115d591a09da6a0b) Thanks [@cbingb666](https://github.com/cbingb666)! - feat(monkey): 在「关于」页新增版本列表入口，按版本记录赞助点击。优化文件列表滚动和视频封面截帧，减少重复分片请求。修复脚本猫下的 Ultra 原画授权、播放列表居中、画中画加载提示和影片代码误识别问题，并将 Chrome 和 CSS 构建目标调整为 Chromium 125 以适配 115 浏览器。

## 2.0.1

### Patch Changes

- [`69b68c3`](https://github.com/cbingb666/115master/commit/69b68c3aca2595bb57a628b9e6ae0c5a5aa4aa4f) Thanks [@cbingb666](https://github.com/cbingb666)! - fix(monkey): 保留原画授权页的原始地址，兼容缺失的 GM_info 和平台信息，使用 GM_openInTab 打开影片代码反馈表单，并将 CSS 构建目标设为 Chrome 130 以修复音量条和弹窗圆角。

## 2.0.0

### Major Changes

- [`1cf468c`](https://github.com/cbingb666/115master/commit/1cf468c119c84f339f39579d7756acec49ba0528) Thanks [@cbingb666](https://github.com/cbingb666)! - feat(monkey): release 115Master v2.0.0 with standalone Space drive UI, rebuilt XPlayer, preferences, and dual release notes

## 1.13.0

### Minor Changes

- [#331](https://github.com/cbingb666/115master/pull/331) [`7023cfc`](https://github.com/cbingb666/115master/commit/7023cfcfb4bb9620b96332fa3d856d10c5073cc0) Thanks [@WzLYVg387U](https://github.com/WzLYVg387U)! - feat(monkey/subtitle): add UTF-8 conversion support for subtitle loading

### Patch Changes

- [#332](https://github.com/cbingb666/115master/pull/332) [`4c7f5bc`](https://github.com/cbingb666/115master/commit/4c7f5bceac61dc043526594ce4c875d69667d923) Thanks [@WzLYVg387U](https://github.com/WzLYVg387U)! - fix(monkey/subtitle): subtitles uploaded via 115 may lose the sid

## 1.12.0

### Minor Changes

- [#329](https://github.com/cbingb666/115master/pull/329) [`b328f69`](https://github.com/cbingb666/115master/commit/b328f69cc8af17a449236c8b79ccdb7282462c78) Thanks [@WzLYVg387U](https://github.com/WzLYVg387U)! - feat(monkey/subtitle): prioritize built-in subtitles in the list

## 1.11.1

### Patch Changes

- [#326](https://github.com/cbingb666/115master/pull/326) [`01bd054`](https://github.com/cbingb666/115master/commit/01bd054f0b1698ffe7a4af9dcebe5b80612d3540) Thanks [@cbingb666](https://github.com/cbingb666)! - fix(monkey/xplayer): the player's HUD display cannot switch between play and pause

## 1.11.0

### Minor Changes

- [#325](https://github.com/cbingb666/115master/pull/325) [`fbfa1b0`](https://github.com/cbingb666/115master/commit/fbfa1b0f156689a66b06f8de67060f59671996e1) Thanks [@WzLYVg387U](https://github.com/WzLYVg387U)! - feat(monkey/playlist): add middle click support for items in breadcrumb and playlist

## 1.10.2

### Patch Changes

- [`4e2c652`](https://github.com/cbingb666/115master/commit/4e2c65247ab301f94f9b4ab2627c1fce0b71e182) Thanks [@cbingb666](https://github.com/cbingb666)! - fix(monkey): The playlist was not updated after refreshing the playback page following the movement of the file (#315)

## 1.10.1

### Patch Changes

- [#323](https://github.com/cbingb666/115master/pull/323) [`825962a`](https://github.com/cbingb666/115master/commit/825962a9ec0822baa4e74e2911cd47666cfaa323) Thanks [@cbingb666](https://github.com/cbingb666)! - update descrition in package.json

## 1.10.0

### Minor Changes

- [#296](https://github.com/cbingb666/115master/pull/296) [`85ae35a`](https://github.com/cbingb666/115master/commit/85ae35a69352baca69f7db1c13c639d7d64bad23) Thanks [@cbingb666](https://github.com/cbingb666)! - feat: add file operations for video page

### Patch Changes

- [#310](https://github.com/cbingb666/115master/pull/310) [`10cbfc7`](https://github.com/cbingb666/115master/commit/10cbfc70c9547a81bd0b34c34e7ac5406f218af9) Thanks [@cbingb666](https://github.com/cbingb666)! - chore: migrate to monorepo structure with pnpm workspaces and Turbo

- [#308](https://github.com/cbingb666/115master/pull/308) [`efe4c7d`](https://github.com/cbingb666/115master/commit/efe4c7d3650eb28c755be82fea25189eb597d849) Thanks [@cbingb666](https://github.com/cbingb666)! - fix: upgrade hls.js to v1.6.15 to resolve audio distortion issue

- [#307](https://github.com/cbingb666/115master/pull/307) [`73d451e`](https://github.com/cbingb666/115master/commit/73d451eb0424cff8f6c851fc419e553b1d117952) Thanks [@cbingb666](https://github.com/cbingb666)! - fix: file move not working in production build

- [#300](https://github.com/cbingb666/115master/pull/300) [`398f71a`](https://github.com/cbingb666/115master/commit/398f71a54de66324ccc399bdc75233958c3a3a6c) Thanks [@cbingb666](https://github.com/cbingb666)! - fix: restore missing folder link feature (#298)

- [#302](https://github.com/cbingb666/115master/pull/302) [`82a2e77`](https://github.com/cbingb666/115master/commit/82a2e77000c6b6e387f6406e7bf5d137c60f4e0b) Thanks [@cbingb666](https://github.com/cbingb666)! - refactor: migrate to @/ alias imports for better code consistency

- [#301](https://github.com/cbingb666/115master/pull/301) [`d651f6b`](https://github.com/cbingb666/115master/commit/d651f6b384558f2ca5988d6ab77c0b6f4e8bf7bc) Thanks [@cbingb666](https://github.com/cbingb666)! - refactor: reorganize XPlayer control layer with ControlButtonGroup component
