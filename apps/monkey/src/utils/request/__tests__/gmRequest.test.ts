import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GMRequest } from '../gmRequest'

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  abort: vi.fn(),
}))

vi.mock('vite-plugin-monkey/dist/client', () => ({
  GM_info: { script: { name: '115Master' } },
  GM_xmlhttpRequest: mocks.request,
}))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.request.mockImplementation((options) => {
    mocks.abort.mockImplementation(() => options.onabort?.())
    return { abort: mocks.abort }
  })
})

describe('gm request', () => {
  it('stops a download when transfer progress exceeds its response size limit', async () => {
    const pending = new GMRequest().get('https://example.com/metadata.nfo', {
      maxResponseBytes: 16,
      responseType: 'arraybuffer',
    })
    const options = mocks.request.mock.calls[0]![0]
    options.onprogress({ lengthComputable: false, loaded: 16 })
    expect(mocks.abort).not.toHaveBeenCalled()
    options.onprogress({ lengthComputable: false, loaded: 17 })

    await expect(pending).rejects.toBeInstanceOf(RangeError)
    expect(mocks.abort).toHaveBeenCalledOnce()
  })

  it('lets the manager handle redirects only for requests opting into its default', () => {
    const request = new GMRequest()
    void request.get('https://dl.115cdn.net/photo.jpg', { managerRedirect: true, credentials: 'include' })
    expect(mocks.request.mock.calls[0]![0]).toMatchObject({ anonymous: false })
    expect(mocks.request.mock.calls[0]![0].redirect).toBeUndefined()
    void request.get('https://example.com/photo.jpg', { managerRedirect: true, redirect: 'error' })
    expect(mocks.request.mock.calls[1]![0]).toMatchObject({ anonymous: true, redirect: 'error' })
  })

  it('aborts the underlying request when its signal is cancelled', async () => {
    const controller = new AbortController()
    const pending = new GMRequest().get('https://example.com/image', {
      signal: controller.signal,
    })

    controller.abort()

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({ redirect: 'follow' }))
    expect(mocks.abort).toHaveBeenCalledOnce()
  })

  it('forwards a one-request cookie without enabling browser cookies or redirects', () => {
    const request = new GMRequest()
    const url = 'https://video.115cdn.net/example.mp4'
    void request.get(url, {
      credentials: 'omit',
      cookie: 'video-auth=synthetic-value',
      redirect: 'error',
    })
    void request.get(url, { credentials: 'include', redirect: 'error' })

    expect(mocks.request).toHaveBeenNthCalledWith(1, expect.objectContaining({
      url,
      anonymous: true,
      cookie: 'video-auth=synthetic-value',
      redirect: 'error',
    }))
    expect(mocks.request).toHaveBeenNthCalledWith(2, expect.objectContaining({ url, anonymous: false, redirect: 'error' }))
    expect(mocks.request.mock.calls[1]![0]).not.toHaveProperty('cookie')
  })
})

it.each([
  ['https://webapi.115.com/', undefined, false],
  ['https://webapi.115.com/', 'omit', true],
  ['https://115.com.example.org/', undefined, true],
] as const)('applies credentials and preserves explicit redirects and JSON for %s', (url, credentials, anonymous) => {
  void new GMRequest().post(url, {
    credentials,
    headers: new Headers({ 'content-type': 'application/json' }),
    params: { skip: undefined, a: 0 },
    data: { id: 1 },
    redirect: 'manual',
  })
  expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({
    url: `${url}?a=0`,
    anonymous,
    redirect: 'manual',
    headers: { 'content-type': 'application/json' },
    data: '{"id":1}',
  }))
})

it('sends pre-encoded Pro payloads with the default form header', () => {
  void new GMRequest().post('https://proapi.115.com/', { body: 'data=a%2Bb' })
  expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({
    anonymous: false,
    headers: { 'content-type': expect.stringContaining('application/x-www-form-urlencoded') },
    data: 'data=a%2Bb',
  }))
})

it('serializes URLSearchParams bodies to plain strings and rejects redirects when redirect=error', async () => {
  const params = new URLSearchParams()
  params.append('url[0]', 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567')
  params.append('wp_path_id', '0')
  params.append('ac', 'add_task_urls')

  mocks.request.mockImplementationOnce((options) => {
    options.onload({
      status: 200,
      statusText: 'OK',
      finalUrl: 'https://clouddownload.115.com/web/',
      response: '{"state":true}',
      responseHeaders: 'content-type: application/json',
    })
    return { abort: mocks.abort }
  })

  const okRes = await new GMRequest().post('https://clouddownload.115.com/web/', {
    body: params,
    redirect: 'error',
  })
  expect(typeof mocks.request.mock.calls[0]![0].data).toBe('string')
  expect(mocks.request.mock.calls[0]![0].data).toBe(
    'url%5B0%5D=magnet%3A%3Fxt%3Durn%3Abtih%3A0123456789abcdef0123456789abcdef01234567&wp_path_id=0&ac=add_task_urls',
  )
  expect(okRes.url).toBe('https://clouddownload.115.com/web/')

  mocks.request.mockImplementationOnce((options) => {
    options.onload({
      status: 200,
      statusText: 'OK',
      finalUrl: 'https://passport.115.com/login',
      response: '<html>login</html>',
      responseHeaders: '',
    })
    return { abort: mocks.abort }
  })

  await expect(new GMRequest().get('https://my.115.com/?ct=ajax&ac=get_user_aq', {
    redirect: 'error',
  })).rejects.toThrow('重定向')
})
