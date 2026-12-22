import type { PlayerCoreMethods } from '@115master/player-session'
import type Hls from 'hls.js'
import type { ErrorData, HlsConfig } from 'hls.js'
import type { PlayerDriverEnvironment } from './environment.js'
import { EVENTS, PlayerCoreType, VIDEO_CATCH_ERROES } from '@115master/player-session'
import { shallowRef } from 'vue'
import { useNativePlayerCore } from './useNativePlayerCore.js'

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
export function useHlsPlayerCore(
  environment: PlayerDriverEnvironment,
  preview = false,
) {
  const hlsRef = shallowRef<Hls | null>(null)
  let hlsCtor: typeof Hls | null = null
  const playbackConfig = { ...DEFAULT_CONFIG, ...environment.hlsConfig }

  /** 继承原生驱动 */
  let failed = false
  let destroyed = false
  const audioWarning = shallowRef<{ message: string, cause: unknown }>()
  const videoNative = useNativePlayerCore(environment, reportError)
  function reportError(error: unknown) {
    if (failed || destroyed)
      return
    if (error !== VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED) {
      failed = true
      videoNative.loadError.value = error
      videoNative.isLoading.value = false
      videoNative.cancelPendingLoad(error)
    }
    environment.events.emit(EVENTS.ERROR, error)
  }
  const onHlsError = (_event: string, data: ErrorData) => {
    if (destroyed || failed)
      return
    if (data.fatal) {
      reportError(data.error ?? new Error(data.details))
    }
    else if (
      hlsCtor
      && !data.levelRetry
      && [hlsCtor.ErrorDetails.AUDIO_TRACK_LOAD_ERROR, hlsCtor.ErrorDetails.AUDIO_TRACK_LOAD_TIMEOUT].includes(data.details)
    ) {
      audioWarning.value = { message: '音轨加载失败', cause: data.error ?? new Error(data.details) }
    }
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
    init: async (container) => {
      if (destroyed)
        throw new DOMException('HLS core destroyed', 'AbortError')
      await videoNative.init(container)
      if (destroyed)
        throw new DOMException('HLS initialization canceled', 'AbortError')
      const { default: HlsCtor } = await import('hls.js')
      if (destroyed)
        throw new DOMException('HLS initialization canceled', 'AbortError')
      hlsCtor = HlsCtor
      hlsRef.value = new HlsCtor(preview
        ? {
            ...playbackConfig,
            maxBufferLength: 4,
            maxMaxBufferLength: 8,
            maxBufferSize: 2 * 1024 * 1024,
            backBufferLength: 0,
            lowLatencyMode: false,
          }
        : playbackConfig)
      hlsRef.value.on(HlsCtor.Events.ERROR, onHlsError)
      hlsRef.value.on(HlsCtor.Events.AUDIO_TRACK_LOADED, clearAudioWarning)
    },
    load: (url: string, lastTime?: number, autoPlay = videoNative.autoPlay.value) => {
      failed = false
      clearAudioWarning()
      const videoElement = videoNative.renderElementRef.value
      const hls = getHlsRef()
      if (!videoElement)
        throw new Error('HLS video is not initialized')
      const loading = videoNative.loadWithPromise(videoElement, methods.play, lastTime, autoPlay)
      videoElement.autoplay = false
      hls.loadSource(url)
      hls.attachMedia(videoElement)
      videoElement.muted = videoNative.muted.value
      videoElement.playbackRate = videoNative.playbackRate.value
      videoElement.volume = videoNative.volume.value / 100
      return loading
    },
    promotePlayback: preview
      ? () => Object.assign(getHlsRef().config, {
          ...(hlsCtor?.DefaultConfig ? { maxBufferSize: hlsCtor.DefaultConfig.maxBufferSize } : {}),
          ...playbackConfig,
        })
      : undefined,
    destroy: async () => {
      destroyed = true
      clearAudioWarning()
      videoNative.cancelPendingLoad()
      videoNative.offListeners()
      videoNative.stopMonitoring()
      const hls = hlsRef.value
      const HlsCtor = hlsCtor
      hlsRef.value = null
      try {
        if (hls && HlsCtor) {
          hls.off(HlsCtor.Events.ERROR, onHlsError)
          hls.off(HlsCtor.Events.AUDIO_TRACK_LOADED, clearAudioWarning)
        }
        hls?.destroy()
      }
      finally {
        await videoNative.destroy()
      }
    },
  }

  return {
    ...videoNative,
    ...methods,
    audioWarning,
    type: PlayerCoreType.Hls as const,
  }
}
