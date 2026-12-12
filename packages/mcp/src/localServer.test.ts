import type { Session } from './session.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CookieJar } from 'tough-cookie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalServer } from './localServer.ts'
import { createTestSession } from './testing/clock.ts'

const localFetch = globalThis.fetch
const profile = { state: true, data: { uid: 123456 } }

function mockUpstream(reply: (request: Request) => Response | Promise<Response>) {
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => reply(new Request(input, init)))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

function post(base: string, path: string, value: unknown, headers: Record<string, string> = {}) {
  return localFetch(new URL(path, base), {
    method: 'POST',
    body: JSON.stringify(value),
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

function qrLoginResponse() {
  return Response.json({
    state: true,
    data: { user_id: '123456', cookie: { KID: 'fake-response-cookie' }, unpublished: 'fake-raw-data' },
  }, {
    headers: [
      ['Set-Cookie', 'UID=fake-qr-user; Domain=115.com; Secure; HttpOnly; Path=/'],
      ['Set-Cookie', 'CID=fake-qr-client; Domain=115.com; Secure; HttpOnly; Path=/'],
    ],
  })
}

describe('local companion', () => {
  let directory: string
  let session: Session
  let server: LocalServer
  let base: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), '115-companion-test-'))
    session = createTestSession(directory)
    server = new LocalServer(session)
    base = await server.start()
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    await server.close()
    await rm(directory, { recursive: true, force: true })
  })

  async function startPage(verification = false) {
    const { url } = await server.login('page', verification)
    const token = new URL(url).hash.slice(1)
    const authorization = `Bearer ${token}`
    const response = await post(base, '/session', {}, { authorization, origin: base })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ready: true, verification })
    const [cookie, ...attributes] = (response.headers.get('set-cookie') ?? '').split('; ')
    expect(Boolean(cookie)).toBe(true)
    expect(attributes).toEqual(expect.arrayContaining(['HttpOnly', 'SameSite=Strict']))
    return { authorization, cookie }
  }

  it.each(['text/html', 'image/svg+xml'])('rejects active content from the image proxy (%s)', async (type) => {
    mockUpstream(() => new Response('unexpected-markup', { headers: { 'Content-Type': type } }))
    const { cookie } = await startPage()
    const image = await localFetch(new URL('/image?kind=all', base), { headers: { cookie } })
    expect(image.status).toBe(502)
    expect(await image.text()).not.toContain('unexpected-markup')
  })

  it('requires the bound Host, same page origin, and bearer token to start page authentication', async () => {
    const upstream = mockUpstream(() => new Response())
    const { authorization, cookie } = await startPage()

    const headers = { authorization, origin: base }
    const invalidHostStatus = await new Promise<number | undefined>((resolve, reject) => {
      const request = httpRequest(new URL('/session', base), { method: 'POST', headers: { ...headers, host: 'example.invalid' } }, (response) => {
        response.resume()
        resolve(response.statusCode)
      })
      request.on('error', reject)
      request.end()
    })
    expect(invalidHostStatus).toBe(403)
    expect((await post(base, '/session', {}, { ...headers, origin: 'https://example.invalid' })).status).toBe(403)
    expect((await post(base, '/session', {}, { ...headers, authorization: 'Bearer invalid' })).status).toBe(403)
    expect((await post(base, '/auth/loginQrcode', 'fake-qr-id', { cookie, origin: 'https://example.invalid' })).status).toBe(403)
    expect(upstream).not.toHaveBeenCalled()
  })

  it('verifies bridge cookies before saving and accepts a successful pairing once', async () => {
    const upstream = mockUpstream((request) => {
      expect(new URL(request.url).hostname).toBe('my.115.com')
      const isAuthenticated = request.headers.get('cookie') === 'UID=fake-bridge-user'
      return Response.json(isAuthenticated ? profile : { state: false })
    })

    const pair = async () => {
      const { url } = await server.login('bridge')
      const token = new URLSearchParams(new URL(url).hash.split('?')[1]).get('token')
      return (value: string, domain = '.115.com') => post(base, '/bridge', {
        cookies: [{ name: 'UID', value, domain }],
      }, { authorization: `Bearer ${token}` })
    }

    const bridge = await pair()
    const accepted = await bridge('fake-bridge-user')
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toEqual({ authenticated: true, userId: '123456' })
    expect((await bridge('fake-bridge-user')).status).toBe(403)

    const secondPair = await pair()
    expect((await secondPair('fake-other-user', 'example.invalid')).status).toBe(400)
    expect((await secondPair('fake-other-user')).status).toBe(400)
    expect(upstream).toHaveBeenCalledTimes(2)
    expect(await (await session.store.load()).getCookieString('https://my.115.com')).toBe('UID=fake-bridge-user')
  })

  it('captures the QR login response cookies without exposing them to the browser', async () => {
    const upstream = mockUpstream((request) => {
      const url = new URL(request.url)
      if (url.hostname === 'passportapi.115.com') {
        expect(url.pathname).toBe('/app/1.0/web/1.0/login/qrcode')
        expect(request.headers.get('cookie')).toBeNull()
        return qrLoginResponse()
      }

      expect(url.hostname).toBe('my.115.com')
      expect(request.headers.get('cookie')).toBe('UID=fake-qr-user; CID=fake-qr-client; KID=fake-response-cookie')
      return Response.json(profile)
    })
    const { cookie } = await startPage()
    const response = await post(base, '/auth/loginQrcode', 'fake-qr-id', { cookie, origin: base })

    expect(response.status).toBe(200)
    expect(response.headers.has('set-cookie')).toBe(false)
    expect(await response.json()).toEqual({ kind: 'success', code: 0, message: '', userId: '123456' })
    expect(upstream).toHaveBeenCalledTimes(2)
    expect(server.hasCompletedLogin()).toBe(true)
    expect(await (await session.store.load()).getCookieString('https://my.115.com')).toBe('UID=fake-qr-user; CID=fake-qr-client; KID=fake-response-cookie')
  })

  it.each([
    { title: 'commits verification cookies without signing in again', loggedOut: false },
    { title: 'rejects verification if another instance cleared the saved session', loggedOut: true },
  ])('$title', async ({ loggedOut }) => {
    const stored = new CookieJar()
    await stored.setCookie('UID=fake-saved-user; Domain=115.com; Secure; HttpOnly; Path=/', 'https://115.com')
    await session.store.save(stored)
    const upstream = mockUpstream(async (request) => {
      const url = new URL(request.url)
      const cookie = request.headers.get('cookie')
      if (url.hostname === 'captchaapi.115.com') {
        if (url.searchParams.get('t') === 'sign') {
          expect(cookie).toBe('UID=fake-saved-user')
          return Response.json({ state: true, sign: 'fake-captcha-sign' }, {
            headers: { 'Set-Cookie': 'challenge=fake; Domain=115.com; Secure; Path=/' },
          })
        }
        expect(url.searchParams.get('t')).toBe('all')
        expect(cookie).toBe('UID=fake-saved-user; challenge=fake')
        return new Response('fake-image-data', { headers: { 'Content-Type': 'image/png' } })
      }
      if (url.hostname === 'webapi.115.com') {
        expect(url.pathname).toBe('/user/captcha')
        expect(cookie).toBe('UID=fake-saved-user; challenge=fake')
        expect(await request.text()).toContain('sign=fake-captcha-sign')
        return Response.json({ state: true, raw: 'fake-upstream-data', cookies: { UID: 'fake-response-data' } }, {
          headers: { 'Set-Cookie': 'UID=fake-refreshed-user; Domain=115.com; Secure; HttpOnly; Path=/' },
        })
      }

      expect(url.hostname).toBe('my.115.com')
      expect(cookie).toBe('UID=fake-refreshed-user; challenge=fake')
      return Response.json(profile)
    })

    const { cookie } = await startPage(true)
    const headers = { cookie, origin: base }
    const sign = await post(base, '/auth/getCaptchaSign', {}, headers)
    expect(sign.status).toBe(200)
    expect(await sign.json()).toBe('fake-captcha-sign')
    const image = await localFetch(new URL('/image?kind=all', base), { headers })
    expect(image.status).toBe(200)
    expect(await image.text()).toBe('fake-image-data')
    expect(await (await session.store.load()).getCookieString('https://my.115.com')).toBe('UID=fake-saved-user')

    if (loggedOut)
      await createTestSession(directory).logout()
    const verification = await post(base, '/auth/verifyCaptcha', { code: '1234', sign: 'fake-captcha-sign' }, headers)
    expect(verification.status).toBe(loggedOut ? 400 : 200)
    if (!loggedOut) {
      expect(verification.headers.has('set-cookie')).toBe(false)
      expect(await verification.json()).toEqual({ state: true, code: 0, message: '' })
    }
    const jar = await session.store.load()
    expect(await jar.getCookieString('https://my.115.com')).toBe(loggedOut ? '' : 'UID=fake-refreshed-user; challenge=fake')
    expect(upstream).toHaveBeenCalledTimes(4)
    expect(server.hasCompletedLogin()).toBe(!loggedOut)
  })

  it.each(['same', 'other'] as const)('rejects a login whose verification finishes after logout in the %s process', async (process) => {
    let finishVerification!: (response: Response) => void
    const verification = new Promise<Response>((resolve) => {
      finishVerification = resolve
    })
    const upstream = mockUpstream(request => new URL(request.url).hostname === 'passportapi.115.com' ? qrLoginResponse() : verification)
    const { cookie } = await startPage()
    const pendingLogin = post(base, '/auth/loginQrcode', 'fake-qr-id', { cookie, origin: base })
    await vi.waitFor(() => expect(upstream).toHaveBeenCalledTimes(2), { timeout: 4_000 })

    if (process === 'same') {
      server.clear()
      await session.logout()
    }
    else {
      await createTestSession(directory).logout()
    }
    finishVerification(Response.json(profile))

    expect((await pendingLogin).status).toBe(400)
    expect(server.hasCompletedLogin()).toBe(false)
    expect(await (await session.store.load()).getCookieString('https://my.115.com')).toBe('')
  })

  it('does not persist a QR result after the browser cancels finalization', async () => {
    let finishVerification!: (response: Response) => void
    const verification = new Promise<Response>((resolve) => {
      finishVerification = resolve
    })
    const upstream = mockUpstream(request => new URL(request.url).hostname === 'passportapi.115.com' ? qrLoginResponse() : verification)
    const { cookie } = await startPage()
    const controller = new AbortController()
    const pendingLogin = localFetch(new URL('/auth/loginQrcode', base), {
      method: 'POST',
      headers: { cookie, 'origin': base, 'Content-Type': 'application/json' },
      body: JSON.stringify('fake-qr-id'),
      signal: controller.signal,
    })
    const rejected = expect(pendingLogin).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(upstream).toHaveBeenCalledTimes(2), { timeout: 4_000 })
    controller.abort()
    await rejected
    await vi.waitFor(() => expect(upstream.mock.calls[1]?.[1]?.signal?.aborted).toBe(true))
    finishVerification(Response.json(profile))
    await vi.waitFor(async () => expect((await session.control.status()).auth.active).toBe(0))
    expect(server.hasCompletedLogin()).toBe(false)
    expect(await (await session.store.load()).getCookieString('https://my.115.com')).toBe('')
  })

  it.each(['page', 'bridge'] as const)('rejects a %s attempt created before another process logs out', async (method) => {
    const upstream = mockUpstream(request => new URL(request.url).hostname === 'passportapi.115.com' ? qrLoginResponse() : Response.json(profile))
    if (method === 'page') {
      const { cookie } = await startPage()
      await createTestSession(directory).logout()
      expect((await post(base, '/auth/loginQrcode', 'fake-qr-id', { cookie, origin: base })).status).toBe(400)
    }
    else {
      const { url } = await server.login('bridge')
      const token = new URLSearchParams(new URL(url).hash.split('?')[1]).get('token')
      await createTestSession(directory).logout()
      expect((await post(base, '/bridge', { cookies: [
        { name: 'UID', value: 'fake-user', domain: '.115.com', path: '/' },
        { name: 'CID', value: 'fake-client', domain: '.115.com', path: '/' },
        { name: 'SEID', value: 'fake-session', domain: '.115.com', path: '/' },
      ] }, { authorization: `Bearer ${token}` })).status).toBe(400)
    }
    expect(upstream).toHaveBeenCalled()
    expect(server.hasCompletedLogin()).toBe(false)
    expect(await (await session.store.load()).getCookieString('https://my.115.com')).toBe('')
  })

  it('keeps the download cookie in the CDN scope and does not forward session cookies', async () => {
    await session.jar.setCookie('UID=fake-logged-in-user; Domain=115.com; Secure; Path=/', 'https://115.com')
    const expire = String(Math.floor(Date.now() / 1000) + 60)
    const result = await server.download({
      url: {
        url: 'https://dl.115cdn.net/file',
        auth_cookie: { name: 'download', value: 'fake-download-authorization', path: '/', expire },
      },
    }) as { url: { url: string }, expiresAt: string }
    expect(Date.parse(result.expiresAt)).toBe(Number(expire) * 1000)
    expect(JSON.stringify(result)).not.toContain('fake-download-authorization')
    expect(new URL(result.url.url).origin).toBe(base)

    const upstream = mockUpstream((request) => {
      const url = new URL(request.url)
      expect(request.headers.get('range')).toBe('bytes=0-3')
      if (url.hostname === 'dl.115cdn.net') {
        expect(request.headers.get('cookie')).toBe('download=fake-download-authorization')
        return new Response(null, { status: 302, headers: { Location: 'https://cdnfhnfile.115cdn.net/file' } })
      }
      if (url.hostname === 'cdnfhnfile.115cdn.net') {
        expect(request.headers.get('cookie')).toBe('download=fake-download-authorization')
        return new Response(null, { status: 302, headers: { Location: 'https://webapi.115.com/file' } })
      }
      expect(url.hostname).toBe('webapi.115.com')
      expect(request.headers.get('cookie')).toBeNull()
      return new Response('part', {
        status: 206,
        headers: { 'Content-Range': 'bytes 0-3/8', 'Set-Cookie': 'server=fake; Secure' },
      })
    })

    const response = await localFetch(result.url.url, { headers: { Range: 'bytes=0-3', Cookie: 'client=fake' } })
    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe('bytes 0-3/8')
    expect(response.headers.has('set-cookie')).toBe(false)
    expect(await response.text()).toBe('part')
    expect(upstream).toHaveBeenCalledTimes(3)
  })

  it('keeps Web download cookies and its User-Agent behind the local proxy', async () => {
    await session.jar.setCookie('UID=fake-account; Domain=115.com; Secure; Path=/', 'https://115.com')
    await session.jar.setCookie('old=fake-previous-download; Domain=115.com; Secure; Path=/', 'https://115.com')
    const source = 'https://cdnfhnfile.115.com/file?f=3'
    const upstream = mockUpstream((request) => {
      expect(request.headers.get('user-agent')).toBe('node')
      if (new URL(request.url).hostname === 'webapi.115.com') {
        return Response.json({ state: true, file_url: source }, { headers: [
          ['Set-Cookie', 'download=fake-fresh-download; Domain=115.com; Secure; Path=/'],
          ['Set-Cookie', 'UID=fake-refreshed-account; Domain=115.com; Secure; Path=/'],
        ] })
      }
      expect(request.headers.get('cookie')).toBe('download=fake-fresh-download')
      return new Response('file')
    })
    const result = await server.download(await session.drive.video.webApiFilesDownload('fake-pickcode'))
    expect(await session.jar.getCookieString(source)).not.toContain('fake-fresh-download')
    expect(result.accessScope).toBe('mcp-host')
    expect(JSON.stringify(result)).not.toContain('fake-fresh-download')
    const response = await localFetch(result.url.url, { headers: { 'User-Agent': 'Python-urllib/3.11', 'Cookie': 'injected=fake' } })
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('file')
    expect(upstream).toHaveBeenCalledTimes(2)
  })

  it('serves HEAD using a bounded GET and cancels the upstream body', async () => {
    const cancel = vi.fn()
    const upstream = mockUpstream((request) => {
      expect(request.method).toBe('GET')
      expect(request.headers.get('range')).toBe('bytes=0-0')
      expect(request.headers.get('user-agent')).toBe('node')
      return new Response(new ReadableStream({ cancel }), { status: 206, headers: { 'Content-Range': 'bytes 0-0/4096', 'Content-Length': '1' } })
    })
    const result = await server.download({ url: { url: 'https://dl.115cdn.net/file' } })
    const response = await localFetch(result.url.url, { method: 'HEAD' })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-length')).toBe('4096')
    expect(await response.text()).toBe('')
    expect(upstream).toHaveBeenCalledOnce()
    expect(cancel).toHaveBeenCalledOnce()
    expect((await session.control.status()).media.active).toBe(0)
  })

  it('invalidates a local download link after the saved account changes', async () => {
    const upstream = mockUpstream(() => new Response('private fixture'))
    const result = await server.download({ url: { url: 'https://dl.115cdn.net/file' } })
    await session.store.save(new CookieJar())
    expect((await localFetch(result.url.url)).status).toBe(502)
    expect(upstream).not.toHaveBeenCalled()
  })
})
