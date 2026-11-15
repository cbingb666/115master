import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// 使用 FFmpeg 7.1.5 生成；FFMPEG_BIN 可指定其他安装位置。
/** 57 帧、10 fps、19 帧 GOP、两个 B 帧；源画面红色通道为帧编号 × 4。 */
const directory = fileURLToPath(new URL('.', import.meta.url))
const filter = String.raw`color=c=black:s=160x90:r=10:d=5.7,geq=r='N*4':g=0:b=0,drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf:text='%{pts\:hms}':fontcolor=white:fontsize=18:x=10:y=35,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p`
const result = spawnSync(process.env.FFMPEG_BIN ?? 'ffmpeg', [
  '-hide_banner',
  '-loglevel',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  filter,
  '-c:v',
  'libx264',
  '-pix_fmt',
  'yuv420p',
  '-color_primaries',
  'bt709',
  '-color_trc',
  'bt709',
  '-colorspace',
  'bt709',
  '-color_range',
  'tv',
  '-g',
  '19',
  '-keyint_min',
  '19',
  '-sc_threshold',
  '0',
  '-bf',
  '2',
  '-hls_time',
  '1.9',
  '-hls_playlist_type',
  'vod',
  '-hls_segment_filename',
  `${directory}segment-%02d.mpegts`,
  `${directory}video.m3u8`,
], { stdio: 'inherit' })
if (result.error)
  throw result.error
if (result.status !== 0)
  throw new Error(`FFmpeg 生成失败（退出状态 ${result.status}）`)

/** 媒体边界仍为 0、1.9、3.8 秒；仅将列表边界改为 0、2.0、3.8 秒。 */
const durations = ['2.000000', '1.800000', '1.900000']
let index = 0
const playlist = readFileSync(`${directory}video.m3u8`, 'utf8').replace(/#EXTINF:[^,]+,/g, () => {
  const duration = durations[index++]
  if (!duration)
    throw new Error('FFmpeg 生成了多余的分片')
  return `#EXTINF:${duration},`
})
if (index !== durations.length)
  throw new Error('FFmpeg 未生成三个分片')
writeFileSync(`${directory}video.m3u8`, playlist)

/** 相邻帧交替明暗，便于检测原生 seek 是否显示了前一帧。 */
const nativeFilter = String.raw`color=c=black:s=160x90:r=30:d=3,geq=r='mod(N,2)*192+32':g=0:b=0,drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf:text='%{pts\:hms}':fontcolor=white:fontsize=18:x=10:y=35,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p`
const native = spawnSync(process.env.FFMPEG_BIN ?? 'ffmpeg', [
  '-hide_banner',
  '-loglevel',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  nativeFilter,
  '-c:v',
  'libx264',
  '-pix_fmt',
  'yuv420p',
  '-color_primaries',
  'bt709',
  '-color_trc',
  'bt709',
  '-colorspace',
  'bt709',
  '-color_range',
  'tv',
  '-g',
  '30',
  '-keyint_min',
  '30',
  '-sc_threshold',
  '0',
  '-bf',
  '2',
  '-video_track_timescale',
  '90000',
  '-movflags',
  '+faststart',
  `${directory}native-30fps.mp4`,
], { stdio: 'inherit' })
if (native.error)
  throw native.error
if (native.status !== 0)
  throw new Error(`FFmpeg 原生跳转样本生成失败（退出状态 ${native.status}）`)
