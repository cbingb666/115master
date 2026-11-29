import type { RequireAtLeastOne } from 'type-fest'

/**
 * 缩略图帧
 */
export type ThumbnailFrame
  = | {
    /** 缩略图 */
    img: ImageBitmap
    /** 保留正在使用的位图，返回可重复调用的释放函数；未提供时由调用方管理生命周期。 */
    retain?: () => () => void
    /** 请求时间 */
    seekTime: number
    /** 经过模糊处理的时间 */
    seekBlurTime: number
    /** 帧实际时间 */
    frameTime: number
    /** 消耗时间 */
    consumedTime: number
  }
  | undefined

/**
 * 缩略图请求
 */
export type ThumbnailRequest = ({
  type,
  time,
  isLast,
}: {
  /** 类型 */
  type: 'Cache' | 'Must'
  /** 时间 */
  time: number
  /** 是否最后 */
  isLast: boolean
  /** 离开预览或切换源时取消生成 */
  signal?: AbortSignal
}) => Promise<ThumbnailFrame>

export type ThumbnailPreview
  = | { kind: 'observe', time: number, observedAt: number }
    | { kind: 'leave' }

export type ThumbnailSampleState
  = | 'idle'
    | 'predicted'
    | 'prefetching'
    | 'background'
    | 'foreground'
    | 'cancelling'
    | 'cached'
    | 'failed'

export interface ThumbnailDebugSnapshot {
  readonly duration: number
  readonly samples: readonly {
    readonly time: number
    readonly state: ThumbnailSampleState
  }[]
  readonly prediction: {
    readonly first: number
    readonly last: number
    readonly center: number
  } | undefined
}

/** 字幕 Base */
export interface SubtitleBase {
  /** 字幕 id */
  id: string
  /** 字幕网络地址或 BlobUrl */
  url?: string
  /** 原始字幕文件下载地址（仅已知网络地址，不含 blob:） */
  downloadUrl?: string
  /** 字幕原始字节及 MIME 类型，解码后的正文不覆盖此 Blob。 */
  raw?: Blob
  /** 字幕格式 */
  format: 'srt' | 'vtt' | 'ass' | 'ssa' | string
  /** 字幕名称 */
  label: string
  /** 字幕语言 */
  srclang: string
  /** 字幕类型 */
  kind: 'subtitles' | 'captions'
  /** 是否字幕默认 */
  default?: boolean
  /** 字幕来源 */
  source?: string
  /** 字幕来源 ICON */
  sourceIcon?: string
  /** 字幕延后秒数；负值为提前 */
  delay?: number
}

/** 字幕 */
export type Subtitle = RequireAtLeastOne<SubtitleBase, 'url' | 'raw'>

/** 在线搜索结果，独立于已经加入的字幕。 */
export interface SubtitleSearchResult {
  subtitles: Subtitle[]
  failedSources: string[]
}

export type SubtitleSearch = (keyword: string, signal: AbortSignal) => Promise<SubtitleSearchResult>
