import type { MovieSourceResult } from '@115master/movie-source'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHostLibreDmmClient } from '../libreDmm'

const entries = vi.hoisted(() => new Map<string, unknown>())

vi.mock('@/utils/cache', () => ({
  dataCache: {
    get: async (_namespace: string, key: string) => entries.get(key),
    set: async (_namespace: string, key: string, value: unknown) => { entries.set(key, value) },
  },
}))

function result(code: string) {
  return Response.json({
    movie: {
      code,
      base_code: code,
      source: 'fanza',
      work_anchor: '456',
      title: code,
      products: [{ content_id: 'demo00001', service: 'digital', floor: 'videoa', preferred: true }],
      other_works: [],
    },
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  entries.clear()
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) })
  let held: Promise<unknown> = Promise.resolve()
  vi.stubGlobal('navigator', {
    locks: {
      request: vi.fn((_name, { signal }: { signal: AbortSignal }, run: () => Promise<MovieSourceResult | undefined>) => {
        const queued = held.then(() => {
          signal.throwIfAborted()
          return run()
        })
        held = queued.catch(() => {})
        return queued
      }),
    },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('共享 LibreDMM 请求门控', () => {
  it('不同入口复用同号结果，其他番号单并发且请求间隔至少五秒', async () => {
    const starts: number[] = []
    let resolveFirst!: (response: Response) => void
    const first = new Promise<Response>((resolve) => {
      resolveFirst = resolve
    })
    const send = vi.fn((url: string) => {
      starts.push(Date.now())
      return url.endsWith('DEMO-001') ? first : Promise.resolve(result('DEMO-002'))
    })
    const library = createHostLibreDmmClient(send)
    const playback = createHostLibreDmmClient(send)
    const { signal } = new AbortController()
    const a = library.lookup({ code: 'DEMO-001' }, { signal })
    const repeated = playback.lookup({ code: 'demo001' }, { signal })
    const b = library.lookup({ code: 'DEMO-002' }, { signal })
    await vi.advanceTimersByTimeAsync(1000)
    expect(send).toHaveBeenCalledTimes(1)
    resolveFirst(result('DEMO-001'))
    await expect(a).resolves.toMatchObject({ movie: { title: 'DEMO-001' } })
    await expect(repeated).resolves.toMatchObject({ movie: { title: 'DEMO-001' } })
    await vi.advanceTimersByTimeAsync(3999)
    expect(send).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(51)
    await expect(b).resolves.toMatchObject({ movie: { title: 'DEMO-002' } })
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(5000)
  })

  it('遵守 Retry-After，冷却过后恢复且失败可重试', async () => {
    const send = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'retry-after': '120' } }))
      .mockImplementation(async (url: string) => result(url.slice(url.lastIndexOf('/') + 1)))
    const first = createHostLibreDmmClient(send)
    const second = createHostLibreDmmClient(send)
    const { signal } = new AbortController()
    const startedAt = Date.now()
    await expect(first.lookup({ code: 'DEMO-001' }, { signal })).rejects.toMatchObject({
      code: 'rate_limited',
      retryAt: startedAt + 120_000,
    })
    await vi.advanceTimersByTimeAsync(119_999)
    await expect(second.lookup({ code: 'DEMO-002' }, { signal })).rejects.toMatchObject({ code: 'rate_limited' })
    expect(send).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(first.lookup({ code: 'DEMO-001' }, { signal })).resolves.toMatchObject({ movie: { title: 'DEMO-001' } })
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('服务器错误与超时保留已有缓存，到期后重新请求', async () => {
    const send = vi.fn()
      .mockResolvedValueOnce(result('DEMO-001'))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new DOMException('模拟请求超时', 'TimeoutError'))
      .mockResolvedValueOnce(result('DEMO-002'))
    const client = createHostLibreDmmClient(send)
    const { signal } = new AbortController()
    await client.lookup({ code: 'DEMO-001' }, { signal })
    await vi.advanceTimersByTimeAsync(1)
    const refresh = client.lookup({ code: 'DEMO-001' }, { signal, retry: true })
    const outage = expect(refresh).rejects.toMatchObject({ code: 'network', httpStatus: 503 })
    await vi.advanceTimersByTimeAsync(5050)
    await outage
    await expect(client.getCached('DEMO-001')).resolves.toMatchObject({ movie: { title: 'DEMO-001' } })
    await vi.advanceTimersByTimeAsync(15_000)
    await expect(client.lookup({ code: 'DEMO-002' }, { signal })).rejects.toMatchObject({ code: 'network' })
    await expect(client.getCached('DEMO-002')).resolves.toBeUndefined()
    await vi.advanceTimersByTimeAsync(30_000)
    await expect(client.lookup({ code: 'DEMO-002' }, { signal })).resolves.toMatchObject({ movie: { title: 'DEMO-002' } })
    expect(send).toHaveBeenCalledTimes(4)
  })

  it('取消排队的影片不启动请求', async () => {
    const send = vi.fn(async () => result('DEMO-001'))
    const client = createHostLibreDmmClient(send)
    await client.lookup({ code: 'DEMO-001' }, { signal: new AbortController().signal })
    const controller = new AbortController()
    const queued = client.lookup({ code: 'DEMO-002' }, { signal: controller.signal })
    const rejected = expect(queued).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(1000)
    controller.abort()
    await rejected
    expect(send).toHaveBeenCalledTimes(1)
  })
})
