import type { VideoSource } from '@/components/XPlayer/types'
import type { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { useDataThumbnails } from '../useThumbnails'

const { seeks } = vi.hoisted(() => ({ seeks: [] as { time: number, signal?: AbortSignal, resolve: (value: unknown) => void }[] }))
vi.mock('@/utils/clipper/m3u8Clipper', () => ({
  M3U8ClipperNew: class {
    hlsIo = { duration: 320, segments: [] }
    open = async () => {}
    destroy = () => {}
    seek(time: number, _first: boolean, _interval: number, _logger: unknown, signal?: AbortSignal) {
      return new Promise((resolve, reject) => {
        seeks.push({ time, signal, resolve })
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    }
  },
}))
let data: ReturnType<typeof useDataThumbnails>
const source = [{ type: 'hls', quality: 1, url: 'https://example.test/video.m3u8' }] as VideoSource[]
async function flush() {
  for (let i = 0; i < 20; i++)
    await Promise.resolve()
}
const request = (time: number, signal?: AbortSignal) => data.onThumbnailRequest({ id: 'video', time, isLast: true, type: 'Must', signal })
function result(time: number) {
  return { videoFrame: { displayWidth: 320, displayHeight: 180, close: vi.fn() }, frameTime: time, consumedTime: 1 }
}
beforeEach(async () => {
  seeks.length = 0
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close: vi.fn() })))
  data = useDataThumbnails(shallowRef({ autoLoadThumbnails: true }) as ReturnType<typeof usePlayerPreferences>)
  await data.initialize('video', source, 2)
})
afterEach(() => {
  data.destory()
  vi.unstubAllGlobals()
})

it('后台占满时立即抢占，悬停生成期间不启动其他后台任务', async () => {
  await data.autoBuffer('video')
  await flush()
  expect(seeks).toHaveLength(4)
  const target = [21, 41, 61, 81, 101].find(time => !seeks.some(s => s.time === time))!
  const preview = request(target)
  await flush()
  expect(seeks.slice(0, 4).every(s => s.signal?.aborted)).toBe(true)
  expect(seeks).toHaveLength(5)
  expect(seeks[4]!.time).toBe(target)
  seeks[4]!.resolve(result(target))
  expect((await preview)?.frameTime).toBe(target)
  await flush()
  expect(seeks.length).toBeGreaterThan(5)
})

it('悬停命中正在预加载的采样点时复用生成任务', async () => {
  await data.autoBuffer('video')
  await flush()
  const target = seeks[0]!
  const preview = request(target.time)
  await flush()
  expect(seeks).toHaveLength(4)
  expect(target.signal?.aborted).toBe(false)
  expect(seeks.slice(1).every(s => s.signal?.aborted)).toBe(true)
  target.resolve(result(target.time))
  expect((await preview)?.frameTime).toBe(target.time)
})

it('同一采样点并发请求只解码一次', async () => {
  const first = request(20)
  const second = request(20.5)
  await flush()
  expect(seeks).toHaveLength(1)
  seeks[0]!.resolve(result(20))
  expect(await first).toBe(await second)
})

it('移动到新位置立即取消过时生成，离开预览取消当前生成', async () => {
  const controller = new AbortController()
  const old = request(20, controller.signal)
  await flush()
  const current = request(40, controller.signal)
  await flush()
  expect(seeks[0]!.signal?.aborted).toBe(true)
  controller.abort()
  await flush()
  expect(seeks[1]!.signal?.aborted).toBe(true)
  expect(await old).toBeUndefined()
  expect(await current).toBeUndefined()
})

it('cache 请求不会启动生成', async () => {
  await data.onThumbnailRequest({ id: 'video', time: 20, type: 'Cache', isLast: true })
  expect(seeks).toHaveLength(0)
})

it('销毁期间创建完成的位图被释放，不写回缓存', async () => {
  let finish!: (value: ImageBitmap) => void
  vi.stubGlobal('createImageBitmap', () => new Promise(resolve => finish = resolve))
  const pending = request(20)
  await flush()
  const decoded = result(20)
  seeks[0]!.resolve(decoded)
  await flush()
  data.destory()
  const bitmap = { close: vi.fn() } as unknown as ImageBitmap
  finish(bitmap)
  expect(await pending).toBeUndefined()
  expect(bitmap.close).toHaveBeenCalledOnce()
  expect(decoded.videoFrame.close).toHaveBeenCalledOnce()
})
