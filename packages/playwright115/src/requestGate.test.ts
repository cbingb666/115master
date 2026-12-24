import type { GateContextLike, GateRouteLike } from './requestGate.ts'
import { Buffer } from 'node:buffer'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  classifyGateResponse,
  GateBlockedError,
  installPlaywrightRequestGate,
  PlaywrightRequestGate,
  resetSharedPlaywrightGateForTests,
  shouldGatePlaywrightRequest,
} from './requestGate.ts'

const dirs: string[] = []
async function tempFile(name = 'gate.json'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'playwright-gate-test-'))
  dirs.push(dir)
  return join(dir, name)
}

afterEach(async () => {
  resetSharedPlaywrightGateForTests()
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

function manualClock(start = 0) {
  let now = start
  return {
    now: () => now,
    sleep: async (ms: number, signal?: AbortSignal) => {
      signal?.throwIfAborted()
      now += Math.max(0, ms)
    },
    advance: (ms: number) => { now += ms },
  }
}

describe('playwrightRequestGate', () => {
  it('serializes across lanes at 1 req/s default and supports the 2 req/s configuration', async () => {
    const file = await tempFile()
    const clock = manualClock()
    const gate = new PlaywrightRequestGate({ filePath: file, clock })
    const first = await gate.acquire('https://webapi.115.com/files', 'GET')
    const secondPromise = gate.acquire('https://passportapi.115.com/app/1.0/web/1.0/login/vip', 'POST')
    let resolved = false
    void secondPromise.then(() => {
      resolved = true
    })
    await Promise.resolve()
    expect(resolved).toBe(false)
    await first.complete({ kind: 'success' })
    const second = await secondPromise
    expect(clock.now()).toBe(1000)
    await second.complete({ kind: 'success' })

    const fastClock = manualClock()
    const fast = new PlaywrightRequestGate({ filePath: await tempFile('fast.json'), clock: fastClock, ratePerSecond: 2 })
    const a = await fast.acquire('https://webapi.115.com/files')
    await a.complete({ kind: 'success' })
    const b = await fast.acquire('https://webapi.115.com/files')
    expect(fastClock.now()).toBe(500)
    await b.complete({ kind: 'success' })
  })

  it('enforces 45-minute global cooldown, recovery probe, and 4x/2x/1x spacing', async () => {
    const file = await tempFile()
    const clock = manualClock()
    const gate = new PlaywrightRequestGate({ filePath: file, clock })
    const first = await gate.acquire('https://webapi.115.com/files')
    await first.complete({ kind: 'rate', statusCode: 429 })

    await expect(gate.acquire('https://webapi.115.com/files')).rejects.toMatchObject({ kind: 'rate' })
    expect((await gate.status()).phase).toBe('rate')
    clock.advance(45 * 60_000 - 1)
    await expect(gate.acquire('https://webapi.115.com/files')).rejects.toMatchObject({ kind: 'rate' })
    clock.advance(1)
    await expect(gate.acquire('https://webapi.115.com/files', 'POST')).rejects.toMatchObject({ kind: 'recovery' })

    const probe = await gate.acquire('https://webapi.115.com/files')
    await probe.complete({ kind: 'success' })
    expect((await gate.status()).intervalMs).toBe(4000)
    const next = await gate.acquire('https://webapi.115.com/files')
    expect(clock.now()).toBe(45 * 60_000 + 4000)
    await next.complete({ kind: 'success' })
    clock.advance(30 * 60_000)
    expect((await gate.status()).intervalMs).toBe(2000)
    clock.advance(30 * 60_000)
    expect((await gate.status()).intervalMs).toBe(1000)
  })

  it('maps 405 to WAF cooldown and failed probes extend it', async () => {
    const file = await tempFile()
    const clock = manualClock()
    const gate = new PlaywrightRequestGate({ filePath: file, clock })
    const first = await gate.acquire('https://webapi.115.com/files')
    await first.complete({ kind: 'waf', statusCode: 405 })
    await expect(gate.acquire('https://webapi.115.com/files')).rejects.toMatchObject({ kind: 'waf' })
    clock.advance(45 * 60_000)
    const probe = await gate.acquire('https://webapi.115.com/files')
    await probe.complete({ kind: 'failure', statusCode: 500 })
    clock.advance(1)
    await expect(gate.acquire('https://webapi.115.com/files')).rejects.toMatchObject({ kind: 'waf' })
  })

  it('stops business/media/oss on verification or relogin without timeout, while auth lane stays available', async () => {
    const clock = manualClock()
    const gate = new PlaywrightRequestGate({ filePath: await tempFile(), clock })
    const request = await gate.acquire('https://webapi.115.com/files')
    await request.complete({ kind: 'verify', statusCode: 200 })
    await expect(gate.acquire('https://webapi.115.com/files')).rejects.toMatchObject({ kind: 'verify' })
    await expect(gate.acquire('https://dl.115cdn.net/file')).rejects.toMatchObject({ kind: 'verify' })
    const auth = await gate.acquire('https://passportapi.115.com/app/1.0/web/1.0/login/vip', 'POST')
    await auth.complete({ kind: 'success' })
    clock.advance(24 * 60 * 60_000)
    await expect(gate.acquire('https://webapi.115.com/files')).rejects.toMatchObject({ kind: 'verify' })
    await gate.clearAuthentication()
    const after = await gate.acquire('https://webapi.115.com/files')
    await after.complete({ kind: 'success' })
  })

  it('shares the UTC daily budget, resets after midnight, and writes 0600 state', async () => {
    const file = await tempFile()
    const clock = manualClock(Date.UTC(2026, 11, 24, 12, 0, 0))
    const gate = new PlaywrightRequestGate({ filePath: file, clock, dailyBudget: 2 })
    const one = await gate.acquire('https://webapi.115.com/files')
    await one.complete({ kind: 'success' })
    const two = await gate.acquire('https://oss.aliyuncs.com/x', 'POST')
    await two.complete({ kind: 'success' })
    await expect(gate.acquire('https://webapi.115.com/files')).rejects.toMatchObject({ kind: 'budget' })
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ version: 1, dailyUsed: 2 })

    const reloaded = new PlaywrightRequestGate({ filePath: file, clock, dailyBudget: 2 })
    await expect(reloaded.acquire('https://webapi.115.com/files')).rejects.toMatchObject({ kind: 'budget' })

    clock.advance(24 * 60 * 60_000)
    const nextDay = await reloaded.acquire('https://webapi.115.com/files')
    await nextDay.complete({ kind: 'success' })
    expect((await reloaded.status()).dailyBudget.used).toBe(1)
  })

  it('fails closed on corrupt persisted state', async () => {
    const file = await tempFile()
    await writeFile(file, '{broken', 'utf8')
    const gate = new PlaywrightRequestGate({ filePath: file, clock: manualClock() })
    await expect(gate.acquire('https://webapi.115.com/files')).rejects.toBeInstanceOf(GateBlockedError)
    await expect(gate.acquire('https://webapi.115.com/files')).rejects.toMatchObject({ kind: 'unavailable' })
  })
})

describe('playwright route gate helpers', () => {
  it('classifies HTTP and payload outcomes including 770004, 911, 990001 and WAF pages', () => {
    const now = 1_000_000
    expect(classifyGateResponse(429, { 'retry-after': '90' }, '', now)).toMatchObject({ kind: 'rate', retryAfterMs: 90_000 })
    expect(classifyGateResponse(405, {}, '', now)).toMatchObject({ kind: 'waf' })
    expect(classifyGateResponse(401, {}, '', now)).toMatchObject({ kind: 'relogin' })
    expect(classifyGateResponse(200, {}, JSON.stringify({ state: false, errno: 770004 }), now)).toMatchObject({ kind: 'rate' })
    expect(classifyGateResponse(200, {}, JSON.stringify({ state: false, errno: 911 }), now)).toMatchObject({ kind: 'verify' })
    expect(classifyGateResponse(200, {}, JSON.stringify({ state: false, errno: 990001 }), now)).toMatchObject({ kind: 'relogin' })
    expect(classifyGateResponse(403, {}, '<html><body>访问过于频繁</body></html>', now)).toMatchObject({ kind: 'waf' })
  })

  it('gates only 115 data requests and blocks after a 770004 response without a second network call', async () => {
    expect(shouldGatePlaywrightRequest({ url: () => 'https://webapi.115.com/files', method: () => 'GET', resourceType: () => 'xhr' })).toBe(true)
    expect(shouldGatePlaywrightRequest({ url: () => 'https://115.com/web/lixian/master/', method: () => 'GET', resourceType: () => 'document' })).toBe(false)
    expect(shouldGatePlaywrightRequest({ url: () => 'https://example.com/api', method: () => 'GET', resourceType: () => 'fetch' })).toBe(false)
    expect(shouldGatePlaywrightRequest({ url: () => 'https://dl.115cdn.net/file', method: () => 'GET', resourceType: () => 'image' })).toBe(true)

    const file = await tempFile()
    const clock = manualClock()
    let handler: ((route: GateRouteLike) => Promise<void>) | undefined
    const context: GateContextLike = {
      route: async (_pattern, fn) => { handler = fn },
    }
    await installPlaywrightRequestGate(context, { filePath: file, clock })
    expect(handler).toBeDefined()

    const fulfill1 = async () => {}
    let fetchCalls = 0
    const request = { url: () => 'https://webapi.115.com/files', method: () => 'GET', resourceType: () => 'xhr', headers: () => ({ origin: 'https://115.com' }) }
    const route1 = {
      request: () => request,
      fetch: async () => {
        fetchCalls++
        const body = Buffer.from(JSON.stringify({ state: false, errno: 770004 }))
        return { status: () => 200, headers: () => ({}), body: async () => body }
      },
      fulfill: fulfill1,
      continue: async () => { throw new Error('must not continue') },
    }
    await handler!(route1 as unknown as GateRouteLike)
    expect(fetchCalls).toBe(1)

    let continueCalls = 0
    let blocked: Record<string, unknown> | undefined
    const route2 = {
      request: () => request,
      fetch: async () => {
        fetchCalls++
        return { status: () => 200, headers: () => ({}), body: async () => Buffer.alloc(0) }
      },
      fulfill: async (value: Record<string, unknown>) => { blocked = value },
      continue: async () => { continueCalls++ },
    }
    await handler!(route2 as unknown as GateRouteLike)
    expect(fetchCalls).toBe(1)
    expect(continueCalls).toBe(0)
    expect(blocked).toMatchObject({ status: 429 })
    expect(String(blocked?.body)).toContain('770004')
  })
})

describe('playwright debug entry gate wiring', () => {
  it('installs the request gate in live debug, live test, and debug setup entrypoints', async () => {
    for (const file of ['liveInit.ts', 'playwrightBrowser.ts', 'debugSetup.ts']) {
      const text = await readFile(new URL(file, import.meta.url), 'utf8')
      expect(text, file).toContain('installPlaywrightRequestGate(')
    }
  })
})
