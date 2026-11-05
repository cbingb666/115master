import { afterEach, expect, it, vi } from 'vitest'
import { M3U8ClipperNew } from '../m3u8Clipper'

vi.mock('../demuxerTsNew', () => ({ DemuxerTsNew: class { destroy() {} } }))
afterEach(() => {
  vi.unstubAllGlobals()
})
it.each(['signal', 'destroy'])('%s 中止正在读取的分片并关闭解码器', async (action) => {
  const close = vi.fn()
  vi.stubGlobal('VideoDecoder', class {
    state = 'unconfigured'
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
  clipper.hlsIo.segments = [{ timestamp: 0, endTime: 10, duration: 10, url: 'https://example.test/0.ts', uri: '0.ts', timeline: 0 }]
  const controller = new AbortController()
  const pending = clipper.seek(2, false, 1, undefined, controller.signal)
  const rejected = expect(pending).rejects.toBeDefined()
  if (action === 'signal')
    controller.abort()
  else clipper.destroy()
  expect(networkSignal?.aborted).toBe(true)
  expect(close).toHaveBeenCalledOnce()
  await rejected
})
