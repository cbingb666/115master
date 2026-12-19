import { afterEach, expect, it, vi } from 'vitest'
import { M3U8ClipperNew } from '../m3u8Clipper'

vi.mock('../demuxerTsNew', () => ({
  loadTsDemuxer: async () => undefined,
  DemuxerTsNew: class { destroy() {} },
}))
afterEach(() => {
  vi.unstubAllGlobals()
})
it.each(['signal', 'destroy'])('%s 中止正在读取的分片并关闭解码器', async (action) => {
  const close = vi.fn()
  vi.stubGlobal('VideoDecoder', class {
    state = 'unconfigured'
    decodeQueueSize = 0
    close() {
      close()
      this.state = 'closed'
    }
  })
  let networkSignal: AbortSignal | undefined
  vi.stubGlobal('fetch', vi.fn((_url, options) => new Promise((_resolve, reject) => {
    networkSignal = options.signal
    networkSignal!.addEventListener('abort', () => reject(networkSignal!.reason), { once: true })
  })))
  const clipper = new M3U8ClipperNew({ url: 'https://example.test/video.m3u8' })
  clipper.hlsIo.segments = [{ timestamp: 0, endTime: 10, duration: 10, url: 'https://example.test/0.ts', uri: '0.ts', timeline: 0, presentationTimeline: { time: 0, originTimestamp: 0 } }]
  const controller = new AbortController()
  const pending = clipper.seek(2, false, 1, undefined, controller.signal)
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  await vi.waitFor(() => expect(networkSignal).toBeDefined())
  if (action === 'signal')
    controller.abort()
  else clipper.destroy()
  expect(networkSignal?.aborted).toBe(true)
  expect(close).toHaveBeenCalledOnce()
  await rejected
})

it('同分片批次取消一个采样点不影响其他点，最后一个取消才中止共享读取', async () => {
  const close = vi.fn()
  vi.stubGlobal('VideoDecoder', class {
    state = 'unconfigured'
    decodeQueueSize = 0
    close() {
      close()
      this.state = 'closed'
    }
  })
  let networkSignal: AbortSignal | undefined
  const fetch = vi.fn((_url, options) => new Promise((_resolve, reject) => {
    networkSignal = options.signal
    networkSignal!.addEventListener('abort', () => reject(networkSignal!.reason), { once: true })
  }))
  vi.stubGlobal('fetch', fetch)
  const clipper = new M3U8ClipperNew({ url: 'https://example.test/video.m3u8' })
  clipper.hlsIo.segments = [{ timestamp: 0, endTime: 6, duration: 6, url: 'https://example.test/0.ts', uri: '0.ts', timeline: 0, presentationTimeline: { time: 0, originTimestamp: 0 } }]
  const controllers = [new AbortController(), new AbortController(), new AbortController()]
  const batch = clipper.seekBatch({
    requests: controllers.map((controller, index) => ({ time: index * 2 + 1, signal: controller.signal })),
    firstFramePriority: false,
    samplingInterval: 2,
  })
  const rejected = batch.frames.map(frame => expect(frame.result).rejects.toMatchObject({ name: 'AbortError' }))
  controllers[0]!.abort()
  await rejected[0]
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
  expect(networkSignal?.aborted).toBe(false)
  expect(close).not.toHaveBeenCalled()
  controllers[1]!.abort()
  expect(networkSignal?.aborted).toBe(false)
  controllers[2]!.abort()
  await Promise.all(rejected)
  await batch.finished
  expect(networkSignal?.aborted).toBe(true)
  expect(close).toHaveBeenCalledOnce()
})
