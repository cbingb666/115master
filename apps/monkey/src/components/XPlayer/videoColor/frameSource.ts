import type { AvPlayerRuntimeInfo } from '../hooks/playerCore/avPlayerRuntimeInfo'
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
  readonly maskPresentationTime?: number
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
  getMaskPresentationTime?: () => number | undefined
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
  readonly runtimeInfo?: AvPlayerRuntimeInfo
  readonly getRenderTime?: () => number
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
const CANVAS_RESIZE_WATCH_MS = 600
const CANVAS_BLANK_WAIT_MS = 250
const CANVAS_BACKING_MATCH_TOLERANCE_PX = 2
const CANVAS_BLANK_PROBE_SIZE = 8

export function detectMacChromium(userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean {
  return /\bMacintosh\b/.test(userAgent) && /\bChrome\//.test(userAgent)
}

function resolveCapabilities(core: CoreSourceBinding, isVideo: boolean, isMacChromium: boolean): FrameSourceCapabilities {
  switch (core.type) {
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
    case PlayerCoreType.AvPlayer:
      return {
        colorGrading: true,
        disableHdr: true,
        get portraitBeauty() {
          if (isVideo)
            return true
          const { videoRenderer, workers } = core.runtimeInfo ?? {}
          // Main-thread GPU canvases don't retain pixels for paused frame capture.
          return videoRenderer === 'canvas2d'
            || (workers?.videoRenderer === true && (videoRenderer === 'webgl' || videoRenderer === 'webgpu'))
        },
        seekSync: false,
        matchMacVideoOverlay: false,
      }
    case PlayerCoreType.Native:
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
  let seekPhase: 'idle' | 'seeking' | 'presenting' = 'idle'
  let activeScheduleTrailing: ((count?: number) => void) | undefined
  const getMediaTime = () => core.getRenderTime?.() ?? core.currentTime
  let playedMs = 0
  let playingSince: number | undefined
  let lastBackingWidth = 0
  let lastBackingHeight = 0
  let awaitingPaintedResize = false
  let blankWaitUntil = 0
  let blankProbeContext: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined

  function startPresentationClock() {
    playingSince ??= performance.now()
  }

  function stopPresentationClock() {
    if (playingSince !== undefined) {
      playedMs += performance.now() - playingSince
      playingSince = undefined
    }
  }

  function getMaskPresentationTime() {
    // Worker PTS arrives in statistics batches.
    if (core.type !== PlayerCoreType.AvPlayer || core.runtimeInfo?.workers?.videoRenderer !== true)
      return undefined
    return (playedMs + (playingSince === undefined ? 0 : performance.now() - playingSince)) / 1000
  }

  function isPaused() {
    return core.paused
  }

  function getDimensions() {
    return {
      width: canvas.width || core.videoWidth,
      height: canvas.height || core.videoHeight,
    }
  }

  function isTransparentBlankCanvas(): boolean {
    if (blankProbeContext === undefined) {
      try {
        let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null
        if (typeof OffscreenCanvas !== 'undefined') {
          const probe = new OffscreenCanvas(CANVAS_BLANK_PROBE_SIZE, CANVAS_BLANK_PROBE_SIZE)
          ctx = probe.getContext('2d', { willReadFrequently: true })
        }
        else if (typeof document !== 'undefined') {
          const probe = document.createElement('canvas')
          probe.width = CANVAS_BLANK_PROBE_SIZE
          probe.height = CANVAS_BLANK_PROBE_SIZE
          ctx = probe.getContext('2d', { willReadFrequently: true })
        }
        blankProbeContext = ctx && typeof ctx.getImageData === 'function' && typeof ctx.clearRect === 'function'
          ? ctx
          : null
      }
      catch {
        blankProbeContext = null
      }
    }
    if (!blankProbeContext)
      return false
    try {
      blankProbeContext.clearRect(0, 0, CANVAS_BLANK_PROBE_SIZE, CANVAS_BLANK_PROBE_SIZE)
      blankProbeContext.drawImage(canvas, 0, 0, CANVAS_BLANK_PROBE_SIZE, CANVAS_BLANK_PROBE_SIZE)
      const data = blankProbeContext.getImageData(0, 0, CANVAS_BLANK_PROBE_SIZE, CANVAS_BLANK_PROBE_SIZE).data
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] !== 0)
          return false
      }
      return true
    }
    catch {
      return false
    }
  }

  function isBlankAfterResize(width: number, height: number, now: number): boolean {
    const changed = lastBackingWidth > 0
      && lastBackingHeight > 0
      && (width !== lastBackingWidth || height !== lastBackingHeight)
    if (!awaitingPaintedResize && !changed)
      return false
    if (!awaitingPaintedResize) {
      awaitingPaintedResize = true
      blankWaitUntil = now + CANVAS_BLANK_WAIT_MS
    }
    if (now < blankWaitUntil && isTransparentBlankCanvas())
      return true
    return false
  }

  function matchesLayoutBackingSize(width: number, height: number): boolean {
    const clientWidth = canvas.clientWidth
    const clientHeight = canvas.clientHeight
    if (clientWidth <= 0 || clientHeight <= 0)
      return true
    const dpr = globalThis.devicePixelRatio || 1
    return Math.abs(width - Math.round(clientWidth * dpr)) <= CANVAS_BACKING_MATCH_TOLERANCE_PX
      && Math.abs(height - Math.round(clientHeight * dpr)) <= CANVAS_BACKING_MATCH_TOLERANCE_PX
  }

  function isReady() {
    const { width, height } = getDimensions()
    return seekPhase === 'idle'
      && width > 0
      && height > 0
      && !isBlankAfterResize(width, height, performance.now())
  }

  function captureCurrentFrame(): CapturedFrame | undefined {
    const { width, height } = getDimensions()
    if (seekPhase !== 'idle' || width <= 0 || height <= 0)
      return undefined
    if (isBlankAfterResize(width, height, performance.now()))
      return undefined
    if (lastBackingWidth === 0 && lastBackingHeight === 0) {
      lastBackingWidth = width
      lastBackingHeight = height
    }
    return {
      image: canvas,
      width,
      height,
      mediaTime: getMediaTime(),
      maskPresentationTime: getMaskPresentationTime(),
      release() {},
    }
  }

  function subscribe(handlers: FrameSourceHandlers) {
    let unsubscribed = false
    let rafId = 0
    let trailingRemaining = 0
    let resizeWatchUntil = 0
    let observedBox: { width: number, height: number } | undefined

    const initialDims = getDimensions()
    if (initialDims.width > 0 && initialDims.height > 0) {
      lastBackingWidth = initialDims.width
      lastBackingHeight = initialDims.height
    }

    function stopRaf() {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    function isWatchingResize(now: number): boolean {
      return awaitingPaintedResize || (resizeWatchUntil > 0 && now < resizeWatchUntil)
    }

    function needsRaf(now: number): boolean {
      return !isPaused() || trailingRemaining > 0 || isWatchingResize(now)
    }

    function checkBackingResize(now: number): 'unchanged' | 'blank' | 'resized' {
      const { width, height } = getDimensions()
      if (width <= 0 || height <= 0)
        return 'unchanged'
      if (lastBackingWidth === 0 || lastBackingHeight === 0) {
        lastBackingWidth = width
        lastBackingHeight = height
        return 'unchanged'
      }
      if (!awaitingPaintedResize && width === lastBackingWidth && height === lastBackingHeight)
        return 'unchanged'
      if (isBlankAfterResize(width, height, now))
        return 'blank'
      awaitingPaintedResize = false
      blankWaitUntil = 0
      lastBackingWidth = width
      lastBackingHeight = height
      if (matchesLayoutBackingSize(width, height))
        resizeWatchUntil = 0
      return 'resized'
    }

    function onRaf(now: number) {
      rafId = 0
      if (unsubscribed)
        return
      const clockNow = performance.now()
      if (resizeWatchUntil > 0 && clockNow >= resizeWatchUntil)
        resizeWatchUntil = 0
      const hasTrailing = trailingRemaining > 0
      const shouldDeliverFrame = !isPaused() || hasTrailing
      try {
        const resizeState = checkBackingResize(clockNow)
        if (resizeState === 'blank')
          return
        if (hasTrailing)
          trailingRemaining -= 1
        if (resizeState === 'resized')
          handlers.onResize()
        if (seekPhase === 'presenting') {
          seekPhase = 'idle'
          handlers.onSeeked()
          return
        }
        if (shouldDeliverFrame) {
          handlers.onFrame({
            now,
            mediaTime: getMediaTime(),
          })
        }
      }
      finally {
        if (!unsubscribed && needsRaf(performance.now()))
          rafId = requestAnimationFrame(onRaf)
      }
    }

    function ensureRaf() {
      if (!unsubscribed && !rafId && needsRaf(performance.now()))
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
      startPresentationClock()
      handlers.onPlay()
      ensureRaf()
    }

    const onPaused = () => {
      stopPresentationClock()
      if (seekPhase !== 'presenting') {
        trailingRemaining = 0
        if (!needsRaf(performance.now()))
          stopRaf()
      }
      handlers.onPause()
    }

    const onSeeking = () => {
      seekPhase = 'seeking'
      handlers.onSeeking()
    }

    const onSeeked = () => {
      // The worker's new canvas pixels can arrive after AVPlayer emits SEEKED.
      seekPhase = 'presenting'
      scheduleTrailing(2)
    }

    const onCurrentData = () => {
      handlers.onCurrentData()
      scheduleTrailing(2)
    }

    const onError = () => {
      seekPhase = 'idle'
      trailingRemaining = 0
      resizeWatchUntil = 0
      awaitingPaintedResize = false
      blankWaitUntil = 0
      stopRaf()
      handlers.onReset()
    }

    const bindings: Array<readonly [MediaBusEventName, () => void]> = [
      [EVENTS.PLAYING, onPlaying],
      [EVENTS.PAUSED, onPaused],
      [EVENTS.ENDED, onPaused],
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
      resizeObserver = new ResizeObserver((entries) => {
        if (unsubscribed)
          return
        const clockNow = performance.now()
        const entry = entries[0]
        const nextWidth = entry ? Math.round(entry.contentRect.width) : 0
        const nextHeight = entry ? Math.round(entry.contentRect.height) : 0
        const hasBox = nextWidth > 0 && nextHeight > 0
        if (hasBox) {
          const isInitial = observedBox === undefined
          const unchanged = observedBox?.width === nextWidth && observedBox?.height === nextHeight
          observedBox = { width: nextWidth, height: nextHeight }
          if (isInitial) {
            const { width, height } = getDimensions()
            if (width > 0 && height > 0 && matchesLayoutBackingSize(width, height))
              return
          }
          else if (unchanged) {
            return
          }
        }

        const resizeState = checkBackingResize(clockNow)
        if (resizeState === 'resized') {
          handlers.onResize()
          const { width, height } = getDimensions()
          if (!matchesLayoutBackingSize(width, height)) {
            resizeWatchUntil = clockNow + CANVAS_RESIZE_WATCH_MS
            ensureRaf()
          }
          return
        }
        if (resizeState === 'blank') {
          resizeWatchUntil = clockNow + CANVAS_RESIZE_WATCH_MS
          ensureRaf()
          return
        }
        const { width, height } = getDimensions()
        if (!hasBox || width <= 0 || height <= 0 || !matchesLayoutBackingSize(width, height)) {
          resizeWatchUntil = clockNow + CANVAS_RESIZE_WATCH_MS
          ensureRaf()
        }
      })
      resizeObserver.observe(canvas)
    }

    if (!isPaused())
      startPresentationClock()
    ensureRaf()

    return () => {
      if (unsubscribed)
        return
      unsubscribed = true
      stopPresentationClock()
      seekPhase = 'idle'
      trailingRemaining = 0
      resizeWatchUntil = 0
      awaitingPaintedResize = false
      blankWaitUntil = 0
      stopRaf()
      if (activeScheduleTrailing === scheduleTrailing)
        activeScheduleTrailing = undefined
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
    isSeeking: () => seekPhase !== 'idle',
    getDimensions,
    getMediaTime,
    getMaskPresentationTime,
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

  if (isVideoElement(element))
    return createVideoElementSource(core.type, element, resolveCapabilities(core, true, isMacChromium))
  if (isCanvasElement(element))
    return createCanvasElementSource(core, element, events, resolveCapabilities(core, false, isMacChromium))
  return undefined
}
