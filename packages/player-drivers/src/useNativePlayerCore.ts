import type { PlayerCoreMethods } from '@115master/player-session'
import type { PlayerDriverEnvironment } from './environment.js'
import { EVENTS, PlayerCoreType, usePlayerCoreState, VIDEO_CATCH_ERROES } from '@115master/player-session'
import { shallowRef } from 'vue'
import { toNativeSeekTime } from './nativeSeekTime.js'
import { useCatchVideoFramedDropped, useCatchVideoTrackLoss } from './useCatchVideo.js'

/**
 * 原生播放器核心
 */
export function useNativePlayerCore(
  environment: PlayerDriverEnvironment,
  onError?: (error: unknown) => void,
) {
  /** 视频元素 */
  const renderElementRef = shallowRef<HTMLVideoElement>()

  /** 状态 */
  const state = usePlayerCoreState()

  /** 事件 mitt */
  const eventMitt = environment.events

  let revision = 0
  let pendingLoad: { reject: (error: unknown) => void, cleanup: () => void } | undefined
  let checkPausedVideoTrack = false
  const pendingSeeks = new Set<() => void>()

  function finishPendingSeeks() {
    for (const resolve of pendingSeeks)
      resolve()
    pendingSeeks.clear()
  }

  function startLoading(autoPlay: boolean) {
    state.manualStart.value = autoPlay ? 'none' : 'pending'
    state.isLoading.value = true
    state.canplay.value = false
  }

  function cancelPendingLoad(error: unknown = new DOMException('Loading canceled', 'AbortError')) {
    const pending = pendingLoad
    pendingLoad = undefined
    if (pending)
      state.isLoading.value = false
    pending?.cleanup()
    pending?.reject(error)
  }

  function reportError(error: unknown) {
    if (onError)
      onError(error)
    else
      eventMitt.emit(EVENTS.ERROR, error)
  }

  /** 捕获视频轨道丢失异常 */
  const stopTrackLoss = useCatchVideoTrackLoss(renderElementRef, (error) => {
    reportError(error)
  })

  /** 捕获视频丢帧异常 */
  const stopFramedDropped = useCatchVideoFramedDropped(renderElementRef, reportError, environment.logger)

  /** 获取视频元素 */
  const getVideoElementRef = () => {
    if (!renderElementRef.value) {
      throw new Error('videoElementRef is not found')
    }
    return renderElementRef.value
  }

  let listeners: {
    event: keyof HTMLMediaElementEventMap
    handler: (event: Event) => void
    options?: AddEventListenerOptions
  }[] = []

  function on(
    event: keyof HTMLMediaElementEventMap,
    handler: (event: Event) => void,
    options?: AddEventListenerOptions,
  ) {
    if (renderElementRef.value) {
      renderElementRef.value.addEventListener(event, handler, options)
      listeners.push({ event, handler, options })
    }
  }

  function off(
    event: keyof HTMLMediaElementEventMap,
    handler: (event: Event) => void,
    options?: AddEventListenerOptions,
  ) {
    if (renderElementRef.value) {
      renderElementRef.value.removeEventListener(event, handler, options)
      listeners = listeners.filter(listener =>
        listener.event !== event
        || listener.handler !== handler
        || listener.options !== options,
      )
    }
  }

  function offListeners() {
    for (const listener of listeners) {
      off(listener.event as keyof HTMLMediaElementEventMap, listener.handler, listener.options)
    }
  }

  function markCanPlay() {
    const video = renderElementRef.value
    if (checkPausedVideoTrack && video?.paused) {
      if (pendingLoad || video.seeking || video.readyState < video.HAVE_CURRENT_DATA)
        return
      checkPausedVideoTrack = false
      if (video.videoWidth === 0 && video.videoHeight === 0) {
        reportError(VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS)
        return
      }
    }
    state.isLoading.value = false
    state.canplay.value = true
    eventMitt.emit(EVENTS.CANPLAY, undefined)
  }

  function markMetadataReady() {
    if (state.manualStart.value === 'pending')
      state.manualStart.value = 'ready'
  }

  function syncCurrentTime() {
    const currentTime = renderElementRef.value?.currentTime
    if (currentTime !== undefined && Number.isFinite(currentTime))
      state.currentTime.value = currentTime
  }

  const eventHanldes: Record<string, (event: Event) => void> = {
    play: () => {
      state.manualStart.value = 'none'
      state.paused.value = false
      eventMitt.emit(EVENTS.PLAY, undefined)
    },
    pause: () => {
      state.paused.value = true
      syncCurrentTime()
      eventMitt.emit(EVENTS.PAUSED, undefined)
    },
    playing: () => {
      state.paused.value = false
      if (state.canplay.value)
        state.isLoading.value = false
      else
        markCanPlay()
      eventMitt.emit(EVENTS.PLAYING, undefined)
    },
    ended: () => {
      state.paused.value = true
      const duration = renderElementRef.value?.duration
      if (duration !== undefined && Number.isFinite(duration) && duration > 0)
        state.currentTime.value = duration
      else
        syncCurrentTime()
      eventMitt.emit(EVENTS.ENDED, undefined)
    },
    waiting: () => {
      state.isLoading.value = true
      eventMitt.emit(EVENTS.WAITING, undefined)
    },
    loadedmetadata: markMetadataReady,
    canplay: markCanPlay,
    seeking: () => {
      state.isLoading.value = true
      syncCurrentTime()
      eventMitt.emit(EVENTS.SEEKING, undefined)
    },
    seeked: () => {
      state.isLoading.value = false
      syncCurrentTime()
      finishPendingSeeks()
      eventMitt.emit(EVENTS.SEEKED, undefined)
      if (checkPausedVideoTrack)
        markCanPlay()
    },
    timeupdate: () => {
      syncCurrentTime()
      eventMitt.emit(EVENTS.TIMEUPDATE, undefined)
    },
    error: (_event: Event) => {
      const error = getError(_event)
      if (error) {
        state.isLoading.value = false
        finishPendingSeeks()
        cancelPendingLoad(error)
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          state.loadError.value = error
          reportError(error)
        }
      }
    },
  }

  function onInitEvents() {
    for (const [event, handler] of Object.entries(eventHanldes)) {
      on(event as keyof HTMLMediaElementEventMap, handler)
    }
  }

  function loadWithPromise(
    videoElement: HTMLVideoElement,
    play: () => Promise<void>,
    lastTime?: number,
    autoPlay = state.autoPlay.value,
  ) {
    cancelPendingLoad()
    finishPendingSeeks()
    startLoading(autoPlay)
    const request = ++revision
    return new Promise<void>((resolve, reject) => {
      const metadata = () => {
        pendingLoad?.cleanup()
        pendingLoad = undefined
        state.duration.value = videoElement.duration
        state.videoWidth.value = videoElement.videoWidth
        state.videoHeight.value = videoElement.videoHeight
        if (lastTime !== undefined || state.currentTime.value > 0) {
          const time = lastTime ?? state.currentTime.value
          const target = toNativeSeekTime(time, videoElement.duration)
          if (videoElement.currentTime !== target)
            videoElement.currentTime = target
        }
        state.currentTime.value = videoElement.currentTime
        resolve()
        if (autoPlay) {
          void play().catch((error) => {
            if (request !== revision)
              return
            environment.logger.error('自动播放失败')
            if (!(error instanceof DOMException && ['AbortError', 'NotAllowedError'].includes(error.name))) {
              state.loadError.value = error
              state.isLoading.value = false
              reportError(error)
            }
          })
        }
      }
      pendingLoad = {
        reject,
        cleanup: () => off('loadedmetadata', metadata),
      }
      on('loadedmetadata', metadata)
    })
  }

  function getError(_event: Event): Error | MediaError | unknown {
    const error
      = (_event.target as HTMLVideoElement)?.error
        ?? new Error('Video element unknown error')
    if ('code' in error && error.code === 1)
      return new DOMException('Loading canceled', 'AbortError')
    return error
  }

  const methods: PlayerCoreMethods = {
    init: async (container) => {
      /** Chromium 将画中画窗口创建的视频移回主窗口后，play() 的 Promise 可能一直等待。 */
      const videoElement = document.createElement('video')
      videoElement.playsInline = true
      container.appendChild(videoElement)
      videoElement.style.width = '100%'
      videoElement.style.height = '100%'
      videoElement.style.objectFit = 'contain'
      renderElementRef.value = videoElement
      onInitEvents()
      return Promise.resolve()
    },
    load: async (url, lastTime, autoPlay = state.autoPlay.value) => {
      const videoElement = getVideoElementRef()

      // 初始化音量
      methods.setVolume(state.volume.value)
      // 初始化静音
      methods.setMute(state.muted.value)
      // 初始化自动播放
      videoElement.autoplay = autoPlay
      checkPausedVideoTrack = environment.expectVideoTrack === true && !autoPlay
      const loading = loadWithPromise(videoElement, methods.play, lastTime, autoPlay)
      // 初始化视频源
      videoElement.src = url
      // 初始化倍速（必须在src赋值后设置）
      methods.setPlaybackRate(state.playbackRate.value)
      return loading
    },
    getRenderElement: () => {
      return renderElementRef.value ?? null
    },
    play: () => {
      const request = revision
      const assertCurrent = () => {
        if (request !== revision)
          throw new DOMException('Playback canceled', 'AbortError')
      }
      const videoElement = getVideoElementRef()
      return videoElement
        .play()
        .then(() => {
          assertCurrent()
          state.paused.value = false
        })
        .catch((error) => {
          assertCurrent()
          /**
           * 浏览器在未设置静音且未交互时，会抛出 NotAllowedError，不允许直接播放
           * 那么我们设置 video 为静音，并且标记音频被挂起，然后重新播放
           * @more NotAllowedError: play() failed because the user didn't interact with the document first. https://goo.gl/xX8pDD
           */
          if (error instanceof DOMException && error.name === 'NotAllowedError' && !videoElement.muted) {
            state.isSuspended.value = true
            const videoElement = getVideoElementRef()
            videoElement.muted = true
            return methods.play()
          }
          if (error instanceof DOMException && error.name === 'NotAllowedError')
            state.manualStart.value = 'ready'
          environment.logger.error('播放失败')
          throw error
        })
    },
    pause: () => {
      const videoElement = getVideoElementRef()
      state.paused.value = true
      videoElement.pause()
      return Promise.resolve()
    },
    togglePlay: () => {
      if (state.paused.value) {
        return methods.play()
      }
      return methods.pause()
    },
    setPlaybackRate: (rate) => {
      const videoElement = getVideoElementRef()
      state.playbackRate.value = rate
      videoElement.playbackRate = rate
    },
    setVolume: (volume) => {
      const videoElement = getVideoElementRef()
      state.volume.value = volume
      videoElement.volume = volume / 100
    },
    setMute: (muted) => {
      const videoElement = getVideoElementRef()
      state.muted.value = muted
      videoElement.muted = muted
    },
    toggleMute: () => {
      methods.setMute(!state.muted.value)
      if (state.isSuspended.value) {
        state.isSuspended.value = false
      }
    },
    resumeSuspended: async () => {
      const videoElement = getVideoElementRef()
      videoElement.muted = false
      state.isSuspended.value = false
    },
    setAutoPlay: (autoPlay) => {
      const videoElement = getVideoElementRef()
      state.autoPlay.value = autoPlay
      videoElement.autoplay = autoPlay
    },
    seek: async (time) => {
      const videoElement = getVideoElementRef()
      const request = revision
      const target = toNativeSeekTime(time, videoElement.duration)
      if (target !== videoElement.currentTime)
        videoElement.currentTime = target
      state.currentTime.value = videoElement.currentTime
      if (request !== revision || !videoElement.seeking)
        return
      return new Promise<void>((resolve) => {
        pendingSeeks.add(resolve)
      })
    },
    destroy: () => {
      revision++
      cancelPendingLoad()
      finishPendingSeeks()
      stopTrackLoss()
      stopFramedDropped()
      const videoElement = renderElementRef.value
      if (!videoElement)
        return Promise.resolve()

      offListeners()

      // 停止播放并清理
      videoElement.pause()
      videoElement.currentTime = 0
      videoElement.src = ''
      videoElement.load() // 清空缓冲区
      videoElement.remove()

      // 重置状态
      state.reset()
      renderElementRef.value = undefined

      return Promise.resolve()
    },
  }

  return {
    ...state,
    ...methods,
    on,
    off,
    offListeners,
    stopMonitoring: () => {
      stopTrackLoss()
      stopFramedDropped()
    },
    loadWithPromise,
    startLoading,
    cancelPendingLoad,
    renderElementRef,
    type: PlayerCoreType.Native as const,
  }
}
