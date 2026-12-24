import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  accountGateStatus,
  clearGateAuthentication,
  installAccountGate,
  installFetchAccountGate,
  uninstallAccountGateForTests,
  uninstallFetchAccountGateForTests,
  withAccountGate,
} from '../accountGate'

function memoryStorage() {
  const values = new Map<string, unknown>()
  return {
    values,
    get: <T>(key: string) => values.get(key) as T | undefined,
    set: (key: string, value: unknown) => {
      if (value === undefined)
        values.delete(key)
      else
        values.set(key, value)
    },
    remove: (key: string) => { values.delete(key) },
  }
}

function manualClock(initial = 1_000_000) {
  let now = initial
  return {
    clock: {
      now: () => now,
      sleep: async (ms: number, signal?: AbortSignal) => {
        signal?.throwIfAborted()
        now += ms
      },
    },
    add: (ms: number) => { now += ms },
    read: () => now,
  }
}

const business = 'https://webapi.115.com/files'
const media = 'https://dl.115cdn.net/video.mp4'
const auth = 'https://my.115.com/?ct=ajax&ac=get_user_aq'

function okJson(payload: unknown = { state: true }) {
  return async () => Response.json(payload)
}

describe('monkey account gate', () => {
  let storage: ReturnType<typeof memoryStorage>
  let time: ReturnType<typeof manualClock>

  beforeEach(() => {
    storage = memoryStorage()
    time = manualClock()
  })

  afterEach(() => {
    uninstallAccountGateForTests()
    uninstallFetchAccountGateForTests()
    vi.unstubAllGlobals()
  })

  function install(options: { ratePerSecond?: number, dailyBudget?: number } = {}) {
    installAccountGate({ storage, now: time.clock.now, sleep: time.clock.sleep, ...options })
  }

  it('serializes all 115 lanes at 1 req/s across lanes and persists state', async () => {
    install()
    const start = time.read()
    await withAccountGate(business, { method: 'GET' }, okJson())
    await withAccountGate(auth, { method: 'GET' }, okJson())
    expect(time.read() - start).toBe(1_000)
    await (await withAccountGate(media, { method: 'GET' }, okJson())).arrayBuffer()
    await withAccountGate('https://uplb.115.com/4.0/initupload.php', { method: 'POST' }, okJson())
    expect(time.read() - start).toBe(3_000)
    expect((await accountGateStatus()).dailyUsed).toBe(4)
  })

  it('does not gate unrelated external hosts', async () => {
    install()
    const rate = await withAccountGate(business, { method: 'GET' }, async () => new Response('blocked', { status: 429 }))
    expect(rate.status).toBe(429)
    await expect(withAccountGate(media, { method: 'GET' }, okJson())).rejects.toMatchObject({ code: 590075 })
    const external = await withAccountGate('https://stashdb.org/graphql', { method: 'POST' }, okJson({ data: {} }))
    expect(external.status).toBe(200)
  })

  it('classifies 770004/429/405/911/99/990001 and triggers global 45-minute breaker + 4x/2x recovery', async () => {
    install()
    await withAccountGate(business, { method: 'GET' }, okJson({ state: false, errno: 770004, error: '操作过于频繁' }))
    expect(await accountGateStatus()).toMatchObject({ cooldown: { kind: 'rate' }, cooldownRemainingMs: 2_700_000 })
    const execute = vi.fn(okJson())
    await expect(withAccountGate(auth, { method: 'GET' }, execute)).rejects.toMatchObject({ code: 590075, retryAfterMs: 2_700_000 })
    expect(execute).not.toHaveBeenCalled()

    time.add(2_700_000)
    await expect(withAccountGate(business, { method: 'POST' }, execute)).rejects.toMatchObject({ code: 590075 })
    await withAccountGate(business, { method: 'GET' }, okJson())
    expect(await accountGateStatus()).toMatchObject({ recoveredAt: time.read(), effectiveIntervalMs: 4_000 })
    const probeAt = time.read()
    await withAccountGate(auth, { method: 'GET' }, okJson())
    expect(time.read()).toBe(probeAt + 4_000)
    time.add(1_800_000)
    expect((await accountGateStatus()).effectiveIntervalMs).toBe(2_000)
    time.add(1_800_000)
    expect((await accountGateStatus()).effectiveIntervalMs).toBe(1_000)

    time.add(2_700_000)
    await withAccountGate(business, { method: 'GET' }, async () => new Response('blocked', { status: 405 }))
    expect((await accountGateStatus()).cooldown).toMatchObject({ kind: 'waf', duration: 2_700_000 })
  })

  it('stops every task lane on 911/relogin until manual verification clears it, and never times out', async () => {
    install()
    await withAccountGate(business, { method: 'GET' }, okJson({ state: false, errno: 911 }))
    expect(await accountGateStatus()).toMatchObject({ authentication: 'verify' })
    const execute = vi.fn(okJson())
    for (const url of [business, media, 'https://uplb.115.com/4.0/initupload.php'])
      await expect(withAccountGate(url, { method: 'GET' }, execute)).rejects.toMatchObject({ code: 911 })
    expect(execute).not.toHaveBeenCalled()
    time.add(86_400_000)
    await expect(withAccountGate(business, { method: 'GET' }, execute)).rejects.toMatchObject({ code: 911 })
    await withAccountGate(auth, { method: 'GET' }, okJson())
    await clearGateAuthentication()
    await withAccountGate(business, { method: 'GET' }, okJson())

    await withAccountGate(business, { method: 'GET' }, okJson({ state: false, errno: 990001 }))
    expect(await accountGateStatus()).toMatchObject({ authentication: 'relogin' })
    await expect(withAccountGate(media, { method: 'GET' }, execute)).rejects.toMatchObject({ code: 990001 })
    await clearGateAuthentication()
    await withAccountGate(business, { method: 'GET' }, okJson({ state: false, errno: 99 }))
    expect((await accountGateStatus()).authentication).toBe('relogin')
  })

  it('enforces persisted daily budget and resets on UTC day change', async () => {
    install({ dailyBudget: 2 })
    await withAccountGate(business, { method: 'GET' }, okJson())
    await withAccountGate(auth, { method: 'GET' }, okJson())
    const execute = vi.fn(okJson())
    await expect(withAccountGate(media, { method: 'GET' }, execute)).rejects.toMatchObject({ code: 590075, retryable: false })
    expect(execute).not.toHaveBeenCalled()
    expect((await accountGateStatus()).dailyBudgetLimit).toBe(2)
    time.add(new Date(Date.UTC(2030, 0, 2)).getTime() - time.read())
    await withAccountGate(business, { method: 'GET' }, okJson())
  })

  it('supports 2 req/s configuration but clamps above the configured ceiling', async () => {
    install({ ratePerSecond: 2 })
    const start = time.read()
    await withAccountGate(business, { method: 'GET' }, okJson())
    await withAccountGate(business, { method: 'GET' }, okJson())
    expect(time.read() - start).toBe(500)
    expect(await accountGateStatus()).toMatchObject({ ratePerSecond: 2, minIntervalMs: 500 })
  })

  it('holds the single in-flight slot until a media body is consumed', async () => {
    install()
    let release!: () => void
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        release = () => {
          controller.enqueue(new Uint8Array([1]))
          controller.close()
        }
      },
    })
    const response = await withAccountGate(media, { method: 'GET' }, async () => new Response(stream, { headers: { 'content-type': 'video/mp4' } }))
    expect((await accountGateStatus()).active).toBeDefined()
    const second = withAccountGate(business, { method: 'GET' }, okJson())
    release()
    await response.arrayBuffer()
    await second
  })

  it('patches global fetch for direct Monkey requests and blocks before network during cooldown', async () => {
    install()
    const native = vi.fn(async () => new Response('blocked', { status: 429 }))
    vi.stubGlobal('fetch', native)
    installFetchAccountGate()
    const first = await fetch(business)
    expect(first.status).toBe(429)
    expect(native).toHaveBeenCalledOnce()
    await expect(fetch(business)).rejects.toMatchObject({ code: 590075 })
    expect(native).toHaveBeenCalledOnce()
  })
})
