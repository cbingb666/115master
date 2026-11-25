import type { GanResidualInput } from '../engine/types'
import type { GanInferenceClient } from './ganInference'
import type { SkinHandle } from './skinMaskState'
import type { BeautyGanStatus } from './types'
import { createGanInference } from './ganInference'

export const GAN_RESIDUAL_LIFETIME_SEC = 0.35

export interface GanSessionCallbacks {
  readonly onStatus: (status: BeautyGanStatus) => void
  readonly onFallback: (error: unknown) => void
  readonly onTimings?: (inferenceMs: number, frameMs: number) => void
  readonly onPausedReady?: () => void
}

export interface GanResolveInput {
  readonly source?: CanvasImageSource
  readonly videoFrame?: VideoFrame
  readonly width: number
  readonly height: number
  readonly mediaTime: number
  readonly maskPresentationTime?: number
  readonly skinHandle: SkinHandle
  readonly revision: number
  readonly paused: boolean
}

export interface GanSession {
  getStatus: () => BeautyGanStatus
  resolveOrSchedule: (input: GanResolveInput) => GanResidualInput | undefined
  invalidate: () => void
  dispose: () => void
}

interface CachedResidual {
  readonly epoch: number
  readonly revision: number
  readonly presentTime: number
  readonly width: number
  readonly height: number
  readonly skinVersion: number
  readonly residual: GanResidualInput
}

export function createGanSession(
  callbacks: GanSessionCallbacks,
  createClient: () => GanInferenceClient = createGanInference,
): GanSession {
  let status: BeautyGanStatus = 'loading'
  let disposed = false
  let pending = false
  let pausedWaiting = false
  let invalidationEpoch = 0
  let activeRevision: number | undefined
  let cached: CachedResidual | undefined
  let client: GanInferenceClient | undefined

  function fail(error: unknown) {
    if (disposed || status === 'fallback')
      return
    status = 'fallback'
    pausedWaiting = false
    cached = undefined
    const activeClient = client
    client = undefined
    activeClient?.dispose()
    callbacks.onStatus('fallback')
    callbacks.onFallback(error)
  }

  callbacks.onStatus('loading')
  try {
    const initialClient = createClient()
    client = initialClient
    void initialClient.load().then(
      () => {
        if (disposed || client !== initialClient || status !== 'loading')
          return
        status = 'ready'
        callbacks.onStatus('ready')
      },
      (error: unknown) => {
        if (disposed || client !== initialClient)
          return
        fail(error)
      },
    )
  }
  catch (error) {
    fail(error)
  }

  function schedulePrediction(input: GanResolveInput, presentTime: number) {
    const activeClient = client
    if (!activeClient || pending || disposed || status !== 'ready')
      return

    let clonedFrame: VideoFrame | undefined
    let frameSource: CanvasImageSource | undefined
    if (input.videoFrame) {
      try {
        clonedFrame = input.videoFrame.clone()
        frameSource = clonedFrame
      }
      catch (error) {
        fail(error)
        return
      }
    }
    else {
      frameSource = input.source
    }
    if (!frameSource)
      return

    const { width, height, skinHandle, revision, paused } = input
    const scheduleEpoch = invalidationEpoch
    const skinVersion = skinHandle.version
    const startedAt = performance.now()
    skinHandle.retain()
    pending = true
    pausedWaiting = false

    let predictionPromise: Promise<Awaited<ReturnType<GanInferenceClient['predict']>>>
    try {
      predictionPromise = activeClient.predict(
        frameSource,
        width,
        height,
        skinHandle.source.bounds,
      )
    }
    catch (error) {
      pending = false
      skinHandle.release()
      clonedFrame?.close()
      fail(error)
      return
    }

    void (async () => {
      let shouldNotifyPaused = false
      try {
        const prediction = await predictionPromise
        if (disposed || status !== 'ready' || client !== activeClient)
          return
        if (scheduleEpoch !== invalidationEpoch || activeRevision !== revision) {
          shouldNotifyPaused = pausedWaiting
          return
        }
        cached = {
          epoch: scheduleEpoch,
          revision,
          presentTime,
          width,
          height,
          skinVersion,
          residual: {
            roi: prediction.roi,
            rgbDeltas: prediction.rgbDeltas,
            size: prediction.size,
          },
        }
        callbacks.onTimings?.(prediction.inferenceMs, performance.now() - startedAt)
        shouldNotifyPaused = paused || pausedWaiting
      }
      catch (error) {
        if (!disposed && client === activeClient)
          fail(error)
      }
      finally {
        pending = false
        pausedWaiting = false
        skinHandle.release()
        clonedFrame?.close()
        if (shouldNotifyPaused && !disposed && status === 'ready')
          callbacks.onPausedReady?.()
      }
    })()
  }

  function resolveOrSchedule(input: GanResolveInput): GanResidualInput | undefined {
    if (disposed || status !== 'ready' || !client)
      return undefined

    activeRevision = input.revision
    const presentTime = input.maskPresentationTime ?? input.mediaTime
    const canSchedule = Boolean(input.videoFrame || input.source)

    if (input.paused) {
      if (
        cached
        && cached.epoch === invalidationEpoch
        && cached.revision === input.revision
        && cached.width === input.width
        && cached.height === input.height
        && cached.presentTime === presentTime
        && cached.skinVersion === input.skinHandle.version
      ) {
        return cached.residual
      }
      if (!pending && canSchedule)
        schedulePrediction(input, presentTime)
      else if (pending)
        pausedWaiting = true
      return undefined
    }

    if (!pending && canSchedule)
      schedulePrediction(input, presentTime)

    if (
      cached
      && cached.epoch === invalidationEpoch
      && cached.revision === input.revision
      && cached.width === input.width
      && cached.height === input.height
      && Math.abs(presentTime - cached.presentTime) <= GAN_RESIDUAL_LIFETIME_SEC
    ) {
      return cached.residual
    }
    return undefined
  }

  function invalidate() {
    if (disposed)
      return
    invalidationEpoch += 1
    pausedWaiting = false
    cached = undefined
  }

  function dispose() {
    if (disposed)
      return
    disposed = true
    invalidationEpoch += 1
    pausedWaiting = false
    cached = undefined
    const activeClient = client
    client = undefined
    activeClient?.dispose()
  }

  return {
    getStatus: () => status,
    resolveOrSchedule,
    invalidate,
    dispose,
  }
}
