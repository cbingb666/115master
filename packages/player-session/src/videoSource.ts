export const ORIGINAL_VIDEO_QUALITY = 99999

/** 视频源扩展名 */
export const VIDEO_SOURCE_EXTENSION = {
  mp4: 'mp4',
  m3u8: 'm3u8',
  m2ts: 'm2ts',
  ts: 'ts',
  flv: 'flv',
  avi: 'avi',
  mkv: 'mkv',
  rm: 'rm',
  rmvb: 'rmvb',
  wmv: 'wmv',
  asf: 'asf',
  mov: 'mov',
  webm: 'webm',
  iso: 'iso',
  unknown: 'unknown',
}

/**
 * AvPlayer 启用的视频源扩展名
 */
export const AVPLAYER_ENABLED_EXTENSIONS = [
  VIDEO_SOURCE_EXTENSION.mp4,
  VIDEO_SOURCE_EXTENSION.mov,
  VIDEO_SOURCE_EXTENSION.mkv,
  VIDEO_SOURCE_EXTENSION.avi,
  VIDEO_SOURCE_EXTENSION.rm,
  VIDEO_SOURCE_EXTENSION.rmvb,
  VIDEO_SOURCE_EXTENSION.wmv,
  VIDEO_SOURCE_EXTENSION.asf,
  VIDEO_SOURCE_EXTENSION.iso,
] satisfies (typeof VIDEO_SOURCE_EXTENSION)[keyof typeof VIDEO_SOURCE_EXTENSION][]

export interface VideoSource {
  /** 名称 */
  name: string
  /** 地址 */
  url: string
  /** 海报 */
  poster?: string
  /** 类型 */
  /** 明确定义支持的类型 */
  type: 'auto' | 'hls'
  /** 扩展名 */
  extension:
    | string
    | (typeof VIDEO_SOURCE_EXTENSION)[keyof typeof VIDEO_SOURCE_EXTENSION]
  /** 质量 */
  quality: number
  /** 显示的画质值（可选） */
  displayQuality?: string | number
  /** hls 配置 */
  hlsConfig?: {
    // 其他配置
    [key: string]: unknown
    /** 自动开始加载 */
    autoStartLoad?: boolean
    /** 开始位置 */
    startPosition?: number
    /** 调试 */
    debug?: boolean
  }
}

export function findClosestSourceByQuality(sources: VideoSource[], quality: number): VideoSource | undefined {
  let nearest: VideoSource | undefined
  for (const source of sources) {
    if (!nearest || Math.abs(source.quality - quality) < Math.abs(nearest.quality - quality))
      nearest = source
  }
  return nearest
}

export function selectInitialVideoSource(sources: VideoSource[], preferredQuality: number | undefined): VideoSource | undefined {
  return preferredQuality ? findClosestSourceByQuality(sources, preferredQuality) : sources[0]
}
