import type { RequestClock } from './requestControl.ts'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createTestControl } from '../testing/clock.ts'
import { httpOutcome, payloadOutcome, requestPolicy } from './requestPolicy.ts'

const read = { lane: 'business', write: false } as const
const write = { lane: 'business', write: true } as const
const auth = { lane: 'auth', write: false } as const
const media = { lane: 'media', write: false } as const
const oss = { lane: 'oss', write: true } as const
const success = { kind: 'success' } as const
const failure = { kind: 'failure' } as const

function manualClock(initial = 1_000_000, advance = (ms: number) => ms) {
  let now = initial
  const clock: RequestClock = {
    now: () => now,
    sleep: async (ms, signal) => {
      signal?.throwIfAborted()
      now += advance(ms)
    },
  }
  return {
    clock,
    add: (ms: number) => {
      now += ms
    },
    read: () => now,
  }
}

async function withControl(
  run: (control: ReturnType<typeof createTestControl>, time: ReturnType<typeof manualClock>) => Promise<void>,
  advance?: (ms: number) => number,
) {
  const dir = await mkdtemp(join(tmpdir(), '115master-request-limits-'))
  try {
    const time = manualClock(1_000_000, advance)
    await run(createTestControl(dir, time.clock), time)
  }
  finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function numberFrom(source: string, pattern: RegExp, label: string): number {
  const match = pattern.exec(source)
  if (!match)
    throw new Error(`missing ${label}`)
  return Number(match[1].replaceAll('_', ''))
}

function tlaInteger(source: string, name: string): number {
  const match = new RegExp(`^${name} == (\\d+) \\\\div 500`, 'm').exec(source)
  if (!match)
    throw new Error(`missing TLA constant ${name}`)
  return Number(match[1])
}

function tlaWindow(source: string, name: string): number[] {
  const match = new RegExp(`^${name} == <<([^>]+)>>`, 'm').exec(source)
  if (!match)
    throw new Error(`missing TLA window ${name}`)
  return [...match[1].matchAll(/(\d+) \* 2/g)].map(item => Number(item[1]) * 2)
}

function tlaPlainInt(source: string, name: string): number {
  const match = new RegExp(`^${name} == (\\d+)$`, 'm').exec(source)
  if (!match)
    throw new Error(`missing TLA constant ${name}`)
  return Number(match[1])
}

function tlaLaneCap(source: string, lane: string, fallback: number): number {
  const match = new RegExp(`l = "${lane}" -> (\\d+)`).exec(source)
  return match ? Number(match[1]) : fallback
}

describe('request limits conformance', () => {
  it('源码常量与 TLA+ 模型常量同步（tick = 500ms）', async () => {
    const code = await readFile(new URL('./requestControl.ts', import.meta.url), 'utf8')
    const tla = await readFile(new URL('../../../../.agents/skills/verify-115-request-limits/tla/RequestLimits.tla', import.meta.url), 'utf8')

    const businessIntervalMs = numberFrom(code, /business: \{ maxConcurrent: \d+, intervalMs: (\d+) \}/, 'business interval')
    const authIntervalMs = numberFrom(code, /auth: \{ maxConcurrent: \d+, intervalMs: (\d+) \}/, 'auth interval')
    const writeIntervalMs = numberFrom(code, /const writeIntervalMs = ([\d_]+)/, 'write interval')
    const recoveryMs = numberFrom(code, /const recoveryMs = ([\d_]+)/, 'recovery')
    const cleanMs = numberFrom(code, /const cleanMs = ([\d_]+)/, 'clean')

    expect(tlaInteger(tla, 'businessInterval')).toBe(businessIntervalMs)
    expect(tlaInteger(tla, 'authInterval')).toBe(authIntervalMs)
    expect(tlaInteger(tla, 'writeInterval')).toBe(writeIntervalMs)
    expect(tlaInteger(tla, 'recovery')).toBe(recoveryMs)
    expect(tlaInteger(tla, 'clean')).toBe(cleanMs)
    expect(tlaInteger(tla, 'businessInterval') % 500).toBe(0)
    expect(tlaInteger(tla, 'authInterval') % 500).toBe(0)
    expect(tlaInteger(tla, 'writeInterval') % 500).toBe(0)
    expect(tlaInteger(tla, 'recovery') % 500).toBe(0)
    expect(tlaInteger(tla, 'clean') % 500).toBe(0)

    const windows = /const windows = \{ rate: \[([^\]]+)\], waf: \[([^\]]+)\] \}/.exec(code)
    expect(windows).not.toBeNull()
    const rateSeconds = windows![1].split(',').map(value => Number(value.trim()))
    const wafSeconds = windows![2].split(',').map(value => Number(value.trim()))
    expect(tlaWindow(tla, 'rateWindows')).toEqual(rateSeconds.map(seconds => seconds * 2))
    expect(tlaWindow(tla, 'wafWindows')).toEqual(wafSeconds.map(seconds => seconds * 2))
    expect(tlaPlainInt(tla, 'rateMaxStrike')).toBe(rateSeconds.length)
    expect(tlaPlainInt(tla, 'wafMaxStrike')).toBe(wafSeconds.length)

    for (const [lane, fallback] of [['business', 0], ['auth', 0], ['oss', 2], ['media', 4]] as const) {
      const maxConcurrent = numberFrom(code, new RegExp(`${lane}: \\{ maxConcurrent: (\\d+), intervalMs: \\d+ \\}`), `${lane} maxConcurrent`)
      expect(tlaLaneCap(tla, lane, fallback)).toBe(maxConcurrent)
    }

    expect(tla).toMatch(/^RefQuiet == 45 \* 60 \* 2/m)
    expect(tla).toMatch(/^RefWafStop == 60 \* 2/m)
    expect(tla).toMatch(/^RefPhaseA == 30 \* 60 \* 2/m)
    expect(tla).toMatch(/^RefPhaseB == 60 \* 60 \* 2/m)
    expect(tla).toMatch(/^DailyBudgetLimit == 10000/m)
  })

  it('业务读写与认证请求保持代码规定的并发和起点间隔（ContractLaneCap/Spacing/WriteSpacing）', async () => {
    await withControl(async (control, time) => {
      const start = time.read()
      await (await control.acquire(read)).complete(success)
      expect(time.read()).toBe(start)

      await (await control.acquire(read)).complete(success)
      expect(time.read()).toBe(start + 1_500)

      await (await control.acquire(write)).complete(success)
      expect(time.read()).toBe(start + 3_000)

      await (await control.acquire(write)).complete(success)
      expect(time.read()).toBe(start + 6_000)

      await (await control.acquire(auth)).complete(success)
      expect(time.read()).toBe(start + 6_000)
      await (await control.acquire(auth)).complete(success)
      expect(time.read()).toBe(start + 8_000)
    })
  })

  it('同一通道并发不超过 maxConcurrent，额外请求排队到超时（ContractLaneCap/CapacityGate）', async () => {
    await withControl(async (control) => {
      const heldBusiness = await control.acquire(read)
      await expect(control.acquire(read)).rejects.toMatchObject({ code: 'REQUEST_QUEUE_TIMEOUT', requestSent: false })
      await heldBusiness.complete(success)
    }, () => 30_000)

    await withControl(async (control) => {
      const heldMedia = []
      for (let index = 0; index < 4; index++)
        heldMedia.push(await control.acquire(media))
      await expect(control.acquire(media)).rejects.toMatchObject({ code: 'REQUEST_QUEUE_TIMEOUT' })
      for (const permit of heldMedia)
        await permit.complete(success)
    }, () => 30_000)

    await withControl(async (control) => {
      const heldOss = []
      for (let index = 0; index < 2; index++)
        heldOss.push(await control.acquire(oss))
      await expect(control.acquire(oss)).rejects.toMatchObject({ code: 'REQUEST_QUEUE_TIMEOUT' })
      for (const permit of heldOss)
        await permit.complete(success)
    }, () => 30_000)
  })

  it('限流后阻断、只允许单个探针、失败延长冷却并按恢复期降速（ContractCooldownGate/Probe/Floor/Spacing）', async () => {
    await withControl(async (control, time) => {
      const first = await control.acquire(read)
      await first.complete({ kind: 'rate' })
      expect((await control.status()).business).toMatchObject({ phase: 'rate', rateStrikes: 1, retryAfterSeconds: 60 })
      await expect(control.acquire(read)).rejects.toMatchObject({ code: 'RATE_LIMITED', requestSent: false, statusCode: undefined })

      time.add(60_000)
      await expect(control.acquire(write)).rejects.toMatchObject({ code: 'RECOVERY_PENDING', requestSent: false })
      const probe = await control.acquire(read)
      await expect(control.acquire(read)).rejects.toMatchObject({ code: 'RECOVERY_PENDING' })
      await probe.complete(failure)
      expect((await control.status()).business).toMatchObject({ phase: 'rate', retryAfterSeconds: 60 })

      time.add(60_000)
      const recoveredAt = time.read()
      const probeRetry = await control.acquire(read)
      await probeRetry.complete(success)
      expect((await control.status()).business).toMatchObject({
        phase: 'recovering',
        intervalMs: 3_000,
        writeIntervalMs: 6_000,
        rateStrikes: 1,
      })

      time.add(1_500)
      await (await control.acquire(read)).complete(success)
      expect(time.read()).toBe(recoveredAt + 3_000)

      time.add(1_800_000)
      expect((await control.status()).business).toMatchObject({ phase: 'normal', intervalMs: 1_500, rateStrikes: 0 })
    })
  })

  it('验证/重登录只阻断业务通道，清除认证门控后恢复（ContractAuthGate/BusinessAdmitAuth）', async () => {
    await withControl(async (control) => {
      const stale = await control.authenticationRevision()
      await (await control.acquire(auth)).complete({ kind: 'verify' })
      expect((await control.status()).business).toMatchObject({ phase: 'verify' })
      await expect(control.acquire(read)).rejects.toMatchObject({ code: 'VERIFICATION_REQUIRED', action: 'verify', requestSent: false })

      await control.clearAuthentication(stale)
      await expect(control.acquire(read)).rejects.toMatchObject({ code: 'VERIFICATION_REQUIRED' })
      const current = await control.authenticationRevision()
      await control.clearAuthentication(current)
      await (await control.acquire(read)).complete(success)
    })
  })

  it('响应分类把 429/405/911 映射为限流或验证，但 770004 仅按失败处理', async () => {
    const businessPolicy = requestPolicy(new URL('https://webapi.115.com/files'), 'GET', {})
    expect(businessPolicy).toMatchObject({ lane: 'business', write: false })

    const shared = { errno: 770004, error: '操作过于频繁', state: false }
    expect(payloadOutcome(shared, businessPolicy, { kind: 'success' }, new Response(''))).toMatchObject({ kind: 'failure' })
    expect(payloadOutcome({ errno: 590075, error: '操作过于频繁', state: false }, businessPolicy, { kind: 'success' }, new Response('')))
      .toMatchObject({ kind: 'rate' })
    expect(payloadOutcome({ errno: 911 }, businessPolicy, { kind: 'success' }, new Response('')))
      .toMatchObject({ kind: 'verify' })
    expect(payloadOutcome({ errno: 990001 }, businessPolicy, { kind: 'success' }, new Response('')))
      .toMatchObject({ kind: 'relogin' })

    const policy = requestPolicy(new URL('https://webapi.115.com/files'), 'GET', {})
    expect(httpOutcome(new Response(null, { status: 429 }), policy)).toMatchObject({ kind: 'rate', statusCode: 429 })
    expect(httpOutcome(new Response(null, { status: 405 }), policy)).toMatchObject({ kind: 'waf', statusCode: 405 })
  })
})
