import type { ShallowRef } from 'vue'
import type { VideoSource } from '@/components/XPlayer/types'
import type { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import { normalizePlayerPreferences } from '@/utils/playerPreferences'
import { useDataThumbnails } from '../useThumbnails'

const { seeks, clipperUrls, clipperControl, pendingOpens } = vi.hoisted(() => ({ seeks: [] as { time: number, signal?: AbortSignal, resolve: (value: unknown) => void, reject: (error: unknown) => void }[], clipperUrls: [] as string[], clipperControl: { deferOpen: false, deferAbort: false, duration: 320 }, pendingOpens: [] as (() => void)[] }))
vi.mock('@/utils/clipper/m3u8Clipper', () => ({
  M3U8ClipperNew: class {
    hlsIo = { duration: clipperControl.duration, segments: [] }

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
        seeks.push({ time, signal, resolve, reject })
        signal?.addEventListener('abort', () => {
          if (!clipperControl.deferAbort)
            reject(signal.reason)
        }, { once: true })
      })
    }
  },
}))
let data: ReturnType<typeof useDataThumbnails>
let preferences: ReturnType<typeof usePlayerPreferences>
let debugEnabled: ShallowRef<boolean>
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
  clipperControl.deferAbort = false
  clipperControl.duration = 320
  pendingOpens.length = 0
  vi.stubGlobal('createImageBitmap', vi.fn(async (_frame: unknown, options: ImageBitmapOptions) => ({ width: options.resizeWidth!, height: options.resizeHeight!, close: vi.fn() })))
  preferences = shallowRef(normalizePlayerPreferences())
  debugEnabled = shallowRef(false)
  scope = effectScope()
  scope.run(() => data = useDataThumbnails(preferences, debugEnabled))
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
  await flush()
  if (thumbnailQuality !== 'medium')
    seeks.slice().reverse().find(seek => seek.time === 1 && !seek.signal?.aborted)!.resolve({ ...result(1), videoFrame: { displayWidth: 1920, displayHeight: 1080, close: vi.fn() } })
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
  expect(seeks.slice(0, 4).filter(s => s.signal?.aborted)).toHaveLength(1)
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
  expect(seeks.slice(1).every(s => !s.signal?.aborted)).toBe(true)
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

it('预测立即派发并与当前取图复用，范围为中心前后各全片采样点数的五分之一', async () => {
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  expect(seeks).toHaveLength(4)
  expect(seeks.every(seek => seek.time >= 97 && seek.time <= 225)).toBe(true)
  const current = request(161)
  expect(seeks).toHaveLength(4)
  seeks[0]!.resolve(result(161))
  await current
  await flush()
  const predicted = seeks.slice(1)
  expect(predicted).toHaveLength(4)
  expect(predicted.every(seek => seek.time >= 97 && seek.time <= 225)).toBe(true)
})

it('当前预览命中预测任务时复用解码，并保留其他区域内预测', async () => {
  const initial = request(161)
  seeks[0]!.resolve(result(161))
  await initial
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  await flush()
  const predicted = seeks[1]!
  const count = seeks.length
  const current = request(predicted.time)
  await flush()
  expect(seeks).toHaveLength(count)
  expect(predicted.signal?.aborted).toBe(false)
  expect(seeks.slice(2).every(seek => !seek.signal?.aborted)).toBe(true)
  predicted.resolve(result(predicted.time))
  expect((await current)?.frameTime).toBe(predicted.time)
})

async function cacheFrame(time: number) {
  const current = request(time)
  await flush()
  seeks.slice().reverse().find(seek => seek.time === time && !seek.signal?.aborted)!.resolve(result(time))
  await current
}

it('连续滑动的缓存未命中不会取消整个预测区域，完成后继续补充', async () => {
  await cacheFrame(161)
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  await flush()
  const predicted = seeks.slice(1)
  expect(predicted).toHaveLength(4)
  for (const observation of [{ time: 163, observedAt: 16 }, { time: 165, observedAt: 32 }]) {
    data.observePreview('video', { kind: 'observe', ...observation })
    expect(await data.onThumbnailRequest({ id: 'video', time: observation.time, type: 'Cache', isLast: false })).toBeUndefined()
    await flush()
  }
  const retained = predicted.filter(seek => !seek.signal?.aborted)
  expect(retained.length).toBeGreaterThan(0)
  const count = seeks.length
  retained[0]!.resolve(result(retained[0]!.time))
  await flush()
  expect(seeks.length).toBeGreaterThan(count)
})

it('当前点尚未缓存时也立即按光标意图派发预测，不等待防抖取图', async () => {
  preferences.value = { ...preferences.value, autoLoadThumbnails: false }
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  await data.onThumbnailRequest({ id: 'video', time: 161, type: 'Cache', isLast: false })
  await flush()
  expect(seeks).toHaveLength(4)
  expect(seeks[0]!.time).toBe(161)
  expect(seeks.every(seek => !seek.signal?.aborted)).toBe(true)
})

it('前台只抢占一个预测名额，取消未结算时不重复抢占且同点复用', async () => {
  await cacheFrame(161)
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  await flush()
  const predicted = seeks.slice(1)
  const target = [163, 165, 167, 169, 171].find(time => !predicted.some(seek => seek.time === time))!
  clipperControl.deferAbort = true
  const first = request(target)
  const second = request(target)
  await flush()
  const cancelled = predicted.filter(seek => seek.signal?.aborted)
  expect(cancelled).toHaveLength(1)
  expect(seeks).toHaveLength(5)
  cancelled[0]!.resolve(result(cancelled[0]!.time))
  await flush()
  expect(seeks).toHaveLength(6)
  const foreground = seeks[5]!
  expect(foreground.time).toBe(target)
  expect(predicted.filter(seek => !seek.signal?.aborted)).toHaveLength(3)
  foreground.resolve(result(target))
  expect(await first).toBe(await second)
})

it('缓存满后淘汰旧区域继续预测，保留显示引用且不增加位图预算', async () => {
  let releaseDisplayed: (() => void) | undefined
  let displayed: Awaited<ReturnType<typeof request>>
  for (let index = 0; index < 72; index++) {
    const current = request(index * 2 + 1)
    seeks[seeks.length - 1]!.resolve({ ...result(index * 2 + 1), videoFrame: { displayWidth: 1920, displayHeight: 1080, close: vi.fn() } })
    const frame = await current
    if (index === 0) {
      displayed = frame
      releaseDisplayed = frame?.retain?.()
    }
  }
  data.observePreview('video', { kind: 'observe', time: 143, observedAt: 0 })
  await flush()
  expect(seeks).toHaveLength(76)
  expect(displayed?.img.close).not.toHaveBeenCalled()
  for (let index = 72; index < 160 && index < seeks.length; index++) {
    const predicted = seeks[index]!
    predicted.resolve({ ...result(predicted.time), videoFrame: { displayWidth: 1920, displayHeight: 1080, close: vi.fn() } })
    await flush()
  }
  expect(seeks.slice(72)).toHaveLength(32)
  expect(seeks.slice(72).every(seek => seek.time >= 145 && seek.time <= 207)).toBe(true)
  expect(displayed?.img.close).not.toHaveBeenCalled()
  releaseDisplayed?.()
  expect(displayed?.img.close).toHaveBeenCalledOnce()
  const bitmaps = await Promise.all(vi.mocked(createImageBitmap).mock.results.map(item => item.value))
  const bytes = bitmaps.filter(bitmap => !vi.mocked(bitmap.close).mock.calls.length).reduce((sum, bitmap) => sum + bitmap.width * bitmap.height * 4, 0)
  expect(bytes).toBeLessThanOrEqual(256 * 1024 * 1024)
})

it('预测区域大于高画质预算时保留区域内缓存，不循环淘汰重取', async () => {
  preferences.value = { ...preferences.value, thumbnailQuality: 'high', autoLoadThumbnails: false }
  await flush()
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  for (let index = 0; index < 100 && index < seeks.length; index++) {
    const predicted = seeks[index]!
    predicted.resolve({ ...result(predicted.time), videoFrame: { displayWidth: 3840, displayHeight: 2160, close: vi.fn() } })
    await flush()
  }
  expect(seeks).toHaveLength(64)
  expect(new Set(seeks.map(seek => seek.time)).size).toBe(64)
  const bitmaps = await Promise.all(vi.mocked(createImageBitmap).mock.results.map(item => item.value))
  expect(bitmaps.every(bitmap => !vi.mocked(bitmap.close).mock.calls.length)).toBe(true)
  expect(bitmaps.reduce((sum, bitmap) => sum + bitmap.width * bitmap.height * 4, 0)).toBeLessThanOrEqual(512 * 1024 * 1024)
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 16 })
  await flush()
  expect(seeks).toHaveLength(64)
})

it('同一区域内的观测不重排或取消已经派发的稀疏预测', async () => {
  await cacheFrame(161)
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  await flush()
  const predicted = seeks.slice(1)
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 16 })
  await flush()
  expect(seeks).toHaveLength(5)
  expect(predicted.every(seek => !seek.signal?.aborted)).toBe(true)
})

it('区域移动保留交集内的在途预测，取消出界候选', async () => {
  await cacheFrame(161)
  await cacheFrame(201)
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  await flush()
  const predicted = seeks.slice(2)
  data.observePreview('video', { kind: 'observe', time: 201, observedAt: 1001 })
  await flush()
  const overlap = predicted.filter(seek => seek.time >= 137 && seek.time <= 265)
  const outside = predicted.filter(seek => seek.time < 137 || seek.time > 265)
  expect(overlap.length).toBeGreaterThan(0)
  expect(outside.length).toBeGreaterThan(0)
  expect(overlap.every(seek => !seek.signal?.aborted)).toBe(true)
  expect(outside.every(seek => seek.signal?.aborted)).toBe(true)
})

it('最新光标观测不会取消串行拖动仍在等待的前台帧', async () => {
  data.observePreview('video', { kind: 'observe', time: 21, observedAt: 0 })
  const current = request(21)
  const first = seeks[0]!
  data.observePreview('video', { kind: 'observe', time: 301, observedAt: 16 })
  await flush()
  expect(first.signal?.aborted).toBe(false)
  const predicted = seeks.slice(4)
  expect(predicted).toHaveLength(3)
  expect(predicted.every(seek => seek.time >= 255 && seek.time <= 319 && !seek.signal?.aborted)).toBe(true)
  first.resolve(result(21))
  expect((await current)?.frameTime).toBe(21)
  await flush()
  expect(seeks.filter(seek => seek.time === 21)).toHaveLength(1)
  expect(seeks.slice(4).filter(seek => !seek.signal?.aborted)).toHaveLength(4)
})

it('离开预测区域后取消预测，并恢复全片后台预加载', async () => {
  await cacheFrame(161)
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  await data.autoBuffer('video')
  await flush()
  const predicted = seeks.slice(1)
  expect(predicted).toHaveLength(4)
  expect(predicted.every(seek => seek.time >= 97 && seek.time <= 225)).toBe(true)
  data.observePreview('video', { kind: 'leave' })
  await flush()
  expect(predicted.every(seek => seek.signal?.aborted)).toBe(true)
  expect(seeks.slice(5)).toHaveLength(4)
})

it('关闭全片后台预加载保留在途预测并继续补充，离开后停止派发', async () => {
  await cacheFrame(161)
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  await data.autoBuffer('video')
  await flush()
  const predicted = seeks.slice(1)
  expect(predicted).toHaveLength(4)
  preferences.value = { ...preferences.value, autoLoadThumbnails: false }
  await flush()
  expect(predicted.every(seek => !seek.signal?.aborted)).toBe(true)
  expect(seeks).toHaveLength(5)
  predicted[0]!.resolve(result(predicted[0]!.time))
  await flush()
  expect(seeks).toHaveLength(6)
  expect(seeks[5]!.time).toBeGreaterThanOrEqual(97)
  expect(seeks[5]!.time).toBeLessThanOrEqual(225)
  data.observePreview('video', { kind: 'leave' })
  await flush()
  expect(seeks.slice(2).every(seek => seek.signal?.aborted)).toBe(true)
  expect(seeks).toHaveLength(6)
})

it('全片后台预加载初始关闭时仍按光标意图预测预取', async () => {
  preferences.value = { ...preferences.value, autoLoadThumbnails: false }
  await data.autoBuffer('video')
  await cacheFrame(161)
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  await flush()
  expect(seeks.slice(1)).toHaveLength(4)
  expect(seeks.slice(1).every(seek => seek.time >= 97 && seek.time <= 225)).toBe(true)
})

it('关闭全片后台预加载取消后台任务，保留当前前台请求', async () => {
  await data.autoBuffer('video')
  await flush()
  const background = seeks.slice()
  expect(background).toHaveLength(4)
  preferences.value = { ...preferences.value, autoLoadThumbnails: false }
  await flush()
  expect(background.every(seek => seek.signal?.aborted)).toBe(true)
  expect(seeks).toHaveLength(4)
  const current = request(161)
  await flush()
  const foreground = seeks[4]!
  preferences.value = { ...preferences.value, autoLoadThumbnails: true }
  preferences.value = { ...preferences.value, autoLoadThumbnails: false }
  await flush()
  expect(foreground.signal?.aborted).toBe(false)
  foreground.resolve(result(161))
  expect((await current)?.frameTime).toBe(161)
  expect(seeks).toHaveLength(5)
})

it('初始关闭后再开启全片后台预加载时开始派发后台任务', async () => {
  preferences.value = { ...preferences.value, autoLoadThumbnails: false }
  await data.autoBuffer('video')
  await flush()
  expect(seeks).toHaveLength(0)
  preferences.value = { ...preferences.value, autoLoadThumbnails: true }
  await flush()
  expect(seeks).toHaveLength(4)
})

it('取消尚未结算时仍计入四路并发，前台等待释放后优先启动', async () => {
  clipperControl.deferAbort = true
  await data.autoBuffer('video')
  const background = seeks.slice()
  const target = [21, 41, 61, 81, 101].find(time => !background.some(seek => seek.time === time))!
  const current = request(target)
  await flush()
  expect(seeks).toHaveLength(4)
  const cancelled = background.filter(seek => seek.signal?.aborted)
  expect(cancelled).toHaveLength(1)
  cancelled[0]!.resolve(result(cancelled[0]!.time))
  await flush()
  expect(seeks).toHaveLength(5)
  expect(seeks[4]!.time).toBe(target)
  seeks[4]!.resolve(result(target))
  expect((await current)?.frameTime).toBe(target)
})

it.each(['same-video', 'new-video'] as const)('%s 的同点新需求等待已取消旧任务结算再启动', async (mode) => {
  clipperControl.deferAbort = true
  const controller = new AbortController()
  const old = request(21, controller.signal)
  if (mode === 'new-video')
    await data.initialize('next-video', source, 2)
  else
    controller.abort()
  const current = data.onThumbnailRequest({ id: mode === 'new-video' ? 'next-video' : 'video', time: 21, type: 'Must', isLast: true })
  await flush()
  expect(seeks).toHaveLength(1)
  seeks[0]!.resolve(result(21))
  expect(await old).toBeUndefined()
  await flush()
  expect(seeks).toHaveLength(2)
  expect(seeks[1]!.signal?.aborted).toBe(false)
  seeks[1]!.resolve(result(21))
  expect((await current)?.frameTime).toBe(21)
})

it('预测失败后补其他空缺，同一区域不立即重试失败点', async () => {
  await cacheFrame(161)
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  await flush()
  const failed = seeks[1]!
  failed.reject(new Error('模拟读取失败'))
  await flush()
  expect(seeks).toHaveLength(6)
  expect(seeks.filter(seek => seek.time === failed.time)).toHaveLength(1)
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 16 })
  await flush()
  expect(seeks.filter(seek => seek.time === failed.time)).toHaveLength(1)
})

it('预测使用实际采样总数并在片头片尾截断，不向另一侧补齐', async () => {
  await cacheFrame(1)
  await cacheFrame(319)
  data.observePreview('video', { kind: 'observe', time: 1, observedAt: 0 })
  await flush()
  expect(seeks.slice(2).every(seek => seek.time >= 1 && seek.time <= 65)).toBe(true)
  data.observePreview('video', { kind: 'observe', time: 319, observedAt: 1001 })
  await flush()
  expect(seeks.slice(6).every(seek => seek.time >= 255 && seek.time <= 319)).toBe(true)
  expect(seeks.slice(6)).toHaveLength(4)
})

it('预测与全片预加载共用位图预算，满额后仍允许前台按需生成', async () => {
  for (let index = 0; index < 60; index++) {
    const current = request(index * 2 + 1)
    seeks[seeks.length - 1]!.resolve({ ...result(index * 2 + 1), videoFrame: { displayWidth: 1920, displayHeight: 1080, close: vi.fn() } })
    await current
  }
  data.observePreview('video', { kind: 'observe', time: 119, observedAt: 0 })
  for (let index = 60; index < 160 && index < seeks.length; index++) {
    const predicted = seeks[index]!
    predicted.resolve({ ...result(predicted.time), videoFrame: { displayWidth: 1920, displayHeight: 1080, close: vi.fn() } })
    await flush()
  }
  expect(seeks).toHaveLength(92)
  const bitmaps = await Promise.all(vi.mocked(createImageBitmap).mock.results.map(item => item.value))
  const bytes = bitmaps.filter(bitmap => !vi.mocked(bitmap.close).mock.calls.length).reduce((sum, bitmap) => sum + bitmap.width * bitmap.height * 4, 0)
  expect(bytes).toBeLessThanOrEqual(256 * 1024 * 1024)
  const count = seeks.length
  const current = request(301)
  await flush()
  expect(seeks[count]!.time).toBe(301)
  seeks[count]!.resolve(result(301))
  expect((await current)?.frameTime).toBe(301)
})

it('忽略其他视频及非法位置的预测通知', async () => {
  await cacheFrame(161)
  data.observePreview('other-video', { kind: 'observe', time: 161, observedAt: 0 })
  data.observePreview('video', { kind: 'observe', time: Number.NaN, observedAt: 0 })
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: Number.POSITIVE_INFINITY })
  await flush()
  expect(seeks).toHaveLength(1)
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  const predicted = seeks.slice(1)
  data.observePreview('other-video', { kind: 'leave' })
  expect(predicted.every(seek => !seek.signal?.aborted)).toBe(true)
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
  debugEnabled.value = true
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
  expect(data.debug.value?.samples.find(sample => sample.time === 3)?.state).toBe('idle')
  expect(data.debug.value?.samples.find(sample => sample.time === 159)?.state).toBe('cached')
  expect(frames[frames.length - 1]?.img.close).not.toHaveBeenCalled()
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

it('调试关闭时没有快照，开启和关闭不触发抽帧并展示真实去重采样时间', () => {
  expect(data.debug.value).toBeUndefined()
  debugEnabled.value = true
  expect(data.debug.value?.duration).toBe(320)
  expect(data.debug.value?.samples.map(sample => sample.time)).toEqual(Array.from({ length: 160 }, (_, index) => index * 2 + 1))
  expect(data.debug.value?.samples.every(sample => sample.state === 'idle')).toBe(true)
  expect(seeks).toHaveLength(0)
  debugEnabled.value = false
  expect(data.debug.value).toBeUndefined()
  expect(seeks).toHaveLength(0)
})

it('调试快照随预测、前台复用、缓存完成和区域移动更新', async () => {
  debugEnabled.value = true
  preferences.value = { ...preferences.value, autoLoadThumbnails: false }
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  expect(data.debug.value?.prediction).toEqual({ first: 97, last: 225, center: 161 })
  expect(data.debug.value?.samples.filter(sample => sample.state === 'prefetching')).toHaveLength(4)
  expect(data.debug.value?.samples.filter(sample => sample.state === 'predicted')).toHaveLength(61)
  const foreground = request(161)
  expect(data.debug.value?.samples.find(sample => sample.time === 161)?.state).toBe('foreground')
  seeks[0]!.resolve(result(161))
  await foreground
  await flush()
  expect(data.debug.value?.samples.find(sample => sample.time === 161)?.state).toBe('cached')
  expect(seeks.filter(seek => seek.time === 161)).toHaveLength(1)
  data.observePreview('video', { kind: 'observe', time: 301, observedAt: 1001 })
  await flush()
  expect(data.debug.value?.prediction).toEqual({ first: 237, last: 319, center: 301 })
  expect(data.debug.value?.samples.find(sample => sample.time === 161)?.state).toBe('cached')
  data.observePreview('video', { kind: 'leave' })
  await flush()
  expect(data.debug.value?.prediction).toBeUndefined()
  expect(data.debug.value?.samples.some(sample => sample.state === 'predicted')).toBe(false)
})

it('取消未结算时显示取消中，调试开关不取消任务或重建生成器', async () => {
  debugEnabled.value = true
  clipperControl.deferAbort = true
  preferences.value = { ...preferences.value, autoLoadThumbnails: false }
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  const active = seeks.slice()
  debugEnabled.value = false
  expect(data.debug.value).toBeUndefined()
  expect(active.every(seek => !seek.signal?.aborted)).toBe(true)
  debugEnabled.value = true
  expect(data.debug.value?.samples.filter(sample => sample.state === 'prefetching')).toHaveLength(4)
  expect(clipperUrls).toHaveLength(1)
  expect(seeks).toHaveLength(4)
  data.observePreview('video', { kind: 'leave' })
  expect(data.debug.value?.samples.filter(sample => sample.state === 'cancelling')).toHaveLength(4)
  for (const seek of active)
    seek.resolve(result(seek.time))
  await flush()
  expect(data.debug.value?.samples.every(sample => sample.state === 'idle')).toBe(true)
})

it('真实前台失败在中途打开调试后仍可见，重试和成功会清除失败', async () => {
  const failed = request(21)
  const rejection = expect(failed).rejects.toThrow('模拟抽帧失败')
  seeks[0]!.reject(new Error('模拟抽帧失败'))
  await rejection
  debugEnabled.value = true
  expect(data.debug.value?.samples.find(sample => sample.time === 21)?.state).toBe('failed')
  const retried = request(21)
  expect(data.debug.value?.samples.find(sample => sample.time === 21)?.state).toBe('foreground')
  seeks[1]!.resolve(result(21))
  await retried
  expect(data.debug.value?.samples.find(sample => sample.time === 21)?.state).toBe('cached')
})

it('换源准备期间清除旧刻度，迟到任务不污染新视频', async () => {
  debugEnabled.value = true
  clipperControl.deferAbort = true
  const old = request(21)
  expect(data.debug.value?.samples.find(sample => sample.time === 21)?.state).toBe('foreground')
  clipperControl.deferOpen = true
  const next = data.initialize('next-video', source, 2)
  expect(data.debug.value).toBeUndefined()
  seeks[0]!.resolve(result(21))
  await old
  pendingOpens[0]!()
  await next
  expect(data.debug.value?.samples.every(sample => sample.state === 'idle')).toBe(true)
  data.destory()
  expect(data.debug.value).toBeUndefined()
})

it.each([321, 1001, 1234.567])('时长 %s 秒采用小数间隔时仍完整生成 160 个采样中心', async (duration) => {
  clipperControl.duration = duration
  await data.initialize('video', source, 60)
  debugEnabled.value = true
  const samples = data.debug.value!.samples
  expect(samples).toHaveLength(160)
  for (let index = 0; index < samples.length; index++)
    expect(samples[index]!.time).toBeCloseTo((index + 0.5) * (duration / 160), 10)
})

it.each([
  [0.1, 1, 0.1],
  [1, 1, 1],
  [3, 2, 3],
  [319, 160, 319],
  [320, 160, 319],
  [9601, 161, 9601],
  [18000, 300, 17970],
  [18001, 301, 18001],
])('时长 %s 秒时保留最小间隔和末尾不满区间，共 %s 个采样点', async (duration, count, last) => {
  clipperControl.duration = duration
  await data.initialize('video', source, 60)
  debugEnabled.value = true
  const samples = data.debug.value!.samples
  expect(samples).toHaveLength(count)
  expect(new Set(samples.map(sample => sample.time)).size).toBe(count)
  expect(samples[samples.length - 1]!.time).toBe(last)
})

it('预测任务提升为前台后失败，同一预测区域不自动重试该点，仍允许用户主动重试', async () => {
  debugEnabled.value = true
  preferences.value = { ...preferences.value, autoLoadThumbnails: false }
  data.observePreview('video', { kind: 'observe', time: 161, observedAt: 0 })
  const foreground = request(161)
  const failed = expect(foreground).rejects.toThrow('抽帧失败')
  seeks[0]!.reject(new Error('抽帧失败'))
  await failed
  await flush()
  expect(seeks.filter(seek => seek.time === 161)).toHaveLength(1)
  expect(data.debug.value?.samples.find(sample => sample.time === 161)?.state).toBe('failed')
  const retry = request(161)
  await flush()
  const retried = seeks.slice().reverse().find(seek => seek.time === 161 && !seek.signal?.aborted)!
  retried.resolve(result(161))
  await retry
  expect(data.debug.value?.samples.find(sample => sample.time === 161)?.state).toBe('cached')
})
