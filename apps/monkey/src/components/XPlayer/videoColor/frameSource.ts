import { EVENTS } from '../events'
import { PlayerCoreType } from '../hooks/playerCore/types'
import { VIDEO_COLOR_LAYER_ATTR } from './types'

export interface FrameSourceCapabilities {
  readonly colorGrading: boolean
  readonly disableHdr: boolean
  readonly portraitBeauty: boolean
  readonly seekSync: boolean
  readonly matchMacVideoOverlay: boolean
}

export interface CapturedFrame {
  readonly image: CanvasImageSource
  readonly width: number
  readonly height: number
  readonly mediaTime: number
  readonly videoFrame?: VideoFrame
  release: () => void
}

export interface FrameTick {
  readonly now: number
  readonly mediaTime: number
  readonly presentedFrames?: number
}

export interface FrameSourceHandlers {
  onFrame: (tick: FrameTick) => void
  onSeeking: () => void
  onSeeked: () => void
  onCurrentData: () => void
  onPause: () => void
  onPlay: () => void
  onResize: () => void
  onReset: () => void
}

export interface VideoFrameSource {
  readonly coreType: PlayerCoreType
  readonly element: HTMLVideoElement | HTMLCanvasElement
  readonly capabilities: FrameSourceCapabilities
  isReady: () => boolean
  isPaused: () => boolean
  isSeeking: () => boolean
  getDimensions: () => { readonly width: number, readonly height: number }
  getMediaTime: () => number
  getPlaybackRate: () => number
  readDroppedFrames: () => number | undefined
  captureCurrentFrame: () => CapturedFrame | undefined
  scheduleTrailingFrames: (count?: number) => void
  subscribe: (handlers: FrameSourceHandlers) => () => void
}

export interface CoreSourceBinding {
  readonly type: PlayerCoreType
  readonly paused: boolean
  readonly currentTime: number
  readonly playbackRate: number
  readonly videoWidth: number
  readonly videoHeight: number
  readonly canplay?: boolean
  readonly loaded?: boolean
  readonly getRenderElement: () => HTMLVideoElement | HTMLCanvasElement | null
}

export type MediaBusEventName
  = | typeof EVENTS.PLAYING
    | typeof EVENTS.PAUSED
    | typeof EVENTS.SEEKING
    | typeof EVENTS.SEEKED
    | typeof EVENTS.CANPLAY
    | typeof EVENTS.LOADED
    | typeof EVENTS.ENDED
    | typeof EVENTS.ERROR

export interface MediaEventBus {
  on: (event: MediaBusEventName, callback: () => void) => void
  off: (event: MediaBusEventName, callback: () => void) => void
}

const HAVE_CURRENT_DATA = typeof HTMLMediaElement !== 'undefined' ? HTMLMediaElement.HAVE_CURRENT_DATA : 2

export function detectMacChromium(userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean {
  return /\bMacintosh\b/.test(userAgent) && /\bChrome\//.test(userAgent)
}

function resolveCapabilities(coreType: PlayerCoreType, isMacChromium: boolean): FrameSourceCapabilities {
  switch (coreType) {
    case PlayerCoreType.Hls:
      return {
        colorGrading: true,
        disableHdr: true,
        portraitBeauty: true,
        seekSync: true,
        matchMacVideoOverlay: false,
      }
    case PlayerCoreType.Mp4:
      return {
        colorGrading: true,
        disableHdr: true,
        portraitBeauty: true,
        seekSync: true,
        matchMacVideoOverlay: isMacChromium,
      }
    case PlayerCoreType.Native:
    case PlayerCoreType.AvPlayer:
      return {
        colorGrading: true,
        disableHdr: true,
        portraitBeauty: false,
        seekSync: false,
        matchMacVideoOverlay: false,
      }
  }
}

function isVideoElement(element: HTMLVideoElement | HTMLCanvasElement): element is HTMLVideoElement {
  return typeof HTMLVideoElement !== 'undefined'
    ? element instanceof HTMLVideoElement
    : element.tagName === 'VIDEO'
}

function isCanvasElement(element: HTMLVideoElement | HTMLCanvasElement): element is HTMLCanvasElement {
  return typeof HTMLCanvasElement !== 'undefined'
    ? element instanceof HTMLCanvasElement
    : element.tagName === 'CANVAS'
}

function createVideoElementSource(
  coreType: PlayerCoreType,
  video: HTMLVideoElement,
  capabilities: FrameSourceCapabilities,
): VideoFrameSource {
  function isReady() {
    return !video.seeking
      && video.readyState >= HAVE_CURRENT_DATA
      && video.videoWidth > 0
      && video.videoHeight > 0
  }

  function isPaused() {
    return video.paused || video.ended
  }

  function captureCurrentFrame(): CapturedFrame | undefined {
    if (!isReady())
      return undefined

    const width = video.videoWidth
    const height = video.videoHeight
    if (typeof VideoFrame !== 'undefined') {
      try {
        const frame = new VideoFrame(video)
        let released = false
        const mediaTime = typeof frame.timestamp === 'number' && Number.isFinite(frame.timestamp)
          ? frame.timestamp / 1e6
          : video.currentTime
        return {
          image: frame,
          width,
          height,
          mediaTime,
          videoFrame: frame,
          release() {
            if (released)
              return
            released = true
            frame.close()
          },
        }
      }
      catch (error) {
        if (error instanceof DOMException && error.name === 'SecurityError')
          throw error
      }
    }

    return {
      image: video,
      width,
      height,
      mediaTime: video.currentTime,
      release() {},
    }
  }

  function subscribe(handlers: FrameSourceHandlers) {
    const abort = new AbortController()
    let unsubscribed = false
    let rvfcId = 0
    let rafId = 0
    const useRvfc = typeof video.requestVideoFrameCallback === 'function'

    function stopRaf() {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    function onRaf(now: number) {
      rafId = 0
      if (unsubscribed || video.paused || video.ended || video.seeking)
        return
      try {
        handlers.onFrame({
          now,
          mediaTime: video.currentTime,
        })
      }
      finally {
        if (!unsubscribed && !video.paused && !video.ended && !video.seeking)
          rafId = requestAnimationFrame(onRaf)
      }
    }

    function ensureRaf() {
      if (!useRvfc && !unsubscribed && !rafId && !video.paused && !video.ended && !video.seeking)
        rafId = requestAnimationFrame(onRaf)
    }

    function onVideoFrame(now: number, metadata: VideoFrameCallbackMetadata) {
      rvfcId = 0
      if (unsubscribed)
        return
      try {
        handlers.onFrame({
          now,
          mediaTime: metadata.mediaTime,
          presentedFrames: metadata.presentedFrames,
        })
      }
      finally {
        if (!unsubscribed)
          rvfcId = video.requestVideoFrameCallback(onVideoFrame)
      }
    }

    video.addEventListener('seeking', () => {
      stopRaf()
      handlers.onSeeking()
    }, { signal: abort.signal })

    video.addEventListener('seeked', () => {
      handlers.onSeeked()
      ensureRaf()
    }, { signal: abort.signal })

    video.addEventListener('resize', () => {
      handlers.onResize()
    }, { signal: abort.signal })

    for (const name of ['loadeddata', 'canplay'] as const) {
      video.addEventListener(name, () => {
        handlers.onCurrentData()
      }, { signal: abort.signal })
    }

    for (const name of ['pause', 'ended'] as const) {
      video.addEventListener(name, () => {
        stopRaf()
        handlers.onPause()
      }, { signal: abort.signal })
    }

    for (const name of ['play', 'playing'] as const) {
      video.addEventListener(name, () => {
        handlers.onPlay()
        ensureRaf()
      }, { signal: abort.signal })
    }

    for (const name of ['emptied', 'error'] as const) {
      video.addEventListener(name, () => {
        stopRaf()
        handlers.onReset()
      }, { signal: abort.signal })
    }

    if (useRvfc)
      rvfcId = video.requestVideoFrameCallback(onVideoFrame)
    else
      ensureRaf()

    return () => {
      if (unsubscribed)
        return
      unsubscribed = true
      abort.abort()
      if (rvfcId && typeof video.cancelVideoFrameCallback === 'function') {
        video.cancelVideoFrameCallback(rvfcId)
        rvfcId = 0
      }
      stopRaf()
    }
  }

  return {
    coreType,
    element: video,
    capabilities,
    isReady,
    isPaused,
    isSeeking: () => video.seeking,
    getDimensions: () => ({ width: video.videoWidth, height: video.videoHeight }),
    getMediaTime: () => video.currentTime,
    getPlaybackRate: () => video.playbackRate || 1,
    readDroppedFrames: () => {
      try {
        return video.getVideoPlaybackQuality?.().droppedVideoFrames
      }
      catch {
        return undefined
      }
    },
    captureCurrentFrame,
    scheduleTrailingFrames: () => {},
    subscribe,
  }
}

function createCanvasElementSource(
  core: CoreSourceBinding,
  canvas: HTMLCanvasElement,
  events: MediaEventBus,
  capabilities: FrameSourceCapabilities,
): VideoFrameSource {
  let seeking = false
  /** AvPlayer emits PLAYING/PAUSED before mutating reactive core.paused; track event state while subscribed. */
  let eventPaused: boolean | undefined
  let activeScheduleTrailing: ((count?: number) => void) | undefined

  function isPaused() {
    return eventPaused ?? core.paused
  }

  function getDimensions() {
    return {
      width: canvas.width || core.videoWidth,
      height: canvas.height || core.videoHeight,
    }
  }

  function isReady() {
    const { width, height } = getDimensions()
    return width > 0 && height > 0
  }

  function captureCurrentFrame(): CapturedFrame | undefined {
    const { width, height } = getDimensions()
    if (width <= 0 || height <= 0)
      return undefined
    return {
      image: canvas,
      width,
      height,
      mediaTime: core.currentTime,
      release() {},
    }
  }

  function subscribe(handlers: FrameSourceHandlers) {
    let unsubscribed = false
    let rafId = 0
    let trailingRemaining = 0
    eventPaused = undefined

    function stopRaf() {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    function onRaf(now: number) {
      rafId = 0
      if (unsubscribed)
        return
      if (isPaused()) {
        if (trailingRemaining <= 0)
          return
        trailingRemaining -= 1
      }
      else if (trailingRemaining > 0) {
        trailingRemaining -= 1
      }
      try {
        handlers.onFrame({
          now,
          mediaTime: core.currentTime,
        })
      }
      finally {
        if (!unsubscribed && (!isPaused() || trailingRemaining > 0))
          rafId = requestAnimationFrame(onRaf)
      }
    }

    function ensureRaf() {
      if (!unsubscribed && !rafId && (!isPaused() || trailingRemaining > 0))
        rafId = requestAnimationFrame(onRaf)
    }

    function scheduleTrailing(count = 2) {
      if (unsubscribed || count <= 0)
        return
      trailingRemaining = Math.max(trailingRemaining, Math.floor(count))
      ensureRaf()
    }

    activeScheduleTrailing = scheduleTrailing

    const onPlaying = () => {
      eventPaused = false
      seeking = false
      handlers.onPlay()
      ensureRaf()
    }

    const onPaused = () => {
      eventPaused = true
      trailingRemaining = 0
      stopRaf()
      handlers.onPause()
    }

    const onEnded = () => {
      eventPaused = true
      trailingRemaining = 0
      stopRaf()
      handlers.onPause()
    }

    const onSeeking = () => {
      seeking = true
      handlers.onSeeking()
    }

    const onSeeked = () => {
      seeking = false
      handlers.onSeeked()
      scheduleTrailing(2)
    }

    const onCurrentData = () => {
      handlers.onCurrentData()
      scheduleTrailing(2)
    }

    const onError = () => {
      seeking = false
      trailingRemaining = 0
      stopRaf()
      handlers.onReset()
    }

    const bindings: Array<readonly [MediaBusEventName, () => void]> = [
      [EVENTS.PLAYING, onPlaying],
      [EVENTS.PAUSED, onPaused],
      [EVENTS.ENDED, onEnded],
      [EVENTS.SEEKING, onSeeking],
      [EVENTS.SEEKED, onSeeked],
      [EVENTS.CANPLAY, onCurrentData],
      [EVENTS.LOADED, onCurrentData],
      [EVENTS.ERROR, onError],
    ]

    for (const [event, listener] of bindings)
      events.on(event, listener)

    let resizeObserver: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        if (!unsubscribed)
          handlers.onResize()
      })
      resizeObserver.observe(canvas)
    }

    ensureRaf()

    return () => {
      if (unsubscribed)
        return
      unsubscribed = true
      trailingRemaining = 0
      stopRaf()
      if (activeScheduleTrailing === scheduleTrailing)
        activeScheduleTrailing = undefined
      eventPaused = undefined
      for (const [event, listener] of bindings)
        events.off(event, listener)
      resizeObserver?.disconnect()
    }
  }

  return {
    coreType: core.type,
    element: canvas,
    capabilities,
    isReady,
    isPaused,
    isSeeking: () => seeking,
    getDimensions,
    getMediaTime: () => core.currentTime,
    getPlaybackRate: () => core.playbackRate || 1,
    readDroppedFrames: () => undefined,
    captureCurrentFrame,
    scheduleTrailingFrames: (count = 2) => {
      activeScheduleTrailing?.(count)
    },
    subscribe,
  }
}

export function createVideoFrameSource(
  core: CoreSourceBinding,
  events: MediaEventBus,
  isMacChromium: boolean,
): VideoFrameSource | undefined {
  let element: HTMLVideoElement | HTMLCanvasElement | null
  try {
    element = core.getRenderElement()
  }
  catch {
    return undefined
  }
  if (!element || element.hasAttribute(VIDEO_COLOR_LAYER_ATTR))
    return undefined

  const capabilities = resolveCapabilities(core.type, isMacChromium)
  if (isVideoElement(element))
    return createVideoElementSource(core.type, element, capabilities)
  if (isCanvasElement(element))
    return createCanvasElementSource(core, element, events, capabilities)
  return undefined
}
