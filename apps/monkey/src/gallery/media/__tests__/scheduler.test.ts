import type { GalleryContext, GalleryImage, GalleryRow, GalleryState, GalleryViewport } from '..'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearRecentVideoCovers } from '@/hooks/useVideoCover/memory'
import { createGalleryScheduler } from '..'
import { NoTranscode, openFrames } from '../frames'
import { GalleryImages } from '../images'
import { GalleryReadError } from '../read'

vi.mock('../frames', async (original) => {
  const frames = await original<typeof import('../frames')>()
  return { ...frames, openFrames: vi.fn() }
})

const cache = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }))
vi.mock('@/utils/cache', () => ({
  IMAGE_CACHE_NAMESPACES: { remote: 'remote', videoCover: 'video-cover' },
  VIDEO_COVER_CACHE_TTL_MS: 30 * 24 * 60 * 60 * 1000,
  imageCache: {
    get: async (_ns: string, key: string) => {
      const hit = await cache.get(key)
      if (!hit?.value)
        return undefined
      const { blob, ...meta } = hit.value
      return { blob, meta }
    },
    set: (_ns: string, key: string, blob: Blob, options: { meta?: Record<string, unknown> }) =>
      cache.set(key, { blob, ...options.meta }),
    onClear: () => () => {},
  },
}))

function cover(seekTime: number, frameTime = seekTime, content = String(frameTime)) {
  return { seekTime, frameTime, width: 320, height: 180, blob: new Blob([content]) }
}

const fetcher = vi.fn(async () => new Response(new Uint8Array(5)))
const capture = vi.fn(async (time: number) => cover(time))
const close = vi.fn()
const update = vi.fn<(id: string, state?: GalleryState<unknown>) => void>()
let scheduler: ReturnType<typeof createGalleryScheduler>

function picture(id: string, log: string[] = []): GalleryImage {
  return {
    id,
    async load({ read }) {
      log.push(id)
      const { bytes } = await read({ url: 'https://images.example.test/file', kind: 'still', size: 5 })
      return new Blob([bytes])
    },
  }
}

function video(id: string, count: number, log: string[] = []): GalleryRow<unknown> {
  return {
    id,
    version: '1',
    pickCode: id,
    hasCover: false,
    resolve: async () => ({ confirmed: true, stills: Array.from({ length: count }, (_, i) => picture(id + i, log)) }),
  }
}

function show(rows: GalleryRow<unknown>[], options: Partial<GalleryViewport<unknown>> = {}) {
  scheduler.viewport({ rows, height: 400, scrolling: false, scope: 'one', paused: false, ...options })
}

function state(id: string) {
  return [...update.mock.calls].reverse().find(([key]) => key === id)?.[1]
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  const disk = new Map()
  cache.get.mockImplementation(async key => disk.get(key))
  cache.set.mockImplementation(async (key, value) => disk.set(key, { value }))
  vi.stubGlobal('crypto', { subtle: { digest: async (_: string, bytes: ArrayBuffer) => bytes } })
  vi.stubGlobal('fetch', fetcher)
  vi.stubGlobal('createImageBitmap', async () => ({ close() {} }))
  vi.mocked(openFrames).mockResolvedValue({ capture, duration: 100, close })
  scheduler = createGalleryScheduler({ update, sourceUrl: id => id })
})

afterEach(() => {
  scheduler.dispose()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('慢滑先出可见首图，随后仅预取首帧，停止后立即补齐可见行', async () => {
  const first = { ...video('a', 0), duration: 100 }
  const next = { ...video('b', 0), duration: 100, ahead: true }
  show([first, next], { scrolling: true })
  await vi.advanceTimersByTimeAsync(0)
  expect(capture.mock.calls.map(([time]) => time)).toEqual([20, 20])
  expect(state('a')?.items).toHaveLength(1)
  expect(state('b')?.items).toHaveLength(1)
  show([first, next])
  await vi.advanceTimersByTimeAsync(0)
  expect(state('a')?.items).toHaveLength(5)
  expect(state('b')?.items).toHaveLength(1)
})

it('快滑只读首帧缓存，停下只为留在视口的文件补帧', async () => {
  cache.get.mockImplementation(async key => key === 'hit_20' ? { value: cover(20) } : null)
  const rows = ['hit', 'miss'].map(id => ({ ...video(id, 0), duration: 100, sha1: id }))
  show(rows, { scrolling: true, fast: true })
  await vi.advanceTimersByTimeAsync(0)
  expect(state('hit')?.items.map(item => item.time)).toEqual([20])
  expect(openFrames).not.toHaveBeenCalled()
  show([rows[0]])
  await vi.advanceTimersByTimeAsync(0)
  expect(openFrames).toHaveBeenCalledOnce()
  expect(capture.mock.calls.map(([time]) => time)).toEqual([35, 50, 65, 80])
})

it('长廊预取不查目录，升为可见后用原首帧继续补图', async () => {
  const resolve = vi.fn(async () => ({ confirmed: true, stills: [picture('still')] }))
  const next = { ...video('b', 0), duration: 100, resolve }
  show([{ ...next, ahead: true }])
  await vi.advanceTimersByTimeAsync(0)
  expect(resolve).not.toHaveBeenCalled()
  expect(state('b')?.items.map(item => item.time)).toEqual([20])
  show([next])
  await vi.advanceTimersByTimeAsync(0)
  expect(resolve).toHaveBeenCalledOnce()
  expect(state('b')?.items.map(item => item.time)).toEqual([undefined, 20, 40, 60, 80])
  expect(capture.mock.calls.map(([time]) => time)).toEqual([20, 40, 60, 80])
})

it('预取时尚未转码的文件进入视口后仍能加载剧照，不重复取流', async () => {
  vi.mocked(openFrames).mockRejectedValueOnce(new NoTranscode())
  const row = video('a', 1)
  show([{ ...row, ahead: true, resolve: undefined }])
  await vi.advanceTimersByTimeAsync(0)
  show([row])
  await vi.advanceTimersByTimeAsync(0)
  expect(state('a')?.items.map(item => item.id)).toEqual(['a0'])
  expect(openFrames).toHaveBeenCalledOnce()
})

it('默认不发请求。慢行有首图前别行不得补图，首图之后 P1 并发补图且五图零取流', async () => {
  const events: string[] = []
  const slow = video('b', 7, events)
  let release!: () => void
  const barrier = new Promise<void>((resolve) => {
    release = resolve
  })
  const resolve = slow.resolve!
  slow.resolve = async (context) => {
    await barrier
    return resolve(context)
  }
  show([{ id: 'closed', hasCover: false, version: '1' }])
  await vi.advanceTimersByTimeAsync(0)
  expect(fetcher).not.toHaveBeenCalled()
  show([video('a', 5, events), slow])
  await vi.advanceTimersByTimeAsync(0)
  expect(events).toEqual(['a0'])
  release()
  await vi.advanceTimersByTimeAsync(0)
  // a0、b0 均优先出首图，随后 P1 并发批量补齐剩余剧照（最多 3 并发）
  expect(events.slice(0, 2)).toEqual(['a0', 'b0'])
  expect(events).toHaveLength(10)
  expect(state('a')?.items).toHaveLength(5)
  expect(state('b')?.items).toHaveLength(5)
  expect(state('b')?.total).toBe(7)
  expect(openFrames).not.toHaveBeenCalled()
})

it('暂停时停派，滚动回访和排序复用已加载图片', async () => {
  const one = video('a', 5)
  const two = video('b', 5)
  show([one], { paused: true })
  await vi.advanceTimersByTimeAsync(300)
  expect(fetcher).not.toHaveBeenCalled()
  show([one])
  await vi.advanceTimersByTimeAsync(0)
  show([])
  show([one, two])
  await vi.advanceTimersByTimeAsync(0)
  show([two, one])
  show([two])
  await vi.advanceTimersByTimeAsync(0)
  expect(fetcher).toHaveBeenCalledTimes(10)
  expect(state('b')?.items).toHaveLength(5)
})

it('两图补三帧，单点失败不丢成功项，连点只重试缺项，按实际时间排序', async () => {
  capture.mockResolvedValueOnce(cover(20, 23)).mockRejectedValueOnce(new Error('decode'))
  show([video('a', 2)])
  await vi.advanceTimersByTimeAsync(0)
  expect(state('a')?.items.map(x => x.time)).toEqual([undefined, undefined, 23, 80])
  expect(state('a')?.retryable).toBe(true)
  const original = state('a')?.items[0]
  scheduler.retry('a')
  scheduler.retry('a')
  await vi.advanceTimersByTimeAsync(0)
  expect(capture.mock.calls.map(([t]) => t)).toEqual([20, 40, 80, 40])
  expect(state('a')?.items.map(x => x.time)).toEqual([undefined, undefined, 23, 40, 80])
  expect(state('a')?.items[0]).toEqual(original)
  expect(close).toHaveBeenCalledTimes(2)
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('补帧再次失败后可手动再试，只补失败时点并保留其他画面', async () => {
  capture.mockRejectedValueOnce(new Error('decode'))
  show([video('a', 0)])
  await vi.advanceTimersByTimeAsync(0)
  const ready = state('a')!.items
  capture.mockRejectedValueOnce(new Error('decode'))
  scheduler.retry('a')
  scheduler.retry('a')
  await vi.advanceTimersByTimeAsync(10000)
  expect(capture).toHaveBeenCalledTimes(6)
  expect(state('a')?.retryable).toBe(true)
  scheduler.retry('a')
  await vi.advanceTimersByTimeAsync(0)
  expect(capture.mock.calls.map(([t]) => t)).toEqual([20, 35, 50, 65, 80, 20, 20])
  expect(state('a')?.items.slice(1)).toEqual(ready)
  expect(state('a')?.status).toBe('done')
})

it('没有可用清单时保留剧照，不报截帧失败', async () => {
  vi.mocked(openFrames).mockRejectedValueOnce(new NoTranscode())
  show([video('a', 1)])
  await vi.advanceTimersByTimeAsync(0)
  expect(state('a')).toMatchObject({ status: 'done', videoFailure: false, retryable: false })
  expect(state('a')?.items).toHaveLength(1)
})

it('拒绝分片访问后不能手动重试', async () => {
  capture.mockRejectedValueOnce(new GalleryReadError('http', 403))
  show([video('a', 0)])
  await vi.advanceTimersByTimeAsync(0)
  expect(state('a')).toMatchObject({ status: 'unavailable', retryable: false })
  scheduler.retry('a')
  await vi.advanceTimersByTimeAsync(0)
  expect(capture).toHaveBeenCalledOnce()
})

it('永久坏图和重复身份从同源递补，不足五张从本片补帧', async () => {
  const stills = [picture('a'), picture('a'), { id: 'b', load: async () => null }, picture('c')]
  show([{ ...video('x', 0), resolve: async () => ({ confirmed: false, stills }) }])
  await vi.advanceTimersByTimeAsync(0)
  expect(state('x')?.items.map(x => x.id)).toEqual(['a', 'c', 'frame:20', 'frame:40', 'frame:80'])
  expect(state('x')?.total).toBeUndefined()
  expect(state('x')?.status).toBe('done')
})

it('实际时间或画面重复只记一次', async () => {
  capture.mockResolvedValueOnce(cover(20, 35, '50'))
  show([video('x', 0)])
  await vi.advanceTimersByTimeAsync(0)
  expect(state('x')?.items.map(x => x.time)).toEqual([35, 65, 80])
})

it('离屏、换号和撤权中止读取并丢弃旧响应，及时释放 URL', async () => {
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const previous: AbortSignal[] = []
  const late: (() => void)[] = []
  const resolve = async ({ signal }: GalleryContext) => {
    previous.push(signal)
    await new Promise<void>(done => late.push(done))
    return { confirmed: true, stills: [picture('old')] }
  }
  show([{ ...video('a', 0), resolve }])
  await vi.advanceTimersByTimeAsync(0)
  show([])
  expect(previous[0].aborted).toBe(true)
  show([{ ...video('a', 0), resolve }], { scope: 'two' })
  await vi.advanceTimersByTimeAsync(0)
  show([video('a', 5)], { scope: 'three' })
  expect(previous[1].aborted).toBe(true)
  await vi.advanceTimersByTimeAsync(0)
  scheduler.clear()
  expect(revoke).toHaveBeenCalledTimes(5)
  for (const done of late)
    done()
  await vi.advanceTimersByTimeAsync(0)
  expect(state('a')).toBeUndefined()
  expect(fetcher).toHaveBeenCalledTimes(5)
})

it('压缩图只淘汰未占用项，全部占用时停止', () => {
  const cache = new GalleryImages()
  const old = vi.fn()
  const evicted = vi.fn()
  const url = cache.put(new Blob(), { visible: false }, old)
  cache.put(new Blob(), { visible: false }, evicted)
  cache.touch(url)
  for (let i = 0; i < 127; i++)
    cache.put(new Blob(), { visible: true }, () => {})
  expect(evicted).toHaveBeenCalledOnce()
  expect(old).not.toHaveBeenCalled()
  cache.put(new Blob(), { visible: true }, () => {})
  expect(() => cache.put(new Blob(), { visible: true }, () => {})).toThrow('cache')
  cache.clear()
})

it('部分撤权只保留确认获准的画面，不自动替查，再次清除时释放剩余引用', async () => {
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  show([video('a', 2)])
  await vi.advanceTimersByTimeAsync(0)
  const stills = state('a')?.items.slice(0, 2)
  scheduler.revoke((_id, previous) => ({ ...previous, items: previous.items.filter(item => item.time === undefined) }))
  expect(state('a')?.items).toEqual(stills)
  expect(revoke).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(500)
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(openFrames).toHaveBeenCalledOnce()
  scheduler.clear()
  expect(revoke).toHaveBeenCalledTimes(5)
  expect(state('a')).toBeUndefined()
})

it('第五张永久损坏时同源递补，关闭主动看图时释放 URL', async () => {
  show([video('a', 12)])
  await vi.advanceTimersByTimeAsync(0)
  scheduler.rejectPicture('a', 'a4')
  await vi.advanceTimersByTimeAsync(0)
  expect(state('a')?.items.map(item => item.id)).toEqual(['a0', 'a1', 'a2', 'a3', 'a5'])
  expect(state('a')?.total).toBe(11)
  const controller = new AbortController()
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const url = await scheduler.openImage(picture('a6'), controller.signal)
  controller.abort()
  expect(revoke).toHaveBeenCalledWith(url)
})

it('淘汰目录时一并释放旧资源，不影响当前目录同 ID 的图片', async () => {
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const row = video('a', 5)
  show([row])
  await vi.advanceTimersByTimeAsync(0)
  const first = state('a')!.items
  show([row], { scope: 'two' })
  await vi.advanceTimersByTimeAsync(0)
  const current = state('a')!.items
  scheduler.forget('one')
  for (const item of first)
    expect(revoke).toHaveBeenCalledWith(item.url)
  expect(revoke).toHaveBeenCalledTimes(5)
  expect(state('a')?.items).toEqual(current)
})

it.each([3000, 30000])('限流 %i ms，等待期间连点不消耗重试，每次到期才允许手动再试', async (delay) => {
  const resolve = vi.fn(async () => ({ confirmed: false, stills: [], status: 'unavailable' as const, meta: { retryAt: Date.now() + delay } }))
  const row = { ...video('v', 0), resolve }
  show([row])
  await vi.advanceTimersByTimeAsync(0)
  scheduler.retry('v')
  scheduler.retry('v')
  await vi.advanceTimersByTimeAsync(delay - 1)
  scheduler.retry('v')
  await vi.advanceTimersByTimeAsync(1)
  expect(resolve).toHaveBeenCalledOnce()
  scheduler.retry('v')
  scheduler.retry('v')
  await vi.advanceTimersByTimeAsync(delay)
  expect(resolve).toHaveBeenCalledTimes(2)
  scheduler.retry('v')
  await vi.advanceTimersByTimeAsync(0)
  expect(resolve).toHaveBeenCalledTimes(3)
  expect(openFrames).toHaveBeenCalledOnce()
  expect(state('v')?.items).toHaveLength(5)
})

it('图片 429 未指定等待时间时至少等待三十秒', async () => {
  fetcher.mockResolvedValueOnce(new Response(null, { status: 429 }))
  show([video('v', 5)])
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(29999)
  scheduler.retry('v')
  await vi.advanceTimersByTimeAsync(1)
  expect(fetcher).toHaveBeenCalledOnce()
  scheduler.retry('v')
  await vi.advanceTimersByTimeAsync(0)
  expect(state('v')?.items).toHaveLength(5)
})

it.each(['资料超长', '资料异常', '大图', '取址失败'])('%s 不阻断本片补帧，已加载的剧照保持可见', async (kind) => {
  const resolve = async (ctx: GalleryContext) => {
    if (kind === '资料异常')
      throw new Error('资料请求失败')
    if (kind === '资料超长')
      await ctx.read({ url: 'https://images.example.test/metadata', kind: 'metadata', limit: 4 })
    return {
      confirmed: true,
      stills: [picture('one'), picture('two'), {
        id: 'third',
        async load(ctx: GalleryContext) {
          if (kind === '大图')
            await ctx.read({ url: 'https://images.example.test/large', kind: 'still', size: 4 * 1024 * 1024 })
          throw new Error('取址失败')
        },
      }],
    }
  }
  show([{ ...video('v', 0), resolve }])
  await vi.advanceTimersByTimeAsync(0)
  const items = state('v')!.items
  expect(items).toHaveLength(5)
  expect(items.filter(item => item.time !== undefined)).toHaveLength(kind.startsWith('资料') ? 5 : 3)
  expect(openFrames).toHaveBeenCalledOnce()
})

it('补帧后浏览器报告剧照损坏，保留其他图和帧并补一个新时点', async () => {
  show([video('v', 2)])
  await vi.advanceTimersByTimeAsync(0)
  const original = state('v')!.items.slice(1)
  scheduler.rejectPicture('v', 'v0')
  await vi.advanceTimersByTimeAsync(0)
  expect(state('v')!.items).toEqual(expect.arrayContaining(original))
  expect(state('v')!.items).toHaveLength(5)
  expect(capture).toHaveBeenCalledTimes(4)
})

it('时长与清单不同时用实际时长截帧，换播放码后按文件复用五帧，不再打开清单', async () => {
  const row = { ...video('a', 0), sha1: 'sha', duration: 3 }
  show([row])
  await vi.advanceTimersByTimeAsync(0)
  expect(capture.mock.calls.map(([t]) => t)).toEqual([20, 35, 50, 65, 80])
  expect(cache.set).toHaveBeenCalledWith('sha_0', expect.objectContaining({ seekTime: 0, frameTime: 20, width: 320, height: 180 }))
  scheduler.clear()
  show([{ ...row, pickCode: 'b' }])
  await vi.advanceTimersByTimeAsync(0)
  expect(openFrames).toHaveBeenCalledOnce()
  expect(state('a')?.items.map(x => x.time)).toEqual([20, 35, 50, 65, 80])
})

it('两张剧照和卡片首帧命中后只截缺失的两帧，保留实际秒数', async () => {
  cache.get.mockImplementation(async key => key === 'sha_24' ? { value: cover(24, 21) } : null)
  show([{ ...video('a', 2), sha1: 'sha', duration: 123 }])
  await vi.advanceTimersByTimeAsync(0)
  expect(capture.mock.calls.map(([t]) => t)).toEqual([40, 80])
  expect(state('a')?.items.map(x => x.time)).toEqual([undefined, undefined, 21, 40, 80])
  expect(cache.set).toHaveBeenCalledTimes(2)
})

it('没有时长时先读清单再查缓存，没有哈希时不读写缓存', async () => {
  show([video('none', 0)])
  await vi.advanceTimersByTimeAsync(0)
  expect(cache.set).not.toHaveBeenCalled()
  expect(cache.get).not.toHaveBeenCalled()
  const row = { ...video('a', 0), sha1: 'sha' }
  show([row])
  await vi.advanceTimersByTimeAsync(0)
  scheduler.clear()
  show([row])
  await vi.advanceTimersByTimeAsync(0)
  expect(openFrames).toHaveBeenCalledTimes(3)
  expect(capture).toHaveBeenCalledTimes(10)
  expect(state('a')?.items).toHaveLength(5)
})

it('清缓存后正在解码的行不再写入', async () => {
  capture.mockImplementationOnce(async (time) => {
    clearRecentVideoCovers()
    return cover(time)
  })
  show([{ ...video('a', 0), sha1: 'sha', duration: 100 }])
  await vi.advanceTimersByTimeAsync(0)
  expect(state('a')?.items).toHaveLength(5)
  expect(cache.set).not.toHaveBeenCalled()
})

it('查缓存期间撤权不发布旧帧也不取流', async () => {
  cache.get.mockImplementationOnce(async () => {
    scheduler.revoke()
    return { value: cover(20) }
  })
  show([{ ...video('a', 0), sha1: 'sha', duration: 100 }])
  await vi.advanceTimersByTimeAsync(0)
  expect(state('a')).toBeUndefined()
  expect(openFrames).not.toHaveBeenCalled()
})

it('缓存中的非空图片无法解码时只补该帧，写入失败仍显示新帧', async () => {
  const broken = cover(50)
  cache.get.mockImplementation(async (key) => {
    const time = Number(key.split('_')[1])
    return { value: time === 50 ? broken : cover(time) }
  })
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
    if (blob === broken.blob)
      throw new DOMException('broken', 'InvalidStateError')
    return { close() {} }
  })
  cache.set.mockRejectedValueOnce(new Error('quota'))
  show([{ ...video('a', 0), sha1: 'sha', duration: 100 }])
  await vi.advanceTimersByTimeAsync(0)
  expect(capture.mock.calls.map(([t]) => t)).toEqual([50])
  expect(state('a')?.items.map(x => x.time)).toEqual([20, 35, 50, 65, 80])
})

function onlinePicture(id: string, status: number, log: string[], source = 'JavBus'): GalleryImage {
  return {
    id: `${source}:${id}`,
    source,
    online: true,
    async load() {
      log.push(id)
      if (status !== 200)
        throw new GalleryReadError('http', status)
      return new Blob([id])
    },
  }
}

it('已确认资料的在线封面、头像和单张剧照返回 403 时跳过失败项，保留可用图与补帧且切回不重复请求', async () => {
  const log: string[] = []
  const resolve = vi.fn(async () => ({
    confirmed: true,
    meta: { status: 'ready', movie: { source: 'JavBus', title: '潮汐灯塔' } },
    poster: onlinePicture('poster', 403, log),
    portraits: [onlinePicture('p1', 200, log), onlinePicture('p2', 403, log)],
    stills: [onlinePicture('s1', 200, log), onlinePicture('s2', 403, log), onlinePicture('s3', 200, log)],
  }))
  const row: GalleryRow<unknown> = { ...video('a', 0), resolve }
  show([row])
  await vi.advanceTimersByTimeAsync(0)
  expect(resolve).toHaveBeenCalledOnce()
  expect(log).toEqual(['poster', 'p1', 'p2', 's1', 's2', 's3'])
  expect(state('a')).toMatchObject({
    status: 'done',
    detail: '',
    retryable: false,
    poster: undefined,
    meta: { status: 'ready', movie: { source: 'JavBus', title: '潮汐灯塔' } },
  })
  expect(state('a')?.portraits?.has('JavBus:p1')).toBe(true)
  expect(state('a')?.portraits?.has('JavBus:p2')).toBe(false)
  expect(state('a')?.items.map(item => item.id)).toEqual(['JavBus:s1', 'JavBus:s3', 'frame:20', 'frame:40', 'frame:80'])
  expect(state('a')?.bad).toEqual(new Set(['JavBus:poster', 'JavBus:p2', 'JavBus:s2']))

  show([])
  show([row])
  await vi.advanceTimersByTimeAsync(0)
  expect(log).toEqual(['poster', 'p1', 'p2', 's1', 's2', 's3'])
  expect(resolve).toHaveBeenCalledOnce()
})

it('多张在线剧照连续 403 时有界停止遍历，不重查详情也不留无效总计', async () => {
  const log: string[] = []
  const stills = Array.from({ length: 10 }, (_, i) => onlinePicture(`s${i}`, 403, log))
  const resolve = vi.fn(async () => ({
    confirmed: true,
    meta: { status: 'ready', movie: { source: 'JavBus', title: '北岸归帆' } },
    poster: onlinePicture('poster', 403, log),
    portraits: [onlinePicture('p1', 403, log)],
    stills,
  }))
  const row: GalleryRow<unknown> = { ...video('b', 0), resolve }
  show([row])
  await vi.advanceTimersByTimeAsync(0)
  expect(resolve).toHaveBeenCalledOnce()
  expect(log.filter(id => id.startsWith('s')).length).toBeLessThanOrEqual(3)
  expect(state('b')).toMatchObject({
    status: 'done',
    detail: '',
    retryable: false,
    total: 5,
    meta: { status: 'ready', movie: { source: 'JavBus', title: '北岸归帆' } },
  })
  expect(state('b')?.items.map(item => item.time)).toEqual([20, 35, 50, 65, 80])
  for (const still of stills)
    expect(state('b')?.bad.has(still.id)).toBe(true)

  const before = [...log]
  show([])
  show([row])
  await vi.advanceTimersByTimeAsync(0)
  expect(log).toEqual(before)
  expect(resolve).toHaveBeenCalledOnce()
})

it('无转码时在线配图部分或全部 403 仍保留已确认资料与可用图，不误报资料不可用', async () => {
  vi.mocked(openFrames).mockRejectedValue(new NoTranscode())
  const partialLog: string[] = []
  const partialResolve = vi.fn(async () => ({
    confirmed: true,
    meta: { status: 'ready', movie: { source: 'JavBus', title: '港湾夜灯' } },
    poster: onlinePicture('poster', 200, partialLog),
    stills: [onlinePicture('s1', 200, partialLog), onlinePicture('s2', 403, partialLog)],
  }))
  const noneLog: string[] = []
  const noneResolve = vi.fn(async () => ({
    confirmed: true,
    meta: { status: 'ready', movie: { source: 'JavBus', title: '无图样片' } },
    poster: onlinePicture('poster', 403, noneLog),
    stills: [onlinePicture('s1', 403, noneLog), onlinePicture('s2', 403, noneLog)],
  }))
  show([
    { ...video('p', 0), resolve: partialResolve },
    { ...video('n', 0), resolve: noneResolve },
  ])
  await vi.advanceTimersByTimeAsync(0)
  expect(state('p')).toMatchObject({ status: 'done', videoFailure: false, detail: '', retryable: false })
  expect(state('p')?.poster).toBeTruthy()
  expect(state('p')?.items.map(item => item.id)).toEqual(['JavBus:s1'])
  expect(state('n')).toMatchObject({ status: 'done', videoFailure: false, detail: '', retryable: false })
  expect(state('n')?.meta).toMatchObject({ movie: { title: '无图样片' } })
  expect(state('n')?.items).toEqual([])
  expect(noneResolve).toHaveBeenCalledOnce()
})

it('在线配图 403 跳过后若视频预览或截帧失败，重置只重试失败视频且不重复请求被拒图片或详情', async () => {
  const log: string[] = []
  const resolve = vi.fn(async () => ({
    confirmed: true,
    meta: { status: 'ready', movie: { source: 'JavBus', title: '潮汐灯塔' } },
    poster: onlinePicture('poster', 403, log),
    stills: [onlinePicture('s1', 403, log)],
  }))
  capture.mockRejectedValueOnce(new Error('decode'))
  show([{ ...video('r', 0), resolve }])
  await vi.advanceTimersByTimeAsync(0)
  expect(state('r')).toMatchObject({ status: 'failed', videoFailure: true, retryable: true })
  expect(state('r')?.detail).toMatch(/^视频截帧/)
  expect(state('r')?.detail).not.toContain('配图')
  expect(log).toEqual(['poster', 's1'])

  scheduler.retry('r')
  await vi.advanceTimersByTimeAsync(0)
  expect(state('r')).toMatchObject({ status: 'done', videoFailure: false, detail: '', retryable: false })
  expect(state('r')?.items).toHaveLength(5)
  expect(log).toEqual(['poster', 's1'])
  expect(resolve).toHaveBeenCalledOnce()
})

it('保留本地 NFO 配图 403、在线非 403 异常与真实详情 403 错误语义，不误吞', async () => {
  const nfo403: GalleryImage = {
    id: 'NFO:poster',
    source: 'NFO',
    online: false,
    async load() {
      throw new GalleryReadError('http', 403)
    },
  }
  const detailResolve = vi.fn(async () => ({
    confirmed: false,
    status: 'unavailable' as const,
    meta: { status: 'unavailable', detail: 'JavBus · 访问被拒绝（HTTP 403），请检查对应来源的访问权限' },
    stills: [],
  }))
  show([
    { ...video('nfo', 0), resolve: async () => ({ confirmed: true, poster: nfo403, stills: [] }) },
    { ...video('err500', 0), resolve: async () => ({ confirmed: true, stills: [onlinePicture('s500', 500, [])] }) },
    { ...video('detail403', 0), resolve: detailResolve },
  ])
  await vi.advanceTimersByTimeAsync(0)
  expect(state('nfo')).toMatchObject({ status: 'failed', retryable: true })
  expect(state('nfo')?.detail).toContain('NFO配图 · 访问被拒绝（HTTP 403）')
  expect(state('err500')).toMatchObject({ status: 'failed', retryable: true })
  expect(state('err500')?.detail).toContain('JavBus配图 · 服务器返回 HTTP 500')
  expect(state('detail403')).toMatchObject({ status: 'failed', retryable: true })
  expect(state('detail403')?.meta).toMatchObject({ detail: 'JavBus · 访问被拒绝（HTTP 403），请检查对应来源的访问权限' })

  scheduler.retry('detail403')
  await vi.advanceTimersByTimeAsync(0)
  expect(detailResolve).toHaveBeenCalledTimes(2)
})

it('交替 403 达总上限时保留已加载剧照并补帧，部分撤权后仅保留获准画面且不重查', async () => {
  const log: string[] = []
  const statuses = [200, 403, 403, 200, 403, 403, 200, 403, 200, 200]
  const stills = statuses.map((status, i) => onlinePicture(`m${i}`, status, log))
  const resolve = vi.fn(async () => ({
    confirmed: true,
    meta: { status: 'ready', movie: { source: 'JavBus', title: '交替样本' } },
    stills,
  }))
  show([{ ...video('m', 0), resolve }])
  await vi.advanceTimersByTimeAsync(0)
  expect(resolve).toHaveBeenCalledOnce()
  expect(log).not.toContain('m9')
  expect(state('m')).toMatchObject({ status: 'done', detail: '', retryable: false, total: 5 })
  expect(state('m')?.items.filter(item => item.time === undefined).map(item => item.id)).toEqual(expect.arrayContaining(['JavBus:m0', 'JavBus:m3', 'JavBus:m6']))
  expect(state('m')?.bad.has('JavBus:m9')).toBe(true)

  scheduler.revoke((_id, previous) => ({ ...previous, items: previous.items.filter(item => item.time !== undefined) }))
  await vi.advanceTimersByTimeAsync(500)
  expect(state('m')?.items.every(item => item.time !== undefined)).toBe(true)
  expect(resolve).toHaveBeenCalledOnce()
})

it('坏图隔离：已拿到元数据的行遇到单张剧照损坏或剔除时绝不清空整行元数据重刮', async () => {
  const resolve = vi.fn(async () => ({
    confirmed: true,
    meta: { status: 'ready', movie: { title: '星际穿越' } },
    stills: [{ id: 'Douban:broken', source: 'Douban', online: true, load: async () => null }],
  }))
  vi.mocked(openFrames).mockRejectedValueOnce(new NoTranscode())
  show([{ ...video('iso', 0), resolve }])
  await vi.advanceTimersByTimeAsync(0)
  expect(resolve).toHaveBeenCalledOnce()
  expect(state('iso')?.meta).toMatchObject({ movie: { title: '星际穿越' } })
  expect(state('iso')?.bad.has('Douban:broken')).toBe(true)
})
