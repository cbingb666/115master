import { CookieJar } from 'tough-cookie'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NodeRequest, runWithSignal } from './nodeRequest.ts'

afterEach(() => vi.unstubAllGlobals())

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
    expect((options[2]?.body as FormData).get('file')).toBeInstanceOf(Blob)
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
