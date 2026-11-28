import { fork } from 'node:child_process'
import { on, once } from 'node:events'
import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
// eslint-disable-next-line no-restricted-imports -- 跨进程锁持有与实时队列测试需要真实墙钟等待。
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RequestControl, runWithBusinessRevision } from './requestControl'

const read = { lane: 'business', write: false } as const
const write = { lane: 'business', write: true } as const
const auth = { lane: 'auth', write: false } as const
const oss = { lane: 'oss', write: true } as const
const media = { lane: 'media', write: false } as const
const success = { kind: 'success' } as const

function startChild(dir: string) {
  const path = fileURLToPath(new URL('./fixtures/requestControlChild.ts', import.meta.url))
  return fork(path, [dir], { execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
}

describe('request control', () => {
  let dir: string
  let now: number
  let control: RequestControl

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), '115master-request-control-'))
    now = 1_000_000
    control = new RequestControl(dir, {
      now: () => now,
      sleep: async (ms, signal) => {
        signal?.throwIfAborted()
        now += ms
      },
    })
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('spaces starts and serializes writes without accumulating capacity', async () => {
    await (await control.acquire(write)).complete(success)
    await (await control.acquire(read)).complete(success)
    expect(now).toBe(1_001_500)
    await (await control.acquire(write)).complete(success)
    expect(now).toBe(1_003_000)
    await (await control.acquire(write)).complete(success)
    expect(now).toBe(1_006_000)
    await (await control.acquire(auth)).complete(success)
    await (await control.acquire(auth)).complete(success)
    expect(now).toBe(1_008_000)
  })

  it('blocks queued writes immediately on cooldown and observes cancellation and queue deadlines', async () => {
    // eslint-disable-next-line no-restricted-syntax -- 该用例直接验证 RequestControl 默认真实时钟下的并发排队与取消。
    const realtime = new RequestControl(dir)
    const active = await realtime.acquire(read)
    const cancelled = new AbortController()
    const cancelledWrite = expect(realtime.acquire(write, cancelled.signal)).rejects.toMatchObject({ name: 'AbortError' })
    const deniedWrite = expect(realtime.acquire(write)).rejects.toMatchObject({ code: 'RATE_LIMITED', requestSent: false })
    await setTimeout(100)
    cancelled.abort()
    await active.complete({ kind: 'rate' })
    await Promise.all([cancelledWrite, deniedWrite])

    const login = await control.acquire(auth)
    const queuedLogin = expect(control.acquire(auth)).rejects.toMatchObject({ code: 'REQUEST_QUEUE_TIMEOUT' })
    await queuedLogin
    expect(now).toBe(1_030_000)
    await login.complete(success)
  })

  it('persists escalating cooldowns, a single read-only probe, and slower business recovery', async () => {
    const initial = await control.acquire(read)
    await initial.complete({ kind: 'rate', retryAfterMs: 90_000 })
    await initial.complete({ kind: 'rate' })
    expect((await control.status()).business).toMatchObject({ phase: 'rate', rateStrikes: 1, retryAfterSeconds: 90 })
    await expect(control.acquire(write)).rejects.toMatchObject({ code: 'RATE_LIMITED' })
    now += 90_000
    await expect(control.acquire(write)).rejects.toMatchObject({ code: 'RECOVERY_PENDING' })
    const probe = await control.acquire(read)
    await expect(control.acquire(read)).rejects.toMatchObject({ code: 'RECOVERY_PENDING' })
    await probe.complete({ kind: 'failure' })
    expect((await control.status()).business.retryAfterSeconds).toBe(90)
    now += 90_000
    await (await control.acquire(read)).complete({ kind: 'rate' })
    expect((await control.status()).business).toMatchObject({ rateStrikes: 2, retryAfterSeconds: 300 })
    now += 300_000
    const recoveredAt = now
    await (await control.acquire(read)).complete(success)
    expect((await control.status()).business).toMatchObject({ phase: 'recovering', intervalMs: 3000, writeIntervalMs: 6000 })
    await (await control.acquire(write)).complete(success)
    expect(now).toBe(recoveredAt + 3000)
    await (await control.acquire(write)).complete(success)
    expect(now).toBe(recoveredAt + 9000)
    now = recoveredAt + 1_800_000
    expect((await control.status()).business).toMatchObject({ phase: 'normal', intervalMs: 1500, rateStrikes: 0 })
  })

  it('keeps data lane cooldowns independent and clears only the business authentication gate', async () => {
    const firstOss = await control.acquire(oss)
    const secondOss = await control.acquire(oss)
    expect((await control.status()).oss.active).toBe(2)
    await firstOss.complete({ kind: 'rate' })
    await secondOss.complete(success)
    await (await control.acquire(media)).complete({ kind: 'waf' })
    await (await control.acquire(read)).complete({ kind: 'rate' })
    await (await control.acquire(auth)).complete({ kind: 'verify' })
    await expect(control.acquire(read)).rejects.toMatchObject({ code: 'VERIFICATION_REQUIRED', action: 'verify' })
    await (await control.acquire(auth)).complete({ kind: 'waf' })
    await control.clearAuthentication()
    expect(await control.status()).toMatchObject({
      business: { phase: 'rate', retryAfterSeconds: 58 },
      auth: { phase: 'waf', retryAfterSeconds: 300 },
      oss: { phase: 'rate', retryAfterSeconds: 58 },
      media: { phase: 'waf', retryAfterSeconds: 298 },
    })
    now += 58_000
    await (await control.acquire(read)).complete(success)
    const ossProbe = await control.acquire(oss)
    await expect(control.acquire(oss)).rejects.toMatchObject({ code: 'RECOVERY_PENDING' })
    await ossProbe.complete(success)
    expect(await control.status()).toMatchObject({ business: { phase: 'recovering' }, oss: { phase: 'recovering' }, auth: { phase: 'waf' }, media: { phase: 'waf' } })
  })

  it('rejects queued writes after a business interruption even after recovery', async () => {
    const queuedRevision = await control.checkBusiness(true)
    await (await control.acquire(read)).complete({ kind: 'rate' })
    await expect(control.checkBusiness(true, queuedRevision)).rejects.toMatchObject({ code: 'RATE_LIMITED' })
    now += 60_000
    await expect(control.checkBusiness(true)).rejects.toMatchObject({ code: 'RECOVERY_PENDING' })
    expect(await control.checkBusiness(false)).toBe(queuedRevision + 1)
    await (await control.acquire(read)).complete(success)
    await expect(control.checkBusiness(true, queuedRevision)).rejects.toMatchObject({ code: 'REQUEST_INTERRUPTED', requestSent: false })
    expect(await control.checkBusiness(true)).toBe(queuedRevision + 1)
  })

  it('rejects business admission for a running operation whose revision changed before sending', async () => {
    const revision = await control.checkBusiness(true)
    await runWithBusinessRevision(revision, async () => {
      await (await control.acquire(read)).complete({ kind: 'rate' })
      now += 60_000
      const current = revision + 1
      await runWithBusinessRevision(current, async () => {
        await (await control.acquire(read)).complete(success)
      })
      await expect(control.acquire(write)).rejects.toMatchObject({ code: 'REQUEST_INTERRUPTED', requestSent: false })
    })
    const current = await control.checkBusiness(true)
    await runWithBusinessRevision(current, async () => {
      await (await control.acquire(write)).complete(success)
    })
  })

  it('clears the authentication gate only for the revision that was verified', async () => {
    await (await control.acquire(auth)).complete({ kind: 'verify' })
    const stale = await control.authenticationRevision()
    await (await control.acquire(auth)).complete({ kind: 'verify' })
    await control.clearAuthentication(stale)
    await expect(control.checkBusiness(false)).rejects.toMatchObject({ code: 'VERIFICATION_REQUIRED' })
    const current = await control.authenticationRevision()
    expect(current).toBe(stale + 1)
    await control.clearAuthentication(current)
    expect(await control.authenticationRevision()).toBe(current + 1)
    expect(await control.checkBusiness(false)).toBe(2)
  })

  it('fails closed on invalid state and atomically stores private state', async () => {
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
      // eslint-disable-next-line no-restricted-syntax -- 跨进程子进程使用真实时钟写入冷却状态，此处以默认时钟回读校验。
      const afterExit = new RequestControl(dir)
      expect((await afterExit.status()).business).toMatchObject({ active: 0, phase: 'rate', rateStrikes: 1 })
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
    await mkdir(lock, { mode: 0o700 })
    await writeFile(join(lock, `${child.pid}-12345678-1234-4123-8123-123456789abc`), '', { mode: 0o600 })
    expect((await control.status()).business.active).toBe(0)
  })
})
