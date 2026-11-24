import type { ErrorData, HlsConfig } from 'hls.js'
import type { PlayerCoreMethods } from './types'
import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import Hls from 'hls.js'
import { shallowRef } from 'vue'
import { EVENTS } from '@/components/XPlayer/events'
import { PlayerCoreType } from './types'
import { VIDEO_CATCH_ERROES } from './useCatchVideo'
import { useNativePlayerCore } from './useNativePlayerCore'

/**
 * 默认配置
 */
const DEFAULT_CONFIG: Partial<HlsConfig> = {
  // 自动开始加载
  autoStartLoad: true,
  // 保留有限的前后缓冲，并让 hls.js 在配额不足时缩短预加载窗口。
  maxBufferLength: 15,
  maxMaxBufferLength: 60,
  backBufferLength: 15,
  // 低延迟模式
  lowLatencyMode: true,
  // 开始位置
  startPosition: -1,
  // 调试
  debug: false,
}

/**
 * HLS 播放器核心
 */
export function useHlsPlayerCore(ctx: PlayerContext) {
  const hlsRef = shallowRef<Hls | null>(null)

  /** 继承原生驱动 */
  let failed = false
  let destroyed = false
  const audioWarning = shallowRef<{ message: string, cause: unknown }>()
  const videoNative = useNativePlayerCore(ctx, reportError)
  function reportError(error: unknown) {
    if (failed || destroyed)
      return
    if (error !== VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED) {
      failed = true
      videoNative.loadError.value = error
      videoNative.isLoading.value = false
      videoNative.cancelPendingLoad(error)
    }
    ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
  }
  const onHlsError = (_event: string, data: ErrorData) => {
    if (destroyed || failed)
      return
    if (data.fatal)
      reportError(data.error ?? new Error(data.details))
    else if (!data.levelRetry && [Hls.ErrorDetails.AUDIO_TRACK_LOAD_ERROR, Hls.ErrorDetails.AUDIO_TRACK_LOAD_TIMEOUT].includes(data.details))
      audioWarning.value = { message: '音轨加载失败', cause: data.error ?? new Error(data.details) }
  }
  const clearAudioWarning = () => {
    audioWarning.value = undefined
  }

  /** 获取 hls */
  const getHlsRef = () => {
    if (!hlsRef.value) {
      throw new Error('Hls is not initialized')
    }
    return hlsRef.value
  }

  /** 方法 */
  const methods: PlayerCoreMethods = {
    ...videoNative,
    init: async (
      container: HTMLDivElement,
      config: Partial<HlsConfig> = {},
    ) => {
      destroyed = false
      await videoNative.init(container)
      hlsRef.value = new Hls({
        ...DEFAULT_CONFIG,
        ...ctx.rootProps.hlsConfig,
        ...config,
      })
      hlsRef.value.on(Hls.Events.ERROR, onHlsError)
      hlsRef.value.on(Hls.Events.AUDIO_TRACK_LOADED, clearAudioWarning)
    },
    load: (url: string, lastTime?: number, autoPlay = videoNative.autoPlay.value) => {
      failed = false
      clearAudioWarning()
      const videoElement = videoNative.getRenderElement() as HTMLVideoElement
      const hls = getHlsRef()
      const loading = videoNative.loadWithPromise(videoElement, methods.play, lastTime, autoPlay)
      videoElement.autoplay = false
      hls.loadSource(url)
      hls.attachMedia(videoElement)
      videoElement.muted = videoNative.muted.value
      videoElement.playbackRate = videoNative.playbackRate.value
      videoElement.volume = videoNative.volume.value / 100
      return loading
    },
    destroy: () => {
      destroyed = true
      clearAudioWarning()
      videoNative.cancelPendingLoad()
      videoNative.offListeners()
      videoNative.stopMonitoring()
      if (hlsRef.value) {
        hlsRef.value.off(Hls.Events.ERROR, onHlsError)
        hlsRef.value.off(Hls.Events.AUDIO_TRACK_LOADED, clearAudioWarning)
        hlsRef.value.destroy()
        hlsRef.value = null
      }
      return videoNative.destroy()
    },
  }

  return {
    ...videoNative,
    ...methods,
    audioWarning,
    type: PlayerCoreType.Hls as const,
  }
}
