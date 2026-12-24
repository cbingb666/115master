import { fork } from 'node:child_process'
import { on, once } from 'node:events'
import { chmod, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
// eslint-disable-next-line no-restricted-imports -- 跨进程锁持有与恢复测试需要真实墙钟等待。
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { REQUEST_LIMITS } from '@115master/shared'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestControl } from '../testing/clock.ts'

const read = { lane: 'business', write: false } as const
const write = { lane: 'business', write: true } as const
const auth = { lane: 'auth', write: false } as const
const media = { lane: 'media', write: false } as const
const success = { kind: 'success' } as const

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

function startChild(dir: string) {
  const path = fileURLToPath(new URL('./fixtures/requestControlChild.ts', import.meta.url))
  return fork(path, [dir], { execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
}

describe('request control', () => {
  let dir: string
  let time: ReturnType<typeof manualClock>

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), '115master-request-control-'))
    time = manualClock()
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('serializes all lanes account-wide with one request per second and no burst', async () => {
    const control = createTestControl(dir, time.clock)
    const start = time.read()
    const first = await control.acquire(read)
    expect(await control.status()).toMatchObject({
      globalActive: 1,
      ratePerSecond: 1,
      minIntervalMs: 1_000,
      business: { maxConcurrent: 1, active: 1, intervalMs: 1_000 },
    })

    const queued = control.acquire(media)
    await first.complete(success)
    const second = await queued
    const secondAt = time.read()
    expect(secondAt).toBeGreaterThanOrEqual(start + 1_000)
    expect((await control.status()).business.active).toBe(0)
    expect((await control.status()).media.active).toBe(1)
    await second.complete(success)

    const third = await control.acquire(auth)
    expect(time.read()).toBe(secondAt + 1_000)
    await third.complete(success)
    const fourth = await control.acquire(read)
    await fourth.complete(success)
    const fifth = await control.acquire(write)
    await fifth.complete(success)
    expect(time.read()).toBe(secondAt + 3_000)
  })

  it('rejects queued requests after the 30 second queue deadline', async () => {
    const control = createTestControl(dir, time.clock)
    const held = await control.acquire(read)
    await expect(control.acquire(auth)).rejects.toMatchObject({ code: 'REQUEST_QUEUE_TIMEOUT', requestSent: false })
    await held.complete(success)
  })

  it('applies a global 45 minute breaker to 429/770004/405, requires one read probe, and recovers at 4x then 2x', async () => {
    const control = createTestControl(dir, time.clock)
    const first = await control.acquire(read)
    await first.complete({ kind: 'rate', statusCode: 429, retryAfterMs: 60_000 })
    expect((await control.status()).business).toMatchObject({ phase: 'rate', retryAfterSeconds: 2700 })
    expect((await control.status()).auth).toMatchObject({ phase: 'rate', retryAfterSeconds: 2700 })
    await expect(control.acquire(auth)).rejects.toMatchObject({ code: 'RATE_LIMITED', action: 'wait', requestSent: false })

    time.add(REQUEST_LIMITS.breakerMs)
    await expect(control.acquire(write)).rejects.toMatchObject({ code: 'RECOVERY_PENDING', requestSent: false })
    const probe = await control.acquire(read)
    expect(await control.status()).toMatchObject({ business: { phase: 'probing' }, globalActive: 1 })
    await probe.complete({ kind: 'failure' })
    expect((await control.status()).business).toMatchObject({ phase: 'rate', retryAfterSeconds: 2700 })

    time.add(REQUEST_LIMITS.breakerMs)
    const recoveredAt = time.read()
    const retryProbe = await control.acquire(read)
    await retryProbe.complete(success)
    expect((await control.status()).business).toMatchObject({ phase: 'recovering', intervalMs: 4_000 })
    expect((await control.status()).media).toMatchObject({ phase: 'recovering', intervalMs: 4_000 })

    await (await control.acquire(read)).complete(success)
    expect(time.read()).toBe(recoveredAt + 4_000)
    time.add(REQUEST_LIMITS.recoveryPhaseAMs)
    expect((await control.status()).business).toMatchObject({ phase: 'recovering', intervalMs: 2_000 })
    time.add(REQUEST_LIMITS.recoveryPhaseBMs)
    expect((await control.status()).business).toMatchObject({ phase: 'normal', intervalMs: 1_000 })
  })

  it('treats 405 as a global at-least-60s WAF stop and honors longer Retry-After', async () => {
    const control = createTestControl(dir, time.clock)
    const first = await control.acquire(read)
    await first.complete({ kind: 'waf', statusCode: 405, retryAfterMs: 3_600_000 })
    expect((await control.status()).business.retryAfterSeconds).toBe(3600)
    await expect(control.acquire(auth)).rejects.toMatchObject({ code: 'WAF_BLOCKED' })
    time.add(3_600_000)
    await expect(control.acquire(write)).rejects.toMatchObject({ code: 'RECOVERY_PENDING' })
    await (await control.acquire(read)).complete(success)
  })

  it('stops every task lane on 911/relogin until manual verification clears the exact revision, without timeout', async () => {
    const control = createTestControl(dir, time.clock)
    const stale = await control.authenticationRevision()
    const authPermit = await control.acquire(auth)
    await authPermit.complete({ kind: 'verify' })
    expect(await control.status()).toMatchObject({
      authentication: 'verify',
      business: { phase: 'verify' },
      oss: { phase: 'verify' },
      media: { phase: 'verify' },
      auth: { phase: 'normal' },
    })
    expect(await control.authenticationRevision()).toBe(stale + 1)
    for (const policy of [read, write, media, { lane: 'oss', write: false } as const])
      await expect(control.acquire(policy)).rejects.toMatchObject({ code: 'VERIFICATION_REQUIRED', action: 'verify', requestSent: false })
    await expect(control.checkBusiness(false)).rejects.toMatchObject({ code: 'VERIFICATION_REQUIRED' })

    time.add(86_400_000)
    expect((await control.status()).business.phase).toBe('verify')
    await (await control.acquire(auth)).complete(success)

    await control.clearAuthentication(stale)
    await expect(control.acquire(read)).rejects.toMatchObject({ code: 'VERIFICATION_REQUIRED' })
    const current = await control.authenticationRevision()
    await control.clearAuthentication(current)
    await (await control.acquire(read)).complete(success)

    const relogin = await control.acquire(auth)
    await relogin.complete({ kind: 'relogin' })
    await expect(control.acquire(read)).rejects.toMatchObject({ code: 'RELOGIN_REQUIRED', action: 'relogin' })
    await control.clearAuthentication()
    await (await control.acquire(read)).complete(success)
  })

  it('enforces a shared persisted daily budget and resets at UTC midnight', async () => {
    const control = createTestControl(dir, time.clock, { dailyBudget: 3 })
    for (let index = 0; index < 3; index++)
      await (await control.acquire(index === 1 ? auth : read)).complete(success)
    expect((await control.status()).dailyBudget).toMatchObject({ used: 3, limit: 3, remaining: 0 })
    const other = createTestControl(dir, time.clock, { dailyBudget: 3 })
    await expect(other.acquire(media)).rejects.toMatchObject({ code: 'DAILY_BUDGET_EXCEEDED', action: 'wait', retryable: false })
    expect(time.read()).toBe(1_002_000)
    time.add(Date.UTC(1970, 0, 2) - time.read())
    await (await control.acquire(read)).complete(success)
    expect((await control.status()).dailyBudget.used).toBe(1)
  })

  it('supports 2 requests/second configuration and clamps configuration to hard limits', async () => {
    const fast = createTestControl(dir, time.clock, { ratePerSecond: 2, dailyBudget: 99_999 })
    expect(await fast.status()).toMatchObject({ ratePerSecond: 2, minIntervalMs: 500, dailyBudget: { limit: 15_000 } })
    const start = time.read()
    await (await fast.acquire(read)).complete(success)
    await (await fast.acquire(auth)).complete(success)
    expect(time.read()).toBe(start + 500)
    const uncapped = createTestControl(dir, time.clock, { ratePerSecond: 50 })
    expect(await uncapped.status()).toMatchObject({ ratePerSecond: 2, minIntervalMs: 500 })
    expect(REQUEST_LIMITS.hardMaxRatePerSecond).toBe(5)
    expect(REQUEST_LIMITS.hardMinIntervalMs).toBe(200)
  })

  it('gates business writes on the revision captured before queueing', async () => {
    const control = createTestControl(dir, time.clock)
    const queuedRevision = await control.checkBusiness(true)
    await expect(control.checkBusiness(true, queuedRevision + 1)).rejects.toMatchObject({ code: 'REQUEST_INTERRUPTED', requestSent: false })
    await (await control.acquire(read)).complete({ kind: 'rate' })
    await expect(control.checkBusiness(true, queuedRevision)).rejects.toMatchObject({ code: 'RATE_LIMITED' })
    await expect(control.checkBusiness(true)).rejects.toMatchObject({ code: 'RATE_LIMITED' })
  })

  it('fails closed on invalid state and atomically stores private state', async () => {
    const control = createTestControl(dir, time.clock)
    await (await control.acquire(read)).complete(success)
    const path = join(dir, 'request-control-state.json')
    if (process.platform !== 'win32') {
      expect((await stat(path)).mode & 0o777).toBe(0o600)
      await chmod(path, 0o644)
      await expect(control.acquire(read)).rejects.toMatchObject({ code: 'REQUEST_CONTROL_UNAVAILABLE', requestSent: false })
      await chmod(path, 0o600)
    }
    await writeFile(path, '{"version":1,"active":[],"lanes":{}}')
    await expect(control.acquire(read)).rejects.toMatchObject({ code: 'REQUEST_CONTROL_UNAVAILABLE', requestSent: false })
  })

  it('keeps a live owner across processes and recovers after the owner dies', async () => {
    const first = startChild(dir)
    let second: ReturnType<typeof startChild> | undefined
    try {
      const firstMessages = on(first, 'message')
      expect((await firstMessages.next()).value?.[0]).toBe('waiting')
      expect((await firstMessages.next()).value?.[0]).toBe('acquired')
      second = startChild(dir)
      const secondMessages = on(second, 'message')
      expect((await secondMessages.next()).value?.[0]).toBe('waiting')
      let acquired = false
      const admitted = secondMessages.next().then((message) => {
        acquired = true
        return message.value?.[0]
      })
      await setTimeout(1_700)
      expect(acquired).toBe(false)
      const dead = once(first, 'exit')
      first.kill('SIGKILL')
      await dead
      await expect(admitted).resolves.toBe('acquired')
      const exit = once(second, 'exit')
      second.send('rate')
      await expect(exit).resolves.toEqual([0, null])

      const afterExit = createTestControl(dir)
      expect((await afterExit.status()).business).toMatchObject({ active: 0, phase: 'rate' })
      await expect(afterExit.acquire(read)).rejects.toMatchObject({ code: 'RATE_LIMITED', requestSent: false })
    }
    finally {
      first.kill()
      second?.kill()
    }
  })

  it('recovers an abandoned state lock published by a dead process', async () => {
    const child = startChild(dir)
    const dead = once(child, 'exit')
    child.kill('SIGKILL')
    await dead
    const lock = join(dir, 'request-control.lock')
    const mkdir = (await import('node:fs/promises')).mkdir
    await mkdir(lock, { mode: 0o700 })
    await writeFile(join(lock, `${child.pid}-12345678-1234-4123-8123-123456789abc`), '', { mode: 0o600 })
    const control = createTestControl(dir, time.clock)
    expect((await control.status()).business.active).toBe(0)
  })
})
