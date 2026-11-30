import type { Logger } from '@115master/shared'
import type { PlayerCoreType } from './coreType.js'
import type { EventMitt } from './eventMitt.js'
import type { MediaEvents } from './events.js'
import type { usePlayerCoreState } from './usePlayerCoreState.js'

export interface DriverEnvironment {
  logger: Logger
  events: EventMitt<MediaEvents>
  expectVideoTrack?: boolean
  isDiagnosticsVisible?: () => boolean
}

/**
 * 播放器核心方法
 */
export interface PlayerCoreMethods {
  /** 初始化 */
  init: (container: HTMLElement) => Promise<void>
  /** 加载 */
  load: (
  // 视频源
    url: string,
  // 上次播放时间
    lastTime?: number,
  // 本次加载是否播放；省略时使用自动播放偏好，不修改偏好本身
    autoPlay?: boolean,
  ) => Promise<void>
  /** 播放 */
  play: () => Promise<void>
  /** 暂停 */
  pause: () => Promise<void>
  /** 切换播放 */
  togglePlay: () => Promise<void>
  /** 播放器速率 (0.1-15) */
  setPlaybackRate: (rate: number) => void
  /** 播放器音量 (0-100) */
  setVolume: (volume: number) => void
  /** 设置静音 */
  setMute: (muted: boolean) => void
  /** 切换静音 */
  toggleMute: () => void
  /**
   * 恢复音频或播放
   * @description 由于音频被浏览器限制而挂起时，可以在触发点击事件时恢复音频或播放
   * 1. 如果是 Native 和 Hls 播放器，则恢复播放
   * 2. 如果是 AvPlayer 播放器，则恢复音频
   */
  resumeSuspended: () => Promise<void>
  /** 设置自动播放 */
  setAutoPlay: (autoPlay: boolean) => void
  /** 跳转 (秒) */
  seek: (time: number) => Promise<void>
  /** 获取渲染元素 */
  getRenderElement: () => HTMLVideoElement | HTMLCanvasElement | null
  /** 播放页接管后恢复常规播放设置。 */
  promotePlayback?: (autoPlay: boolean) => void
  /** 销毁 */
  destroy: () => Promise<void>
}

export type PlayerCoreAdapter = PlayerCoreMethods & ReturnType<typeof usePlayerCoreState> & { readonly type: PlayerCoreType }

export const VIDEO_CATCH_ERROES = {
  VIDEO_TRACK_LOSS: new Error('Video track loss error'),
  VIDEO_FRAMED_DROPPED: new Error('Video framed dropped error'),
}
