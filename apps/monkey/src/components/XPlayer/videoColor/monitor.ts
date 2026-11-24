import type { VideoFrameSource } from './frameSource'
import type { TelemetryStage, VideoColorTelemetry } from './types'

const INTERVAL_MS = 1000
const MIN_WINDOW_ELAPSED_SEC = 0.75

export interface VideoColorMonitor {
  recordFrame: (presentedFrames?: number) => void
  recordDraw: () => void
  recordDuration: (stage: TelemetryStage, ms: number) => void
  onPlaybackEvent: (kind: 'reset' | 'pause') => void
  reset: () => void
  dispose: () => void
}

export function createVideoColorMonitor(
  source: VideoFrameSource,
  publish: (stats: VideoColorTelemetry) => void,
): VideoColorMonitor {
  const stages: Record<TelemetryStage, { count: number, total: number }> = {
    submissionMs: { count: 0, total: 0 },
    segmentationMs: { count: 0, total: 0 },
    ganInferenceMs: { count: 0, total: 0 },
    ganFrameMs: { count: 0, total: 0 },
  }

  let disposed = false
  let timer: ReturnType<typeof globalThis.setInterval> | undefined
  let previous: VideoColorTelemetry | undefined
  let lastPresentedFrames: number | undefined
  let presented = 0
  let processed = 0
  let started = 0
  let droppedAtStart: number | undefined

  function restartTimer() {
    if (timer !== undefined)
      globalThis.clearInterval(timer)
    timer = globalThis.setInterval(() => refresh(true), INTERVAL_MS)
  }

  function average(stage: TelemetryStage, paused: boolean): number | undefined {
    const { count, total } = stages[stage]
    if (count > 0)
      return total / count
    return paused ? previous?.[stage] : undefined
  }

  function clearWindow(now: number, dropped: number | undefined) {
    started = now
    droppedAtStart = dropped
    presented = 0
    processed = 0
    for (const stage of Object.values(stages)) {
      stage.count = 0
      stage.total = 0
    }
  }

  function refresh(completeWindow: boolean) {
    if (disposed)
      return
    const now = performance.now()
    const elapsed = (now - started) / 1000
    const paused = source.isPaused()
    const running = completeWindow && !paused && !source.isSeeking() && elapsed >= MIN_WINDOW_ELAPSED_SEC
    const dropped = source.readDroppedFrames()
    const { width, height } = source.getDimensions()
    const stats: VideoColorTelemetry = {
      width,
      height,
      paused,
      playbackFps: running ? presented / elapsed : undefined,
      processedFps: running ? processed / elapsed : undefined,
      droppedFrames: running && dropped !== undefined && droppedAtStart !== undefined && dropped >= droppedAtStart
        ? dropped - droppedAtStart
        : undefined,
      submissionMs: average('submissionMs', paused),
      segmentationMs: average('segmentationMs', paused),
      ganInferenceMs: average('ganInferenceMs', paused),
      ganFrameMs: average('ganFrameMs', paused),
    }
    previous = stats
    clearWindow(now, dropped)
    publish(stats)
  }

  function reset() {
    if (disposed)
      return
    previous = undefined
    lastPresentedFrames = undefined
    clearWindow(performance.now(), undefined)
    refresh(false)
    restartTimer()
  }

  reset()

  return {
    recordFrame(presentedFrames?: number) {
      if (disposed || source.isPaused() || source.isSeeking())
        return
      if (presentedFrames === undefined) {
        presented += 1
        return
      }
      presented += lastPresentedFrames === undefined ? 1 : Math.max(1, presentedFrames - lastPresentedFrames)
      lastPresentedFrames = presentedFrames
    },
    recordDraw() {
      if (!disposed && !source.isPaused() && !source.isSeeking())
        processed += 1
    },
    recordDuration(stage: TelemetryStage, ms: number) {
      if (disposed || !Number.isFinite(ms) || ms < 0)
        return
      stages[stage].count += 1
      stages[stage].total += ms
    },
    onPlaybackEvent(kind: 'reset' | 'pause') {
      if (kind === 'reset')
        reset()
      else
        refresh(false)
    },
    reset,
    dispose() {
      if (disposed)
        return
      disposed = true
      if (timer !== undefined) {
        globalThis.clearInterval(timer)
        timer = undefined
      }
    },
  }
}
