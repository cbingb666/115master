import type { ActionMenuGroup } from '@115master/ui'
import type { AVPlayerOptions } from '@libmedia/avplayer'
import type { HlsConfig } from 'hls.js'
import type { RequireAtLeastOne } from 'type-fest'
import type { Ref } from 'vue'
import type { PlayerWarning } from '@/components/XPlayer/components/Controls/SourceWarning'
import type { ShortcutsExt, ShortcutsPreference } from '@/components/XPlayer/components/Shortcuts/shortcuts.types'
import type { PreferredPlayerCore } from '@/components/XPlayer/hooks/playerCore/types'
import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import type { VIDEO_SOURCE_EXTENSION } from '@/components/XPlayer/index.const'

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

export interface ProgressCuePresentation {
  controlsVisible: boolean
  compactProgress: boolean
}

/**
 * 视频源
 */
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

/** 字幕外观；ASS / SSA 默认保留文件内的排版。 */
export interface SubtitleAppearance {
  /** 为所有字幕使用播放器统一样式，默认开启。 */
  unifiedStyle?: boolean
  size: number
  position: number
  /** 旧版互斥样式，用于兼容已保存的设置。 */
  style: 'background' | 'outline'
  backgroundEnabled?: boolean
  outlineEnabled?: boolean
  outlineStyle?: 'classic' | 'soft' | 'comic' | 'raised'
  /** 底色透明度：0 为不透明，100 为完全透明。 */
  backgroundTransparency?: number
  textColor?: string
  backgroundColor?: string
}

/**
 * 播放器属性
 */
export interface XPlayerProps {
  /** 优先播放核心；下次加载视频时生效。 */
  preferredCore?: PreferredPlayerCore
  /** 视频源 */
  sources: Ref<VideoSource[]>
  sourceError?: Error
  onSourceRetry?: () => void
  sourceErrorAction?: {
    label: string
    onClick: () => void
  }
  /** 显示播放列表 */
  showPlaylist: boolean
  controlsDisabled?: boolean
  /** 音量 */
  volume: number
  /** 静音 */
  muted: boolean
  /** 播放速率 (0.1-15) */
  playbackRate: number
  /** 字幕 */
  subtitles: Ref<Subtitle[] | null>
  /** 字幕准备就绪 */
  subtitlesReady: Ref<boolean>
  /** 字幕加载中 */
  subtitlesLoading: Ref<boolean>
  /** 暂时无法获取字幕的来源 */
  subtitlesFailedSources?: Ref<string[]>
  /** 重新查找字幕 */
  onSubtitleRetry?: () => Promise<unknown>
  /** 选择一份网盘字幕；取消返回 null */
  onSubtitlePick?: () => Promise<Subtitle | null>
  /** 在线搜索的初始关键词 */
  subtitleSearchKeyword?: string
  /** 当前视频的搜索会话标识；同一视频重新获取播放源时保持不变。 */
  subtitleSearchKey?: string
  /** 搜索在线字幕；取消时终止网络请求 */
  onSubtitleSearch?: (keyword: string, signal: AbortSignal) => Promise<SubtitleSearchResult>
  /** 字幕显示偏好 */
  subtitleAppearance?: SubtitleAppearance
  /** 上次播放时间 */
  lastTime?: number
  /** 全片后台预加载 */
  autoLoadThumbnails: boolean
  /** 自动播放 */
  autoPlay: boolean
  /** 默认画质 */
  quality?: number
  /** 禁用HDR */
  disabledHDR: boolean
  /** 缩略图最大采样间隔 */
  thumbnailsSamplingInterval: number
  /** 快捷键偏好 */
  shortcutsPreference: ShortcutsPreference
  /** 长按倍速 */
  longPressPlaybackRate: number
  /** 快进 / 后退 */
  seekSeconds: number
  /** 高速快进 / 后退 */
  highSpeedSeekSeconds: number
  /** 百分比快进 / 后退 */
  percentageSeek: number
  /** 是否有上一集 */
  hasPrevious?: boolean
  /** 是否有下一集 */
  hasNext?: boolean
  /** 外部快捷键配置 */
  shortcutsExt?: ShortcutsExt
  /** 应用注入的播放器右键菜单分组。 */
  contextMenuGroups?: (ctx: PlayerContext) => readonly ActionMenuGroup[]
  /** hls 配置 */
  hlsConfig?: Partial<HlsConfig>
  /** avPlayer 配置 */
  avPlayerConfig?: Partial<AVPlayerOptions>
  /** 播放列表数量 */
  playlistCount?: number
  /** 播放列表当前索引 (0-based) */
  playlistIndex?: number
  /** 缩略图请求 */
  onThumbnailRequest?: ThumbnailRequest
  onThumbnailPreview?: (preview: ThumbnailPreview) => void
  thumbnailDebug?: ThumbnailDebugSnapshot
  thumbnailWarning?: Omit<PlayerWarning, 'kind'>
  /** 字幕改变 */
  onSubtitleChange?: (subtitle: Subtitle | null) => void
  /** 播放器可播放 */
  onCanplay?: (ctx: PlayerContext) => void
  /** 更新当前时间 */
  onTimeupdate?: (ctx: PlayerContext) => void
  /** 跳转中 */
  onSeeking?: (ctx: PlayerContext) => void
  /** 跳转结束 */
  onSeeked?: (ctx: PlayerContext) => void
  /** 播放结束 */
  onEnded?: (ctx: PlayerContext) => void
  /** 播放器错误 */
  onError?: (e: [ctx: PlayerContext, error: unknown]) => void
}

export interface XPlayerEmit {
  /** 字幕显示偏好 */
  'update:subtitleAppearance': [SubtitleAppearance]
  /** 播放列表 */
  'update:showPlaylist': [boolean]
  /** 音量 */
  'update:volume': [number]
  /** 静音 */
  'update:muted': [boolean]
  /** 播放速率 */
  'update:playbackRate': [number]
  /** 全片后台预加载 */
  'update:autoLoadThumbnails': [boolean]
  /** 自动播放 */
  'update:autoPlay': [boolean]
  /** 默认画质 */
  'update:quality': [number]
  /** 禁用HDR */
  'update:disabledHDR': [boolean]
  /** 缩略图最大采样间隔 */
  'update:thumbnailsSamplingInterval': [number]
  /** 快捷键偏好 */
  'update:shortcutsPreference': [ShortcutsPreference]
  /** 长按倍速 */
  'update:longPressPlaybackRate': [number]
  /** 快进 / 后退 */
  'update:seekSeconds': [number]
  /** 高速快进 / 后退 */
  'update:highSpeedSeekSeconds': [number]
  /** 百分比快进 / 后退 */
  'update:percentageSeek': [number]
  /** 播放上一集 */
  'playPrevious': [PlayerContext]
  /** 播放下一集 */
  'playNext': [PlayerContext]
  /** 请求应用打开播放器偏好。 */
  'openPreferences': ['play' | 'shortcuts']
}
