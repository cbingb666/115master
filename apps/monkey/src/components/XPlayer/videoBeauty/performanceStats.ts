const intervalMs = 1000

type BeautyStage = 'segmentationMs' | 'submissionMs' | 'ganInferenceMs' | 'ganFrameMs'

export interface BeautyPerformanceStats {
  width: number
  height: number
  paused: boolean
  playbackFps?: number
  processedFps?: number
  droppedFrames?: number
  segmentationMs?: number
  submissionMs?: number
  ganInferenceMs?: number
  ganFrameMs?: number
}

export function monitorBeautyPerformance(video: HTMLVideoElement, publish: (stats: BeautyPerformanceStats) => void) {
  const events = new AbortController()
  const stages = {
    segmentationMs: { count: 0, total: 0 },
    submissionMs: { count: 0, total: 0 },
    ganInferenceMs: { count: 0, total: 0 },
    ganFrameMs: { count: 0, total: 0 },
  }
  let previous: BeautyPerformanceStats | undefined
  let lastFrame: number | undefined
  let presented = 0
  let processed = 0
  let started = 0
  let droppedAtStart: number | undefined

  function readDroppedFrames() {
    try {
      return video.getVideoPlaybackQuality?.().droppedVideoFrames
    }
    catch {
      return undefined
    }
  }

  function average(stage: BeautyStage, paused: boolean) {
    const { count, total } = stages[stage]
    return count > 0 ? total / count : paused ? previous?.[stage] : undefined
  }

  function clearWindow(now: number, dropped: number | undefined) {
    started = now
    droppedAtStart = dropped
    presented = processed = 0
    for (const stage of Object.values(stages))
      stage.count = stage.total = 0
  }

  function refresh(completeWindow: boolean) {
    const now = performance.now()
    const elapsed = (now - started) / 1000
    const paused = video.paused || video.ended
    const running = completeWindow && !paused && !video.seeking && elapsed >= 0.75
    const dropped = readDroppedFrames()
    const stats: BeautyPerformanceStats = {
      width: video.videoWidth,
      height: video.videoHeight,
      paused,
      playbackFps: running ? presented / elapsed : undefined,
      processedFps: running ? processed / elapsed : undefined,
      droppedFrames: running && dropped !== undefined && droppedAtStart !== undefined && dropped >= droppedAtStart
        ? dropped - droppedAtStart
        : undefined,
      segmentationMs: average('segmentationMs', paused),
      submissionMs: average('submissionMs', paused),
      ganInferenceMs: average('ganInferenceMs', paused),
      ganFrameMs: average('ganFrameMs', paused),
    }
    previous = stats
    clearWindow(now, dropped)
    publish(stats)
  }

  function reset() {
    previous = undefined
    lastFrame = undefined
    clearWindow(performance.now(), undefined)
    refresh(false)
  }

  for (const name of ['playing', 'seeking', 'resize', 'emptied'] as const)
    video.addEventListener(name, reset, { signal: events.signal })
  for (const name of ['pause', 'ended'] as const)
    video.addEventListener(name, () => refresh(false), { signal: events.signal })

  reset()
  const timer = window.setInterval(() => refresh(true), intervalMs)

  return {
    recordFrame(frame: number) {
      if (video.paused || video.ended || video.seeking)
        return
      // The browser counter includes presented frames even if a busy thread missed their callbacks.
      presented += lastFrame === undefined ? 1 : Math.max(1, frame - lastFrame)
      lastFrame = frame
    },
    recordDraw() {
      if (!video.paused && !video.ended && !video.seeking)
        processed++
    },
    recordDuration(stage: BeautyStage, ms: number) {
      if (!Number.isFinite(ms) || ms < 0)
        return
      stages[stage].count++
      stages[stage].total += ms
    },
    reset,
    dispose() {
      window.clearInterval(timer)
      events.abort()
    },
  }
}
