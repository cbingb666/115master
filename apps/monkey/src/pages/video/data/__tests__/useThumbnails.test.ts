import type { VideoSource } from '@/components/XPlayer/types'
import type { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import { normalizePlayerPreferences } from '@/utils/playerPreferences'
import { useDataThumbnails } from '../useThumbnails'

const { seeks, clipperUrls, clipperControl, pendingOpens } = vi.hoisted(() => ({ seeks: [] as { time: number, signal?: AbortSignal, resolve: (value: unknown) => void }[], clipperUrls: [] as string[], clipperControl: { deferOpen: false }, pendingOpens: [] as (() => void)[] }))
vi.mock('@/utils/clipper/m3u8Clipper', () => ({
  M3U8ClipperNew: class {
    hlsIo = { duration: 320, segments: [] }

    constructor(options: { url: string }) {
      clipperUrls.push(options.url)
    }

    open = async () => {
      if (clipperControl.deferOpen)
        await new Promise<void>(resolve => pendingOpens.push(resolve))
    }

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
let preferences: ReturnType<typeof usePlayerPreferences>
let scope: ReturnType<typeof effectScope>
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
  clipperUrls.length = 0
  clipperControl.deferOpen = false
  pendingOpens.length = 0
  vi.stubGlobal('createImageBitmap', vi.fn(async (_frame: unknown, options: ImageBitmapOptions) => ({ width: options.resizeWidth!, height: options.resizeHeight!, close: vi.fn() })))
  preferences = shallowRef(normalizePlayerPreferences())
  scope = effectScope()
  scope.run(() => data = useDataThumbnails(preferences))
  await data.initialize('video', source, 2)
})
afterEach(() => {
  scope.stop()
  data.destory()
  vi.unstubAllGlobals()
})

it.each([
  ['high', 1920, 1080],
  ['medium', 1280, 720],
  ['low', 640, 360],
] as const)('切换为 %s 画质后按新尺寸生成，旧缓存和未完成任务失效', async (thumbnailQuality, width, height) => {
  const first = request(1)
  seeks[0]!.resolve({ ...result(1), videoFrame: { displayWidth: 1920, displayHeight: 1080, close: vi.fn() } })
  const cached = await first
  const old = request(3)
  const active = seeks[seeks.length - 1]!
  preferences.value = { ...preferences.value, thumbnailQuality }
  await flush()
  if (thumbnailQuality === 'medium') {
    active.resolve(result(3))
    await old
  }
  else {
    expect(active.signal?.aborted).toBe(true)
    expect(await old).toBeUndefined()
    expect(cached?.img.close).toHaveBeenCalledOnce()
  }
  const preview = request(1)
  if (thumbnailQuality !== 'medium')
    seeks[seeks.length - 1]!.resolve({ ...result(1), videoFrame: { displayWidth: 1920, displayHeight: 1080, close: vi.fn() } })
  const frame = await preview
  expect(frame?.img.width).toBe(width)
  expect(frame?.img.height).toBe(height)
})

it('档位重建迟到时不占用新视频的预加载状态', async () => {
  clipperControl.deferOpen = true
  preferences.value = { ...preferences.value, thumbnailQuality: 'low' }
  const next = data.initialize('next-video', source, 2)
  expect(pendingOpens).toHaveLength(2)
  pendingOpens[0]!()
  await flush()
  pendingOpens[1]!()
  await next
  await flush()
  await data.autoBuffer('next-video')
  expect(seeks).toHaveLength(4)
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

it.each([
  [[1080, 360, 720], 720],
  [[2160, 360, 1080], 1080],
  [[360, 480], 480],
])('从 %s 档源选择 %s 档生成 720p 预览', async (qualities, expected) => {
  const sources: VideoSource[] = qualities.map(quality => ({ ...source[0]!, quality, url: `https://example.test/${quality}.m3u8` }))
  sources.push({ ...source[0]!, type: 'auto', quality: 99999, url: 'https://example.test/original.mp4' })
  await data.initialize('video', sources, 2)
  expect(clipperUrls[clipperUrls.length - 1]).toBe(`https://example.test/${expected}.m3u8`)
})

it.each([
  [1920, 1080, 1280, 720],
  [1280, 720, 1280, 720],
  [1080, 1920, 405, 720],
  [800, 600, 800, 600],
  [256, 144, 256, 144],
])('以高质量等比生成 %s×%s 的预览，不放大小源', async (width, height, expectedWidth, expectedHeight) => {
  const preview = request(20)
  const decoded = result(20)
  decoded.videoFrame.displayWidth = width
  decoded.videoFrame.displayHeight = height
  seeks[0]!.resolve(decoded)
  const frame = await preview
  expect(frame?.img.width).toBe(expectedWidth)
  expect(frame?.img.height).toBe(expectedHeight)
  expect(createImageBitmap).toHaveBeenCalledWith(decoded.videoFrame, expect.objectContaining({ resizeQuality: 'high' }))
  expect(decoded.videoFrame.close).toHaveBeenCalledOnce()
})

it('缓存按像素预算淘汰旧帧，并保留最近访问的帧', async () => {
  const frames = []
  for (let index = 0; index < 80; index++) {
    const preview = request(index * 2 + 1)
    seeks[seeks.length - 1]!.resolve({ ...result(index * 2 + 1), videoFrame: { displayWidth: 1920, displayHeight: 1080, close: vi.fn() } })
    frames.push(await preview)
    if (index === 8)
      await data.onThumbnailRequest({ id: 'video', time: 1, type: 'Cache', isLast: true })
  }
  const bitmaps = vi.mocked(createImageBitmap).mock.results
  const live = await Promise.all(bitmaps.map(item => item.value))
  const bytes = live.filter(bitmap => !vi.mocked(bitmap.close).mock.calls.length).reduce((total, bitmap) => total + bitmap.width * bitmap.height * 4, 0)
  expect(bytes).toBeLessThanOrEqual(256 * 1024 * 1024)
  expect(frames[0]?.img.close).not.toHaveBeenCalled()
  expect(frames[1]?.img.close).toHaveBeenCalledOnce()
  expect(frames.at(-1)?.img.close).not.toHaveBeenCalled()
  data.destory()
  for (const bitmap of live)
    expect(bitmap.close).toHaveBeenCalledOnce()
})

it('缓存淘汰不关闭仍在显示的帧，显示结束后才释放', async () => {
  const preview = request(1)
  seeks[0]!.resolve({ ...result(1), videoFrame: { displayWidth: 1920, displayHeight: 1080, close: vi.fn() } })
  const frame = await preview
  const release = frame?.retain?.()
  for (let index = 1; index < 100; index++) {
    const next = request(index * 2 + 1)
    seeks[seeks.length - 1]!.resolve({ ...result(index * 2 + 1), videoFrame: { displayWidth: 1920, displayHeight: 1080, close: vi.fn() } })
    await next
  }
  expect(await data.onThumbnailRequest({ id: 'video', time: 1, type: 'Cache', isLast: true })).toBeUndefined()
  expect(frame?.img.close).not.toHaveBeenCalled()
  release?.()
  expect(frame?.img.close).toHaveBeenCalledOnce()
})

it('切换源不关闭仍在显示的帧，显示结束后才释放', async () => {
  const preview = request(1)
  seeks[0]!.resolve(result(1))
  const frame = await preview
  expect(frame?.retain).toBeTypeOf('function')
  const release = frame?.retain?.()
  await data.initialize('next-video', source, 2)
  expect(frame?.img.close).not.toHaveBeenCalled()
  release?.()
  release?.()
  expect(frame?.img.close).toHaveBeenCalledOnce()
})

it('后台预加载达到位图预算后停止，未缓存位置仍可按需生成', async () => {
  await data.autoBuffer('video')
  await flush()
  for (let index = 0; index < 160 && index < seeks.length; index++) {
    seeks[index]!.resolve({ ...result(seeks[index]!.time), videoFrame: { displayWidth: 1920, displayHeight: 1080, close: vi.fn() } })
    await flush()
  }
  expect(seeks).toHaveLength(72)
  const target = Array.from({ length: 160 }, (_, index) => index * 2 + 1).find(time => !seeks.some(seek => seek.time === time))!
  const count = seeks.length
  const preview = request(target)
  expect(seeks).toHaveLength(count + 1)
  seeks[seeks.length - 1]!.resolve(result(target))
  expect((await preview)?.frameTime).toBe(target)
})

it.each([
  ['high', 512, 64],
  ['medium', 256, 72],
  ['low', 128, 145],
] as const)('%s 档预加载遵守 %s MiB 的预算并释放淘汰帧', async (thumbnailQuality, budgetMiB, expectedCount) => {
  preferences.value = { ...preferences.value, thumbnailQuality, autoLoadThumbnails: false }
  await flush()
  preferences.value = { ...preferences.value, autoLoadThumbnails: true }
  await data.autoBuffer('video')
  for (let index = 0; index < 160 && index < seeks.length; index++) {
    seeks[index]!.resolve({ ...result(seeks[index]!.time), videoFrame: { displayWidth: 3840, displayHeight: 2160, close: vi.fn() } })
    await flush()
  }
  expect(seeks).toHaveLength(expectedCount)
  // 在已满缓存之外继续按需生成，验证预算不会仅在预加载阶段生效。
  for (let index = 0; index <= expectedCount; index++) {
    const preview = request(index * 2 + 1)
    const pending = seeks[seeks.length - 1]!
    pending.resolve({ ...result(pending.time), videoFrame: { displayWidth: 3840, displayHeight: 2160, close: vi.fn() } })
    await preview
  }
  const bitmaps = await Promise.all(vi.mocked(createImageBitmap).mock.results.map(item => item.value))
  const bytes = bitmaps.filter(bitmap => !vi.mocked(bitmap.close).mock.calls.length).reduce((total, bitmap) => total + bitmap.width * bitmap.height * 4, 0)
  expect(bytes).toBeLessThanOrEqual(budgetMiB * 1024 * 1024)
  expect(bitmaps.some(bitmap => vi.mocked(bitmap.close).mock.calls.length > 0)).toBe(true)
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
