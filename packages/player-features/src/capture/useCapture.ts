import type { PlaybackCore, VideoSource } from '@115master/player-session'
import type { ComputedRef, Ref, ShallowRef } from 'vue'
import type { SubtitleAppearance } from '../preferences/subtitleAppearance.js'
import type { VideoColorPreviewHandle } from '../videoColor/useVideoColor.js'
import type { ScreenshotTimestampTracker } from './format.js'
import type { GifWorkerFrame } from './gifWorkerClient.js'
import type {
  CaptureAdapter,
  CaptureClipCapabilities,
  CaptureClipFormat,
  CaptureClipRange,
  CaptureDecodedFrame,
  CaptureRangeValidation,
  CaptureResultItem,
  CaptureSubtitleSample,
  CaptureTaskState,
  CaptureTransformState,
  GifQualityPreset,
} from './types.js'
import { PlayerCoreType } from '@115master/player-session'
import { computed, onScopeDispose, readonly, shallowRef, watch } from 'vue'
import { DEFAULT_SUBTITLE_APPEARANCE } from '../preferences/subtitleAppearance.js'
import { copyPngBlobToClipboard, downloadBlobUrl } from './download.js'
import {
  buildClipFilename,
  buildGifFilename,
  buildScreenshotFilename,
} from './format.js'
import {
  canvasToPngBlob,
  isCanvasTransparentBlank,
  isSecurityError,
  renderCompositeFrame,
} from './frameCompositor.js'
import { encodeGifInWorker } from './gifWorkerClient.js'
import {
  clampClipRangeEnd,
  clampClipRangeStart,
  computeDefaultClipRange,
  getClipDuration,
  isHlsSource,
  resolveVideoClipCapabilities,
  setClipEndFromPlayhead,
  setClipStartFromPlayhead,
  validateClipRange,
} from './range.js'
import {
  CLIP_DONE_DOCK_AUTO_HIDE_MS,
  GIF_QUALITY_PRESETS,
  QUICK_GIF_MAX_DURATION_MS,
  QUICK_GIF_MIN_DURATION_MS,
  SHUTTER_FLASH_DURATION_MS,
} from './types.js'

const CORS_RESTRICTED_MESSAGE = '当前原画播放模式受浏览器跨域限制，无法直接截取画面；请切换至 AvPlayer / 1080P 转码画质重试'
const CLIP_LOOP_CHECK_INTERVAL_MS = 80
const RECORDING_UI_STEP_MS = 200
const PROGRESS_UI_THROTTLE_MS = 80

export interface CaptureHudNotifier {
  show: (notice: { key: string, title: string, value?: string | number, duration?: number }) => void
}

export interface UseCaptureOptions {
  readonly mediaId: () => string
  readonly videoTitle: () => string | undefined
  readonly playerCore: Readonly<Ref<PlaybackCore | undefined>>
  readonly sources: Readonly<Ref<readonly VideoSource[]>>
  readonly currentSource: Readonly<Ref<VideoSource | null>>
  readonly fatalError: Readonly<Ref<unknown>>
  readonly isInterrupted: Readonly<Ref<boolean>>
  readonly isPip: Readonly<Ref<boolean>>
  readonly transform: {
    readonly rotate: Readonly<Ref<number>>
    readonly flipX: Readonly<Ref<boolean>>
    readonly flipY: Readonly<Ref<boolean>>
  }
  readonly videoColor: {
    readonly isModified: Readonly<Ref<boolean>>
    readonly preview: VideoColorPreviewHandle
  }
  readonly hasActiveSubtitle: Readonly<Ref<boolean>>
  readonly subtitleAppearance: () => SubtitleAppearance | undefined
  readonly getSubtitleAtTime: (time: number) => CaptureSubtitleSample | null
  readonly autoSaveScreenshot: Readonly<Ref<boolean>>
  readonly includeSubtitle: Ref<boolean>
  readonly gifPreset: Ref<GifQualityPreset>
  readonly hud: CaptureHudNotifier
  readonly wakeControls: () => void
  readonly adapter?: () => CaptureAdapter | undefined
}

export interface CaptureContext {
  readonly canCapture: ComputedRef<boolean>
  readonly isCorsRestricted: ComputedRef<boolean>
  readonly isBusy: ComputedRef<boolean>
  readonly isRecordingGif: ComputedRef<boolean>
  readonly hasActiveDock: ComputedRef<boolean>
  readonly hasActiveSubtitle: Readonly<Ref<boolean>>
  readonly autoSaveScreenshot: Readonly<Ref<boolean>>
  readonly includeSubtitle: Ref<boolean>
  readonly gifPreset: Ref<GifQualityPreset>
  readonly task: Readonly<ShallowRef<CaptureTaskState>>
  readonly resultCard: Readonly<ShallowRef<CaptureResultItem | null>>
  readonly shutterFlashActive: Readonly<ShallowRef<boolean>>
  readonly clipModeActive: Readonly<ShallowRef<boolean>>
  readonly clipRange: Readonly<ShallowRef<CaptureClipRange>>
  readonly clipDuration: ComputedRef<number>
  readonly clipFormat: ShallowRef<CaptureClipFormat>
  readonly clipLooping: Readonly<ShallowRef<boolean>>
  readonly clipDraggingHandle: Readonly<ShallowRef<'start' | 'end' | null>>
  readonly clipDragTime: Readonly<ShallowRef<number | null>>
  readonly clipSelectedSourceUrl: ShallowRef<string | undefined>
  readonly videoClipCapabilities: ComputedRef<CaptureClipCapabilities>
  readonly clipValidation: ComputedRef<CaptureRangeValidation>
  readonly canAccelerateTranscode: ComputedRef<boolean>
  screenshot: () => Promise<void>
  startQuickGif: () => Promise<void>
  stopQuickGif: (reason?: 'manual' | 'max-duration' | 'source-switch') => Promise<void>
  toggleQuickGif: () => Promise<void>
  cancelActiveTask: () => void
  enterClipMode: (initialRange?: CaptureClipRange) => void
  exitClipMode: () => void
  toggleClipMode: () => void
  setClipStart: (seconds: number) => void
  setClipEnd: (seconds: number) => void
  nudgeClipStart: (delta: number) => void
  nudgeClipEnd: (delta: number) => void
  setClipStartAtCurrent: () => void
  setClipEndAtCurrent: () => void
  setClipDragState: (handle: 'start' | 'end' | null, time: number | null) => void
  toggleClipLoop: () => void
  selectClipSource: (url: string) => void
  exportClip: () => Promise<void>
  accelerateTranscode: () => Promise<void>
  copyResultScreenshot: () => Promise<boolean>
  downloadResultCard: () => void
  dismissResultCard: () => void
  retakeGif: () => Promise<void>
  redownloadClip: () => void
  dismissClipDone: () => void
  pauseClipDoneAutoDismiss: () => void
  resumeClipDoneAutoDismiss: () => void
  handleEscape: () => boolean
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

function isNativeCrossOrigin(core: PlaybackCore | undefined, currentSource: VideoSource | null): boolean {
  if (!core || core.type !== PlayerCoreType.Native || !currentSource?.url || typeof location === 'undefined')
    return false
  const renderEl = core.getRenderElement()
  if (renderEl instanceof HTMLVideoElement && renderEl.crossOrigin)
    return false
  try {
    const target = new URL(currentSource.url, location.href)
    return (target.protocol === 'http:' || target.protocol === 'https:') && target.origin !== location.origin
  }
  catch {
    return false
  }
}

function isAvPlayerMainThreadGpuPaused(core: PlaybackCore, element: HTMLCanvasElement): boolean {
  if (core.type !== PlayerCoreType.AvPlayer || !core.paused || !(element instanceof HTMLCanvasElement))
    return false
  const { videoRenderer, workers } = core.runtimeInfo ?? {}
  if (videoRenderer === 'canvas2d')
    return false
  if (workers?.videoRenderer === true && (videoRenderer === 'webgl' || videoRenderer === 'webgpu'))
    return false
  return true
}

function waitAnimationFrame(): Promise<void> {
  return new Promise(resolve => globalThis.requestAnimationFrame(() => resolve()))
}

function extractVideoElementFrames(
  url: string,
  start: number,
  end: number,
  fps: number,
  signal: AbortSignal,
  onProgress: (progress: number) => void,
): AsyncIterable<CaptureDecodedFrame> {
  return {
    async* [Symbol.asyncIterator]() {
      if (typeof document === 'undefined') {
        // oxlint-disable-next-line unicorn/prefer-type-error -- 运行环境能力探测失败，非参数类型错误
        throw new Error('当前环境不支持离屏视频抽帧')
      }
      signal.throwIfAborted()

      const video = document.createElement('video')
      video.muted = true
      video.playsInline = true
      video.preload = 'auto'
      video.src = url

      const waitEvent = (eventName: string) => new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(signal.reason ?? new DOMException('已取消', 'AbortError'))
          return
        }
        function cleanup() {
          video.removeEventListener(eventName, onSuccess)
          video.removeEventListener('error', onError)
          signal.removeEventListener('abort', onAbort)
        }
        function onSuccess() {
          cleanup()
          resolve()
        }
        function onError() {
          cleanup()
          reject(new Error('离屏视频加载失败'))
        }
        function onAbort() {
          cleanup()
          reject(signal.reason ?? new DOMException('已取消', 'AbortError'))
        }
        video.addEventListener(eventName, onSuccess, { once: true })
        video.addEventListener('error', onError, { once: true })
        signal.addEventListener('abort', onAbort, { once: true })
      })

      try {
        video.load()
        if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA)
          await waitEvent('loadeddata')

        const duration = Math.max(0.1, end - start)
        const totalFrames = Math.max(2, Math.round(duration * fps))
        const step = duration / totalFrames

        for (let i = 0; i < totalFrames; i++) {
          signal.throwIfAborted()
          const targetTime = Math.min(end, start + i * step)
          if (Math.abs(video.currentTime - targetTime) > 0.005) {
            const seeked = waitEvent('seeked')
            video.currentTime = targetTime
            await seeked
          }
          onProgress(Math.min(100, Math.round(((i + 1) / totalFrames) * 100)))
          yield {
            image: video,
            width: video.videoWidth,
            height: video.videoHeight,
            time: targetTime,
            release: () => {},
          }
        }
      }
      finally {
        video.pause()
        video.removeAttribute('src')
        video.load()
      }
    },
  }
}

export function useCapture(options: UseCaptureOptions): CaptureContext {
  const task = shallowRef<CaptureTaskState>({ kind: 'idle' })
  const resultCard = shallowRef<CaptureResultItem | null>(null)
  const shutterFlashActive = shallowRef(false)
  const clipModeActive = shallowRef(false)
  const clipRange = shallowRef<CaptureClipRange>({ start: 0, end: 0 })
  const clipFormat = shallowRef<CaptureClipFormat>('video')
  const clipLooping = shallowRef(false)
  const clipDraggingHandle = shallowRef<'start' | 'end' | null>(null)
  const clipDragTime = shallowRef<number | null>(null)
  const clipSelectedSourceUrl = shallowRef<string | undefined>(undefined)
  const runtimeCorsRestricted = shallowRef(false)

  let nextResultId = 1
  let lastScreenshotTracker: ScreenshotTimestampTracker | undefined
  let shutterTimer: ReturnType<typeof setTimeout> | undefined
  let clipDoneTimer: ReturnType<typeof setTimeout> | undefined
  let activeAbortController: AbortController | undefined
  let recordingSession: {
    readonly id: number
    readonly preset: GifQualityPreset
    readonly startedAt: number
    readonly startMediaTime: number
    readonly frameIntervalMs: number
    readonly frames: GifWorkerFrame[]
    readonly canvas: HTMLCanvasElement
    width: number
    height: number
    lastCaptureAt: number
    lastReportedStep: number
    rafId?: number
    stopped: boolean
    sawAssFallback: boolean
  } | undefined
  let recordingSessionSeq = 0
  let loopTimer: ReturnType<typeof setInterval> | undefined
  let loopSeekPending = false

  const canCapture = computed(() => {
    const core = options.playerCore.value
    if (!core || options.isPip.value || options.isInterrupted.value || options.fatalError.value !== undefined)
      return false
    return Boolean(core.canplay || core.manualStart === 'ready')
      && Number.isFinite(core.duration)
      && core.duration > 0
  })

  const isCorsRestricted = computed(() =>
    runtimeCorsRestricted.value || isNativeCrossOrigin(options.playerCore.value, options.currentSource.value),
  )

  const isBusy = computed(() => task.value.kind !== 'idle' && task.value.kind !== 'clip-done')
  const isRecordingGif = computed(() => task.value.kind === 'recording-gif')
  const hasActiveDock = computed(() => task.value.kind !== 'idle')
  const clipDuration = computed(() => getClipDuration(clipRange.value))

  const videoClipCapabilities = computed<CaptureClipCapabilities>(() =>
    resolveVideoClipCapabilities(
      options.currentSource.value,
      options.sources.value,
      clipSelectedSourceUrl.value,
    ),
  )

  const canAccelerateTranscode = computed(() => Boolean(options.adapter?.()?.canAccelerateTranscode?.()))

  const clipValidation = computed<CaptureRangeValidation>(() => {
    const rangeResult = validateClipRange(clipRange.value, clipFormat.value)
    if (!rangeResult.valid)
      return rangeResult
    if (clipFormat.value === 'video' && videoClipCapabilities.value.active.kind === 'unsupported') {
      return {
        valid: false,
        severity: 'error',
        message: videoClipCapabilities.value.active.reason,
      }
    }
    return rangeResult
  })

  function currentTransform(): CaptureTransformState {
    return {
      rotate: options.transform.rotate.value,
      flipX: options.transform.flipX.value,
      flipY: options.transform.flipY.value,
    }
  }

  function currentSubtitleAppearance(): SubtitleAppearance {
    return options.subtitleAppearance() ?? DEFAULT_SUBTITLE_APPEARANCE
  }

  function clearShutterTimer() {
    if (shutterTimer !== undefined) {
      globalThis.clearTimeout(shutterTimer)
      shutterTimer = undefined
    }
  }

  function triggerShutterFlash() {
    clearShutterTimer()
    shutterFlashActive.value = true
    shutterTimer = globalThis.setTimeout(() => {
      shutterTimer = undefined
      shutterFlashActive.value = false
    }, SHUTTER_FLASH_DURATION_MS)
  }

  function clearClipDoneTimer() {
    if (clipDoneTimer !== undefined) {
      globalThis.clearTimeout(clipDoneTimer)
      clipDoneTimer = undefined
    }
  }

  function scheduleClipDoneAutoDismiss(delayMs = CLIP_DONE_DOCK_AUTO_HIDE_MS) {
    clearClipDoneTimer()
    if (task.value.kind !== 'clip-done')
      return
    clipDoneTimer = globalThis.setTimeout(() => {
      clipDoneTimer = undefined
      dismissClipDone()
    }, delayMs)
  }

  function revokeTaskBlobUrl(state: CaptureTaskState) {
    if (state.kind === 'clip-done')
      URL.revokeObjectURL(state.blobUrl)
  }

  function setTask(next: CaptureTaskState) {
    const previous = task.value
    if (previous !== next && previous.kind === 'clip-done') {
      clearClipDoneTimer()
      revokeTaskBlobUrl(previous)
    }
    task.value = next
    if (next.kind === 'clip-done')
      scheduleClipDoneAutoDismiss()
  }

  function setResultCard(next: CaptureResultItem | null) {
    const previous = resultCard.value
    if (previous && previous !== next)
      URL.revokeObjectURL(previous.blobUrl)
    resultCard.value = next
  }

  function dismissResultCard() {
    setResultCard(null)
  }

  function dismissClipDone() {
    clearClipDoneTimer()
    if (task.value.kind === 'clip-done')
      setTask({ kind: 'idle' })
  }

  function pauseClipDoneAutoDismiss() {
    clearClipDoneTimer()
  }

  function resumeClipDoneAutoDismiss() {
    if (task.value.kind === 'clip-done')
      scheduleClipDoneAutoDismiss(1500)
  }

  function stopLoopMonitor() {
    if (loopTimer !== undefined) {
      globalThis.clearInterval(loopTimer)
      loopTimer = undefined
    }
    loopSeekPending = false
  }

  function startLoopMonitor() {
    stopLoopMonitor()
    loopTimer = globalThis.setInterval(() => {
      const core = options.playerCore.value
      if (!clipModeActive.value || !clipLooping.value || !core || core.paused || clipDraggingHandle.value || loopSeekPending)
        return
      const { start, end } = clipRange.value
      if (core.currentTime >= end - 0.04 || core.currentTime < start - 0.5) {
        loopSeekPending = true
        void core.seek(start)
          .catch(() => {})
          .finally(() => {
            loopSeekPending = false
          })
      }
    }, CLIP_LOOP_CHECK_INTERVAL_MS)
  }

  function stopRecordingLoop() {
    if (!recordingSession)
      return
    recordingSession.stopped = true
    if (recordingSession.rafId !== undefined) {
      globalThis.cancelAnimationFrame(recordingSession.rafId)
      recordingSession.rafId = undefined
    }
  }

  function abortInFlightWork() {
    stopRecordingLoop()
    recordingSession = undefined
    if (activeAbortController) {
      activeAbortController.abort()
      activeAbortController = undefined
    }
    if (task.value.kind !== 'idle')
      setTask({ kind: 'idle' })
  }

  async function applyColorGradingIfNeeded(sourceImage: CanvasImageSource): Promise<{
    image: CanvasImageSource
    release: () => void
  }> {
    if (!options.videoColor.isModified.value || typeof createImageBitmap !== 'function')
      return { image: sourceImage, release: () => {} }

    let bitmap: ImageBitmap | undefined
    try {
      bitmap = await createImageBitmap(sourceImage as ImageBitmapSource)
      const stylized = options.videoColor.preview.renderSource(bitmap)
      return {
        image: stylized,
        release: () => bitmap?.close(),
      }
    }
    catch (error) {
      bitmap?.close()
      if (isSecurityError(error))
        throw error
      return { image: sourceImage, release: () => {} }
    }
  }

  async function captureCurrentVideoFrame(signal: AbortSignal): Promise<CaptureDecodedFrame> {
    const core = options.playerCore.value
    if (!core)
      throw new Error('视频尚未就绪')

    const renderElement = core.getRenderElement()
    const mediaTime = core.getRenderTime?.() ?? core.currentTime

    if (renderElement instanceof HTMLVideoElement) {
      if (renderElement.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || renderElement.videoWidth <= 0 || renderElement.videoHeight <= 0)
        throw new Error('视频画面尚未就绪')
      return {
        image: renderElement,
        width: renderElement.videoWidth,
        height: renderElement.videoHeight,
        time: mediaTime,
        release: () => {},
      }
    }

    if (renderElement instanceof HTMLCanvasElement) {
      const width = renderElement.width || core.videoWidth
      const height = renderElement.height || core.videoHeight
      if (width <= 0 || height <= 0)
        throw new Error('视频画面尚未就绪')

      if (isAvPlayerMainThreadGpuPaused(core, renderElement) && isCanvasTransparentBlank(renderElement)) {
        const decoded = await options.adapter?.()?.decodeFrameAt?.({
          sources: options.sources.value,
          time: mediaTime,
          signal,
        })
        if (decoded)
          return decoded

        // 无可用 HLS 源时尝试轻量刷新当前帧，避免截出纯黑透明画布。
        await core.seek(mediaTime).catch(() => {})
        await waitAnimationFrame()
      }

      return {
        image: renderElement,
        width: renderElement.width || width,
        height: renderElement.height || height,
        time: mediaTime,
        release: () => {},
      }
    }

    const decoded = await options.adapter?.()?.decodeFrameAt?.({
      sources: options.sources.value,
      time: mediaTime,
      signal,
    })
    if (decoded)
      return decoded

    throw new Error('当前播放画面不可读取')
  }

  function readSubtitleForComposite(time: number): {
    subtitle?: { text: string, appearance: SubtitleAppearance }
    isOriginalAss: boolean
  } {
    if (!options.includeSubtitle.value || !options.hasActiveSubtitle.value)
      return { isOriginalAss: false }
    const sample = options.getSubtitleAtTime(time)
    if (!sample?.text)
      return { isOriginalAss: false }
    return {
      subtitle: {
        text: sample.text,
        appearance: currentSubtitleAppearance(),
      },
      isOriginalAss: sample.isOriginalAss,
    }
  }

  async function screenshot(): Promise<void> {
    if (!canCapture.value) {
      options.hud.show({ key: 'capture', title: '视频尚未就绪' })
      return
    }

    const controller = new AbortController()
    let frame: CaptureDecodedFrame | undefined
    let graded: { image: CanvasImageSource, release: () => void } | undefined

    try {
      triggerShutterFlash()
      frame = await captureCurrentVideoFrame(controller.signal)
      graded = await applyColorGradingIfNeeded(frame.image)
      const { subtitle, isOriginalAss } = readSubtitleForComposite(frame.time)
      const { canvas, width, height } = renderCompositeFrame({
        source: graded.image,
        sourceWidth: frame.width,
        sourceHeight: frame.height,
        transform: currentTransform(),
        subtitle,
      })

      const blob = await canvasToPngBlob(canvas)
      const { filename, tracker } = buildScreenshotFilename(
        options.videoTitle(),
        frame.time,
        lastScreenshotTracker,
      )
      lastScreenshotTracker = tracker

      const blobUrl = URL.createObjectURL(blob)
      const autoSaved = options.autoSaveScreenshot.value
      if (autoSaved)
        downloadBlobUrl(blobUrl, filename)

      setResultCard({
        kind: 'screenshot',
        id: nextResultId++,
        blob,
        blobUrl,
        filename,
        width,
        height,
        mediaTime: frame.time,
        autoSaved,
        note: isOriginalAss ? '特效字幕已按文本合成' : undefined,
      })
    }
    catch (error) {
      if (isSecurityError(error)) {
        runtimeCorsRestricted.value = true
        options.hud.show({
          key: 'capture-cors',
          title: CORS_RESTRICTED_MESSAGE,
          duration: 3600,
        })
        return
      }
      if (!isAbortError(error)) {
        options.hud.show({
          key: 'capture-error',
          title: error instanceof Error ? error.message : '截图失败，请重试',
          duration: 2400,
        })
      }
    }
    finally {
      graded?.release()
      frame?.release()
    }
  }

  async function encodeCollectedGif(params: {
    width: number
    height: number
    frames: GifWorkerFrame[]
    preset: GifQualityPreset
    origin: 'quick' | 'clip'
    startSeconds: number
    endSeconds?: number
    durationSeconds: number
    sawAssFallback: boolean
    controller: AbortController
  }) {
    const {
      width,
      height,
      frames,
      preset,
      origin,
      startSeconds,
      endSeconds,
      durationSeconds,
      sawAssFallback,
      controller,
    } = params

    setTask({
      kind: 'encoding-gif',
      progress: 0,
      origin,
      stage: 'encoding',
      message: '正在生成 GIF · 0%',
    })

    let lastEncodeProgress = 0
    let lastEncodeUiAt = performance.now()
    const bytes = await encodeGifInWorker({
      width,
      height,
      frames,
      signal: controller.signal,
      onProgress(progress) {
        if (controller.signal.aborted)
          return
        const clamped = Math.max(0, Math.min(100, Math.round(progress)))
        const now = performance.now()
        if (clamped === lastEncodeProgress || (clamped < 100 && now - lastEncodeUiAt < PROGRESS_UI_THROTTLE_MS))
          return
        lastEncodeProgress = clamped
        lastEncodeUiAt = now
        setTask({
          kind: 'encoding-gif',
          progress: clamped,
          origin,
          stage: 'encoding',
          message: `正在生成 GIF · ${clamped}%`,
        })
      },
    })

    if (controller.signal.aborted)
      return

    const gifBytes = bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? bytes
      : bytes.slice()
    const blob = new Blob([gifBytes as Uint8Array<ArrayBuffer>], { type: 'image/gif' })
    const blobUrl = URL.createObjectURL(blob)
    const filename = buildGifFilename(options.videoTitle(), startSeconds, endSeconds)

    setTask({ kind: 'idle' })
    setResultCard({
      kind: 'gif',
      id: nextResultId++,
      blob,
      blobUrl,
      filename,
      width,
      height,
      duration: durationSeconds,
      sizeBytes: blob.size,
      preset,
      note: sawAssFallback ? '特效字幕已按文本合成' : undefined,
    })
  }

  async function startQuickGif(): Promise<void> {
    if (!canCapture.value) {
      options.hud.show({ key: 'capture', title: '视频尚未就绪' })
      return
    }
    if (isBusy.value) {
      options.hud.show({ key: 'capture-busy', title: '当前有导出任务进行中' })
      return
    }

    const core = options.playerCore.value
    if (!core)
      return

    if (core.paused) {
      try {
        await core.play()
      }
      catch {}
    }

    const preset = options.gifPreset.value
    const spec = GIF_QUALITY_PRESETS[preset]
    const startedAt = performance.now()
    const startMediaTime = core.getRenderTime?.() ?? core.currentTime
    const session = {
      id: ++recordingSessionSeq,
      preset,
      startedAt,
      startMediaTime,
      frameIntervalMs: Math.round(1000 / spec.fps),
      frames: [] as GifWorkerFrame[],
      canvas: document.createElement('canvas'),
      width: 0,
      height: 0,
      lastCaptureAt: -Infinity,
      lastReportedStep: 0,
      rafId: undefined as number | undefined,
      stopped: false,
      sawAssFallback: false,
    }
    recordingSession = session

    setTask({
      kind: 'recording-gif',
      startedAt,
      startMediaTime,
      elapsedMs: 0,
      maxDurationMs: QUICK_GIF_MAX_DURATION_MS,
      frameCount: 0,
      preset,
    })

    const captureRecordingSample = (now: number): boolean => {
      if (now - session.lastCaptureAt < session.frameIntervalMs)
        return true

      const activeCore = options.playerCore.value
      const renderElement = activeCore?.getRenderElement()
      if (!activeCore || !renderElement)
        return true

      const srcWidth = renderElement instanceof HTMLVideoElement
        ? renderElement.videoWidth
        : renderElement.width || activeCore.videoWidth
      const srcHeight = renderElement instanceof HTMLVideoElement
        ? renderElement.videoHeight
        : renderElement.height || activeCore.videoHeight
      if (srcWidth <= 0 || srcHeight <= 0)
        return true

      try {
        const mediaTime = activeCore.getRenderTime?.() ?? activeCore.currentTime
        const { subtitle, isOriginalAss } = readSubtitleForComposite(mediaTime)
        if (isOriginalAss)
          session.sawAssFallback = true
        const { ctx, width, height } = renderCompositeFrame({
          source: renderElement,
          sourceWidth: srcWidth,
          sourceHeight: srcHeight,
          transform: currentTransform(),
          maxWidth: spec.maxWidth,
          subtitle,
          targetCanvas: session.canvas,
          willReadFrequently: true,
        })
        const imageData = ctx.getImageData(0, 0, width, height)
        if (session.width === 0 || (session.width === width && session.height === height)) {
          session.width = width
          session.height = height
          const delayMs = session.lastCaptureAt > 0
            ? Math.min(250, Math.max(30, now - session.lastCaptureAt))
            : session.frameIntervalMs
          session.frames.push({ rgba: imageData.data, delayMs })
          session.lastCaptureAt = now
        }
        return true
      }
      catch (error) {
        if (!isSecurityError(error))
          return true
        runtimeCorsRestricted.value = true
        stopRecordingLoop()
        recordingSession = undefined
        setTask({ kind: 'idle' })
        options.hud.show({
          key: 'capture-cors',
          title: CORS_RESTRICTED_MESSAGE,
          duration: 3600,
        })
        return false
      }
    }

    const sampleFrame = (now: number) => {
      if (session.stopped || recordingSession !== session)
        return

      if (!captureRecordingSample(now))
        return

      const elapsedMs = Math.max(0, now - session.startedAt)
      const clampedElapsed = Math.min(elapsedMs, QUICK_GIF_MAX_DURATION_MS)
      const bucket = Math.floor(clampedElapsed / RECORDING_UI_STEP_MS)
      // 按 200ms 步进刷新顶部录制计时与进度，消除 60Hz 无效布局与样式重算。
      if (bucket !== session.lastReportedStep || clampedElapsed >= QUICK_GIF_MAX_DURATION_MS) {
        session.lastReportedStep = bucket
        setTask({
          kind: 'recording-gif',
          startedAt: session.startedAt,
          startMediaTime: session.startMediaTime,
          elapsedMs: clampedElapsed,
          maxDurationMs: QUICK_GIF_MAX_DURATION_MS,
          frameCount: session.frames.length,
          preset: session.preset,
        })
      }

      if (elapsedMs >= QUICK_GIF_MAX_DURATION_MS) {
        void stopQuickGif('max-duration')
        return
      }

      session.rafId = globalThis.requestAnimationFrame(sampleFrame)
    }

    session.rafId = globalThis.requestAnimationFrame(sampleFrame)
  }

  async function stopQuickGif(reason: 'manual' | 'max-duration' | 'source-switch' = 'manual'): Promise<void> {
    const session = recordingSession
    if (!session || session.stopped)
      return

    stopRecordingLoop()
    recordingSession = undefined

    const elapsedMs = Math.max(0, performance.now() - session.startedAt)
    if (elapsedMs < QUICK_GIF_MIN_DURATION_MS || session.frames.length < 2 || session.width <= 0 || session.height <= 0) {
      setTask({ kind: 'idle' })
      options.hud.show({
        key: 'capture-gif-short',
        title: reason === 'source-switch' ? '画质已切换，录制已停止' : '录制时间过短',
      })
      return
    }

    if (reason === 'source-switch')
      options.hud.show({ key: 'capture-gif-switch', title: '画质已切换，正在生成已录片段' })

    const controller = new AbortController()
    activeAbortController = controller
    try {
      await encodeCollectedGif({
        width: session.width,
        height: session.height,
        frames: session.frames,
        preset: session.preset,
        origin: 'quick',
        startSeconds: session.startMediaTime,
        durationSeconds: Math.min(QUICK_GIF_MAX_DURATION_MS, elapsedMs) / 1000,
        sawAssFallback: session.sawAssFallback,
        controller,
      })
    }
    catch (error) {
      if (!isAbortError(error)) {
        setTask({ kind: 'idle' })
        options.hud.show({
          key: 'capture-gif-error',
          title: error instanceof Error ? error.message : 'GIF 生成失败',
          duration: 2400,
        })
      }
    }
    finally {
      if (activeAbortController === controller)
        activeAbortController = undefined
    }
  }

  async function toggleQuickGif(): Promise<void> {
    if (isRecordingGif.value)
      await stopQuickGif('manual')
    else
      await startQuickGif()
  }

  function cancelActiveTask() {
    abortInFlightWork()
  }

  function enterClipMode(initialRange?: CaptureClipRange) {
    if (!canCapture.value) {
      options.hud.show({ key: 'capture', title: '视频尚未就绪' })
      return
    }
    const core = options.playerCore.value
    if (!core)
      return
    clipRange.value = initialRange ?? computeDefaultClipRange(core.currentTime, core.duration)
    clipLooping.value = false
    clipDraggingHandle.value = null
    clipDragTime.value = null
    dismissResultCard()
    clipModeActive.value = true
    options.wakeControls()
  }

  function exitClipMode() {
    stopLoopMonitor()
    clipLooping.value = false
    clipDraggingHandle.value = null
    clipDragTime.value = null
    clipModeActive.value = false
  }

  function toggleClipMode() {
    if (clipModeActive.value)
      exitClipMode()
    else
      enterClipMode()
  }

  function setClipStart(seconds: number) {
    const duration = options.playerCore.value?.duration ?? 0
    if (duration <= 0)
      return
    clipRange.value = clampClipRangeStart(clipRange.value, seconds, duration)
  }

  function setClipEnd(seconds: number) {
    const duration = options.playerCore.value?.duration ?? 0
    if (duration <= 0)
      return
    clipRange.value = clampClipRangeEnd(clipRange.value, seconds, duration)
  }

  function nudgeClipStart(delta: number) {
    setClipStart(clipRange.value.start + delta)
  }

  function nudgeClipEnd(delta: number) {
    setClipEnd(clipRange.value.end + delta)
  }

  function setClipStartAtCurrent() {
    if (!canCapture.value) {
      options.hud.show({ key: 'capture', title: '视频尚未就绪' })
      return
    }
    const core = options.playerCore.value
    if (!core)
      return
    if (!clipModeActive.value) {
      const next = computeDefaultClipRange(core.currentTime, core.duration)
      enterClipMode(setClipStartFromPlayhead(next, core.currentTime, core.duration))
      return
    }
    clipRange.value = setClipStartFromPlayhead(clipRange.value, core.currentTime, core.duration)
  }

  function setClipEndAtCurrent() {
    if (!canCapture.value) {
      options.hud.show({ key: 'capture', title: '视频尚未就绪' })
      return
    }
    const core = options.playerCore.value
    if (!core)
      return
    if (!clipModeActive.value) {
      const base = computeDefaultClipRange(core.currentTime, core.duration)
      enterClipMode(setClipEndFromPlayhead(base, core.currentTime, core.duration))
      return
    }
    clipRange.value = setClipEndFromPlayhead(clipRange.value, core.currentTime, core.duration)
  }

  function setClipDragState(handle: 'start' | 'end' | null, time: number | null) {
    clipDraggingHandle.value = handle
    clipDragTime.value = time
  }

  function toggleClipLoop() {
    if (!clipModeActive.value)
      return
    const core = options.playerCore.value
    if (!core)
      return
    if (clipLooping.value) {
      clipLooping.value = false
      stopLoopMonitor()
      return
    }
    clipLooping.value = true
    startLoopMonitor()
    loopSeekPending = true
    void core.seek(clipRange.value.start)
      .then(() => core.play())
      .catch(() => {})
      .finally(() => {
        loopSeekPending = false
      })
  }

  function selectClipSource(url: string) {
    clipSelectedSourceUrl.value = url
  }

  async function exportClipAsVideo(range: CaptureClipRange, controller: AbortController): Promise<void> {
    const capability = videoClipCapabilities.value.active
    if (capability.kind === 'unsupported')
      throw new Error(capability.reason)

    const adapter = options.adapter?.()
    if (!adapter?.exportVideoClip)
      throw new Error('当前环境未配置视频切片导出器')

    setTask({
      kind: 'exporting-clip',
      progress: 0,
      stage: 'downloading',
      message: capability.kind === 'hls' ? '正在准备 HLS 分片 · 0%' : '正在读取原画区间 · 0%',
    })

    const result = await adapter.exportVideoClip({
      mode: capability.kind,
      source: capability.source,
      start: range.start,
      end: range.end,
      signal: controller.signal,
      onProgress(info) {
        if (controller.signal.aborted)
          return
        const percent = Math.max(0, Math.min(100, Math.round(info.progress)))
        let message: string
        if (info.stage === 'muxing') {
          message = `正在封装 MP4 · ${percent}%`
        }
        else if (info.totalSegments && info.totalSegments > 0) {
          message = `正在下载分片 (${info.completedSegments ?? 0}/${info.totalSegments}) · ${percent}%`
        }
        else {
          message = `正在读取区间数据 · ${percent}%`
        }
        setTask({
          kind: 'exporting-clip',
          progress: percent,
          stage: info.stage,
          completedSegments: info.completedSegments,
          totalSegments: info.totalSegments,
          message,
        })
      },
    })

    if (controller.signal.aborted)
      return

    const filename = buildClipFilename(options.videoTitle(), range.start, range.end, 'mp4')
    const blobUrl = URL.createObjectURL(result.blob)
    downloadBlobUrl(blobUrl, filename)
    const duration = Math.max(0.1, result.actualEnd - result.actualStart)

    setTask({
      kind: 'clip-done',
      filename,
      duration,
      sizeBytes: result.blob.size,
      blobUrl,
    })
  }

  async function exportClipAsGif(range: CaptureClipRange, controller: AbortController): Promise<void> {
    const preset = options.gifPreset.value
    const spec = GIF_QUALITY_PRESETS[preset]
    const adapter = options.adapter?.()
    const current = options.currentSource.value
    const hlsSource = (current && isHlsSource(current) ? current : undefined)
      ?? options.sources.value.find(isHlsSource)

    setTask({
      kind: 'encoding-gif',
      progress: 0,
      origin: 'clip',
      stage: 'extracting',
      message: '正在提取画面 · 0%',
    })

    let lastExtractProgress = 0
    let lastExtractUiAt = performance.now()
    const onExtractProgress = (progress: number) => {
      if (controller.signal.aborted)
        return
      const clamped = Math.max(0, Math.min(100, Math.round(progress)))
      const now = performance.now()
      if (clamped === lastExtractProgress || (clamped < 100 && now - lastExtractUiAt < PROGRESS_UI_THROTTLE_MS))
        return
      lastExtractProgress = clamped
      lastExtractUiAt = now
      setTask({
        kind: 'encoding-gif',
        progress: clamped,
        origin: 'clip',
        stage: 'extracting',
        message: `正在提取画面 · ${clamped}%`,
      })
    }

    const canvas = document.createElement('canvas')
    const frames: GifWorkerFrame[] = []
    const delayMs = Math.round(1000 / spec.fps)
    let outWidth = 0
    let outHeight = 0
    let sawAssFallback = false

    const collectFramesFromSource = async (frameSource: AsyncIterable<CaptureDecodedFrame>) => {
      for await (const frame of frameSource) {
        let graded: { image: CanvasImageSource, release: () => void } | undefined
        try {
          controller.signal.throwIfAborted()
          graded = await applyColorGradingIfNeeded(frame.image)
          const { subtitle, isOriginalAss } = readSubtitleForComposite(frame.time)
          if (isOriginalAss)
            sawAssFallback = true
          const { ctx, width, height } = renderCompositeFrame({
            source: graded.image,
            sourceWidth: frame.width,
            sourceHeight: frame.height,
            transform: currentTransform(),
            maxWidth: spec.maxWidth,
            subtitle,
            targetCanvas: canvas,
            willReadFrequently: true,
          })
          const imageData = ctx.getImageData(0, 0, width, height)
          if (outWidth === 0 || (outWidth === width && outHeight === height)) {
            outWidth = width
            outHeight = height
            frames.push({ rgba: imageData.data, delayMs })
          }
        }
        finally {
          graded?.release()
          frame.release()
        }
      }
    }

    if (hlsSource && adapter?.extractClipFrames) {
      await collectFramesFromSource(adapter.extractClipFrames({
        source: hlsSource,
        start: range.start,
        end: range.end,
        fps: spec.fps,
        signal: controller.signal,
        onProgress: onExtractProgress,
      }))
    }
    else if (current && !isHlsSource(current)) {
      let extractedByAdapter = false
      if (adapter?.extractClipFrames) {
        try {
          await collectFramesFromSource(adapter.extractClipFrames({
            source: current,
            start: range.start,
            end: range.end,
            fps: spec.fps,
            signal: controller.signal,
            onProgress: onExtractProgress,
          }))
          extractedByAdapter = frames.length > 0
        }
        catch (error) {
          if (controller.signal.aborted || isAbortError(error) || frames.length > 0)
            throw error
        }
      }

      if (!extractedByAdapter) {
        lastExtractProgress = 0
        lastExtractUiAt = performance.now()
        await collectFramesFromSource(extractVideoElementFrames(
          current.url,
          range.start,
          range.end,
          spec.fps,
          controller.signal,
          onExtractProgress,
        ))
      }
    }
    else {
      throw new Error('当前视频源暂不支持离线区间抽帧生成 GIF，请使用快速录制 GIF')
    }

    if (frames.length < 1 || outWidth <= 0 || outHeight <= 0)
      throw new Error('未能提取到有效视频帧')

    await encodeCollectedGif({
      width: outWidth,
      height: outHeight,
      frames,
      preset,
      origin: 'clip',
      startSeconds: range.start,
      endSeconds: range.end,
      durationSeconds: getClipDuration(range),
      sawAssFallback,
      controller,
    })
  }

  async function exportClip(): Promise<void> {
    if (!clipModeActive.value)
      return
    if (isBusy.value) {
      options.hud.show({ key: 'capture-busy', title: '当前有导出任务进行中' })
      return
    }
    const validation = clipValidation.value
    if (!validation.valid) {
      if (validation.message)
        options.hud.show({ key: 'capture-invalid', title: validation.message, duration: 2500 })
      return
    }

    const range = { ...clipRange.value }
    const format = clipFormat.value
    exitClipMode()

    const controller = new AbortController()
    activeAbortController = controller
    try {
      if (format === 'video')
        await exportClipAsVideo(range, controller)
      else
        await exportClipAsGif(range, controller)
    }
    catch (error) {
      if (isAbortError(error))
        return
      setTask({ kind: 'idle' })
      if (isSecurityError(error)) {
        runtimeCorsRestricted.value = true
        options.hud.show({ key: 'capture-cors', title: CORS_RESTRICTED_MESSAGE, duration: 3600 })
        return
      }
      options.hud.show({
        key: 'capture-export-error',
        title: error instanceof Error ? error.message : '导出失败，请重试',
        duration: 2800,
      })
    }
    finally {
      if (activeAbortController === controller)
        activeAbortController = undefined
    }
  }

  async function accelerateTranscode(): Promise<void> {
    await options.adapter?.()?.accelerateTranscode?.()
  }

  async function copyResultScreenshot(): Promise<boolean> {
    const item = resultCard.value
    if (!item || item.kind !== 'screenshot')
      return false
    return copyPngBlobToClipboard(item.blob)
  }

  function downloadResultCard() {
    const item = resultCard.value
    if (!item)
      return
    downloadBlobUrl(item.blobUrl, item.filename)
  }

  async function retakeGif(): Promise<void> {
    dismissResultCard()
    await startQuickGif()
  }

  function redownloadClip() {
    if (task.value.kind !== 'clip-done')
      return
    downloadBlobUrl(task.value.blobUrl, task.value.filename)
  }

  function handleEscape(): boolean {
    if (isRecordingGif.value) {
      cancelActiveTask()
      return true
    }
    if (clipModeActive.value) {
      exitClipMode()
      return true
    }
    return false
  }

  // 切集：中止一切录制与导出任务，释放资源并退出选区模式。
  watch(options.mediaId, () => {
    abortInFlightWork()
    exitClipMode()
    dismissResultCard()
    clipSelectedSourceUrl.value = undefined
    runtimeCorsRestricted.value = false
    lastScreenshotTracker = undefined
  }, { flush: 'sync' })

  // 切换清晰度/播放源：录制中自动收尾，选区模式保留 A/B 时间点并重新评估导出源。
  watch(() => options.currentSource.value?.url, (nextUrl, previousUrl) => {
    if (previousUrl === undefined || nextUrl === previousUrl)
      return
    runtimeCorsRestricted.value = false
    if (isRecordingGif.value)
      void stopQuickGif('source-switch')
  })

  onScopeDispose(() => {
    clearShutterTimer()
    clearClipDoneTimer()
    stopLoopMonitor()
    abortInFlightWork()
    dismissResultCard()
  })

  return {
    canCapture,
    isCorsRestricted,
    isBusy,
    isRecordingGif,
    hasActiveDock,
    hasActiveSubtitle: options.hasActiveSubtitle,
    autoSaveScreenshot: options.autoSaveScreenshot,
    includeSubtitle: options.includeSubtitle,
    gifPreset: options.gifPreset,
    task: readonly(task),
    resultCard: readonly(resultCard),
    shutterFlashActive: readonly(shutterFlashActive),
    clipModeActive: readonly(clipModeActive),
    clipRange: readonly(clipRange),
    clipDuration,
    clipFormat,
    clipLooping: readonly(clipLooping),
    clipDraggingHandle: readonly(clipDraggingHandle),
    clipDragTime: readonly(clipDragTime),
    clipSelectedSourceUrl,
    videoClipCapabilities,
    clipValidation,
    canAccelerateTranscode,
    screenshot,
    startQuickGif,
    stopQuickGif,
    toggleQuickGif,
    cancelActiveTask,
    enterClipMode,
    exitClipMode,
    toggleClipMode,
    setClipStart,
    setClipEnd,
    nudgeClipStart,
    nudgeClipEnd,
    setClipStartAtCurrent,
    setClipEndAtCurrent,
    setClipDragState,
    toggleClipLoop,
    selectClipSource,
    exportClip,
    accelerateTranscode,
    copyResultScreenshot,
    downloadResultCard,
    dismissResultCard,
    retakeGif,
    redownloadClip,
    dismissClipDone,
    pauseClipDoneAutoDismiss,
    resumeClipDoneAutoDismiss,
    handleEscape,
  }
}
