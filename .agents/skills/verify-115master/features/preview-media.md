# 预览媒体与字幕

从文件列表打开图片和字幕预览。进入播放器后查看并启用同目录的网盘字幕。

## Sub-features

- `image-preview` 打开图片并确认浏览器完成解码。
- `subtitle-file-preview` 从网盘目录打开字幕正文。
- `player-subtitle` 在播放器中查看和启用网盘字幕。

## How to get to it (user POV)

- 从「全部文件」进入「图片」，点击「演示图片.svg」。
- 从「全部文件」进入「视频与字幕」，点击「本地演示.srt」或打开「本地演示.mp4」。
- 在播放器中打开「更多」，再打开「字幕列表」。

## Driving it with Playwright

通过 [Doctor](../SKILL.md#doctor) 后，运行媒体场景。命令使用默认演示数据。

```bash
"$verify_runner" "$verify_output/preview-media.log" \
  pnpm --filter @115master/monkey verify:mock "$verify_url" \
  --case preview-media --output-dir "$verify_output/preview-media"
```

1. 打开 `/#/drive/101`，点击「演示图片.svg」。在对话框找到同名 `img`，调用 `image.decode()` 并检查 `naturalWidth > 0`。按 Esc 返回列表。
2. 打开 `/#/drive/100`，点击「本地演示.srt」。检查预览显示「这是本地生成的演示视频。」，再点击「关闭字幕预览」。
3. 从文件列表打开「本地演示.mp4」，检查跳转到 `/#/video/mock-video`。刷新深链后确认 `video.readyState >= 2`、`duration > 0`，且播放后 `currentTime` 增长。
4. 点击按钮「更多」，再点击「打开字幕列表」。在名为「字幕」的区域中找到含「网盘字幕」的条目，点击「查看 本地演示」。
5. 在「字幕预览」检查字幕正文。点击「使用此字幕」，等待「使用中」。

退出码 0 表示操作通过。日志记录图片解码和播放进度断言。证据目录保存图片预览、字幕文件预览及播放器启用字幕后的截图和 ARIA 快照。

## Gotchas

- 无头 Chromium 可能拦截自动播放。先通过播放器控件开始播放，也可按现有冒烟脚本的方式静音测试。
- 某个媒体素材缺失时，记录具体文件和失败步骤。演示环境的生成方式见[本地调试文档](../../../../docs/development/local-mock.md#演示范围与素材)。原画样本用于本地播放验证。
