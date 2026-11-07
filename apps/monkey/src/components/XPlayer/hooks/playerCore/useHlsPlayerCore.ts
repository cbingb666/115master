import type { HlsConfig } from 'hls.js'
import type { PlayerCoreMethods } from './types'
import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import Hls from 'hls.js'
import { shallowRef } from 'vue'
import { EVENTS } from '@/components/XPlayer/events'
import { PlayerCoreType } from './types'
import { useNativePlayerCore } from './useNativePlayerCore'

/**
 * 默认配置
 */
const DEFAULT_CONFIG: Partial<HlsConfig> = {
  // 自动开始加载
  autoStartLoad: true,
  // 最大缓冲区长度
  maxBufferLength: 1200,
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
  const videoNative = useNativePlayerCore(ctx, reportError)
  function reportError(error: unknown) {
    if (failed || destroyed)
      return
    failed = true
    videoNative.loadError.value = error
    videoNative.isLoading.value = false
    videoNative.cancelPendingLoad(error)
    ctx.eventMitt.emit(EVENTS.ERROR, [ctx, error])
  }
  const onHlsError = (_event: string, data: { fatal: boolean, error?: Error, details: string }) => {
    if (data.fatal)
      reportError(data.error ?? new Error(data.details))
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
    },
    load: (url: string, lastTime?: number, autoPlay = videoNative.autoPlay.value) => {
      failed = false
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
      videoNative.cancelPendingLoad()
      videoNative.offListeners()
      videoNative.stopMonitoring()
      if (hlsRef.value) {
        hlsRef.value.off(Hls.Events.ERROR, onHlsError)
        hlsRef.value.destroy()
        hlsRef.value = null
      }
      return videoNative.destroy()
    },
  }

  return {
    ...videoNative,
    ...methods,
    type: PlayerCoreType.Hls as const,
  }
}
