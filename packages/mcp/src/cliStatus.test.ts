import { Core } from '@115master/drive115'
import { expect, it, vi } from 'vitest'
import { cliStatus } from './cliStatus.ts'

const options = { dataDir: '/fixture/private-session', json: false }

it('keeps the successful JSON contract and reports online validation in human output', async () => {
  const session = { status: vi.fn(async () => ({ authenticated: true, userId: '123456' })) }
  const text = await cliStatus(session, options)
  expect(text.exitCode).toBe(0)
  expect(text.output).toContain('115 已确认当前会话有效')
  expect(text.output).toContain('123456')
  const json = await cliStatus(session, { ...options, json: true })
  expect(JSON.parse(json.output)).toEqual({ authenticated: true, userId: '123456' })
})

it('offers both login methods when no authenticated session is available', async () => {
  const session = { status: async () => ({ authenticated: false }) }
  const text = await cliStatus(session, options)
  expect(text.output).toContain('login --method page')
  expect(text.output).toContain('login --method bridge')
  expect(text.output).not.toContain('在线验证')
})

it.each([false, true])('does not mistake a network failure for logout or expose exception data (json=%s)', async (json) => {
  const session = { status: async () => {
    throw new Core.Drive115Error('fixture-secret-cookie', Core.Drive115ErrorCode.NetworkError, { retryable: true })
  } }
  const result = await cliStatus(session, { ...options, json })
  expect(result.exitCode).toBe(1)
  expect(result.output).toContain('无法确认')
  expect(result.output).not.toContain('fixture-secret-cookie')
  expect(result.output).not.toContain('已失效')
  if (json) {
    const value = JSON.parse(result.output)
    expect(value.authenticated).toBeUndefined()
    expect(value.error).toMatchObject({ action: 'retry', retryable: true })
  }
})

it.each([
  [Core.Drive115ErrorCode.SessionExpired, '已失效', 'login --method'],
  [Core.Drive115ErrorCode.CaptchaRequired, '需要安全验证', 'auth_verify'],
])('provides the recovery action for error %s', async (code, state, action) => {
  const session = { status: async () => {
    throw new Core.Drive115Error('fixture-error', code)
  } }
  const result = await cliStatus(session, options)
  expect(result.exitCode).toBe(1)
  expect(result.output).toContain(state)
  expect(result.output).toContain(action)
})

it('shows deferred verification during cooldown without reporting logout', async () => {
  const lane = { phase: 'normal', active: 0, maxConcurrent: 1 as const, intervalMs: 1000, writeIntervalMs: 1000 }
  const requestControl = {
    business: { ...lane, phase: 'rate', retryAfterSeconds: 2700, resumeAt: '2030-01-01T00:01:00.000Z' },
    auth: { ...lane },
    oss: { ...lane },
    media: { ...lane },
    globalActive: 0,
    authentication: null,
    ratePerSecond: 1,
    minIntervalMs: 1000,
    dailyBudget: { used: 0, limit: 10000, remaining: 10000, day: '2030-01-01', resetsAt: '2030-01-02T00:00:00.000Z' },
  }
  const session = { status: async () => ({ authenticated: null, verification: 'deferred' as const, requestControl }) }
  const text = await cliStatus(session, options)
  expect(text.output).toContain('暂缓')
  expect(text.output).not.toContain('登录已失效')
  expect(text.output).toContain('1000')
  expect(JSON.parse((await cliStatus(session, { ...options, json: true })).output)).toMatchObject({ authenticated: null, verification: 'deferred', requestControl })
})
