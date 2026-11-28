# 本地调试 MASTER 页面

先按[贡献指南](../../CONTRIBUTING.md#环境要求)准备开发环境并安装依赖。以下命令均在仓库根目录执行。

## 启动页面

运行 `pnpm dev:mock`，在普通浏览器打开终端显示的本地地址。无需登录 115 或安装用户脚本。命令复用 workspace 构建缓存，并启动真实 MASTER 路由、页面和上传队列。

## 演示数据与场景

默认提供虚构账户、文件树、标签和回收站。`视频与字幕` 包含 MP4，其下的 `多格式样例` 包含 MKV、MOV、WebM 和 ASS、VTT 字幕。`音频` 包含 MP3、WAV、FLAC、M4A、OGG；`图片` 包含 SVG、JPEG、透明 PNG、WebP 和动态 GIF。`文档与其他` 包含 Markdown、JSON、CSV、配置和未知格式文件，`压缩包` 包含 ZIP、TAR、TAR.GZ，`分页示例` 包含 125 个文件。音频用于列表、筛选和下载演示，压缩包不提供模拟云解压。

文件操作和模拟上传只改变当前页面的数据。刷新页面恢复初始数据，`?reset=1` 同时重置偏好设置。上传名称以 `[fail]` 开头时首次模拟失败，可点击重试。

通过 URL 查询参数选择场景。

| 参数                | 行为                                   |
| ------------------- | -------------------------------------- |
| `?scenario=default` | 默认账户和文件树                       |
| `?scenario=empty`   | 空文件树和标签                         |
| `?scenario=slow`    | API 延迟 1.2 秒                        |
| `?scenario=error`   | 文件列表返回可重试错误                 |
| `?scenario=expired` | 会话失效并显示本地登录页，无需真实凭据 |

## 验证页面

视频深链为 `/#/video/mock-video`。开发服务运行后，执行 `pnpm --filter @115master/monkey verify:mock` 重跑浏览器冒烟检查。可在命令后追加服务 URL；系统 Chromium 可通过 `CHROME_PATH` 指定。

用 `--case organize-files` 单独验证新建、重命名、回收站还原和移动。用 `--case preview-media` 单独验证图片预览、字幕预览及播放器。指定 `--output-dir PATH` 可将场景截图和 ARIA 快照保存到该目录。

## 生成用户演示

首次运行前，安装 Playwright Chromium。播放器界面变更后，从仓库根目录重新生成截图。

```bash
pnpm --filter @115master/monkey exec playwright install chromium
pnpm generate:user-demo -- player
```

`player` 会在临时本地演示服务中播放仓库内的 4K HEVC 素材「液态频谱」，并用配套的 360P HLS 提供进度条预览。播放器显示画面和控制栏且没有播放警告时，脚本更新 README 引用的 `.github/img/xplayer.jpg`。运行 `pnpm generate:user-demo` 可生成所有已登记的演示项目。可通过 `CHROME_PATH` 指定系统 Chromium。

## 演示范围与素材

本地演示提供原画播放、液态频谱的 HLS 播放和模拟离线任务，不验证真实登录、OSS 上传、云转码、MCP 会话授权或第三方抓取。未实现的请求会明确报错，开发页禁止外部网络资源。素材均为虚构数据。`demo.mp4` 复用仓库 [FFmpeg 测试生成脚本](../../apps/monkey/src/utils/clipper/__tests__/fixtures/timeline/generate.mjs) 生成的样本。`fixtures.json` 及其中列出的素材通过 `python3 apps/monkey/dev/mock/generate-assets.py` 生成，需要 Pillow 和 FFmpeg，可通过 `FFMPEG_BIN` 指定 FFmpeg 路径。
