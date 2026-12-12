// @vitest-environment jsdom
import type {
  BeautyDelegate,
  BeautyStatus,
  SkinEvaluation,
  SkinHandle,
  SkinSampleInput,
  SkinTracker,
  SkinTrackerCallbacks,
  SkinTrackerOptions,
} from '../beauty/index.js'
import type { RenderFrameInput, SkinMaskInput, VideoColorRenderer } from '../engine/index.js'
import type { CapturedFrame, FrameSourceCapabilities, FrameSourceHandlers, FrameTick, VideoFrameSource } from '../frameSource.js'
import type { VideoColorMonitor } from '../monitor.js'
import type { PipelineDesiredConfig, PipelineEventSinks } from '../pipeline.js'
import type { VideoColorStatus, VideoColorTelemetry } from '../types.js'
import { PlayerCoreType } from '@115master/player-session'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compileColorGrade, DEFAULT_COLOR_GRADING, NEUTRAL_COLOR_GRADE, VideoColorError } from '../engine/index.js'
import {
  CONTEXT_LOSS_WINDOW_MS,
  createVideoColorPipeline,
  IDLE_DISPOSE_DELAY_MS,
  PRESENTATION_HANDOFF_TIMEOUT_MS,
} from '../pipeline.js'
import { VIDEO_COLOR_LAYER_ATTR } from '../types.js'

interface FakeRendererController {
  readonly canvas: HTMLCanvasElement
  readonly renderer: VideoColorRenderer
  readonly draws: RenderFrameInput[]
  readonly setSkinCalls: Array<SkinMaskInput | undefined>
  readonly trimMemory: ReturnType<typeof vi.fn<() => void>>
  readonly restore: ReturnType<typeof vi.fn<() => void>>
  readonly dispose: ReturnType<typeof vi.fn<() => void>>
  nextDrawError?: unknown
  nextRestoreError?: unknown
}

interface FakeSkinTrackerController {
  readonly tracker: SkinTracker
  readonly callbacks: SkinTrackerCallbacks
  readonly samples: SkinSampleInput[]
  readonly optionsHistory: SkinTrackerOptions[]
  readonly dispose: ReturnType<typeof vi.fn<() => void>>
  readonly invalidate: ReturnType<typeof vi.fn<() => void>>
  ready: boolean
  syncedMediaTime?: number
  evaluation: SkinEvaluation
  emitReady: () => void
  emitMask: (hasFace: boolean, mediaTime: number, elapsedMs?: number) => void
  emitError: (error: Error) => void
}

interface FakeSourceController {
  readonly source: VideoFrameSource
  readonly video: HTMLVideoElement
  paused: boolean
  seeking: boolean
  ready: boolean
  mediaTime: number
  captureError?: unknown
  subscribeCount: number
  unsubscribeCount: number
  activeHandlers?: FrameSourceHandlers
  emitFrame: (tick?: Partial<FrameTick>) => void
  emitSeeked: () => void
  emitReset: () => void
  releasedFrames: number
}

function last<T>(items: readonly T[]): T | undefined {
  return items.length > 0 ? items[items.length - 1] : undefined
}

function createFakeSkinHandle(version = 1, mediaTime = 1, sourceWidth?: number, sourceHeight?: number): SkinHandle {
  return {
    source: {
      mask: { width: 64, height: 64, close: vi.fn() } as unknown as ImageBitmap,
      bounds: [0.2, 0.1, 0.8, 0.9],
    },
    mediaTime,
    version,
    sourceWidth,
    sourceHeight,
  }
}

function createFakeSource(options: {
  coreType?: PlayerCoreType
  capabilities?: Partial<FrameSourceCapabilities>
  canvas?: HTMLCanvasElement
  paused?: boolean
  ready?: boolean
  mediaTime?: number
} = {}): FakeSourceController {
  const video = document.createElement('video')
  Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1280 })
  Object.defineProperty(video, 'videoHeight', { configurable: true, value: 720 })

  const state = {
    paused: options.paused ?? false,
    seeking: false,
    ready: options.ready ?? true,
    mediaTime: options.mediaTime ?? 1.5,
    captureError: undefined as unknown,
    subscribeCount: 0,
    unsubscribeCount: 0,
    activeHandlers: undefined as FrameSourceHandlers | undefined,
    releasedFrames: 0,
  }

  const capabilities: FrameSourceCapabilities = {
    colorGrading: true,
    disableHdr: true,
    portraitBeauty: true,
    matchMacVideoOverlay: false,
    ...options.capabilities,
  }

  const source: VideoFrameSource = {
    coreType: options.coreType ?? PlayerCoreType.Hls,
    element: options.canvas ?? video,
    capabilities,
    isReady: () => state.ready && !state.seeking,
    isPaused: () => state.paused,
    isSeeking: () => state.seeking,
    getDimensions: () => ({ width: 1280, height: 720 }),
    getMediaTime: () => state.mediaTime,
    getPlaybackRate: () => 1,
    readDroppedFrames: () => 0,
    captureCurrentFrame(): CapturedFrame | undefined {
      if (state.captureError)
        throw state.captureError
      if (!state.ready || state.seeking)
        return undefined
      let released = false
      return {
        image: options.canvas ?? video,
        width: 1280,
        height: 720,
        mediaTime: state.mediaTime,
        release() {
          if (released)
            return
          released = true
          state.releasedFrames += 1
        },
      }
    },
    subscribe(handlers: FrameSourceHandlers) {
      state.subscribeCount += 1
      state.activeHandlers = handlers
      return () => {
        state.unsubscribeCount += 1
        if (state.activeHandlers === handlers)
          state.activeHandlers = undefined
      }
    },
  }

  return {
    source,
    video,
    get paused() {
      return state.paused
    },
    set paused(value: boolean) {
      state.paused = value
    },
    get seeking() {
      return state.seeking
    },
    set seeking(value: boolean) {
      state.seeking = value
    },
    get ready() {
      return state.ready
    },
    set ready(value: boolean) {
      state.ready = value
    },
    get mediaTime() {
      return state.mediaTime
    },
    set mediaTime(value: number) {
      state.mediaTime = value
    },
    get captureError() {
      return state.captureError
    },
    set captureError(value: unknown) {
      state.captureError = value
    },
    get subscribeCount() {
      return state.subscribeCount
    },
    get unsubscribeCount() {
      return state.unsubscribeCount
    },
    get activeHandlers() {
      return state.activeHandlers
    },
    get releasedFrames() {
      return state.releasedFrames
    },
    emitFrame(tick = {}) {
      state.activeHandlers?.onFrame({
        now: tick.now ?? 100,
        mediaTime: tick.mediaTime ?? state.mediaTime,
        presentedFrames: tick.presentedFrames ?? 1,
      })
    },
    emitSeeked() {
      state.seeking = false
      state.activeHandlers?.onSeeked()
    },
    emitReset() {
      state.activeHandlers?.onReset()
    },
  }
}

function createHarness() {
  const host = document.createElement('div')
  document.body.append(host)

  let now = 1000
  const renderers: FakeRendererController[] = []
  const trackers: FakeSkinTrackerController[] = []
  const monitors: Array<{ dispose: ReturnType<typeof vi.fn<() => void>>, recordDraw: ReturnType<typeof vi.fn<() => void>> }> = []

  const statuses: VideoColorStatus[] = []
  const beautyStatuses: BeautyStatus[] = []
  const delegates: Array<BeautyDelegate | undefined> = []
  const telemetries: Array<VideoColorTelemetry | undefined> = []
  const warnings: string[] = []

  const sinks: PipelineEventSinks = {
    onStatusChange: status => statuses.push(status),
    onBeautyStatusChange: status => beautyStatuses.push(status),
    onDelegateChange: delegate => delegates.push(delegate),
    onTelemetry: stats => telemetries.push(stats),
    logWarn: message => warnings.push(message),
  }

  const pipeline = createVideoColorPipeline(sinks, {
    now: () => now,
    createRenderer(canvas) {
      const state = {
        nextDrawError: undefined as unknown,
        nextRestoreError: undefined as unknown,
      }
      const draws: RenderFrameInput[] = []
      const setSkinCalls: Array<SkinMaskInput | undefined> = []
      const trimMemory = vi.fn<() => void>()
      const restore = vi.fn<() => void>(() => {
        if (state.nextRestoreError)
          throw state.nextRestoreError
      })
      const dispose = vi.fn<() => void>()
      const renderer: VideoColorRenderer = {
        setSkin(skin) {
          setSkinCalls.push(skin)
        },
        draw(frame) {
          if (state.nextDrawError)
            throw state.nextDrawError
          draws.push(frame)
          return { x: 0, y: 0, width: frame.width, height: frame.height }
        },
        trimMemory,
        restore,
        dispose,
      }
      const ctrl: FakeRendererController = {
        canvas,
        renderer,
        draws,
        setSkinCalls,
        trimMemory,
        restore,
        dispose,
        get nextDrawError() {
          return state.nextDrawError
        },
        set nextDrawError(error: unknown) {
          state.nextDrawError = error
        },
        get nextRestoreError() {
          return state.nextRestoreError
        },
        set nextRestoreError(error: unknown) {
          state.nextRestoreError = error
        },
      }
      renderers.push(ctrl)
      return renderer
    },
    createSkinTracker(callbacks) {
      const state = {
        ready: false,
        syncedMediaTime: undefined as number | undefined,
        evaluation: { gain: 0 } as SkinEvaluation,
      }
      const samples: SkinSampleInput[] = []
      const optionsHistory: SkinTrackerOptions[] = []
      const dispose = vi.fn<() => void>()
      const invalidate = vi.fn<() => void>(() => {
        state.syncedMediaTime = undefined
      })
      const tracker: SkinTracker = {
        setOptions(options) {
          optionsHistory.push(options)
        },
        sample(input) {
          samples.push(input)
          return true
        },
        resolveForRender: () => state.evaluation,
        isReady: () => state.ready,
        needsPausedSample: mediaTime => state.ready && state.syncedMediaTime !== mediaTime,
        isSyncedForMediaTime: mediaTime => state.syncedMediaTime === mediaTime,
        invalidate,
        dispose,
      }
      const ctrl: FakeSkinTrackerController = {
        tracker,
        callbacks,
        samples,
        optionsHistory,
        dispose,
        invalidate,
        get ready() {
          return state.ready
        },
        set ready(value: boolean) {
          state.ready = value
        },
        get syncedMediaTime() {
          return state.syncedMediaTime
        },
        set syncedMediaTime(value: number | undefined) {
          state.syncedMediaTime = value
        },
        get evaluation() {
          return state.evaluation
        },
        set evaluation(value: SkinEvaluation) {
          state.evaluation = value
        },
        emitReady() {
          state.ready = true
          callbacks.onReady?.()
        },
        emitMask(hasFace, mediaTime, elapsedMs = 4) {
          state.syncedMediaTime = mediaTime
          callbacks.onMask?.({
            handle: state.evaluation.handle,
            accepted: true,
            changed: true,
            hasFace,
            mediaTime,
            sequence: 1,
            elapsedMs,
          })
        },
        emitError(error) {
          callbacks.onError(error)
        },
      }
      trackers.push(ctrl)
      return tracker
    },
    createMonitor(_source, publish) {
      const dispose = vi.fn<() => void>()
      const recordDraw = vi.fn<() => void>()
      monitors.push({ dispose, recordDraw })
      publish({ width: 1280, height: 720, paused: false })
      const monitor: VideoColorMonitor = {
        recordFrame: vi.fn(),
        recordDraw,
        recordDuration: vi.fn(),
        onPlaybackEvent: vi.fn(),
        dispose,
      }
      return monitor
    },
  })

  function desiredConfig(overrides: {
    brightness?: number
    skinWhitening?: number
    disabledHDR?: boolean
    panelOpen?: boolean
    beautySmoothing?: number
    debugVisible?: boolean
  } = {}): PipelineDesiredConfig {
    const brightness = overrides.brightness ?? 0
    const skinWhitening = overrides.skinWhitening ?? 0
    return {
      colorGrade: brightness === 0 && skinWhitening === 0
        ? NEUTRAL_COLOR_GRADE
        : compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness, skinWhitening }),
      disabledHDR: overrides.disabledHDR ?? false,
      panelOpen: overrides.panelOpen ?? false,
      beauty: {
        smoothing: overrides.beautySmoothing ?? 0,
      },
      debugVisible: overrides.debugVisible ?? false,
    }
  }

  return {
    host,
    pipeline,
    renderers,
    trackers,
    monitors,
    statuses,
    beautyStatuses,
    delegates,
    telemetries,
    warnings,
    desiredConfig,
    advanceNow(deltaMs: number) {
      now += deltaMs
    },
    cleanup() {
      pipeline.dispose()
      host.remove()
    },
  }
}

describe('videoColorPipeline', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('maintains zero-overhead passthrough when all effects and debug are inactive', () => {
    const h = createHarness()
    const src = createFakeSource()

    h.pipeline.attach(src.source, h.host)
    h.pipeline.reconcile(h.desiredConfig())
    h.pipeline.reconcile(h.desiredConfig({ panelOpen: true }))

    expect(h.renderers).toHaveLength(0)
    expect(h.trackers).toHaveLength(0)
    expect(h.monitors).toHaveLength(0)
    expect(src.subscribeCount).toBe(0)
    expect(h.host.querySelectorAll('canvas')).toHaveLength(0)

    h.cleanup()
  })

  it('runs monitor-only mode without creating a WebGL canvas and reuses skinTracker when toggling beauty', () => {
    const h = createHarness()
    const src = createFakeSource()

    h.pipeline.attach(src.source, h.host)
    h.pipeline.reconcile(h.desiredConfig({ debugVisible: true }))

    expect(h.renderers).toHaveLength(0)
    expect(h.host.querySelectorAll('canvas')).toHaveLength(0)
    expect(h.trackers).toHaveLength(1)
    expect(h.monitors).toHaveLength(1)
    expect(src.subscribeCount).toBe(1)

    const tracker = h.trackers[0]
    tracker.emitReady()
    expect(last(tracker.optionsHistory)).toEqual({
      needSkinMask: false,
      needDebugSegmentation: true,
    })

    h.pipeline.reconcile(h.desiredConfig({ debugVisible: true, beautySmoothing: 0.5 }))
    expect(h.trackers).toHaveLength(1)
    expect(tracker.dispose).not.toHaveBeenCalled()
    expect(last(tracker.optionsHistory)).toEqual({
      needSkinMask: true,
      needDebugSegmentation: true,
    })
    expect(h.renderers).toHaveLength(1)

    h.pipeline.reconcile(h.desiredConfig({ debugVisible: true, beautySmoothing: 0 }))
    expect(h.trackers).toHaveLength(1)
    expect(tracker.dispose).not.toHaveBeenCalled()
    expect(last(tracker.optionsHistory)).toEqual({
      needSkinMask: false,
      needDebugSegmentation: true,
    })

    h.cleanup()
  })

  it.each([PlayerCoreType.Hls, PlayerCoreType.Mp4])(
    'holds smoothed output across pause and seek on %s without blocking playback or flashing unsmoothed frames',
    (coreType) => {
      const h = createHarness()
      const src = createFakeSource({ coreType, paused: false, mediaTime: 2.0 })
      h.pipeline.attach(src.source, h.host)
      h.pipeline.reconcile(h.desiredConfig({ brightness: 35, beautySmoothing: 0.5 }))

      const tracker = h.trackers[0]
      const renderer = h.renderers[0]
      tracker.emitReady()
      tracker.evaluation = { handle: createFakeSkinHandle(1, 2.0), gain: 1 }
      src.emitFrame({ now: 100, mediaTime: 2.0 })
      expect(last(renderer.draws)?.beauty).toEqual({ kind: 'guided', strength: 0.5 })

      const drawsBeforePause = renderer.draws.length
      tracker.evaluation = { gain: 0 }
      src.paused = true
      src.mediaTime = 2.04
      src.activeHandlers?.onPause()
      expect(renderer.draws).toHaveLength(drawsBeforePause)
      expect(renderer.canvas.hidden).toBe(false)
      expect(last(tracker.samples)).toMatchObject({ mediaTime: 2.04, force: true })

      tracker.evaluation = { handle: createFakeSkinHandle(2, 2.04), gain: 1 }
      tracker.emitMask(true, 2.04)
      expect(renderer.draws).toHaveLength(drawsBeforePause + 1)
      expect(last(renderer.draws)?.beauty).toEqual({ kind: 'guided', strength: 0.5 })

      const drawsBeforeSeek = renderer.draws.length
      tracker.evaluation = { gain: 0 }
      src.seeking = true
      src.activeHandlers?.onSeeking()
      expect(renderer.canvas.hidden).toBe(false)

      src.mediaTime = 9.0
      src.emitSeeked()
      expect(renderer.draws).toHaveLength(drawsBeforeSeek)
      expect(last(tracker.samples)).toMatchObject({ mediaTime: 9.0, force: true })

      vi.advanceTimersByTime(PRESENTATION_HANDOFF_TIMEOUT_MS)
      expect(renderer.draws).toHaveLength(drawsBeforeSeek + 1)
      expect(last(renderer.draws)?.beauty).toBeUndefined()
      expect(renderer.canvas.hidden).toBe(false)

      h.cleanup()
    },
  )

  it('degrades to unavailable cross-origin on SecurityError while preserving sliders and recovers on next attach', () => {
    const h = createHarness()
    const tainted = createFakeSource({ paused: true })
    tainted.captureError = new DOMException('Tainted video frame', 'SecurityError')

    h.pipeline.attach(tainted.source, h.host)
    const gradingConfig = h.desiredConfig({ brightness: 40 })
    h.pipeline.reconcile(gradingConfig)

    expect(last(h.statuses)).toEqual({
      kind: 'unavailable',
      reason: 'cross-origin',
      message: '当前视频源跨域受限，无法应用色彩处理，已恢复原画',
    })
    expect(h.renderers[0].dispose).toHaveBeenCalledTimes(1)
    expect(h.host.querySelectorAll('canvas')).toHaveLength(0)
    expect(tainted.activeHandlers).toBeUndefined()

    const clean = createFakeSource({ paused: true })
    h.pipeline.attach(clean.source, h.host)

    expect(h.renderers).toHaveLength(2)
    expect(h.renderers[1].draws).toHaveLength(1)
    expect(h.renderers[1].draws[0].colorGrade).toBe(gradingConfig.colorGrade)
    expect(last(h.statuses)).toEqual({ kind: 'active', mode: 'color-grading' })

    h.cleanup()
  })

  it('recovers from single webglcontextlost and trips the circuit breaker on a second loss within 10s', () => {
    const h = createHarness()
    const src = createFakeSource({ paused: true })

    h.pipeline.attach(src.source, h.host)
    h.pipeline.reconcile(h.desiredConfig({ brightness: 25 }))
    const surfaceRenderer = h.renderers[0]
    expect(surfaceRenderer.canvas.hidden).toBe(false)
    expect(last(h.statuses)).toEqual({ kind: 'active', mode: 'color-grading' })

    const firstLoss = new Event('webglcontextlost', { cancelable: true })
    surfaceRenderer.canvas.dispatchEvent(firstLoss)
    expect(firstLoss.defaultPrevented).toBe(true)
    expect(surfaceRenderer.canvas.hidden).toBe(true)
    expect(last(h.statuses)).toEqual({ kind: 'recovering' })

    h.advanceNow(1000)
    surfaceRenderer.canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(surfaceRenderer.restore).toHaveBeenCalledTimes(1)
    expect(surfaceRenderer.canvas.hidden).toBe(false)
    expect(last(h.statuses)).toEqual({ kind: 'active', mode: 'color-grading' })

    h.advanceNow(CONTEXT_LOSS_WINDOW_MS - 2000)
    const secondLoss = new Event('webglcontextlost', { cancelable: true })
    surfaceRenderer.canvas.dispatchEvent(secondLoss)
    expect(secondLoss.defaultPrevented).toBe(false)
    expect(surfaceRenderer.dispose).toHaveBeenCalledTimes(1)
    expect(last(h.statuses)).toMatchObject({
      kind: 'unavailable',
      reason: 'context-lost',
    })
    expect(h.host.querySelectorAll('canvas')).toHaveLength(0)

    h.cleanup()
  })

  it('isolates MediaPipe errors to beautyStatus unavailable while keeping WebGL color grading active', () => {
    const h = createHarness()
    const src = createFakeSource({ paused: false })

    h.pipeline.attach(src.source, h.host)
    h.pipeline.reconcile(h.desiredConfig({ brightness: 30, beautySmoothing: 0.5 }))
    const tracker = h.trackers[0]
    const renderer = h.renderers[0]

    tracker.emitError(new Error('MediaPipe init failed'))

    expect(last(h.beautyStatuses)).toBe('unavailable')
    expect(tracker.dispose).toHaveBeenCalledTimes(1)
    expect(renderer.dispose).not.toHaveBeenCalled()
    expect(last(h.statuses)).toEqual({ kind: 'active', mode: 'color-grading' })

    src.emitFrame({ now: 200, mediaTime: 2.0 })
    expect(last(renderer.draws)?.beauty).toBeUndefined()
    expect(last(renderer.draws)?.colorGrade.isEffective).toBe(true)
    expect(renderer.canvas.hidden).toBe(false)

    h.pipeline.reconcile(h.desiredConfig({ brightness: 30, beautySmoothing: 0 }))
    expect(last(h.beautyStatuses)).toBe('off')

    h.pipeline.reconcile(h.desiredConfig({ brightness: 30, beautySmoothing: 0.5 }))
    expect(h.trackers).toHaveLength(2)
    expect(last(h.beautyStatuses)).toBe('loading')

    h.cleanup()
  })

  it('hides canvas and trims memory on neutral, keeps context warm while panelOpen, and disposes 5s after panel closes', () => {
    const h = createHarness()
    const src = createFakeSource({ paused: true })

    h.pipeline.attach(src.source, h.host)
    h.pipeline.reconcile(h.desiredConfig({ brightness: 50, panelOpen: true }))
    const renderer = h.renderers[0]
    expect(renderer.canvas.getAttribute(VIDEO_COLOR_LAYER_ATTR)).toBe('output')
    expect(renderer.canvas.hidden).toBe(false)

    h.pipeline.reconcile(h.desiredConfig({ brightness: 0, panelOpen: true }))
    expect(renderer.canvas.hidden).toBe(true)
    expect(renderer.trimMemory).toHaveBeenCalledTimes(1)
    expect(last(h.statuses)).toEqual({ kind: 'passthrough' })
    expect(src.activeHandlers).toBeUndefined()

    vi.advanceTimersByTime(IDLE_DISPOSE_DELAY_MS * 2)
    expect(renderer.dispose).not.toHaveBeenCalled()
    expect(h.host.contains(renderer.canvas)).toBe(true)

    h.pipeline.reconcile(h.desiredConfig({ brightness: 0, panelOpen: false }))
    vi.advanceTimersByTime(IDLE_DISPOSE_DELAY_MS - 1)
    expect(renderer.dispose).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(renderer.dispose).toHaveBeenCalledTimes(1)
    expect(h.host.contains(renderer.canvas)).toBe(false)

    h.cleanup()
  })

  it.each(['video', 'canvas'] as const)('smooths AvPlayer %s frames without holding the seek', (tag) => {
    const h = createHarness()
    const src = createFakeSource({
      coreType: PlayerCoreType.AvPlayer,
      capabilities: { portraitBeauty: true },
      canvas: tag === 'canvas' ? document.createElement('canvas') : undefined,
    })
    const element = src.source.element
    h.pipeline.attach(src.source, h.host)
    expect(h.renderers).toHaveLength(0)
    expect(h.trackers).toHaveLength(0)

    h.pipeline.reconcile(h.desiredConfig({ beautySmoothing: 0.6, skinWhitening: 50 }))
    const tracker = h.trackers[0]
    const renderer = h.renderers[0]
    tracker.emitReady()
    tracker.evaluation = { handle: createFakeSkinHandle(), gain: 1 }
    src.emitFrame()
    expect(last(tracker.samples)?.source).toBe(element)
    expect(last(renderer.draws)).toMatchObject({ source: element, beauty: { kind: 'guided', strength: 0.6 } })

    src.paused = true
    src.seeking = true
    const lastSmoothedDraw = last(renderer.draws)
    src.activeHandlers?.onSeeking()
    expect(renderer.canvas.hidden).toBe(false)
    tracker.evaluation = { gain: 0 }
    src.mediaTime = 10
    src.emitSeeked()
    expect(last(tracker.samples)).toMatchObject({ source: element, mediaTime: 10, force: true })
    expect(last(renderer.draws)).toBe(lastSmoothedDraw)
    tracker.evaluation = { handle: createFakeSkinHandle(2, 10), gain: 1 }
    tracker.emitMask(true, 10)
    expect(last(h.statuses)).toEqual({ kind: 'active', mode: 'beauty-guided' })

    h.pipeline.reconcile(h.desiredConfig({ beautySmoothing: 0, skinWhitening: 50 }))
    const draw = last(renderer.draws)
    expect(draw?.beauty).toBeUndefined()
    expect(draw?.colorGrade.skinWhiteningAmount).toBeCloseTo(0.5)
    expect(last(h.beautyStatuses)).toBe('off')
    expect(renderer.canvas.hidden).toBe(false)
    h.pipeline.reconcile(h.desiredConfig())
    expect(renderer.canvas.hidden).toBe(true)
    h.cleanup()
  })

  it.each([PlayerCoreType.Hls, PlayerCoreType.Mp4])(
    'runs skinWhitening on %s through WebGL without instantiating MediaPipe or blocking seek',
    (coreType) => {
      const h = createHarness()
      const src = createFakeSource({
        coreType,
        capabilities: { portraitBeauty: true },
        paused: false,
      })

      h.pipeline.attach(src.source, h.host)
      h.pipeline.reconcile(h.desiredConfig({ skinWhitening: 60, beautySmoothing: 0, debugVisible: false }))

      expect(h.renderers).toHaveLength(1)
      expect(h.trackers).toHaveLength(0)

      const renderer = h.renderers[0]
      expect(renderer.canvas.hidden).toBe(false)
      expect(last(h.statuses)).toEqual({ kind: 'active', mode: 'color-grading' })

      src.emitFrame({ now: 200, mediaTime: 2.0, presentedFrames: 1 })
      const draw = last(renderer.draws)
      expect(draw?.colorGrade.skinWhiteningAmount).toBeCloseTo(0.6, 6)
      expect(draw?.colorGrade.hasPointGrade).toBe(true)
      expect(draw?.colorGrade.hasLinearGrade).toBe(false)
      expect(draw?.beauty).toBeUndefined()
      expect(h.trackers).toHaveLength(0)

      h.cleanup()
    },
  )

  it.each([PlayerCoreType.Native, PlayerCoreType.AvPlayer])(
    'renders skinWhitening on %s sources that do not support portraitBeauty',
    (coreType) => {
      const h = createHarness()
      const src = createFakeSource({
        coreType,
        capabilities: { portraitBeauty: false },
        paused: false,
      })

      h.pipeline.attach(src.source, h.host)
      h.pipeline.reconcile(h.desiredConfig({ skinWhitening: 75, beautySmoothing: 0, debugVisible: false }))

      expect(h.renderers).toHaveLength(1)
      expect(h.trackers).toHaveLength(0)

      const renderer = h.renderers[0]
      expect(renderer.canvas.hidden).toBe(false)
      expect(last(h.statuses)).toEqual({ kind: 'active', mode: 'color-grading' })

      src.emitFrame({ now: 300, mediaTime: 3.0, presentedFrames: 1 })
      const draw = last(renderer.draws)
      expect(draw?.colorGrade.skinWhiteningAmount).toBeCloseTo(0.75, 6)
      expect(draw?.beauty).toBeUndefined()

      h.cleanup()
    },
  )

  it('never applies a mask whose source dimensions do not match the captured frame geometry', () => {
    const h = createHarness()
    const src = createFakeSource({
      coreType: PlayerCoreType.AvPlayer,
      capabilities: { portraitBeauty: true },
      canvas: document.createElement('canvas'),
      paused: false,
    })

    h.pipeline.attach(src.source, h.host)
    h.pipeline.reconcile(h.desiredConfig({ beautySmoothing: 0.7 }))
    const tracker = h.trackers[0]
    const renderer = h.renderers[0]
    tracker.emitReady()

    tracker.evaluation = { handle: createFakeSkinHandle(1, 1.5, 640, 360), gain: 1 }
    src.emitFrame({ now: 100, mediaTime: 1.5 })
    expect(last(renderer.draws)?.beauty).toBeUndefined()

    tracker.evaluation = { handle: createFakeSkinHandle(2, 1.6, 1280, 720), gain: 1 }
    src.emitFrame({ now: 116, mediaTime: 1.6 })
    expect(last(renderer.draws)?.beauty).toEqual({ kind: 'guided', strength: 0.7 })

    h.cleanup()
  })

  it.each([PlayerCoreType.Mp4, PlayerCoreType.Hls])(
    'samples immediately with force=true on %s seeked while playing and paints target frame as soon as mask arrives',
    (coreType) => {
      const h = createHarness()
      const src = createFakeSource({
        coreType,
        paused: false,
        mediaTime: 1.0,
      })

      h.pipeline.attach(src.source, h.host)
      h.pipeline.reconcile(h.desiredConfig({ beautySmoothing: 0.8 }))
      const tracker = h.trackers[0]
      const renderer = h.renderers[0]
      tracker.emitReady()

      tracker.evaluation = { handle: createFakeSkinHandle(1, 1.0), gain: 1 }
      src.emitFrame({ now: 100, mediaTime: 1.0 })
      const drawsBeforeSeek = renderer.draws.length
      expect(last(renderer.draws)?.beauty).toEqual({ kind: 'guided', strength: 0.8 })

      h.pipeline.holdSeekPresentation()
      src.seeking = true
      src.activeHandlers?.onSeeking()
      src.mediaTime = 12.5
      src.seeking = false
      const samplesBeforeSeeked = tracker.samples.length
      src.emitSeeked()

      expect(tracker.samples.length).toBe(samplesBeforeSeeked + 1)
      expect(last(tracker.samples)?.force).toBe(true)
      expect(last(tracker.samples)?.mediaTime).toBe(12.5)
      expect(renderer.draws).toHaveLength(drawsBeforeSeek)

      tracker.evaluation = { handle: createFakeSkinHandle(2, 12.5), gain: 1 }
      tracker.emitMask(true, 12.5)
      expect(renderer.draws).toHaveLength(drawsBeforeSeek + 1)
      expect(last(renderer.draws)?.beauty).toEqual({ kind: 'guided', strength: 0.8 })

      h.cleanup()
    },
  )

  it('activates pre-configured beauty once source portraitBeauty support becomes available', () => {
    const h = createHarness()
    const src = createFakeSource({
      coreType: PlayerCoreType.AvPlayer,
      capabilities: { portraitBeauty: false },
      canvas: document.createElement('canvas'),
      paused: true,
    })

    h.pipeline.attach(src.source, h.host)
    h.pipeline.reconcile(h.desiredConfig({ beautySmoothing: 0.65 }))
    expect(h.renderers).toHaveLength(0)
    expect(h.trackers).toHaveLength(0)
    expect(h.beautyStatuses).toEqual([])

    ;(src.source.capabilities as { portraitBeauty: boolean }).portraitBeauty = true
    h.pipeline.reconcile(h.desiredConfig({ beautySmoothing: 0.65 }))
    expect(h.renderers).toHaveLength(1)
    expect(h.trackers).toHaveLength(1)
    expect(last(h.beautyStatuses)).toBe('loading')

    const tracker = h.trackers[0]
    const renderer = h.renderers[0]
    tracker.emitReady()
    tracker.evaluation = { handle: createFakeSkinHandle(1, 1.5), gain: 1 }
    tracker.emitMask(true, 1.5)
    expect(last(renderer.draws)?.beauty).toEqual({ kind: 'guided', strength: 0.65 })
    expect(last(h.statuses)).toEqual({ kind: 'active', mode: 'beauty-guided' })

    ;(src.source.capabilities as { portraitBeauty: boolean }).portraitBeauty = false
    h.pipeline.reconcile(h.desiredConfig({ beautySmoothing: 0.65 }))
    expect(last(h.beautyStatuses)).toBe('off')
    expect(last(h.statuses)).toEqual({ kind: 'passthrough' })
    expect(renderer.canvas.hidden).toBe(true)

    h.cleanup()
  })
})

it('根据渲染错误码区分纹理尺寸，错误文案变化不会改变分类', () => {
  const h = createHarness()
  const src = createFakeSource()
  h.pipeline.attach(src.source, h.host)
  h.pipeline.reconcile(h.desiredConfig({ brightness: 20 }))
  h.renderers[0].nextDrawError = new VideoColorError('texture-too-large', 'size exceeded')
  src.emitFrame()
  expect(last(h.statuses)).toMatchObject({ kind: 'unavailable', reason: 'texture-too-large' })
  h.cleanup()
})
