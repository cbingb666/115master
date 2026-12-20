import type { GalleryContext, GalleryImage, GalleryRow, GalleryState, GalleryViewport } from '..'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createGalleryScheduler, isGalleryReduced } from '..'
import { openFrames } from '../frames'
import { GalleryImages } from '../images'

vi.mock('../frames', async (original) => {
  const frames = await original<typeof import('../frames')>()
  return { ...frames, openFrames: vi.fn() }
})

const fetcher = vi.fn(async () => new Response(new Uint8Array(5)))
const capture = vi.fn(async (time: number) => ({ time, blob: new Blob(['frame']), fingerprint: String(time) }))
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
  scheduler.viewport({ rows, top: 0, height: 400, scrolled: false, scope: 'one', paused: false, reduced: false, ...options })
}

function state(id: string) {
  return [...update.mock.calls].reverse().find(([key]) => key === id)?.[1]
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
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

it('默认不发请求。慢行有首图前别行不得补图，补图轮流，五图零取流', async () => {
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
  await vi.advanceTimersByTimeAsync(150)
  expect(fetcher).not.toHaveBeenCalled()
  show([video('a', 5, events), slow], { scrolled: true })
  await vi.advanceTimersByTimeAsync(149)
  expect(events).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(events).toEqual(['a0'])
  release()
  await vi.advanceTimersByTimeAsync(0)
  expect(events).toEqual(['a0', 'b0', 'a1', 'b1', 'a2', 'b2', 'a3', 'b3', 'a4', 'b4'])
  expect(state('b')?.total).toBe(7)
  expect(openFrames).not.toHaveBeenCalled()
  expect(scheduler.budget()?.first.received).toBe(10)
  expect(scheduler.budget()?.extra.received).toBe(40)
})

it('停派、微滚、切布局及排序复用原批。满一屏换批时重叠行不重做', async () => {
  const one = video('a', 5)
  const two = video('b', 5)
  show([one], { paused: true })
  await vi.advanceTimersByTimeAsync(300)
  expect(fetcher).not.toHaveBeenCalled()
  show([one])
  await vi.advanceTimersByTimeAsync(150)
  const batch = scheduler.budget()
  show([])
  show([one, two], { top: 399, scrolled: true })
  await vi.advanceTimersByTimeAsync(150)
  show([two, one], { top: 900 })
  expect(scheduler.budget()).toBe(batch)
  show([two], { top: 400, scrolled: true })
  await vi.advanceTimersByTimeAsync(150)
  expect(scheduler.budget()).not.toBe(batch)
  expect(fetcher).toHaveBeenCalledTimes(10)
  expect(state('b')?.items).toHaveLength(5)
  show([video('c', 5)], { top: 410, scrolled: true })
  await vi.advanceTimersByTimeAsync(150)
  expect(scheduler.budget()?.top).toBe(410)
})

it('两图补三帧，单点失败不丢成功项，连点只重试缺项，按实际时间排序', async () => {
  capture.mockResolvedValueOnce({ time: 23, blob: new Blob(), fingerprint: 'x' }).mockRejectedValueOnce(new Error('decode'))
  show([video('a', 2)])
  await vi.advanceTimersByTimeAsync(150)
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

it('永久坏图和重复身份从同源递补，未确认不取流', async () => {
  const stills = [picture('a'), picture('a'), { id: 'b', load: async () => null }, picture('c')]
  show([{ ...video('x', 0), resolve: async () => ({ confirmed: false, stills }) }])
  await vi.advanceTimersByTimeAsync(150)
  expect(state('x')?.items.map(x => x.id)).toEqual(['a', 'c'])
  expect(state('x')?.total).toBeUndefined()
  expect(state('x')?.status).toBe('unconfirmed')
  expect(openFrames).not.toHaveBeenCalled()
})

it('实际时间或画面重复只记一次', async () => {
  capture.mockResolvedValueOnce({ time: 35, blob: new Blob(), fingerprint: '50' })
  show([video('x', 0)])
  await vi.advanceTimersByTimeAsync(150)
  expect(state('x')?.items.map(x => x.time)).toEqual([35, 65, 80])
})

it('降档有封面不再取图，无封面最多取一张', async () => {
  expect(isGalleryReduced(false, { connection: { downlink: 1 } })).toBe(true)
  expect(isGalleryReduced(false, { connection: { rtt: 300 } })).toBe(true)
  expect(isGalleryReduced(false, { hardwareConcurrency: 2 })).toBe(true)
  expect(isGalleryReduced(false, { connection: {} })).toBe(false)
  show([{ ...video('cover', 6), hasCover: true }, video('x', 5), video('y', 0)], { reduced: true })
  await vi.advanceTimersByTimeAsync(150)
  expect(fetcher).toHaveBeenCalledOnce()
  expect(capture).toHaveBeenCalledOnce()
  expect(state('x')?.items).toHaveLength(1)
  expect(state('y')?.items).toHaveLength(1)
})

it('资料未齐时降档保留已出图行，有封面不补，升档只取缺图', async () => {
  const log: string[] = []
  const cover = { ...video('c', 5, log), hasCover: true }
  const resolve = cover.resolve!
  let finish!: () => void
  const barrier = new Promise<void>(done => finish = done)
  cover.resolve = async (ctx) => {
    await barrier
    return resolve(ctx)
  }
  const rows = [video('a', 5, log), cover]
  show(rows)
  await vi.advanceTimersByTimeAsync(150)
  const first = state('a')?.items[0]
  show(rows, { reduced: true })
  finish()
  await vi.advanceTimersByTimeAsync(0)
  expect(log).toEqual(['a0'])
  expect(state('a')?.items).toEqual([first])
  expect(state('c')?.status).toBe('reduced')
  show(rows)
  await vi.advanceTimersByTimeAsync(0)
  expect(state('a')?.items[0]).toEqual(first)
  expect(state('a')?.items).toHaveLength(5)
  expect(state('c')?.items).toHaveLength(5)
  expect(fetcher).toHaveBeenCalledTimes(10)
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
  await vi.advanceTimersByTimeAsync(150)
  show([])
  expect(previous[0].aborted).toBe(true)
  show([{ ...video('a', 0), resolve }], { scope: 'two' })
  await vi.advanceTimersByTimeAsync(150)
  show([{ ...video('a', 0), resolve }], { scope: 'two', reduced: true })
  expect(previous[1].aborted).toBe(true)
  show([video('a', 5)], { scope: 'three' })
  expect(previous[2].aborted).toBe(true)
  await vi.advanceTimersByTimeAsync(150)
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
  expect(() => cache.put(new Blob(), { visible: true }, () => {})).toThrow('budget')
  cache.clear()
})

it('部分撤权只保留确认获准的画面，不自动替查，再次清除时释放剩余引用', async () => {
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  show([video('a', 2)])
  await vi.advanceTimersByTimeAsync(150)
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

it('第五张永久损坏时同源递补，主动看图不扣自动额度', async () => {
  show([video('a', 12)])
  await vi.advanceTimersByTimeAsync(150)
  scheduler.rejectPicture('a', 'a4')
  await vi.advanceTimersByTimeAsync(0)
  expect(state('a')?.items.map(item => item.id)).toEqual(['a0', 'a1', 'a2', 'a3', 'a5'])
  expect(state('a')?.total).toBe(11)
  const controller = new AbortController()
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const url = await scheduler.openImage(picture('a6'), controller.signal)
  expect(scheduler.budget()?.extra.received).toBe(25)
  controller.abort()
  expect(revoke).toHaveBeenCalledWith(url)
})

it('补图阶段的网盘配图取址和正文同轮，转码清单仍扣首轮', async () => {
  const url = 'https://drive.example.test/file'
  const stills = ['1', '2'].map(id => ({
    id,
    async load(ctx: GalleryContext) {
      await ctx.read({ kind: 'directory', url, signal: ctx.signal })
      return picture(id).load(ctx)
    },
  }))
  vi.mocked(openFrames).mockImplementationOnce(async (_master, read) => {
    await read({ url, kind: 'source' })
    await read({ url, kind: 'playlist' })
    return { duration: 100, capture, close }
  })
  show([{ ...video('a', 0), resolve: async () => ({ confirmed: true, stills }) }])
  await vi.advanceTimersByTimeAsync(150)
  expect(scheduler.budget()?.first.received).toBe(20)
  expect(scheduler.budget()?.extra.received).toBe(10)
  expect(state('a')?.items).toHaveLength(5)
})

it('淘汰目录时一并释放旧资源，不影响当前目录同 ID 的图片与额度', async () => {
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const row = video('a', 5)
  show([row])
  await vi.advanceTimersByTimeAsync(150)
  const first = state('a')!.items
  show([row], { scope: 'two' })
  await vi.advanceTimersByTimeAsync(150)
  const current = state('a')!.items
  const batch = scheduler.budget()
  scheduler.forget('one')
  for (const item of first)
    expect(revoke).toHaveBeenCalledWith(item.url)
  expect(revoke).toHaveBeenCalledTimes(5)
  expect(state('a')?.items).toEqual(current)
  expect(scheduler.budget()).toBe(batch)
})

it.each(['海报', '首张', '全部', '跨源'])('省流时%s损坏也只取一次画面，重新入屏不自动递补', async (kind) => {
  const log: string[] = []
  const resolve = vi.fn(async ({ bad }: GalleryContext) => ({
    confirmed: true,
    poster: kind === '海报' ? picture('poster', log) : undefined,
    stills: kind === '跨源' ? [picture(bad.size ? 'online' : 'local', log)] : Array.from({ length: 5 }, (_, i) => picture(String(i), log)),
  }))
  const decode = vi.fn(async () => ({ close() {} }))
  const invalid = new DOMException('坏图', 'InvalidStateError')
  if (kind === '全部')
    decode.mockRejectedValue(invalid)
  else
    decode.mockRejectedValueOnce(invalid)
  vi.stubGlobal('createImageBitmap', decode)
  const row = { ...video('v', 0), resolve }
  for (const rows of [[row], [row], [], [row]]) {
    show(rows, { reduced: true, scrolled: true })
    await vi.advanceTimersByTimeAsync(150)
  }
  expect(fetcher).toHaveBeenCalledOnce()
  expect(resolve).toHaveBeenCalledOnce()
  expect(openFrames).not.toHaveBeenCalled()
  expect(state('v')?.items).toHaveLength(0)
  expect(state('v')?.status).toBe('reduced')
  show([row])
  await vi.advanceTimersByTimeAsync(0)
  expect(state('v')?.items).toHaveLength(5)
  if (kind === '跨源')
    expect(log).toEqual(['local', 'online'])
})

it('省流时离屏取消首图后重新入屏不再取图或视频', async () => {
  const row = video('v', 5)
  let finish!: (value: Response) => void
  fetcher.mockImplementationOnce(() => new Promise(resolve => finish = resolve))
  show([row], { reduced: true })
  await vi.advanceTimersByTimeAsync(150)
  show([], { reduced: true })
  finish(new Response('image'))
  show([row], { reduced: true })
  await vi.advanceTimersByTimeAsync(150)
  expect(fetcher).toHaveBeenCalledOnce()
  expect(openFrames).not.toHaveBeenCalled()
})

it.each([3000, 30000])('限流 %i ms，等待期间连点不消耗重试，到期只接受一次手动重试', async (delay) => {
  const resolve = vi.fn(async () => ({ confirmed: false, stills: [], status: 'unavailable' as const, meta: { retryAt: Date.now() + delay } }))
  const row = { ...video('v', 0), resolve }
  show([row])
  await vi.advanceTimersByTimeAsync(150)
  scheduler.retry('v')
  scheduler.retry('v')
  await vi.advanceTimersByTimeAsync(delay - 1)
  scheduler.retry('v')
  await vi.advanceTimersByTimeAsync(1)
  expect(resolve).toHaveBeenCalledOnce()
  scheduler.retry('v')
  scheduler.retry('v')
  await vi.advanceTimersByTimeAsync(delay)
  scheduler.retry('v')
  await vi.advanceTimersByTimeAsync(0)
  expect(resolve).toHaveBeenCalledTimes(2)
  expect(openFrames).not.toHaveBeenCalled()
})

it('图片 429 未指定等待时间时至少等待三十秒', async () => {
  fetcher.mockResolvedValueOnce(new Response(null, { status: 429 }))
  show([video('v', 5)])
  await vi.advanceTimersByTimeAsync(150)
  await vi.advanceTimersByTimeAsync(29999)
  scheduler.retry('v')
  await vi.advanceTimersByTimeAsync(1)
  expect(fetcher).toHaveBeenCalledOnce()
  scheduler.retry('v')
  await vi.advanceTimersByTimeAsync(0)
  expect(state('v')?.items).toHaveLength(5)
})

it('省流缺图时首帧解码失败，不再取下个时点', async () => {
  capture.mockRejectedValueOnce(new Error('decode'))
  show([video('v', 0)], { reduced: true })
  await vi.advanceTimersByTimeAsync(150)
  expect(openFrames).toHaveBeenCalledOnce()
  expect(capture).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
  expect(state('v')?.items).toHaveLength(0)
})
