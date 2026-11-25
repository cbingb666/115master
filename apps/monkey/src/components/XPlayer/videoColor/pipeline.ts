import type {
  BeautyDelegate,
  BeautyGanStatus,
  BeautySmoothingMode,
  BeautyStatus,
  GanSession,
  GanSessionCallbacks,
  RawSegmentation,
  SegmentationDebugInfo,
  SkinTracker,
  SkinTrackerCallbacks,
} from './beauty'
import type {
  BeautyPassInput,
  CompiledColorGrade,
  VideoColorRenderer,
} from './engine'
import type { CapturedFrame, FrameSourceHandlers, FrameTick, VideoFrameSource } from './frameSource'
import type { VideoColorMonitor } from './monitor'
import type {
  ActiveRenderMode,
  VideoColorLayerRole,
  VideoColorStatus,
  VideoColorTelemetry,
  VideoColorUnavailableReason,
} from './types'
import { createGanSession, createSkinTracker } from './beauty'
import { createVideoColorRenderer, NEUTRAL_COLOR_GRADE } from './engine'
import { createVideoColorMonitor } from './monitor'
import { VIDEO_COLOR_LAYER_ATTR } from './types'

export const IDLE_DISPOSE_DELAY_MS = 5000
export const CONTEXT_LOSS_WINDOW_MS = 10_000
export const MAX_CONTEXT_LOSSES_IN_WINDOW = 2
export const PRESENTATION_HANDOFF_TIMEOUT_MS = 750

const CROSS_ORIGIN_MESSAGE = '当前视频源跨域受限，无法应用色彩处理，已恢复原画'
const NO_WEBGL2_MESSAGE = '当前浏览器不支持 WebGL2，无法应用色彩处理，已恢复原画'
const CONTEXT_LOST_MESSAGE = 'WebGL2 上下文反复丢失，已恢复原画'
const CONTEXT_RESTORE_FAILED_MESSAGE = 'WebGL2 上下文恢复失败，已恢复原画'
const TEXTURE_TOO_LARGE_MESSAGE = '当前视频分辨率超出 WebGL2 纹理限制，已恢复原画'
const RENDER_ERROR_MESSAGE = '视频色彩渲染异常，已恢复原画'
const INIT_ERROR_MESSAGE = '无法初始化色彩渲染器，已恢复原画'

const LAYER_CANVAS_CLASS = 'pointer-events-none absolute inset-0 h-full w-full bg-black object-contain'

export interface PipelineDesiredConfig {
  readonly colorGrade: CompiledColorGrade
  readonly disabledHDR: boolean
  readonly panelOpen: boolean
  readonly beauty: {
    readonly mode: BeautySmoothingMode
    readonly smoothing: number
  }
  readonly debugVisible: boolean
}

export interface PipelineDependencies {
  readonly createRenderer?: (canvas: HTMLCanvasElement) => VideoColorRenderer
  readonly createSkinTracker?: (callbacks: SkinTrackerCallbacks) => SkinTracker
  readonly createGanSession?: (callbacks: GanSessionCallbacks) => GanSession
  readonly createMonitor?: (source: VideoFrameSource, publish: (stats: VideoColorTelemetry) => void) => VideoColorMonitor
  readonly createCanvas?: () => HTMLCanvasElement
  readonly now?: () => number
}

export interface PipelineEventSinks {
  readonly onStatusChange?: (status: VideoColorStatus) => void
  readonly onBeautyStatusChange?: (status: BeautyStatus) => void
  readonly onGanStatusChange?: (status: BeautyGanStatus) => void
  readonly onDelegateChange?: (delegate: BeautyDelegate | undefined) => void
  readonly onTelemetry?: (stats: VideoColorTelemetry | undefined) => void
  readonly onSegmentationPreview?: (segmentation: RawSegmentation, info: SegmentationDebugInfo) => void
  readonly logWarn?: (message: string, error?: unknown) => void
}

export interface VideoColorPipeline {
  attach: (source: VideoFrameSource | undefined, host: HTMLElement | null) => void
  resetSource: () => void
  reconcile: (desired: PipelineDesiredConfig) => void
  holdSeekPresentation: () => void
  dispose: () => void
}

interface SurfaceState {
  readonly canvas: HTMLCanvasElement
  readonly renderer: VideoColorRenderer
  readonly onContextLost: (event: Event) => void
  readonly onContextRestored: () => void
  contextLost: boolean
  lastUploadedSkinVersion: number
}

type PresentationPhase = 'preparing' | 'seeking' | 'sampling'
type PresentationOrigin = 'pause' | 'seek' | 'resize'

interface PresentationHandoff {
  phase: PresentationPhase
  origin: PresentationOrigin
  readonly heldMode: BeautySmoothingMode
  readonly timeout: ReturnType<typeof setTimeout>
}

interface FrameGeometry {
  readonly width: number
  readonly height: number
}

interface UnavailableState {
  readonly reason: VideoColorUnavailableReason
  readonly message: string
}

function isSecurityError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'SecurityError')
    return true
  return typeof error === 'object'
    && error !== null
    && 'name' in error
    && (error as { name?: unknown }).name === 'SecurityError'
}

function classifyInitError(error: unknown): UnavailableState {
  if (error instanceof Error && /webgl2/i.test(error.message) && /上下文|context|支持|support/i.test(error.message))
    return { reason: 'no-webgl2', message: NO_WEBGL2_MESSAGE }
  return { reason: 'render-error', message: INIT_ERROR_MESSAGE }
}

function classifyRenderError(error: unknown): UnavailableState {
  if (isSecurityError(error))
    return { reason: 'cross-origin', message: CROSS_ORIGIN_MESSAGE }
  if (error instanceof Error && /纹理限制|texture/i.test(error.message))
    return { reason: 'texture-too-large', message: TEXTURE_TOO_LARGE_MESSAGE }
  return { reason: 'render-error', message: RENDER_ERROR_MESSAGE }
}

function isSameStatus(a: VideoColorStatus, b: VideoColorStatus): boolean {
  if (a.kind !== b.kind)
    return false
  if (a.kind === 'active' && b.kind === 'active')
    return a.mode === b.mode
  if (a.kind === 'unavailable' && b.kind === 'unavailable')
    return a.reason === b.reason && a.message === b.message
  return true
}

export function createVideoColorPipeline(
  sinks: PipelineEventSinks = {},
  deps: PipelineDependencies = {},
): VideoColorPipeline {
  const createRenderer = deps.createRenderer ?? createVideoColorRenderer
  const createTracker = deps.createSkinTracker ?? createSkinTracker
  const createGan = deps.createGanSession ?? createGanSession
  const createMonitor = deps.createMonitor ?? createVideoColorMonitor
  const createCanvas = deps.createCanvas ?? (() => document.createElement('canvas'))
  const getNow = deps.now ?? (() => performance.now())

  let disposed = false
  let source: VideoFrameSource | undefined
  let host: HTMLElement | null = null
  let desired: PipelineDesiredConfig = {
    colorGrade: NEUTRAL_COLOR_GRADE,
    disabledHDR: false,
    panelOpen: false,
    beauty: {
      mode: 'guided',
      smoothing: 0,
    },
    debugVisible: false,
  }

  let surface: SurfaceState | undefined
  let surfaceUnavailable: UnavailableState | undefined
  let idleDisposeTimer: ReturnType<typeof setTimeout> | undefined
  let contextLossTimestamps: number[] = []
  let intentionallyDisposingSurface = false

  let skinTracker: SkinTracker | undefined
  let beautyFailed = false
  let ganSession: GanSession | undefined
  let ganFallback = false

  let monitor: VideoColorMonitor | undefined
  let unsubscribeSource: (() => void) | undefined

  let displayedMediaTime: number | undefined
  let lastRenderedGeometry: FrameGeometry | undefined
  let presentationHandoff: PresentationHandoff | undefined

  let emittedStatus: VideoColorStatus = { kind: 'passthrough' }
  let emittedBeautyStatus: BeautyStatus = 'off'
  let emittedGanStatus: BeautyGanStatus = 'idle'

  function emitStatus(next: VideoColorStatus) {
    if (isSameStatus(emittedStatus, next))
      return
    emittedStatus = next
    sinks.onStatusChange?.(next)
  }

  function emitBeautyStatus(next: BeautyStatus) {
    if (emittedBeautyStatus === next)
      return
    emittedBeautyStatus = next
    sinks.onBeautyStatusChange?.(next)
  }

  function emitGanStatus(next: BeautyGanStatus) {
    if (emittedGanStatus === next)
      return
    emittedGanStatus = next
    sinks.onGanStatusChange?.(next)
  }

  function wantsBeauty(): boolean {
    return Boolean(
      source?.capabilities.portraitBeauty
      && desired.beauty.smoothing > 0
      && !beautyFailed,
    )
  }

  function wantsWebGL(): boolean {
    return Boolean(desired.colorGrade.isEffective || desired.disabledHDR || wantsBeauty())
  }

  function wantsSegmentation(): boolean {
    return Boolean(
      source?.capabilities.portraitBeauty
      && (desired.beauty.smoothing > 0 || desired.debugVisible)
      && !beautyFailed,
    )
  }

  function deriveActiveMode(beautyPass?: BeautyPassInput): ActiveRenderMode {
    if (beautyPass?.kind === 'gan')
      return 'beauty-gan'
    if (beautyPass?.kind === 'guided')
      return 'beauty-guided'
    if (desired.colorGrade.isEffective)
      return 'color-grading'
    return 'sdr-passthrough'
  }

  function clearIdleDisposeTimer() {
    if (idleDisposeTimer !== undefined) {
      globalThis.clearTimeout(idleDisposeTimer)
      idleDisposeTimer = undefined
    }
  }

  function scheduleIdleDispose() {
    if (idleDisposeTimer !== undefined || !surface)
      return
    idleDisposeTimer = globalThis.setTimeout(() => {
      idleDisposeTimer = undefined
      if (!disposed && !wantsWebGL() && !desired.panelOpen)
        disposeSurface()
    }, IDLE_DISPOSE_DELAY_MS)
  }

  function clearPresentation() {
    if (!presentationHandoff)
      return false
    globalThis.clearTimeout(presentationHandoff.timeout)
    presentationHandoff = undefined
    return true
  }

  function cancelPresentation() {
    if (clearPresentation() && surface && !desired.colorGrade.isEffective && !desired.disabledHDR)
      surface.canvas.hidden = true
  }

  function releasePresentation() {
    if (clearPresentation() && !paintCurrentFrame() && surface && !desired.colorGrade.isEffective && !desired.disabledHDR)
      surface.canvas.hidden = true
  }

  function holdPresentation(phase: PresentationPhase, origin: PresentationOrigin) {
    const canvas = surface?.canvas
    const currentMode = canvas?.dataset.beautySmoothing
    if (
      !source
      || !wantsBeauty()
      || !canvas
      || canvas.hidden
      || (currentMode !== 'guided' && currentMode !== 'gan')
    ) {
      return false
    }

    const nextPhase = phase === 'sampling' && presentationHandoff && presentationHandoff.phase !== 'sampling'
      ? presentationHandoff.phase
      : phase
    const nextOrigin = presentationHandoff?.origin === 'seek' ? 'seek' : origin
    const heldMode = presentationHandoff?.heldMode ?? currentMode
    clearPresentation()
    presentationHandoff = {
      phase: nextPhase,
      origin: nextOrigin,
      heldMode,
      timeout: globalThis.setTimeout(releasePresentation, PRESENTATION_HANDOFF_TIMEOUT_MS),
    }
    return true
  }

  function blocksPresentationFrame() {
    return presentationHandoff !== undefined && presentationHandoff.phase !== 'sampling'
  }

  function cancelPendingSeek() {
    cancelPresentation()
  }

  function disposeSurface() {
    clearIdleDisposeTimer()
    const current = surface
    if (!current)
      return
    surface = undefined
    intentionallyDisposingSurface = true
    try {
      current.canvas.removeEventListener('webglcontextlost', current.onContextLost)
      current.canvas.removeEventListener('webglcontextrestored', current.onContextRestored)
      current.renderer.dispose()
      current.canvas.remove()
    }
    finally {
      intentionallyDisposingSurface = false
    }
  }

  function markSurfaceUnavailable(reason: VideoColorUnavailableReason, message: string, error?: unknown) {
    surfaceUnavailable = { reason, message }
    cancelPendingSeek()
    disposeSurface()
    sinks.logWarn?.(message, error)
    emitStatus({ kind: 'unavailable', reason, message })
    reconcileFrameSubscription()
  }

  function createSurface(targetHost: HTMLElement): boolean {
    const canvas = createCanvas()
    canvas.className = LAYER_CANVAS_CLASS
    canvas.setAttribute('aria-hidden', 'true')
    canvas.setAttribute(VIDEO_COLOR_LAYER_ATTR, 'output' satisfies VideoColorLayerRole)
    canvas.hidden = true

    let renderer: VideoColorRenderer
    try {
      renderer = createRenderer(canvas)
    }
    catch (error) {
      const classified = classifyInitError(error)
      markSurfaceUnavailable(classified.reason, classified.message, error)
      return false
    }

    const onContextLost = (event: Event) => {
      if (disposed || intentionallyDisposingSurface || !surface || surface.canvas !== canvas)
        return
      const now = getNow()
      contextLossTimestamps = contextLossTimestamps.filter(ts => now - ts <= CONTEXT_LOSS_WINDOW_MS)
      contextLossTimestamps.push(now)
      if (contextLossTimestamps.length >= MAX_CONTEXT_LOSSES_IN_WINDOW) {
        markSurfaceUnavailable('context-lost', CONTEXT_LOST_MESSAGE)
        return
      }
      event.preventDefault()
      surface.contextLost = true
      surface.canvas.hidden = true
      cancelPendingSeek()
      emitStatus({ kind: 'recovering' })
    }

    const onContextRestored = () => {
      if (disposed || !surface || surface.canvas !== canvas)
        return
      try {
        surface.renderer.restore()
      }
      catch (error) {
        markSurfaceUnavailable('context-lost', CONTEXT_RESTORE_FAILED_MESSAGE, error)
        return
      }
      surface.contextLost = false
      surface.lastUploadedSkinVersion = -1
      if (!wantsWebGL()) {
        surface.canvas.hidden = true
        surface.renderer.trimMemory()
        emitStatus({ kind: 'passthrough' })
        if (!desired.panelOpen)
          scheduleIdleDispose()
        return
      }
      if (!paintCurrentFrame() && !surfaceUnavailable && surface && !surface.contextLost)
        emitStatus({ kind: 'active', mode: deriveActiveMode() })
    }

    canvas.addEventListener('webglcontextlost', onContextLost)
    canvas.addEventListener('webglcontextrestored', onContextRestored)
    targetHost.append(canvas)
    surface = {
      canvas,
      renderer,
      onContextLost,
      onContextRestored,
      contextLost: false,
      lastUploadedSkinVersion: -1,
    }
    return true
  }

  function handleBeautyError(error: unknown) {
    if (disposed || beautyFailed)
      return
    beautyFailed = true
    cancelPendingSeek()
    if (ganSession) {
      ganSession.dispose()
      ganSession = undefined
    }
    emitGanStatus('idle')
    if (skinTracker) {
      skinTracker.dispose()
      skinTracker = undefined
    }
    sinks.onDelegateChange?.(undefined)
    emitBeautyStatus('unavailable')
    sinks.logWarn?.('人像美颜不可用，已保持色彩处理运行', error)
    reconcileInternal(true)
  }

  function handleGanFallback(error: unknown) {
    if (disposed || ganFallback)
      return
    ganFallback = true
    if (ganSession) {
      ganSession.dispose()
      ganSession = undefined
    }
    emitGanStatus('fallback')
    sinks.logWarn?.('GAN 磨皮不可用，已改用引导滤波', error)
    if (source?.isPaused())
      presentPausedFrame()
  }

  function invalidateFrameState() {
    displayedMediaTime = undefined
    lastRenderedGeometry = undefined
    skinTracker?.invalidate()
    ganSession?.invalidate()
    if (surface && !surface.contextLost) {
      surface.renderer.setSkin(undefined)
      surface.lastUploadedSkinVersion = 0
      surface.canvas.dataset.beautyFace = 'false'
    }
    if (wantsBeauty() && skinTracker?.isReady())
      emitBeautyStatus('searching')
  }

  function beginGeometryHandoff() {
    holdPresentation('sampling', 'resize')
    invalidateFrameState()
  }

  function captureFrameSafely(): CapturedFrame | undefined {
    if (!source)
      return undefined
    try {
      return source.captureCurrentFrame()
    }
    catch (error) {
      if (isSecurityError(error)) {
        markSurfaceUnavailable('cross-origin', CROSS_ORIGIN_MESSAGE, error)
        return undefined
      }
      throw error
    }
  }

  function drawCapturedFrame(captured: CapturedFrame, mediaTime: number): boolean {
    if (disposed || !source || !surface || surface.contextLost || !wantsWebGL() || blocksPresentationFrame())
      return false

    const activeSurface = surface
    const paused = source.isPaused()
    const beautyActive = wantsBeauty()
    if (
      lastRenderedGeometry
      && (lastRenderedGeometry.width !== captured.width || lastRenderedGeometry.height !== captured.height)
    ) {
      beginGeometryHandoff()
      if (paused)
        syncPausedAnalysis(captured)
    }
    const presentation = presentationHandoff
    let beautyPass: BeautyPassInput | undefined

    try {
      if (beautyActive && skinTracker) {
        const evaluation = skinTracker.resolveForRender(
          captured.maskPresentationTime ?? mediaTime,
          paused,
          presentation !== undefined,
        )
        const maskMatchesGeometry = evaluation.handle !== undefined
          && (
            evaluation.handle.sourceWidth === undefined
            || (evaluation.handle.sourceWidth === captured.width && evaluation.handle.sourceHeight === captured.height)
          )
        if (maskMatchesGeometry && evaluation.handle && evaluation.gain > 0) {
          const strength = desired.beauty.smoothing * evaluation.gain
          if (strength > 0) {
            if (activeSurface.lastUploadedSkinVersion !== evaluation.handle.version) {
              activeSurface.renderer.setSkin(evaluation.handle.source)
              activeSurface.lastUploadedSkinVersion = evaluation.handle.version
            }
            if (desired.beauty.mode === 'gan' && ganSession && ganSession.getStatus() === 'ready') {
              const residual = ganSession.resolveOrSchedule({
                source: captured.image,
                videoFrame: captured.videoFrame,
                width: captured.width,
                height: captured.height,
                mediaTime,
                maskPresentationTime: captured.maskPresentationTime,
                skinHandle: evaluation.handle,
                revision: skinTracker.getRevision(),
                paused,
              })
              beautyPass = residual
                ? { kind: 'gan', strength, residual }
                : { kind: 'guided', strength }
            }
            else {
              beautyPass = { kind: 'guided', strength }
            }
          }
        }
      }
      else if (activeSurface.lastUploadedSkinVersion !== 0) {
        activeSurface.renderer.setSkin(undefined)
        activeSurface.lastUploadedSkinVersion = 0
      }

      if (presentation) {
        if (!beautyPass && (paused || presentation.origin !== 'pause'))
          return false
        if (
          paused
          && presentation.heldMode === 'gan'
          && desired.beauty.mode === 'gan'
          && ganSession?.getStatus() === 'ready'
          && !ganFallback
          && beautyPass?.kind !== 'gan'
        ) {
          return false
        }
      }

      const startedAt = monitor ? getNow() : 0
      activeSurface.renderer.draw({
        source: captured.image,
        width: captured.width,
        height: captured.height,
        colorGrade: desired.colorGrade,
        matchMacVideoOverlay: source.capabilities.matchMacVideoOverlay,
        beauty: beautyPass,
      })
      if (monitor) {
        monitor.recordDuration('submissionMs', getNow() - startedAt)
        monitor.recordDraw()
      }
      lastRenderedGeometry = { width: captured.width, height: captured.height }
      clearPresentation()
      activeSurface.canvas.hidden = false
      if (beautyPass)
        activeSurface.canvas.dataset.beautySmoothing = beautyPass.kind
      else
        delete activeSurface.canvas.dataset.beautySmoothing

      if (beautyActive) {
        if (beautyPass)
          emitBeautyStatus('active')
        else if (skinTracker?.isReady())
          emitBeautyStatus('searching')
      }
      emitStatus({ kind: 'active', mode: deriveActiveMode(beautyPass) })
      return true
    }
    catch (error) {
      const classified = classifyRenderError(error)
      markSurfaceUnavailable(classified.reason, classified.message, error)
      return false
    }
  }

  function paintCurrentFrame(): boolean {
    if (!source || !surface || surface.contextLost || !wantsWebGL())
      return false
    const captured = captureFrameSafely()
    if (!captured)
      return false
    try {
      displayedMediaTime = captured.mediaTime
      return drawCapturedFrame(captured, captured.mediaTime)
    }
    finally {
      captured.release()
    }
  }

  function syncPausedAnalysis(providedFrame?: CapturedFrame) {
    if (disposed || !source || !skinTracker || !wantsSegmentation())
      return
    if (!source.isPaused() || source.isSeeking() || blocksPresentationFrame())
      return
    if (!skinTracker.isReady())
      return

    if (!providedFrame && displayedMediaTime !== undefined) {
      const maskPresentationTime = source.getMaskPresentationTime?.()
      const dims = source.getDimensions()
      if (dims.width <= 0 || dims.height <= 0)
        return
      if (!skinTracker.needsPausedSample(displayedMediaTime, maskPresentationTime, dims.width, dims.height))
        return
    }

    const ownCapture = providedFrame ? undefined : captureFrameSafely()
    const frame = providedFrame ?? ownCapture
    if (!frame)
      return
    try {
      if (frame.width <= 0 || frame.height <= 0)
        return
      const mediaTime = frame.mediaTime
      displayedMediaTime ??= mediaTime
      if (!skinTracker.needsPausedSample(mediaTime, frame.maskPresentationTime, frame.width, frame.height))
        return
      skinTracker.sample({
        now: getNow(),
        source: frame.image,
        width: frame.width,
        height: frame.height,
        mediaTime,
        maskPresentationTime: frame.maskPresentationTime,
        playbackRate: source.getPlaybackRate(),
        measurePerformance: monitor !== undefined || desired.debugVisible,
        force: true,
      })
    }
    finally {
      ownCapture?.release()
    }
  }

  function presentPausedFrame(): boolean {
    if (disposed || !source || !source.isPaused() || source.isSeeking() || !source.isReady())
      return false
    return paintCurrentFrame()
  }

  function handleCurrentData() {
    if (!wantsWebGL())
      displayedMediaTime = undefined
    presentPausedFrame()
    syncPausedAnalysis()
  }

  function handleFrame(tick: FrameTick) {
    if (disposed || !source || source.isSeeking() || blocksPresentationFrame())
      return

    const needsDraw = Boolean(wantsWebGL() && surface && !surface.contextLost)
    const needsSample = Boolean(skinTracker && wantsSegmentation())
    if (!needsDraw && !needsSample) {
      monitor?.recordFrame(tick.presentedFrames)
      return
    }

    const captured = captureFrameSafely()
    if (!captured) {
      monitor?.recordFrame(tick.presentedFrames)
      return
    }
    try {
      /** A late callback can capture a newer video frame than its original notification. */
      const mediaTime = captured.videoFrame ? captured.mediaTime : tick.mediaTime
      if (captured.videoFrame && tick.presentedFrames !== undefined && mediaTime < tick.mediaTime - 0.001) {
        monitor?.recordFrame(tick.presentedFrames)
        return
      }
      displayedMediaTime = mediaTime
      monitor?.recordFrame(tick.presentedFrames)

      if (needsDraw)
        drawCapturedFrame(captured, mediaTime)

      if (needsSample && skinTracker) {
        if (source.isPaused()) {
          syncPausedAnalysis(captured)
        }
        else {
          skinTracker.sample({
            now: tick.now,
            source: captured.image,
            width: captured.width,
            height: captured.height,
            mediaTime,
            maskPresentationTime: captured.maskPresentationTime,
            playbackRate: source.getPlaybackRate(),
            measurePerformance: monitor !== undefined || desired.debugVisible,
          })
        }
      }
    }
    finally {
      captured.release()
    }
  }

  const frameHandlers: FrameSourceHandlers = {
    onFrame: handleFrame,
    onSeeking() {
      monitor?.onPlaybackEvent('reset')
      if (!holdPresentation('seeking', 'seek') && surface && wantsBeauty() && !desired.colorGrade.isEffective && !desired.disabledHDR)
        surface.canvas.hidden = true
      invalidateFrameState()
    },
    onSeeked() {
      if (!source || source.isSeeking())
        return
      if (presentationHandoff) {
        presentationHandoff.phase = 'sampling'
        if (source.isPaused()) {
          syncPausedAnalysis()
        }
        else if (skinTracker && wantsSegmentation() && source.isReady()) {
          const captured = captureFrameSafely()
          if (captured) {
            try {
              displayedMediaTime = captured.mediaTime
              skinTracker.sample({
                now: getNow(),
                source: captured.image,
                width: captured.width,
                height: captured.height,
                mediaTime: captured.mediaTime,
                maskPresentationTime: captured.maskPresentationTime,
                playbackRate: source.getPlaybackRate(),
                measurePerformance: monitor !== undefined || desired.debugVisible,
                force: true,
              })
            }
            finally {
              captured.release()
            }
          }
        }
        return
      }
      if (!source.isPaused()) {
        paintCurrentFrame()
        return
      }
      handleCurrentData()
    },
    onCurrentData: handleCurrentData,
    onPause() {
      monitor?.onPlaybackEvent('pause')
      if (presentationHandoff?.phase === 'preparing')
        presentationHandoff.phase = 'sampling'
      holdPresentation('sampling', 'pause')
      handleCurrentData()
    },
    onPlay() {
      monitor?.onPlaybackEvent('reset')
    },
    onResize() {
      monitor?.onPlaybackEvent('reset')
      beginGeometryHandoff()
      if (source?.isPaused())
        handleCurrentData()
    },
    onReset() {
      monitor?.onPlaybackEvent('reset')
      cancelPendingSeek()
      invalidateFrameState()
      if (surfaceUnavailable) {
        surfaceUnavailable = undefined
        contextLossTimestamps = []
        reconcileInternal(true)
      }
    },
  }

  function reconcileFrameSubscription() {
    const needsSubscription = Boolean(
      source
      && ((wantsWebGL() && !surfaceUnavailable) || wantsSegmentation() || desired.debugVisible),
    )
    if (needsSubscription && !unsubscribeSource && source) {
      unsubscribeSource = source.subscribe(frameHandlers)
    }
    else if (!needsSubscription && unsubscribeSource) {
      const stop = unsubscribeSource
      unsubscribeSource = undefined
      stop()
    }
  }

  function reconcileMonitor(resetForModeChange: boolean) {
    const needsMonitor = Boolean(source && desired.debugVisible)
    if (needsMonitor && !monitor && source) {
      monitor = createMonitor(source, stats => sinks.onTelemetry?.(stats))
    }
    else if (!needsMonitor && monitor) {
      monitor.dispose()
      monitor = undefined
      sinks.onTelemetry?.(undefined)
    }
    else if (resetForModeChange && monitor) {
      monitor.reset()
    }
  }

  function reconcileSkinTracker() {
    const needsSeg = wantsSegmentation()
    if (needsSeg) {
      if (!skinTracker) {
        try {
          skinTracker = createTracker({
            getPlaybackState: () => ({
              presentTime: source?.getMaskPresentationTime?.() ?? displayedMediaTime ?? source?.getMediaTime() ?? 0,
              paused: source?.isPaused() ?? true,
            }),
            onReady() {
              if (disposed)
                return
              if (wantsBeauty())
                emitBeautyStatus('searching')
              syncPausedAnalysis()
            },
            onAccepted() {
              if (!disposed)
                syncPausedAnalysis()
            },
            onDelegate(delegate) {
              if (!disposed)
                sinks.onDelegateChange?.(delegate)
            },
            onMask(event) {
              if (disposed || !source)
                return
              if (event.elapsedMs !== undefined)
                monitor?.recordDuration('segmentationMs', event.elapsedMs)
              if (!event.accepted)
                return
              if (surface && !surface.contextLost)
                surface.canvas.dataset.beautyFace = String(event.hasFace)
              const paused = source.isPaused()
              const pausedTime = displayedMediaTime ?? source.getMediaTime()
              const maskPresentationTime = source.getMaskPresentationTime?.()
              const { width, height } = source.getDimensions()
              if (presentationHandoff?.phase === 'sampling' && !event.hasFace
                && (!paused || skinTracker?.isSyncedForMediaTime(pausedTime, maskPresentationTime, width, height))) {
                releasePresentation()
              }
              else if (paused && wantsBeauty()) {
                if (!presentationHandoff && skinTracker?.needsPausedSample(pausedTime, maskPresentationTime, width, height))
                  holdPresentation('sampling', 'pause')
                presentPausedFrame()
              }
              else if (!paused && presentationHandoff?.phase === 'sampling' && presentationHandoff.origin === 'seek' && event.hasFace && wantsBeauty()) {
                paintCurrentFrame()
              }
            },
            onSegmentation(segmentation, info) {
              if (!disposed && desired.debugVisible)
                sinks.onSegmentationPreview?.(segmentation, info)
            },
            onError: handleBeautyError,
          })
        }
        catch (error) {
          handleBeautyError(error)
          return
        }
      }
      skinTracker.setOptions({
        needSkinMask: desired.beauty.smoothing > 0,
        needDebugSegmentation: desired.debugVisible,
      })
    }
    else if (skinTracker) {
      skinTracker.dispose()
      skinTracker = undefined
      sinks.onDelegateChange?.(undefined)
    }

    if (!source?.capabilities.portraitBeauty || desired.beauty.smoothing <= 0) {
      emitBeautyStatus('off')
    }
    else if (beautyFailed) {
      emitBeautyStatus('unavailable')
    }
    else if (!skinTracker || !skinTracker.isReady()) {
      emitBeautyStatus('loading')
    }
    else if (emittedBeautyStatus === 'off' || emittedBeautyStatus === 'loading' || emittedBeautyStatus === 'unavailable') {
      emitBeautyStatus('searching')
    }
  }

  function reconcileGanSession() {
    const ganRequested = wantsBeauty() && desired.beauty.mode === 'gan'
    if (ganRequested && !ganFallback) {
      if (!ganSession) {
        try {
          ganSession = createGan({
            onStatus(status) {
              if (disposed)
                return
              emitGanStatus(status)
              if (status === 'ready' && source?.isPaused())
                presentPausedFrame()
            },
            onFallback: handleGanFallback,
            onTimings(inferenceMs, frameMs) {
              if (disposed)
                return
              monitor?.recordDuration('ganInferenceMs', inferenceMs)
              monitor?.recordDuration('ganFrameMs', frameMs)
            },
            onPausedReady() {
              if (!disposed && source?.isPaused())
                presentPausedFrame()
            },
          })
        }
        catch (error) {
          handleGanFallback(error)
        }
      }
      return
    }

    if (ganSession) {
      ganSession.dispose()
      ganSession = undefined
    }
    emitGanStatus(ganRequested && ganFallback ? 'fallback' : 'idle')
  }

  function reconcileSurface(visualChanged: boolean) {
    const needsWebGL = wantsWebGL()
    if (!needsWebGL) {
      cancelPendingSeek()
      if (surface) {
        const wasVisible = !surface.canvas.hidden
        surface.canvas.hidden = true
        if (!surface.contextLost && (wasVisible || visualChanged))
          surface.renderer.trimMemory()
        if (desired.panelOpen)
          clearIdleDisposeTimer()
        else
          scheduleIdleDispose()
      }
      emitStatus({ kind: 'passthrough' })
      return
    }

    clearIdleDisposeTimer()
    if (surfaceUnavailable) {
      emitStatus({
        kind: 'unavailable',
        reason: surfaceUnavailable.reason,
        message: surfaceUnavailable.message,
      })
      return
    }
    if (!source || !host) {
      emitStatus({ kind: 'passthrough' })
      return
    }

    let createdNow = false
    if (!surface)
      createdNow = createSurface(host)

    if (!surface)
      return

    if (surface.contextLost) {
      emitStatus({ kind: 'recovering' })
      return
    }

    const clearSkin = !wantsBeauty() && surface.lastUploadedSkinVersion !== 0
    if (clearSkin) {
      surface.renderer.setSkin(undefined)
      surface.lastUploadedSkinVersion = 0
    }

    if (presentationHandoff) {
      if (visualChanged && source.isPaused() && desired.beauty.mode === 'guided')
        presentPausedFrame()
      return
    }

    if (createdNow || visualChanged || clearSkin || surface.canvas.hidden) {
      if (source.isPaused()) {
        const painted = presentPausedFrame()
        if (!painted && !surfaceUnavailable && surface && !surface.contextLost)
          emitStatus({ kind: 'active', mode: deriveActiveMode() })
      }
      else if (createdNow || surface.canvas.hidden) {
        const painted = paintCurrentFrame()
        if (!painted && !surfaceUnavailable && surface && !surface.contextLost)
          emitStatus({ kind: 'active', mode: deriveActiveMode() })
      }
      else if (!wantsBeauty() || emittedStatus.kind !== 'active') {
        emitStatus({ kind: 'active', mode: deriveActiveMode() })
      }
    }
  }

  function reconcileInternal(visualChanged: boolean, resetMonitorForModeChange = false) {
    if (!wantsBeauty())
      cancelPresentation()
    reconcileMonitor(resetMonitorForModeChange)
    reconcileSkinTracker()
    reconcileGanSession()
    reconcileSurface(visualChanged)
    reconcileFrameSubscription()
    if (source?.isPaused() && skinTracker && wantsSegmentation())
      syncPausedAnalysis()
  }

  function detachCurrent() {
    cancelPendingSeek()
    clearIdleDisposeTimer()
    if (unsubscribeSource) {
      const stop = unsubscribeSource
      unsubscribeSource = undefined
      stop()
    }
    if (monitor) {
      monitor.dispose()
      monitor = undefined
      sinks.onTelemetry?.(undefined)
    }
    if (ganSession) {
      ganSession.dispose()
      ganSession = undefined
      emitGanStatus('idle')
    }
    if (skinTracker) {
      skinTracker.dispose()
      skinTracker = undefined
      sinks.onDelegateChange?.(undefined)
    }
    disposeSurface()
    surfaceUnavailable = undefined
    contextLossTimestamps = []
    beautyFailed = false
    ganFallback = false
    displayedMediaTime = undefined
    lastRenderedGeometry = undefined
  }

  return {
    attach(nextSource, nextHost) {
      if (disposed)
        return
      if (nextSource === source && nextHost === host)
        return
      detachCurrent()
      source = nextSource
      host = nextHost
      reconcileInternal(true)
    },

    resetSource() {
      if (disposed || !source)
        return
      frameHandlers.onReset()
    },

    reconcile(nextDesired) {
      if (disposed)
        return
      const prevDesired = desired
      if (nextDesired.beauty.smoothing <= 0) {
        beautyFailed = false
        ganFallback = false
      }
      if (nextDesired.beauty.mode !== 'gan')
        ganFallback = false

      desired = nextDesired
      const visualChanged = prevDesired.colorGrade !== nextDesired.colorGrade
        || prevDesired.disabledHDR !== nextDesired.disabledHDR
        || prevDesired.beauty.mode !== nextDesired.beauty.mode
        || prevDesired.beauty.smoothing !== nextDesired.beauty.smoothing
      const modeChanged = prevDesired.beauty.mode !== nextDesired.beauty.mode

      reconcileInternal(visualChanged, modeChanged)
    },

    holdSeekPresentation() {
      if (!disposed && !presentationHandoff)
        holdPresentation('preparing', 'seek')
    },

    dispose() {
      if (disposed)
        return
      disposed = true
      detachCurrent()
      source = undefined
      host = null
    },
  }
}
