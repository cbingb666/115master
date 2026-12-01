# 验证解复用器

在仓库根目录运行以下命令。构建本地包后，运行 TS、音频、MP4 和 FLV 的兼容测试，以及应用的剪辑和封面测试。

```sh
pnpm exec turbo run build --filter=@115master/demuxer --filter=@115master/shared
pnpm --filter @115master/demuxer test
pnpm --filter @115master/monkey test src/utils/clipper src/hooks/useVideoCover
```

## 测量应用的 TS 取帧路径

基准从 Git 提交 `2765c291` 读取旧版 Monkey 适配器，使用 `@cbingbing/demuxer@2.4.1` 生成参考输出。浅克隆需要先取回该提交。Chrome 模式使用项目已有的 Playwright 安装。要指定系统 Chrome，设置 `CHROME_PATH`。

```sh
pnpm --filter @115master/demuxer bench --browser
pnpm --filter @115master/demuxer bench
```

默认测量本地网盘演示的 360p HLS 分片和时间轴测试的小分片。每个样本先逐字节核对帧数据，再核对 PTS、DTS、duration、关键帧标记、解码配置，以及每次推入数据时帧与完成事件的交付顺序。输出不同会终止该次运行。

计时覆盖创建解复用器、按 `ChunkReader` 的 385024 字节块大小推入数据、交付所有 Annex B 帧和销毁实例。每次解复用都接收独立输入块。媒体读取、准备输入块、加载模块和 WebCodecs 解码均在计时范围外。每侧预热 3 轮，再交错运行 9 轮。每行 JSON 记录输入、输出、每轮耗时和两个中位数，时间单位为毫秒。

## 添加 1080p 样本

用支持 libx264 的 FFmpeg 生成 6 秒 H.264 视频，含 AAC 音轨和 B 帧。

```sh
mkdir -p .audit/demux-rewrite
ffmpeg -hide_banner -loglevel error \
  -f lavfi -i testsrc2=size=1920x1080:rate=30 \
  -f lavfi -i sine=frequency=440:sample_rate=48000 \
  -t 6 -threads 3 -c:v libx264 -preset veryfast -b:v 5000k \
  -g 60 -bf 2 -c:a aac -b:a 128k -f mpegts .audit/demux-rewrite/1080p.ts
pnpm --filter @115master/demuxer bench --browser --require-10x "$PWD/.audit/demux-rewrite/1080p.ts"
```

传入多个绝对路径可以连续测量多个文件。`--require-10x` 会在任一样本的中位耗时未达到 10 倍提速时返回非零状态。

## 本次替换的测量结果

Chrome 156.0.8078.47 在同一台机器上通过 Monkey 适配器测得以下中位耗时。每行都通过帧字节和事件顺序校验。

| 输入 | 帧数 | 2.4.1 | 本地实现 | 提速 |
| --- | ---: | ---: | ---: | ---: |
| 演示 HLS，360p | 240 | 2.906 ms | 0.250 ms | 11.63× |
| FFmpeg 生成的 1080p | 180 | 35.950 ms | 1.425 ms | 25.23× |
| 时间轴分片 00，7,708 字节 | 19 | 0.0825 ms | 0.0095 ms | 8.68× |
| 时间轴分片 01，7,332 字节 | 19 | 0.0785 ms | 0.0095 ms | 8.26× |
| 时间轴分片 02，7,144 字节 | 19 | 0.0895 ms | 0.0095 ms | 9.42× |

公开的 `TSDemux` 允许逐个推入 188 字节的 TS 包。音视频交错时，它会等到同一 PID 的下一条 PES 或流结束，再交付长度未指定的 PES。单包推入上述 360p 和 1080p 样本时，个别回调比旧版晚触发，完整输出的内容和顺序一致。按应用的 385024 字节分块推入时，这两个样本在每个分块边界的交付数也一致。
