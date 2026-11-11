// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useMp4PlaybackDetails } from '../playerCore/useMp4PlaybackDetails'

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function setup() {
  vi.useFakeTimers()
  const visible = ref(false)
  const loaded = ref(true)
  const video = document.createElement('video')
  const quality = vi.fn(() => ({ totalVideoFrames: 100, droppedVideoFrames: 0 }))
  Object.defineProperties(video, {
    getVideoPlaybackQuality: { value: quality, configurable: true },
    paused: { value: false, configurable: true },
    buffered: { value: { length: 2, start: (i: number) => [0, 20][i], end: (i: number) => [10, 30][i] } },
  })
  video.currentTime = 5
  const loader = { meta: { videoCodec: 'avc1', width: 1920 }, downloadInfo: [{ size: 2000, startTime: 10, endTime: 20 }] }
  const scope = effectScope()
  const collector = scope.run(() => useMp4PlaybackDetails({
    visible: () => visible.value,
    loaded: () => loaded.value,
    loader: () => loader,
  }))!
  collector.attach(video)
  cleanups.push(() => {
    collector.dispose()
    scope.stop()
  })
  return { collector, visible, loaded, video, quality, loader, scope }
}

it('在作用域内创建时，停止作用域自动结束采集', () => {
  const { collector, visible, quality, scope } = setup()
  visible.value = true
  vi.advanceTimersByTime(1)
  expect(collector.details.value).toBeDefined()
  scope.stop()
  quality.mockClear()
  visible.value = false
  visible.value = true
  document.dispatchEvent(new Event('visibilitychange'))
  vi.advanceTimersByTime(5000)
  expect(quality).not.toHaveBeenCalled()
  expect(collector.details.value).toBeUndefined()
})

it('仅面板打开时采集，保留零丢帧、缓冲与最近请求口径', () => {
  const { collector, visible, quality } = setup()
  vi.advanceTimersByTime(2000)
  expect(quality).not.toHaveBeenCalled()
  visible.value = true
  vi.advanceTimersByTime(1)
  expect(collector.details.value).toMatchObject({
    media: { videoCodec: 'avc1', width: 1920 },
    playback: { currentTime: 5, bufferedSeconds: 5, bufferedRanges: [[0, 10], [20, 30]], totalFrames: 100, droppedFrames: 0 },
    network: { bytes: 2000, durationMs: 10, bytesPerSecond: 200000 },
  })
  visible.value = false
  quality.mockClear()
  vi.advanceTimersByTime(5000)
  expect(quality).not.toHaveBeenCalled()
})

it('播放帧率排除丢帧，暂停、seek、后台恢复后丢弃旧采样', () => {
  const { collector, visible, quality, video } = setup()
  visible.value = true
  vi.advanceTimersByTime(1)
  quality.mockReturnValue({ totalVideoFrames: 130, droppedVideoFrames: 2 })
  vi.advanceTimersByTime(1000)
  expect(collector.details.value?.playback.estimatedFramerate).toBe(28)
  video.dispatchEvent(new Event('pause'))
  expect(collector.details.value?.playback.estimatedFramerate).toBeUndefined()
  video.dispatchEvent(new Event('seeking'))
  vi.advanceTimersByTime(2000)
  expect(collector.details.value?.playback.estimatedFramerate).toBeUndefined()
  video.dispatchEvent(new Event('seeked'))
  vi.advanceTimersByTime(1)
  expect(collector.details.value?.playback.estimatedFramerate).toBeUndefined()
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
  document.dispatchEvent(new Event('visibilitychange'))
  quality.mockClear()
  vi.advanceTimersByTime(2000)
  expect(quality).not.toHaveBeenCalled()
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  document.dispatchEvent(new Event('visibilitychange'))
  vi.advanceTimersByTime(1)
  expect(collector.details.value?.playback.estimatedFramerate).toBeUndefined()
})

it('换源清空统计、能力缺失与采集异常不干扰播放，销毁幂等', () => {
  const { collector, visible, video, loaded, loader } = setup()
  visible.value = true
  vi.advanceTimersByTime(1)
  loaded.value = false
  collector.reset()
  loader.meta = { videoCodec: 'hvc1', width: 1280 }
  expect(collector.details.value).toBeUndefined()
  vi.advanceTimersByTime(2000)
  expect(collector.details.value).toBeUndefined()
  Object.defineProperty(video, 'getVideoPlaybackQuality', { value: undefined })
  loaded.value = true
  vi.advanceTimersByTime(1)
  expect(collector.details.value?.media.videoCodec).toBe('hvc1')
  expect(collector.details.value?.playback.totalFrames).toBeUndefined()
  collector.dispose()
  collector.dispose()
  vi.advanceTimersByTime(5000)
  expect(collector.details.value).toBeUndefined()
})

it('取消空闲计算并拒绝迟到回调，重新打开后继续分批计算', () => {
  const callbacks: IdleRequestCallback[] = []
  const idle = vi.fn((callback: IdleRequestCallback) => callbacks.push(callback))
  vi.stubGlobal('requestIdleCallback', idle)
  vi.stubGlobal('cancelIdleCallback', vi.fn())
  cleanups.push(() => vi.unstubAllGlobals())
  const { collector, visible, video, loader } = setup()
  Object.assign(loader.meta, { moov: { trak: [{
    tkhd: { trackId: 1 },
    mdia: { hdlr: { handlerType: 'vide' }, mdhd: { timescale: 1000 }, minf: { stbl: {
      stts: { entryCount: 1, entries: [{ count: 3000, delta: 40 }] },
      stsz: { sampleSize: 0, sampleCount: 3000, entrySizes: Array.from({ length: 3000 }, () => 100) },
    } } },
  }] } })
  const deadline = { didTimeout: false, timeRemaining: () => 20 }
  visible.value = true
  vi.advanceTimersByTime(1)
  const first = callbacks[0]
  first(deadline)
  expect(collector.details.value?.media.averageFramerate).toBeUndefined()
  video.dispatchEvent(new Event('seeking'))
  const stale = callbacks[1]
  stale(deadline)
  expect(callbacks).toHaveLength(2)
  video.dispatchEvent(new Event('seeked'))
  expect(callbacks).toHaveLength(3)
  visible.value = false
  visible.value = true
  vi.advanceTimersByTime(1)
  const before = callbacks.length
  callbacks[2](deadline)
  expect(callbacks).toHaveLength(before)
  for (let i = before - 1; i < callbacks.length; i++) callbacks[i](deadline)
  expect(collector.details.value?.media.averageFramerate).toBe(25)
  expect(collector.details.value?.media.videoBitrate).toBe(20000)
  collector.reset()
  callbacks[callbacks.length - 1](deadline)
  expect(collector.details.value).toBeUndefined()
})
