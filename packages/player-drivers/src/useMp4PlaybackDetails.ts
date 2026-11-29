import type { Mp4PlaybackDetails } from '@115master/player-session'
import { getCurrentScope, onScopeDispose, shallowReadonly, shallowRef, watch } from 'vue'
import { calculateMp4Averages, observeMp4Network, readMp4Metadata, readMp4Network } from './mp4PlaybackDetails.js'

interface DetailsSource {
  visible: () => boolean
  loaded: () => boolean
  loader: () => (Parameters<typeof observeMp4Network>[0] & { meta: unknown }) | undefined
}

/** 被动诊断：不调用 loader 方法，所有采集均离开 load / seek 调用栈。 */
export function useMp4PlaybackDetails(source: DetailsSource) {
  const details = shallowRef<Mp4PlaybackDetails>()
  let video: HTMLVideoElement | undefined
  let disposed = false
  let generation = 0
  let pollGeneration = 0
  let seeking = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let idle: number | undefined
  let idleFallback = false
  let idleGeneration = 0
  let metadata: ReturnType<typeof readMp4Metadata> | undefined
  let averages: ReturnType<typeof calculateMp4Averages> | undefined
  let averagesDone = false
  let network: ReturnType<typeof observeMp4Network> | undefined
  let baseline: { time: number, frames: number } | undefined

  const active = () => !disposed && source.visible() && source.loaded()
    && document.visibilityState !== 'hidden' && !!video

  function resetBaseline() {
    baseline = undefined
    if (details.value?.playback.estimatedFramerate !== undefined) {
      details.value = { ...details.value, playback: { ...details.value.playback, estimatedFramerate: undefined } }
    }
  }

  function cancelIdle() {
    idleGeneration++
    if (idle !== undefined) {
      if (idleFallback)
        window.clearTimeout(idle)
      else window.cancelIdleCallback(idle)
      idle = undefined
    }
  }

  function stop() {
    pollGeneration++
    clearTimeout(timer)
    timer = undefined
    cancelIdle()
    resetBaseline()
  }

  function scheduleAverages() {
    if (!active() || seeking || video?.seeking || averagesDone || idle !== undefined || !averages)
      return
    const request = generation
    const instance = video
    const idleRequest = ++idleGeneration
    const run = (deadline?: IdleDeadline) => {
      if (idleRequest !== idleGeneration)
        return
      idle = undefined
      if (request !== generation || instance !== video || !active() || seeking || video?.seeking)
        return
      const started = performance.now()
      try {
        // 时间上限之外再限制步数，避免时钟精度较低时长时间占用主线程。
        for (let steps = 0; steps < 1000 && performance.now() - started < 4; steps++) {
          if (deadline && deadline.timeRemaining() < 1)
            break
          const next = averages?.next()
          if (next?.done) {
            averagesDone = true
            averages = undefined
            if (metadata)
              metadata = { ...metadata, media: { ...metadata.media, ...next.value } }
            if (details.value && metadata)
              details.value = { ...details.value, media: metadata.media }
            break
          }
        }
      }
      catch {
        // 第三方元数据不可读时只放弃计算，不影响媒体播放。
        averagesDone = true
        averages = undefined
      }
      scheduleAverages()
    }
    idleFallback = typeof window.requestIdleCallback !== 'function'
    idle = idleFallback ? window.setTimeout(() => run(), 16) : window.requestIdleCallback(run)
  }

  function sample() {
    if (!active() || !video)
      return
    try {
      const loader = source.loader()
      if (!metadata && loader) {
        metadata = readMp4Metadata(loader.meta)
        averages = calculateMp4Averages(loader.meta)
      }
      const playback: Mp4PlaybackDetails['playback'] = {}
      const current = video.currentTime
      if (Number.isFinite(current) && current >= 0) {
        playback.currentTime = current
        playback.bufferedSeconds = 0
      }
      const ranges: Array<[number, number]> = []
      for (let i = 0; i < video.buffered.length; i++) {
        const start = video.buffered.start(i)
        const end = video.buffered.end(i)
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start)
          continue
        ranges.push([start, end])
        if (current >= start && current <= end)
          playback.bufferedSeconds = end - current
      }
      playback.bufferedRanges = ranges
      try {
        const quality = video.getVideoPlaybackQuality?.()
        if (quality && Number.isSafeInteger(quality.totalVideoFrames) && quality.totalVideoFrames >= 0)
          playback.totalFrames = quality.totalVideoFrames
        if (quality && Number.isSafeInteger(quality.droppedVideoFrames) && quality.droppedVideoFrames >= 0
          && (playback.totalFrames === undefined || quality.droppedVideoFrames <= playback.totalFrames)) {
          playback.droppedFrames = quality.droppedVideoFrames
        }
      }
      catch { /* 能力检测通过但浏览器拒绝统计时保留其他信息。 */ }
      const now = performance.now()
      if (!video.paused && !video.ended && !seeking && !video.seeking
        && playback.totalFrames !== undefined && playback.droppedFrames !== undefined) {
        const frames = playback.totalFrames - playback.droppedFrames
        if (baseline && now > baseline.time && now - baseline.time <= 2000 && frames >= baseline.frames)
          playback.estimatedFramerate = (frames - baseline.frames) * 1000 / (now - baseline.time)
        baseline = { time: now, frames }
      }
      else {
        baseline = undefined
      }
      details.value = {
        media: metadata?.media ?? {},
        streams: metadata?.streams ?? [],
        playback,
        network: network?.read() ?? readMp4Network(loader?.downloadInfo),
      }
      scheduleAverages()
    }
    catch { /* 诊断不可用时保留已经获得的字段，不向播放链路传播错误。 */ }
    scheduleSample(1000)
  }

  function scheduleSample(delay: number) {
    const request = pollGeneration
    timer = setTimeout(() => {
      if (request === pollGeneration)
        sample()
    }, delay)
  }

  function reconcile() {
    stop()
    if (active())
      scheduleSample(0)
  }
  function onSeeking() {
    seeking = true
    resetBaseline()
    cancelIdle()
  }
  function onSeeked() {
    seeking = false
    resetBaseline()
    scheduleAverages()
  }
  function detach() {
    video?.removeEventListener('seeking', onSeeking)
    video?.removeEventListener('seeked', onSeeked)
    video?.removeEventListener('pause', resetBaseline)
    video?.removeEventListener('playing', resetBaseline)
  }
  function reset() {
    generation++
    stop()
    network?.reset()
    metadata = undefined
    averages = undefined
    averagesDone = false
    details.value = undefined
    seeking = false
  }
  function attach(element: HTMLVideoElement) {
    detach()
    reset()
    video = element
    network?.dispose()
    const loader = source.loader()
    network = loader ? observeMp4Network(loader) : undefined
    video.addEventListener('seeking', onSeeking)
    video.addEventListener('seeked', onSeeked)
    video.addEventListener('pause', resetBaseline)
    video.addEventListener('playing', resetBaseline)
    reconcile()
  }
  const unwatch = watch(() => [source.visible(), source.loaded()], reconcile, { flush: 'sync' })
  document.addEventListener('visibilitychange', reconcile)
  function dispose() {
    if (disposed)
      return
    disposed = true
    reset()
    detach()
    network?.dispose()
    network = undefined
    video = undefined
    unwatch()
    document.removeEventListener('visibilitychange', reconcile)
  }
  // 异步创建的内核由 destroy 显式清理；存在作用域时也支持自动释放。
  if (getCurrentScope())
    onScopeDispose(dispose)
  return { details: shallowReadonly(details), attach, reset, dispose }
}
