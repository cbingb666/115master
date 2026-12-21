import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CookieJar } from 'tough-cookie'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTestControl } from '../testing/clock.ts'
import { NodeRequest, runWithSignal } from './nodeRequest.ts'
import { RequestControlError } from './requestControl.ts'
import { requestPolicy, retryAfter } from './requestPolicy.ts'

afterEach(() => vi.unstubAllGlobals())

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('node request', () => {
  it('isolates redirect credentials and forwards the requested byte range', async () => {
    const jar = new CookieJar()
    await jar.setCookie('host=fake; Secure; Path=/private', 'https://webapi.115.com/private')
    await jar.setCookie('oss=fake; Secure', 'https://test-bucket.oss-cn-shenzhen.aliyuncs.com')
    const onCookiesChanged = vi.fn(async () => {})
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, {
        status: 302,
        headers: [
          ['location', '/public'],
          ['set-cookie', 'session=fake; Domain=115.com; Secure; Path=/'],
          ['set-cookie', 'blocked=fake; Domain=example.com; Secure; Path=/'],
        ],
      }))
      .mockResolvedValueOnce(new Response(null, {
        status: 302,
        headers: { location: 'https://test-bucket.oss-cn-shenzhen.aliyuncs.com/file' },
      }))
      .mockResolvedValueOnce(new Response('part', { status: 206 }))
    vi.stubGlobal('fetch', fetch)

    const result = await new NodeRequest(jar, { onCookiesChanged }).get('https://webapi.115.com/private', {
      params: { value: 'space here', skip: undefined },
      headers: { Authorization: 'private', Cookie: 'untrusted=fake', Range: 'bytes=0-3' },
    })

    expect(await result.text()).toBe('part')
    expect(fetch.mock.calls.map(([url, init]) => [
      String(url),
      new Headers(init?.headers).get('cookie'),
      new Headers(init?.headers).get('authorization'),
      new Headers(init?.headers).get('range'),
    ])).toEqual([
      ['https://webapi.115.com/private?value=space+here', 'host=fake', 'private', 'bytes=0-3'],
      ['https://webapi.115.com/public', 'session=fake', 'private', 'bytes=0-3'],
      ['https://test-bucket.oss-cn-shenzhen.aliyuncs.com/file', null, null, 'bytes=0-3'],
    ])
    expect(onCookiesChanged).toHaveBeenCalledOnce()
    expect(await jar.getCookieString('https://example.com')).toBe('')
  })

  it('rejects unrelated or insecure redirect destinations before sending a request', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://115.com.example.com/file' } }))
    vi.stubGlobal('fetch', fetch)
    const request = new NodeRequest(new CookieJar())

    await expect(request.get('http://webapi.115.com')).rejects.toThrow('Unsupported 115 request origin')
    await expect(request.get('https://webapi.115.com')).rejects.toThrow('Unsupported 115 request origin')
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('encodes forms and JSON while sending Blob and stream bodies unchanged', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response())
    vi.stubGlobal('fetch', fetch)
    const request = new NodeRequest(new CookieJar())
    const endpoint = 'https://webapi.115.com/upload'
    const blob = new Blob(['test'])
    const stream = blob.stream()

    await request.post(endpoint, { data: { name: 'a b' } })
    await request.post(endpoint, { data: { name: 'a b' }, headers: new Headers({ 'Content-Type': 'application/json' }) })
    await request.post(endpoint, { data: { file: blob }, headers: { 'Content-Type': 'multipart/form-data' } })
    await request.post(endpoint, { body: blob })
    await request.request(endpoint, { method: 'PUT', body: stream })

    const options = fetch.mock.calls.map(([, options]) => options)
    expect(options[0]?.body?.toString()).toBe('name=a+b')
    expect(options[1]?.body).toBe('{"name":"a b"}')
    expect((options[2]?.body as FormData | undefined)?.get('file')).toBeInstanceOf(Blob)
    expect(new Headers(options[2]?.headers).has('content-type')).toBe(false)
    expect(options[3]?.body).toBe(blob)
    expect(options[4]).toMatchObject({ duplex: 'half', body: stream })
  })

  it('combines explicit cancellation with the surrounding operation signal', async () => {
    const controller = new AbortController()
    const fetch = vi.fn<typeof globalThis.fetch>(async (_, init) => {
      controller.abort()
      init?.signal?.throwIfAborted()
      return new Response()
    })
    vi.stubGlobal('fetch', fetch)

    const request = new NodeRequest(new CookieJar())
    const explicit = new AbortController()
    const result = runWithSignal(controller.signal, () => request.get('https://webapi.115.com', { signal: explicit.signal }))
    await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('does not send data as a request body on GET or HEAD', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      expect(new Request(url, init).body).toBeNull()
      return new Response()
    })
    vi.stubGlobal('fetch', fetch)
    const request = new NodeRequest(new CookieJar())

    await request.get('https://my.115.com', { data: {} })
    await request.request('https://my.115.com', { method: 'HEAD', data: {} })
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('controlled requests', () => {
  const temporary: string[] = []
  async function create() {
    const directory = await mkdtemp(join(tmpdir(), '115master-node-request-'))
    temporary.push(directory)
    const control = createTestControl(directory)
    return { control, request: new NodeRequest(new CookieJar(), { control }) }
  }

  afterEach(async () => {
    await Promise.all(temporary.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
  })

  it.each(['application/json', 'text/html'])('streams %s files without decoding their contents as API responses', async (contentType) => {
    const { control } = await create()
    const cancel = vi.fn()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('fixture prefix'))
      },
      cancel,
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { headers: { 'Content-Type': contentType } })))
    const response = await new NodeRequest(new CookieJar(), { control, media: true }).get('https://dl.115cdn.net/file')
    const reader = response.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('fixture prefix')
    await reader.cancel()
    expect(cancel).toHaveBeenCalledOnce()
    expect((await control.status()).media.active).toBe(0)
  })

  it('bounds OSS error bodies before handing them to the upload client', async () => {
    const { control, request } = await create()
    const cancel = vi.fn()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
      pull(controller) { controller.enqueue(new Uint8Array(40 * 1024)) },
      cancel,
    }), { status: 403, headers: { 'Content-Length': '100000000' } })))
    const response = await request.post('https://test-bucket.oss-cn-shenzhen.aliyuncs.com/file?uploads')
    expect((await response.arrayBuffer()).byteLength).toBe(64 * 1024)
    expect(response.headers.has('content-length')).toBe(false)
    expect(cancel).toHaveBeenCalledOnce()
    expect((await control.status()).oss.active).toBe(0)
  })

  it.each([
    { status: 429, body: 'fake private upstream response', code: 'RATE_LIMITED', minimum: 120, phase: 'rate' },
    { status: 405, body: 'fake private upstream response', code: 'WAF_BLOCKED', minimum: 300, phase: 'waf' },
    { status: 403, body: '<html><title>Request blocked by WAF</title>', code: 'WAF_BLOCKED', minimum: 300, phase: 'waf' },
  ])('classifies HTTP $status before client JSON decoding', async ({ status, body, code, minimum, phase }) => {
    const { control, request } = await create()
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(body, {
      status,
      headers: { 'Retry-After': '120' },
    }))
    vi.stubGlobal('fetch', fetch)

    await expect(request.get('https://webapi.115.com/files')).rejects.toMatchObject({
      code,
      statusCode: status,
      requestSent: true,
      retryAfterSeconds: minimum,
    })
    expect((await control.status()).business).toMatchObject({ phase, active: 0 })
    await expect(request.get('https://webapi.115.com/files')).rejects.toMatchObject({ code, requestSent: false })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it.each([403, 503])('does not classify ordinary HTTP %s failures as throttles', async (status) => {
    const { control, request } = await create()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html><title>Access denied</title>', { status })))
    await expect(request.get('https://webapi.115.com/files')).rejects.toMatchObject({ code: 'REQUEST_FAILED', statusCode: status })
    expect((await control.status()).business).toMatchObject({ phase: 'normal', active: 0, wafStrikes: 0, rateStrikes: 0 })
  })

  it.each([
    { url: 'https://webapi.115.com/files', errno: 590075, error: '操作太频繁，请稍候再试', code: 'RATE_LIMITED' },
    { url: 'https://webapi.115.com/share/receive', errno: 190044, error: 'fake private response', code: 'RATE_LIMITED' },
    { url: 'https://webapi.115.com/unknown', errno: 911, error: 'fake private response', code: 'VERIFICATION_REQUIRED' },
    { url: 'https://webapi.115.com/unknown', errno: 990001, error: 'fake private response', code: 'RELOGIN_REQUIRED' },
  ])('classifies documented business response $errno', async ({ url, errno, error, code }) => {
    const { request } = await create()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ state: false, errno, error }))))
    await expect(request.request(url, { method: errno === 190044 ? 'POST' : 'GET' })).rejects.toMatchObject({ code, requestSent: true })
  })

  it('leaves undocumented errors on the normal API response path', async () => {
    const { control, request } = await create()
    const payload = { state: false, errno: 190044, error: 'fake error' }
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(payload)))
    const response = await request.post('https://uplb.115.com/3.0/sampleinitupload.php')
    expect(await response.json()).toEqual(payload)
    expect((await control.status()).business.phase).toBe('normal')
  })

  it('keeps the business permit through custom decoding and records the decoded challenge', async () => {
    const { control, request } = await create()
    const entered = deferred()
    const resume = deferred()
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(new Uint8Array([1, 2, 3])))
    vi.stubGlobal('fetch', fetch)
    const initialized = request.postDecoded('https://uplb.115.com/4.0/initupload.php', {}, async (response) => {
      await response.arrayBuffer()
      entered.resolve()
      await resume.promise
      return { state: false, errno: 590075, error: '操作太频繁，请稍候再试' }
    })
    const result = expect(initialized).rejects.toMatchObject({ code: 'RATE_LIMITED', requestSent: true })
    await entered.promise
    expect((await control.status()).business.active).toBe(1)
    const queued = expect(request.get('https://webapi.115.com/files')).rejects.toMatchObject({ code: 'RATE_LIMITED', requestSent: false })
    resume.resolve()
    await Promise.all([result, queued])
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('keeps the final streaming permit after releasing the redirect hop', async () => {
    const { control, request } = await create()
    const cancel = vi.fn()
    const upstream = new ReadableStream({ cancel })
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://dl.115cdn.net/fake' } }))
      .mockImplementationOnce(async () => {
        expect((await control.status()).business.active).toBe(0)
        return new Response(upstream)
      })
    vi.stubGlobal('fetch', fetch)

    const response = await request.get('https://webapi.115.com/files/download')
    expect((await control.status()).media.active).toBe(1)
    await response.body?.cancel()
    expect(cancel).toHaveBeenCalledOnce()
    expect((await control.status()).media.active).toBe(0)
  })

  it('keeps an expired media URL separate from the account session', async () => {
    const { control, request } = await create()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('expired', { status: 401 })))
    const response = await request.get('https://dl.115cdn.net/fake')
    expect(response.status).toBe(401)
    await response.body?.cancel()
    expect((await control.status()).business.phase).toBe('normal')
  })

  it('completes image permits after body consumption', async () => {
    const { control, request } = await create()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('fake image', { headers: { 'Content-Type': 'image/png' } })))
    const response = await request.get('https://qrcodeapi.115.com/api/1.0/web/1.0/qrcode')
    expect((await control.status()).auth.active).toBe(1)
    expect(await response.text()).toBe('fake image')
    expect((await control.status()).auth.active).toBe(0)
  })

  it('honors cancellation while queued without starting fetch', async () => {
    const { control, request } = await create()
    const fetch = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetch)
    const held = await control.acquire({ lane: 'business', write: false })
    const abort = new AbortController()
    const result = expect(request.get('https://webapi.115.com/files', { signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' })
    abort.abort()
    await result
    await held.complete()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each(['response', 'stream read', 'stream cancel', 'stream abort'])('preserves the sent marker when %s completion cannot be persisted', async (mode) => {
    const { control, request } = await create()
    const acquire = control.acquire.bind(control)
    vi.spyOn(control, 'acquire').mockImplementationOnce(async (...args) => {
      const permit = await acquire(...args)
      return {
        async complete(outcome) {
          await permit.complete(outcome)
          throw new RequestControlError('REQUEST_CONTROL_UNAVAILABLE', 'fake local error')
        },
      }
    })
    const abort = new AbortController()
    const expectFailure = (result: Promise<unknown>) => expect(result).rejects.toMatchObject({
      code: 'REQUEST_CONTROL_UNAVAILABLE',
      requestSent: true,
      statusCode: 200,
      retryable: false,
    })
    if (mode === 'response') {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: true })))
      await expectFailure(request.get('https://webapi.115.com/files'))
      return
    }

    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({
      start(controller) {
        if (mode === 'stream read')
          controller.close()
      },
    }))))
    const response = await request.get('https://dl.115cdn.net/fake', { signal: abort.signal })
    if (mode === 'stream read') {
      await expectFailure(response.arrayBuffer())
    }
    else if (mode === 'stream cancel') {
      await expectFailure(response.body!.cancel())
    }
    else {
      const failure = expectFailure(response.arrayBuffer())
      abort.abort()
      await failure
    }
  })

  it('marks a failed cooldown read as sent but keeps a failed admission unsent', async () => {
    const { control, request } = await create()
    const unavailable = new RequestControlError('REQUEST_CONTROL_UNAVAILABLE', 'fake local error')
    const fetch = vi.fn(async () => new Response(null, { status: 429 }))
    vi.stubGlobal('fetch', fetch)
    vi.spyOn(control, 'acquire').mockRejectedValueOnce(unavailable)
    await expect(request.get('https://webapi.115.com/files')).rejects.toMatchObject({
      code: 'REQUEST_CONTROL_UNAVAILABLE',
      requestSent: false,
    })
    expect(fetch).not.toHaveBeenCalled()

    vi.spyOn(control, 'status').mockRejectedValueOnce(unavailable)
    await expect(request.get('https://webapi.115.com/files')).rejects.toMatchObject({
      code: 'REQUEST_CONTROL_UNAVAILABLE',
      requestSent: true,
      retryable: false,
      statusCode: 429,
    })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('preserves the sent marker when cookie persistence fails', async () => {
    const { control } = await create()
    const request = new NodeRequest(new CookieJar(), {
      control,
      async onCookiesChanged() {
        throw new Error('fake local error')
      },
    })
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: true }, {
      headers: { 'Set-Cookie': 'UID=fake; Secure' },
    })))
    await expect(request.get('https://webapi.115.com/files')).rejects.toMatchObject({
      code: 'REQUEST_CONTROL_UNAVAILABLE',
      requestSent: true,
      retryable: false,
    })
  })

  it('marks a rejected redirect as sent without retrying or following it', async () => {
    const { request } = await create()
    const fetch = vi.fn(async () => new Response(null, { status: 302, headers: { Location: 'https://example.invalid/file' } }))
    vi.stubGlobal('fetch', fetch)
    await expect(request.post('https://webapi.115.com/files/add')).rejects.toMatchObject({
      code: 'REQUEST_FAILED',
      requestSent: true,
      retryable: false,
      statusCode: 302,
    })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('starts the network timeout after queue admission', async () => {
    const { control, request } = await create()
    const acquire = control.acquire.bind(control)
    vi.spyOn(control, 'acquire').mockImplementationOnce(async (...args) => {
      await new Promise(resolve => setTimeout(resolve, 30))
      return acquire(...args)
    })
    const fetch = vi.fn<typeof globalThis.fetch>(async (_, init) => {
      expect(init?.signal?.aborted).toBe(false)
      return new Response(null)
    })
    vi.stubGlobal('fetch', fetch)
    await request.get('https://webapi.115.com/files', { timeout: 5 })
    expect(fetch).toHaveBeenCalledOnce()
  })
})

describe('request endpoint policy', () => {
  it('distinguishes reads from writes and defaults unknown requests to writes', () => {
    expect(requestPolicy(new URL('https://webapi.115.com/files/extract_folders'), 'POST', {})).toMatchObject({ lane: 'business', write: false })
    expect(requestPolicy(new URL('https://webapi.115.com/files/history'), 'GET', {})).toMatchObject({ lane: 'business', write: false })
    expect(requestPolicy(new URL('https://webapi.115.com/files/history'), 'POST', {})).toMatchObject({ lane: 'business', write: true })
    expect(requestPolicy(new URL('https://proapi.115.com/app/chrome/downurl'), 'POST', {})).toMatchObject({ lane: 'business', write: false })
    expect(requestPolicy(new URL('https://clouddownload.115.com/web/?ac=torrent'), 'GET', {})).toMatchObject({ lane: 'business', write: false })
    expect(requestPolicy(new URL('https://my.115.com/?ct=ajax&ac=get_user_aq'), 'GET', { authentication: true })).toMatchObject({ lane: 'auth', write: false })
    expect(requestPolicy(new URL('https://my.115.com/unknown'), 'GET', { authentication: true, media: true })).toMatchObject({ lane: 'business', write: true })
  })

  it('classifies the transcode candidate POST as a read and acceleration as writes', () => {
    expect(requestPolicy(new URL('https://webapi.115.com/files/is_transcoded'), 'POST', {}))
      .toMatchObject({ lane: 'business', write: false, knownBusiness: true })
    for (const path of ['?ct=play&ac=push', '?ctl=play&ac=batch_push']) {
      expect(requestPolicy(new URL(`https://115.com/${path}`), 'POST', {}))
        .toMatchObject({ lane: 'business', write: true, knownBusiness: true })
    }
  })

  it('parses both HTTP Retry-After formats', () => {
    expect(retryAfter('60')).toBe(60_000)
    expect(retryAfter('Tue, 10 Nov 2026 12:00:00 GMT', Date.parse('Tue, 10 Nov 2026 11:58:00 GMT'))).toBe(120_000)
    expect(retryAfter('-1')).toBeUndefined()
  })
})
