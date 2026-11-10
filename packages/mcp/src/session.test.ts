import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CookieJar } from 'tough-cookie'
import { afterEach, expect, it, vi } from 'vitest'
import { Session } from './session.ts'

afterEach(() => vi.unstubAllGlobals())

it('reloads and verifies a session saved by another instance, including a host-only cookie', async () => {
  const directory = await mkdtemp(join(tmpdir(), '115-session-status-'))
  try {
    const session = new Session(directory)
    const writer = new Session(directory)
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

    expect(await session.status()).toEqual({ authenticated: true, userId: '123456' })
    await writer.logout()
    expect(await session.status()).toEqual({ authenticated: false })
    expect(fetch).toHaveBeenCalledOnce()
  }
  finally {
    await rm(directory, { recursive: true, force: true })
  }
})
