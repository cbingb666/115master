import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { REQUEST_LIMITS } from '@115master/shared'
import { describe, expect, it } from 'vitest'
import { createTestControl } from '../testing/clock.ts'
import { httpOutcome, payloadOutcome, requestPolicy } from './requestPolicy.ts'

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

async function withControl(
  run: (control: ReturnType<typeof createTestControl>, time: ReturnType<typeof manualClock>) => Promise<void>,
  options: { initial?: number, ratePerSecond?: number, dailyBudget?: number } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), '115master-request-limits-'))
  try {
    const time = manualClock(options.initial)
    await run(createTestControl(dir, time.clock, options), time)
  }
  finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function tlaPlainInt(source: string, name: string): number {
  const match = new RegExp(`^${name} == (\\d+)(?:\\s|$)`, 'm').exec(source)
  if (!match)
    throw new Error(`missing TLA constant ${name}`)
  return Number(match[1])
}

describe('request limits conformance', () => {
  it('shared 限额常量与 TLA+ 模型常量同步（tick = 100ms）', async () => {
    const tla = await readFile(new URL('../../../../.agents/skills/verify-115-request-limits/tla/RequestLimits.tla', import.meta.url), 'utf8')
    const control = await readFile(new URL('./requestControl.ts', import.meta.url), 'utf8')

    expect(REQUEST_LIMITS).toMatchObject({
      baseIntervalMs: 1_000,
      maxConfiguredRatePerSecond: 2,
      hardMaxRatePerSecond: 5,
      hardMinIntervalMs: 200,
      maxConcurrent: 1,
      breakerMs: 45 * 60 * 1_000,
      wafMinStopMs: 60 * 1_000,
      recoveryPhaseAMs: 30 * 60 * 1_000,
      recoveryPhaseBMs: 30 * 60 * 1_000,
      recoveryTotalMs: 60 * 60 * 1_000,
      dailyBudgetDefault: 10_000,
      dailyBudgetMax: 15_000,
    })
    expect(REQUEST_LIMITS.hardMinIntervalMs).toBe(1_000 / REQUEST_LIMITS.hardMaxRatePerSecond)

    expect(tlaPlainInt(tla, 'BaseInterval')).toBe(REQUEST_LIMITS.baseIntervalMs / 100)
    expect(tlaPlainInt(tla, 'HardMinInterval')).toBe(REQUEST_LIMITS.hardMinIntervalMs / 100)
    expect(tlaPlainInt(tla, 'MaxConcurrent')).toBe(REQUEST_LIMITS.maxConcurrent)
    expect(tlaPlainInt(tla, 'BreakerTicks')).toBe(REQUEST_LIMITS.breakerMs / 100)
    expect(tlaPlainInt(tla, 'WafMinStop')).toBe(REQUEST_LIMITS.wafMinStopMs / 100)
    expect(tlaPlainInt(tla, 'RefQuiet')).toBe(REQUEST_LIMITS.breakerMs / 100)
    expect(tlaPlainInt(tla, 'RefWafStop')).toBe(REQUEST_LIMITS.wafMinStopMs / 100)
    expect(tlaPlainInt(tla, 'RefPhaseA')).toBe(REQUEST_LIMITS.recoveryPhaseAMs / 100)
    expect(tlaPlainInt(tla, 'RefPhaseB')).toBe((REQUEST_LIMITS.recoveryPhaseAMs + REQUEST_LIMITS.recoveryPhaseBMs) / 100)
    expect(tlaPlainInt(tla, 'DailyBudgetLimit')).toBe(REQUEST_LIMITS.dailyBudgetDefault)
    expect(tlaPlainInt(tla, 'DayTicks')).toBe(86_400_000 / 100)

    for (const name of ['baseIntervalMs', 'hardMinIntervalMs', 'breakerMs', 'recoveryPhaseAMs', 'recoveryPhaseBMs', 'dailyBudgetDefault'])
      expect(REQUEST_LIMITS[name as keyof typeof REQUEST_LIMITS] % 100).toBe(0)
    expect(control).toContain('REQUEST_LIMITS')
    expect(control).toContain('minIntervalMsForRate')
    expect(control).toContain('recoveryMultiplier')
  })

  it('所有通道共享 1 req/s 串行准入，不再按通道分别计算并发与间隔', async () => {
    await withControl(async (control, time) => {
      const start = time.read()
      for (const policy of [read, auth, media, write]) {
        const permit = await control.acquire(policy)
        await permit.complete(success)
      }
      expect(time.read()).toBe(start + 3 * 1_000)
      expect((await control.status()).business).toMatchObject({ maxConcurrent: 1, intervalMs: 1_000 })
      expect((await control.status()).auth).toMatchObject({ maxConcurrent: 1, intervalMs: 1_000 })
      expect((await control.status()).media).toMatchObject({ maxConcurrent: 1, intervalMs: 1_000 })
    })
  })

  it('全局并发上限为 1，第二请求无法与媒体/上传/业务并发', async () => {
    await withControl(async (control) => {
      const held = await control.acquire(media)
      await expect(control.acquire(auth)).rejects.toMatchObject({ code: 'REQUEST_QUEUE_TIMEOUT' })
      await held.complete(success)
    })
  })

  it('429/770004/405 触发 45 分钟全局熔断；到期只读探针失败延长，成功进入 4x→2x→基础间隔', async () => {
    await withControl(async (control, time) => {
      const first = await control.acquire(read)
      await first.complete({ kind: 'rate', statusCode: 770004 })
      expect((await control.status()).business).toMatchObject({ phase: 'rate', retryAfterSeconds: 2700 })
      await expect(control.acquire(media)).rejects.toMatchObject({ code: 'RATE_LIMITED', action: 'wait', requestSent: false })
      await expect(control.acquire(write)).rejects.toMatchObject({ code: 'RATE_LIMITED' })

      time.add(REQUEST_LIMITS.breakerMs)
      await expect(control.acquire(write)).rejects.toMatchObject({ code: 'RECOVERY_PENDING' })
      const failedProbe = await control.acquire(read)
      await failedProbe.complete({ kind: 'failure' })
      expect((await control.status()).business).toMatchObject({ phase: 'rate', retryAfterSeconds: 2700 })

      time.add(REQUEST_LIMITS.breakerMs)
      const probeAt = time.read()
      const probe = await control.acquire(read)
      await probe.complete(success)
      expect((await control.status()).business).toMatchObject({ phase: 'recovering', intervalMs: 4_000 })

      const nextTime = time.read()
      const next = await control.acquire(auth)
      expect(time.read()).toBe(nextTime + 4_000)
      expect(time.read()).toBe(probeAt + 4_000)
      await next.complete(success)

      time.add(REQUEST_LIMITS.recoveryPhaseAMs)
      expect((await control.status()).business.intervalMs).toBe(2_000)
      time.add(REQUEST_LIMITS.recoveryPhaseBMs)
      expect((await control.status()).business).toMatchObject({ phase: 'normal', intervalMs: 1_000 })
    })
  })

  it('911 阻断业务/上传/媒体所有任务通道，认证通道保留；人工清除后恢复', async () => {
    await withControl(async (control) => {
      const stale = await control.authenticationRevision()
      await (await control.acquire(auth)).complete({ kind: 'verify' })
      expect((await control.status()).business).toMatchObject({ phase: 'verify' })
      expect((await control.status()).oss).toMatchObject({ phase: 'verify' })
      expect((await control.status()).media).toMatchObject({ phase: 'verify' })
      await expect(control.acquire(read)).rejects.toMatchObject({ code: 'VERIFICATION_REQUIRED', action: 'verify' })
      await expect(control.acquire({ lane: 'oss', write: false })).rejects.toMatchObject({ code: 'VERIFICATION_REQUIRED' })

      await (await control.acquire(auth)).complete(success)
      await control.clearAuthentication(stale)
      await expect(control.acquire(read)).rejects.toMatchObject({ code: 'VERIFICATION_REQUIRED' })
      await control.clearAuthentication(await control.authenticationRevision())
      await (await control.acquire(read)).complete(success)
    })
  })

  it('日预算默认 10000、可配 15000、UTC 日切换重置，且跨进程共享', async () => {
    const dir = await mkdtemp(join(tmpdir(), '115master-request-budget-'))
    try {
      const time = manualClock(Date.UTC(2030, 4, 1, 23, 59, 55))
      const control = createTestControl(dir, time.clock, { dailyBudget: 2 })
      for (let index = 0; index < 2; index++)
        await (await control.acquire(index ? auth : read)).complete(success)
      await expect(control.acquire(media)).rejects.toMatchObject({ code: 'DAILY_BUDGET_EXCEEDED', action: 'wait', retryable: false })
      expect((await control.status()).dailyBudget).toMatchObject({ used: 2, limit: 2, remaining: 0 })
      const other = createTestControl(dir, time.clock, { dailyBudget: 2 })
      expect((await other.status()).dailyBudget.used).toBe(2)
      await expect(other.acquire(read)).rejects.toMatchObject({ code: 'DAILY_BUDGET_EXCEEDED' })
      time.add(10_000)
      await (await control.acquire(read)).complete(success)
      expect((await control.status()).dailyBudget.used).toBe(1)
    }
    finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('响应分类识别 770004/429/405/911/99/990001', async () => {
    const businessPolicy = requestPolicy(new URL('https://webapi.115.com/files'), 'GET', {})
    expect(businessPolicy).toMatchObject({ lane: 'business', write: false })
    expect(payloadOutcome({ errno: 770004, error: '操作过于频繁', state: false }, businessPolicy, { kind: 'success' }, new Response('')))
      .toMatchObject({ kind: 'rate' })
    expect(payloadOutcome({ errno: 590075, error: '操作过于频繁', state: false }, businessPolicy, { kind: 'success' }, new Response('')))
      .toMatchObject({ kind: 'rate' })
    expect(payloadOutcome({ errno: 911 }, businessPolicy, { kind: 'success' }, new Response('')))
      .toMatchObject({ kind: 'verify' })
    expect(payloadOutcome({ errno: 990001 }, businessPolicy, { kind: 'success' }, new Response('')))
      .toMatchObject({ kind: 'relogin' })
    expect(payloadOutcome({ errno: 99, state: false }, businessPolicy, { kind: 'success' }, new Response('')))
      .toMatchObject({ kind: 'relogin' })
    const policy = requestPolicy(new URL('https://webapi.115.com/files'), 'GET', {})
    expect(httpOutcome(new Response(null, { status: 429 }), policy)).toMatchObject({ kind: 'rate', statusCode: 429 })
    expect(httpOutcome(new Response(null, { status: 405 }), policy)).toMatchObject({ kind: 'waf', statusCode: 405 })
    expect(httpOutcome(new Response(null, { status: 401 }), policy)).toMatchObject({ kind: 'relogin', statusCode: 401 })
  })
})
