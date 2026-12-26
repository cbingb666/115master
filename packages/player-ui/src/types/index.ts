import type { PlayerDriver, PlayerDriverEnvironment } from '@115master/player-drivers'
import type { CaptureAdapter, GifQualityPreset, ShortcutsExt, Subtitle, SubtitleAppearance, SubtitleSearchResult, ThumbnailDebugSnapshot, ThumbnailPreview, ThumbnailRequest } from '@115master/player-features'
import type { DriverEnvironment, PlaybackEvent, PreferredPlayerCore, PreparedPlayback, VideoSource } from '@115master/player-session'
import type { ActionKeyBindings, ShortcutsPreference } from '@115master/shared/shortcuts'
import type { ActionMenuGroup } from '@115master/ui'
import type { Ref } from 'vue'
import type { PlayerWarning } from '../components/Controls/SourceWarning'

export type { CaptureAdapter, CapturePreferences, GifQualityPreset, Subtitle, SubtitleAppearance, SubtitleSearchResult, ThumbnailDebugSnapshot, ThumbnailFrame, ThumbnailPreview, ThumbnailRequest, ThumbnailSampleState } from '@115master/player-features'
export type { VideoSource } from '@115master/player-session'

export type DriverOptions = Omit<PlayerDriverEnvironment, keyof DriverEnvironment>

export interface ProgressCuePresentation {
  controlsVisible: boolean
  compactProgress: boolean
}

/**
 * 播放器属性
 */
export interface XPlayerProps {
  /** 优先播放核心；下次加载视频时生效。 */
  preferredCore?: PreferredPlayerCore
  mediaId: string
  hostWindow?: Window
  themeElement?: () => Element | null | undefined
  decodeSubtitleText?: (blob: Blob) => Promise<string>
  subtitlePreviewBindings?: ActionKeyBindings
  subtitleSourceLabel?: (source?: string) => string | undefined
  progressBarLayout?: 'compact' | 'separate'
  driverOptions?: DriverOptions
  preparedPlayback?: PreparedPlayback<PlayerDriver>
  /** 视频源 */
  sources: Ref<VideoSource[]>
  /** 首选片源已经可用时，继续加载同一视频的其他片源。 */
  fallbackSources?: Promise<VideoSource[]>
  sourceError?: Error
  onSourceRetry?: () => void
  sourceErrorAction?: {
    label: string
    description?: string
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
  /** 选择一份外部字幕；取消返回 null */
  onSubtitlePick?: () => Promise<Subtitle | null>
  subtitlePickLabel?: string
  subtitlePickAriaLabel?: string
  /** 在线搜索的初始关键词 */
  subtitleSearchKeyword?: string
  /** 搜索在线字幕；取消时终止网络请求 */
  onSubtitleSearch?: (keyword: string, signal: AbortSignal) => Promise<SubtitleSearchResult>
  /** 字幕显示偏好 */
  subtitleAppearance?: SubtitleAppearance
  /** 本次打开时指定的起播时间 */
  startTime?: number
  /** 可手动恢复的上次播放时间 */
  lastTime?: number
  /** 全片后台预加载 */
  autoLoadThumbnails: boolean
  /** 自动播放 */
  autoPlay: boolean
  autoSwitchOnBuffering?: boolean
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
  contextMenuGroups?: () => readonly ActionMenuGroup[]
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
  onCanplay?: (event: PlaybackEvent) => void
  onPaused?: (event: PlaybackEvent) => void
  /** 更新当前时间 */
  onTimeupdate?: (event: PlaybackEvent) => void
  /** 跳转中 */
  onSeeking?: (event: PlaybackEvent) => void
  /** 跳转结束 */
  onSeeked?: (event: PlaybackEvent) => void
  /** 播放结束 */
  onEnded?: (event: PlaybackEvent) => void
  /** 恢复上次播放位置 */
  onRestored?: (event: { mediaId: string, seconds: number }) => void
  /** 播放器错误 */
  onError?: (event: Extract<PlaybackEvent, { kind: 'error' }>) => void
  /** 当前视频标题（用于截图与片段导出命名） */
  videoTitle?: string
  /** 截图后自动保存到本地 */
  captureAutoSave?: boolean
  /** 截图与 GIF 合成当前字幕 */
  captureIncludeSubtitle?: boolean
  /** GIF 画质预设 */
  captureGifPreset?: GifQualityPreset
  /** 宿主提供的媒体切片与离屏帧提取适配器 */
  captureAdapter?: CaptureAdapter
}

export interface XPlayerEmit {
  /** 字幕显示偏好 */
  'update:subtitleAppearance': [SubtitleAppearance]
  /** 截图是否包含字幕 */
  'update:captureIncludeSubtitle': [boolean]
  /** GIF 画质预设 */
  'update:captureGifPreset': [GifQualityPreset]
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
  'playPrevious': []
  /** 播放下一集 */
  'playNext': []
  /** 请求应用打开播放器偏好。 */
  'openPreferences': ['play' | 'shortcuts']
}
