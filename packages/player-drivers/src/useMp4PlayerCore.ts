import type { PlayerCoreMethods } from '@115master/player-session'
import type { PlayerDriverEnvironment } from './environment.js'
import { EVENTS, PlayerCoreType, VIDEO_CATCH_ERROES } from '@115master/player-session'
import MP4Plugin from 'xgplayer-mp4'
import { toNativeSeekTime } from './nativeSeekTime.js'
import { useMp4PlaybackDetails } from './useMp4PlaybackDetails.js'
import { useNativePlayerCore } from './useNativePlayerCore.js'

/** 使用现有 video 和媒体控制，只由 xgplayer-mp4 负责分段加载与 MSE。 */
export function useMp4PlayerCore(environment: PlayerDriverEnvironment, reducedBuffer = false, preview = false) {
  const native = useNativePlayerCore(environment, fail)
  let mp4: InstanceType<typeof MP4Plugin.MP4> | undefined
  let destroyed = false
  let destroyPromise: Promise<void> | undefined
  let revision = 0
  let failed = false
  const pending = new Set<(error: unknown) => void>()
  const playbackDetails = useMp4PlaybackDetails({
    visible: () => environment.isDiagnosticsVisible?.() ?? false,
    loaded: () => native.loaded.value,
    loader: () => mp4?._loader,
  })

  function getVideo() {
    const video = native.renderElementRef.value
    if (!video)
      throw new Error('MP4 video is not initialized')
    return video
  }

  function cancelPending(error: unknown) {
    for (const cancel of [...pending]) cancel(error)
  }

  function fail(error: unknown) {
    if (destroyed || failed || (error instanceof DOMException && ['AbortError', 'NotAllowedError'].includes(error.name)))
      return
    if (error !== VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED) {
      failed = true
      native.loadError.value = error
      native.isLoading.value = false
      cancelPending(error)
    }
    environment.events.emit(EVENTS.ERROR, error)
  }

  /** 注册在 load / seek 前，销毁时同步移除监听并结束等待。 */
  function waitFor(event: 'loadedmetadata' | 'seeked') {
    return new Promise<void>((resolve, reject) => {
      function cleanup() {
        native.off(event, complete)
        native.off('error', onError)
        pending.delete(cancel)
      }
      function complete() {
        cleanup()
        resolve()
      }
      function cancel(error: unknown) {
        cleanup()
        reject(error)
      }
      function onError() {
        cancel(getVideo().error ?? new Error('MP4 media error'))
      }
      pending.add(cancel)
      native.on(event, complete)
      native.on('error', onError)
    })
  }

  const methods: PlayerCoreMethods = {
    ...native,
    init: async (container) => {
      if (destroyed)
        throw new Error('MP4 core has been destroyed')
      if (!MP4Plugin.MP4.isSupported())
        throw new Error('MP4 MediaSource is not supported')
      await native.init(container)
      if (destroyed)
        throw new DOMException('MP4 initialization canceled', 'AbortError')
      mp4 = new MP4Plugin.MP4({
        media: getVideo(),
        maxBufferLength: reducedBuffer || preview ? 6 : 15,
        bufferBehind: reducedBuffer || preview ? 3 : 5,
        preferMMS: true,
        enableWorker: false,
        reqOptions: { credentials: environment.requestCredentials ?? 'same-origin' },
      })
      mp4.on('error', fail)
      playbackDetails.attach(getVideo())
    },
    load: async (url, lastTime = 0, autoPlay = native.autoPlay.value) => {
      if (destroyed || !mp4)
        throw new Error('MP4 core is not initialized')
      /** 上游网络错误处理要求绝对 URL；解析应先于创建需要取消的媒体等待。 */
      const sourceUrl = new URL(url, document.baseURI).href
      cancelPending(new DOMException('MP4 source changed', 'AbortError'))
      const request = ++revision
      failed = false
      native.loadError.value = undefined
      native.startLoading(autoPlay)
      native.loaded.value = false
      playbackDetails.reset()
      const video = getVideo()
      // 由本次加载控制播放时机，不让 autoplay 提前播放或改变用户偏好。
      video.autoplay = false
      native.setVolume(native.volume.value)
      native.setMute(native.muted.value)
      void native.pause()
      const metadata = waitFor('loadedmetadata')
      let cancelLoad!: (error: unknown) => void
      const cancelled = new Promise<never>((_, reject) => {
        cancelLoad = reject
        pending.add(cancelLoad)
      })
      try {
        const [restoredTime] = await Promise.race([
          Promise.all([mp4.load(sourceUrl, lastTime), metadata]),
          cancelled,
        ])
        if (destroyed || request !== revision)
          throw new DOMException('MP4 source changed', 'AbortError')
        native.duration.value = video.duration
        native.videoWidth.value = video.videoWidth
        native.videoHeight.value = video.videoHeight
        const target = toNativeSeekTime(restoredTime, video.duration)
        if (video.currentTime !== target)
          video.currentTime = target
        native.currentTime.value = video.currentTime
        native.setPlaybackRate(native.playbackRate.value)
        native.loaded.value = true
        if (autoPlay) {
          const playing = native.play().catch((error: unknown) => {
            // 用户在 play() 完成前暂停，浏览器会拒绝播放请求；无需换核。
            if (!(error instanceof DOMException && ['AbortError', 'NotAllowedError'].includes(error.name)))
              throw error
          })
          await Promise.race([playing, cancelled])
        }
      }
      catch (error) {
        if (!destroyed && request === revision)
          fail(error)
        throw error
      }
      finally {
        pending.delete(cancelLoad)
      }
    },
    seek: async (time) => {
      if (destroyed)
        return
      const video = getVideo()
      const target = toNativeSeekTime(time, video.duration)
      if (video.currentTime === target && !video.seeking)
        return
      const seeking = waitFor('seeked')
      video.currentTime = target
      native.currentTime.value = video.currentTime
      try {
        await seeking
      }
      catch (error) {
        // 快捷键和进度条不等待 seek；销毁正常结束，播放错误统一走错误事件。
        if (!destroyed)
          fail(error)
      }
    },
    promotePlayback: preview && !reducedBuffer
      ? () => {
          if (mp4) {
            mp4._config.maxBufferLength = 15
            mp4._config.bufferBehind = 5
          }
        }
      : undefined,
    destroy: () => {
      if (destroyPromise)
        return destroyPromise
      destroyed = true
      playbackDetails.dispose()
      revision++
      cancelPending(new DOMException('MP4 core destroyed', 'AbortError'))
      mp4?.off('error', fail)
      native.offListeners()
      native.stopMonitoring()
      // MSE 异步解绑可能清空 src，必须先完成解绑再销毁 video 或创建后继核心。
      destroyPromise = (async () => {
        try {
          await mp4?.destroy()
        }
        finally {
          mp4 = undefined
          await native.destroy()
        }
      })()
      return destroyPromise
    },
  }

  return { ...native, ...methods, playbackDetails: playbackDetails.details, type: PlayerCoreType.Mp4 as const }
}
