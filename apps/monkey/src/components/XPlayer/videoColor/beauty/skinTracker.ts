import type { SkinEvaluation, SkinHandle } from './skinMaskState'
import type { BeautyAnalysis, BeautyDelegate, BeautyFrame, RawSegmentation, SegmentationDebugInfo } from './types'
import AnalyzeWorker from './analyze.worker?worker&inline'
import { createSkinMaskState } from './skinMaskState'

const SAMPLE_INTERVAL_MS = 30
const MAX_ANALYSIS_DIMENSION = 480

export interface SkinTrackerOptions {
  readonly needSkinMask: boolean
  readonly needDebugSegmentation: boolean
}

export interface SkinSampleInput {
  readonly now: number
  readonly source: CanvasImageSource
  readonly width: number
  readonly height: number
  readonly mediaTime: number
  readonly playbackRate: number
  readonly measurePerformance: boolean
  readonly force?: boolean
}

export interface SkinTrackerMaskEvent {
  readonly handle?: SkinHandle
  readonly accepted: boolean
  readonly changed: boolean
  readonly hasFace: boolean
  readonly mediaTime: number
  readonly sequence: number
  readonly elapsedMs?: number
}

export interface SkinTrackerCallbacks {
  readonly getPlaybackState: () => { readonly presentTime: number, readonly paused: boolean }
  readonly onReady?: () => void
  readonly onAccepted?: () => void
  readonly onDelegate?: (delegate: BeautyDelegate) => void
  readonly onMask?: (event: SkinTrackerMaskEvent) => void
  readonly onSegmentation?: (segmentation: RawSegmentation, info: SegmentationDebugInfo) => void
  readonly onError: (error: Error) => void
}

export interface SkinTracker {
  setOptions: (options: SkinTrackerOptions) => void
  sample: (input: SkinSampleInput) => boolean
  resolveForRender: (presentTime: number, paused: boolean) => SkinEvaluation
  isReady: () => boolean
  needsPausedSample: (mediaTime: number) => boolean
  isSyncedForMediaTime: (mediaTime: number) => boolean
  getRevision: () => number
  invalidate: () => number
  dispose: () => void
}

export function createSkinTracker(callbacks: SkinTrackerCallbacks): SkinTracker {
  if (typeof OffscreenCanvas === 'undefined')
    throw new Error('当前浏览器不支持语义分割离屏画布')
  const analysisCanvas = new OffscreenCanvas(1, 1)
  const maybeContext = analysisCanvas.getContext('2d', { alpha: false })
  if (!maybeContext)
    throw new Error('当前浏览器不支持语义分割离屏画布')
  const analysisContext = maybeContext

  const state = createSkinMaskState()
  const worker = new AnalyzeWorker()
  let disposed = false
  let ready = false
  let sequence = 0
  let pendingSequence: number | undefined
  let needsReset = true
  let lastSampleAt = -Infinity
  let sampledMediaTime: number | undefined
  let sampledSkin = false
  let sampledDebug = false
  let options: SkinTrackerOptions = {
    needSkinMask: false,
    needDebugSegmentation: false,
  }

  function dispose() {
    if (disposed)
      return
    disposed = true
    ready = false
    pendingSequence = undefined
    state.dispose()
    worker.onmessage = null
    worker.onerror = null
    worker.onmessageerror = null
    worker.terminate()
  }

  function fail(error: unknown) {
    if (disposed)
      return
    const normalized = error instanceof Error ? error : new Error(String(error))
    dispose()
    callbacks.onError(normalized)
  }

  function onAnalysis({ data }: MessageEvent<BeautyAnalysis>) {
    if (disposed) {
      if (data.kind === 'mask') {
        data.skin?.mask.close()
        data.segmentation?.mask.close()
        data.segmentation?.reference.close()
      }
      return
    }
    if (data.kind === 'delegate') {
      callbacks.onDelegate?.(data.delegate)
      return
    }
    if (data.kind === 'error') {
      fail(new Error(data.message))
      return
    }
    if (data.kind === 'ready') {
      ready = true
      callbacks.onReady?.()
      return
    }
    if (data.kind === 'accepted') {
      if (data.sequence === pendingSequence) {
        pendingSequence = undefined
        callbacks.onAccepted?.()
      }
      return
    }

    const { skin, segmentation } = data
    let ownedByState = false
    try {
      if (!state.accepts(data.id, data.sequence))
        return
      const { presentTime, paused } = callbacks.getPlaybackState()
      const installResult = state.install(skin, data.mediaTime, presentTime, paused, data.sequence)
      ownedByState = Boolean(skin && installResult.accepted && installResult.changed)
      callbacks.onMask?.({
        handle: state.getCurrent(),
        accepted: installResult.accepted,
        changed: installResult.changed,
        hasFace: installResult.hasFace,
        mediaTime: data.mediaTime,
        sequence: data.sequence,
        elapsedMs: data.elapsedMs,
      })
      if (!disposed && segmentation && options.needDebugSegmentation) {
        callbacks.onSegmentation?.(segmentation, {
          mediaTime: data.mediaTime,
          elapsedMs: data.elapsedMs,
        })
      }
    }
    catch (error) {
      fail(error)
    }
    finally {
      if (!ownedByState)
        skin?.mask.close()
      segmentation?.mask.close()
      segmentation?.reference.close()
    }
  }

  worker.onmessage = onAnalysis
  worker.onerror = event => fail(new Error(event.message || '无法运行美颜 worker'))
  worker.onmessageerror = () => fail(new Error('无法读取面部分割结果'))

  function setOptions(next: SkinTrackerOptions) {
    if (!next.needSkinMask)
      sampledSkin = false
    if (!next.needDebugSegmentation)
      sampledDebug = false
    options = {
      needSkinMask: next.needSkinMask,
      needDebugSegmentation: next.needDebugSegmentation,
    }
  }

  function sample(input: SkinSampleInput): boolean {
    if (disposed || !ready || pendingSequence !== undefined)
      return false
    if (!input.force && input.now - lastSampleAt < SAMPLE_INTERVAL_MS)
      return false
    if (input.width <= 0 || input.height <= 0)
      return false
    const { needSkinMask, needDebugSegmentation } = options
    if (!needSkinMask && !needDebugSegmentation)
      return false

    const id = state.getRevision()
    const scale = Math.min(1, MAX_ANALYSIS_DIMENSION / Math.max(input.width, input.height))
    let image: ImageBitmap | undefined
    try {
      const targetWidth = Math.max(1, Math.round(input.width * scale))
      const targetHeight = Math.max(1, Math.round(input.height * scale))
      if (analysisCanvas.width !== targetWidth || analysisCanvas.height !== targetHeight) {
        analysisCanvas.width = targetWidth
        analysisCanvas.height = targetHeight
      }
      analysisContext.drawImage(input.source, 0, 0, targetWidth, targetHeight)
      image = analysisCanvas.transferToImageBitmap()
      const nextSequence = ++sequence
      pendingSequence = nextSequence
      sampledMediaTime = input.mediaTime
      lastSampleAt = input.now
      sampledSkin = needSkinMask
      sampledDebug = needDebugSegmentation
      const frame: BeautyFrame = {
        id,
        sequence: nextSequence,
        image,
        playbackRate: Math.max(0.1, input.playbackRate),
        reset: needsReset,
        skin: needSkinMask,
        debugSegmentation: needDebugSegmentation,
        measurePerformance: input.measurePerformance || needDebugSegmentation,
        mediaTime: input.mediaTime,
      }
      worker.postMessage(frame, [image])
      image = undefined
      needsReset = false
      return true
    }
    catch (error) {
      pendingSequence = undefined
      if (id === state.getRevision())
        fail(error)
      return false
    }
    finally {
      image?.close()
    }
  }

  function needsPausedSample(mediaTime: number) {
    if (disposed || !ready)
      return false
    if (!options.needSkinMask && !options.needDebugSegmentation)
      return false
    return sampledMediaTime !== mediaTime
      || (options.needSkinMask && !sampledSkin)
      || (options.needDebugSegmentation && !sampledDebug)
  }

  function isSyncedForMediaTime(mediaTime: number) {
    if (disposed)
      return false
    if (!options.needSkinMask && !options.needDebugSegmentation)
      return true
    if (sampledMediaTime !== mediaTime)
      return false
    if (options.needSkinMask && !sampledSkin)
      return false
    if (options.needDebugSegmentation && !sampledDebug)
      return false
    return sequence > 0 && state.getLastSequence() === sequence
  }

  function invalidate() {
    const nextRevision = state.invalidate()
    needsReset = true
    lastSampleAt = -Infinity
    sampledMediaTime = undefined
    sampledSkin = false
    sampledDebug = false
    return nextRevision
  }

  return {
    setOptions,
    sample,
    resolveForRender: (presentTime, paused) => state.evaluate(presentTime, paused),
    isReady: () => !disposed && ready,
    needsPausedSample,
    isSyncedForMediaTime,
    getRevision: () => state.getRevision(),
    invalidate,
    dispose,
  }
}
