# 115Master 产品演示《逐光》

《逐光》是 34 秒的中文产品短片，分辨率为 1920 × 1080，每秒 60 帧。Space 和 XPlayer 用同一部虚构影片展示从选片到找到日出的过程。[下载 README 中的成片](./demo.mp4?raw=1) 即可播放，无需安装渲染工具。

## 渲染

`video/` 是独立的 Remotion 工程。首次生成镜头需要 Bash、支持 C++17 的编译器和带 libx264 的 FFmpeg。Linux 上使用支持 OpenMP 的 g++。可通过 `CXX` 和 `FFMPEG` 指定可执行文件路径。进入仓库根目录后执行以下命令。

```bash
cd video
pnpm install
pnpm build:all
```

## 更新 README 影片

`pnpm build:all` 自动更新以下两个固定文件。换片时覆盖原文件，保留文件名和路径。

| 仓库路径                      | 单独更新      | 用途                                         |
| ----------------------------- | ------------- | -------------------------------------------- |
| `video/demo.mp4`              | `pnpm render` | 提交到仓库的成片，也是 GitHub 播放器的上传源 |
| `.github/img/promo-cover.jpg` | `pnpm stills` | README 演示封面                              |

视频先输出到 `out/master.mp4`，再经过两遍编码生成成片。母版和中间文件由 Git 忽略。使用 `pnpm studio` 预览，选择 `ChasingLight` 或 `ChasingLightPoster`。建议安装 Noto Sans CJK SC，包括 Black 字重。

GitHub 内嵌播放器使用附件地址。每次换片后，在 `video/` 目录运行以下命令上传同一份成片。将返回的地址单独放在根 README 的“点击观看演示”折叠区内，替换旧地址并保留上下空行。确认展开后可播放，再将 README、成片和封面一起提交。

```bash
repo_id=$(gh api repos/{owner}/{repo} --jq .id)
gh api -X POST "https://uploads.github.com/user-attachments/assets?repository_id=$repo_id&name=demo.mp4&content_type=video%2Fmp4" \
  -H 'Content-Type: application/octet-stream' -H 'Accept: application/vnd.github+json' \
  --input demo.mp4 --jq .url
```

## 镜头与素材

| 时间        | 画面                                         | 源文件                |
| ----------- | -------------------------------------------- | --------------------- |
| 00:00–00:04 | 星环开场，镜头退入片库                       | `src/film/Space.tsx`  |
| 00:04–00:11 | 按标签筛片，悬停快览，选好进度再打开         | `src/film/Space.tsx`  |
| 00:11–00:15 | XPlayer 原画播放                             | `src/film/Player.tsx` |
| 00:15–00:23 | 搜索字幕里的“日出”，点播放按钮跳到片内 04:36 | `src/film/Player.tsx` |
| 00:23–00:28 | 拖动饱和度滑杆，从彩色到黑白再还原           | `src/film/Player.tsx` |
| 00:28–00:34 | 日出切入《浮光》液面，品牌收尾               | `src/film/Finale.tsx` |

- `vfx/orbit.cpp` 生成星环和日出，`vfx/tide.cpp` 生成片尾液面。预览和导出时会自动运行 `pnpm vfx`，在 `public/film/` 生成四段无声镜头。再次运行时仅重建缺失或源码有变化的镜头。
- `public/film/covers/` 和 `public/film/ui/` 保存片库封面和界面图层。部分片库缩略图来自现有的 `public/assets/`。
- `scripts/score.mjs` 生成双声道配乐和操作音效。运行 `pnpm score` 可单独生成 `public/audio/chasing-light.wav`。
- `src/film/ChasingLight.tsx` 组装时间线，`motion.tsx` 定义帧率、动画和指针，`Poster.tsx` 生成封面。

## 更新产品界面

已有素材足以渲染。界面改版后，先在仓库根目录安装依赖，再在 `video/` 执行 `pnpm capture`。脚本用本地 Vite 和 Playwright 打开虚构片库，记录筛选、快览、字幕搜索、跳转和调色控件，不读取网盘账户。可用 `CHROME_PATH` 指定 Chrome。

`assets/preview-clock.mp4` 是用于定位字幕的 6 分 30 秒纯色代理片源。取景时隐藏视频层，合成时叠加动态片源、指针、进度、调色和局部放大。界面尺寸发生变化时，请核对取景命令输出的标签、封面和播放按钮坐标，再调整动画。

## 历史版本

旧版 32 秒短片保留在 `MasterPromo30s` 合成中。`pnpm capture:legacy` 更新旧版界面，`pnpm build:legacy` 导出旧版视频和分镜总览。
