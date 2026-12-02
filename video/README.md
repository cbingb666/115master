# 115Master 32 秒宣传短片工程

基于 Remotion 4 的独立视频渲染工程（不纳入根 `pnpm-workspace.yaml`）。

## 目录与素材持久化

- `src/` 保存四个章节的动画、分镜总览和时间轴 `src/cues.json`。
- `scripts/` 提供界面实拍、音轨解包和静帧渲染命令。
- `assets/soundtrack.wav.gz` 保存成片的无损音轨。`pnpm audio` 将它解包到 `public/audio/`。
- `public/assets/`：已持久化的演示摄影样张（5 张）与示例片源（人像 / 星际轨道 MP4 及 TS 分片），换机无需重新生成。
- `public/captures/` 保存 Space、XPlayer、文件拖拽和画廊的实拍图，分辨率为 2× DPR。界面更新后可重新实拍。
- `public/audio/`、`public/stills/`、`out/`：纯生成产物（已写入 `.gitignore`），可随时通过命令确定性重建。

## 换机一键复现

### 1. 直接重新渲染成片

```bash
cd video
pnpm install
pnpm build:all
```

产物输出至 `video/out/115master-promo-30s.mp4` 与 `video/out/storyboard-grid.png`。

### 2. 当 115Master 界面更新后重新实拍

需先在仓库根目录完成 `pnpm install`（提供 `apps/monkey` 的 Vite 与 Playwright）：

```bash
cd video
pnpm capture
pnpm build:all
```

> 浏览器自动探测顺序：`CHROME_PATH` 环境变量 → 系统 Chrome（Linux/macOS）→ Remotion / Playwright 内置 Chromium。
