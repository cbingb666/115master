import type { Session } from './session.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LocalServer } from './localServer.ts'
import { createTestSession } from './testing/clock.ts'

const localFetch = globalThis.fetch
let directory: string
let session: Session
let server: LocalServer
let base: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), '115-protected-test-'))
  session = createTestSession(directory)
  server = new LocalServer(session)
  base = await server.start()
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await server.close()
  await rm(directory, { recursive: true, force: true })
})

function post(path: string, token: string, body: unknown = {}, origin = base) {
  return localFetch(`${base}/operation/${path}`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Origin': origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function prepare() {
  const pending = await server.authorize({ kind: 'trash_delete', ids: ['123'] })
  const token = new URLSearchParams(new URL(pending.url).hash.slice(1)).get('operation')!
  return { pending, token }
}

it('requires same-origin confirmation, executes exactly once, and exposes only safe status', async () => {
  const upstream = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    expect(String(init?.body)).toContain('password=123456')
    expect(String(init?.body)).toContain('rid%5B0%5D=123')
    return Response.json({ state: true, password: '123456', raw: 'fixture-private' })
  })
  vi.stubGlobal('fetch', upstream)
  const { pending, token } = await prepare()
  expect(upstream).not.toHaveBeenCalled()
  expect(server.operations.status(pending.operationId)).toEqual({ status: 'pending' })
  expect((await post('session', token, {}, 'https://example.invalid')).status).toBe(403)
  expect((await post('submit', 'invalid', { password: '123456' })).status).toBe(400)
  expect((await post('submit', token, { password: 'bad' })).status).toBe(400)
  expect(upstream).not.toHaveBeenCalled()
  expect(await (await post('session', token)).json()).toEqual({ operation: { kind: 'trash_delete', ids: ['123'] }, status: 'pending' })
  const result = await (await post('submit', token, { password: '123456' })).json()
  expect(result).toMatchObject({ status: 'complete', response: { structuredContent: { result: { state: true } } } })
  expect((await post('submit', token, { password: '123456' })).status).toBe(400)
  expect(upstream).toHaveBeenCalledTimes(1)
  expect(server.operations.status(pending.operationId)).toEqual(result)
  expect(JSON.stringify(result)).not.toContain('123456')
  expect(JSON.stringify(result)).not.toContain('fixture-private')
})

it.each(['cancel', 'expire', 'logout', 'clear'] as const)('does not execute a request after %s', async (reason) => {
  const upstream = vi.fn<typeof globalThis.fetch>(async () => Response.json({ state: true }))
  vi.stubGlobal('fetch', upstream)
  const { pending, token } = await prepare()
  if (reason === 'cancel')
    expect((await post('cancel', token)).status).toBe(200)
  if (reason === 'expire') {
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + 301_000)
  }
  if (reason === 'logout')
    await createTestSession(directory).logout()
  if (reason === 'clear')
    server.clear()
  const response = await post('submit', token, { password: '123456' })
  if (reason === 'logout')
    expect(await response.json()).toMatchObject({ response: { isError: true } })
  else
    expect(response.status).toBe(400)
  expect(upstream).not.toHaveBeenCalled()
  expect(JSON.stringify(server.operations.status(pending.operationId))).not.toContain('123456')
})

it('consumes failed destructive requests without leaking exception details or replaying', async () => {
  const upstream = vi.fn<typeof globalThis.fetch>(async () => {
    throw new Error('fixture-private-password=123456')
  })
  vi.stubGlobal('fetch', upstream)
  const { token } = await prepare()
  const result = await (await post('submit', token, { password: '123456' })).json()
  expect(result.response.isError).toBe(true)
  expect(JSON.stringify(result)).not.toContain('123456')
  expect((await post('submit', token, { password: '123456' })).status).toBe(400)
  expect(upstream).toHaveBeenCalledTimes(1)
})
