import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CookieJar } from 'tough-cookie'
import { afterEach, expect, it, vi } from 'vitest'
import { createTestSession, createVirtualClock } from './testing/clock.ts'

afterEach(() => vi.unstubAllGlobals())

it('reloads and verifies a session saved by another instance, including a host-only cookie', async () => {
  const directory = await mkdtemp(join(tmpdir(), '115-session-status-'))
  try {
    const clock = createVirtualClock()
    const session = createTestSession(directory, 'plain', clock)
    const writer = createTestSession(directory, 'plain', clock)
    const jar = new CookieJar()
    await jar.setCookie('UID=fake-local-user; Secure; HttpOnly; Path=/', 'https://my.115.com')
    await writer.store.save(jar)

    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const request = new Request(input, init)
      expect(request.url).toBe('https://my.115.com/?ct=ajax&ac=get_user_aq')
      expect(request.headers.get('cookie')).toBe('UID=fake-local-user')
      return Response.json({ state: true, data: { uid: 123456 } })
    })
    vi.stubGlobal('fetch', fetch)

    expect(await session.status()).toMatchObject({ authenticated: true, userId: '123456', requestControl: { business: { active: 0, intervalMs: 1500 } } })
    await writer.logout()
    expect(await session.status()).toMatchObject({ authenticated: false })
    expect(fetch).toHaveBeenCalledOnce()
  }
  finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('defers online status during shared cooldown and keeps it across logout and reload', async () => {
  const directory = await mkdtemp(join(tmpdir(), '115-session-cooldown-'))
  try {
    const clock = createVirtualClock()
    const session = createTestSession(directory, 'plain', clock)
    const jar = new CookieJar()
    await jar.setCookie('UID=fixture-user; Secure; Path=/', 'https://my.115.com')
    await session.store.save(jar)
    const permit = await session.control.acquire({ lane: 'business', write: false })
    await permit.complete({ kind: 'rate', statusCode: 429 })
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const other = createTestSession(directory, 'plain', clock)
    await expect(other.status()).resolves.toMatchObject({ authenticated: null, verification: 'deferred', requestControl: { business: { phase: 'rate' } } })
    await other.logout()
    await session.reload()
    await expect(session.control.status()).resolves.toMatchObject({ business: { phase: 'rate' } })
    expect(fetch).not.toHaveBeenCalled()
  }
  finally {
    await rm(directory, { recursive: true, force: true })
  }
})
