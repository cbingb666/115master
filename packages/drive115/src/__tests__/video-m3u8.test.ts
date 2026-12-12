import type { IRequest } from '@115master/shared'
import { describe, expect, it, vi } from 'vitest'
import { VideoApiClient } from '../clients/video/client.ts'
import { Crypto115 } from '../core/crypto.ts'
import { Drive115ErrorCode } from '../core/error.ts'

const playlist = '#EXTM3U\n#EXT-X-STREAM-INF:NAME="HD"\nhttps://example.com/video.m3u8'

function setup(response: Response | Promise<Response>) {
  const get = vi.fn().mockReturnValue(Promise.resolve(response))
  const request: IRequest = { get, post: vi.fn(), request: vi.fn() }
  const onError = vi.fn()
  const client = new VideoApiClient({ fetchRequest: request, proApiRequest: request, crypto115: new Crypto115(), onError })
  return { client, get, onError }
}

describe('m3u8 playback sources', () => {
  it('passes cancellation through the pickcode request and parses usable sources', async () => {
    const { client, get } = setup(new Response(playlist))
    const signal = new AbortController().signal
    expect(await client.getM3u8('example', signal)).toEqual([
      { name: 'HD', quality: 720, url: 'https://example.com/video.m3u8' },
    ])
    expect(get).toHaveBeenCalledWith(client.getM3u8Url('example'), expect.objectContaining({ signal }))
  })

  it.each([403, 503])('keeps ordinary HTTP %s failures even with a playlist body', async (statusCode) => {
    const { client, onError } = setup(new Response(playlist, { status: statusCode }))
    await expect(client.getM3u8Info('https://example.com/master.m3u8')).rejects.toMatchObject({
      code: Drive115ErrorCode.NetworkError,
      message: `视频播放源加载失败（HTTP ${statusCode}）`,
      statusCode,
      action: 'retry',
    })
    expect(onError).not.toHaveBeenCalled()
  })

  it.each([
    { status: 429, body: 'Too Many Requests' },
    { status: 405, body: 'Blocked' },
    { status: 403, body: '<html>您的请求被拦截</html>' },
    { status: 403, body: '<html><title>Request Blocked</title></html>' },
    { status: 200, body: '<html>阿里云安全防护</html>' },
    { status: 403, body: JSON.stringify({ state: false, errNo: 590075 }) },
  ])('preserves the retry hint for a rate-limited HTTP $status response', async ({ status, body }) => {
    const { client, onError } = setup(new Response(body, { status, headers: { 'Retry-After': '12' } }))
    await expect(client.getM3u8('example', undefined, { silentGlobalError: true })).rejects.toMatchObject({
      code: Drive115ErrorCode.RateLimited,
      statusCode: status,
      retryAfterMs: 12_000,
    })
    expect(onError).not.toHaveBeenCalled()
  })

  it.each([
    { status: 401, body: 'Unauthorized', action: 'relogin' },
    { status: 403, body: JSON.stringify({ state: false, errNo: 911 }), action: 'verify' },
  ])('preserves authentication handling for HTTP $status in silent mode', async ({ status, body, action }) => {
    const { client, onError } = setup(new Response(body, { status }))
    await expect(client.getM3u8('example', undefined, { silentGlobalError: true })).rejects.toMatchObject({ action })
    expect(onError).not.toHaveBeenCalled()
  })

  it.each([
    '',
    '<html>Unexpected page</html>',
    '#EXTM3U',
    '#EXTM3U\n#EXT-X-STREAM-INF:NAME="HD"',
    '#EXTM3U\n#EXT-X-STREAM-INF:NAME="HD"\n#EXT-X-ENDLIST',
    '#EXTM3U\n#EXT-X-STREAM-INF:NAME="HD"\n<html>Unavailable</html>',
    '#EXTM3U\n#EXT-X-STREAM-INF:NAME="HD"\njavascript:void(0)',
    'null',
    '{"state":true}',
  ])('reports unavailable content neutrally: %j', async (body) => {
    const { client } = setup(new Response(body))
    await expect(client.getM3u8Info('https://example.com/master.m3u8')).rejects.toMatchObject({
      message: '未获取到可用的视频播放源',
      action: 'retry',
    })
  })

  it.each([[990001, 'relogin'], [911, 'verify']])('preserves JSON authentication handling for %s', async (errNo, action) => {
    const { client, onError } = setup(new Response(JSON.stringify({ state: false, errNo })))
    await expect(client.getM3u8Info('https://example.com/master.m3u8')).rejects.toMatchObject({ action })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ action }))
  })

  it.each(['fetch', 'body'])('propagates cancellation while reading %s', async (stage) => {
    const controller = new AbortController()
    const response = new Response(playlist)
    const read = vi.spyOn(response, 'text')
    const pending = new Promise<never>((_resolve, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
    })
    if (stage === 'body')
      read.mockReturnValue(pending)
    const { client } = setup(stage === 'fetch' ? pending : response)
    const result = client.getM3u8Info('https://example.com/master.m3u8', controller.signal)
    if (stage === 'body') {
      await vi.waitFor(() => expect(read).toHaveBeenCalled())
    }
    const reason = new DOMException('Cancelled', 'AbortError')
    controller.abort(reason)
    await expect(result).rejects.toBe(reason)
  })

  it('does not request sources when already cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    const { client, get } = setup(new Response(playlist))
    await expect(client.getM3u8('example', controller.signal)).rejects.toBe(controller.signal.reason)
    expect(get).not.toHaveBeenCalled()
  })
})

it('encodes the pickcode and ranks unknown qualities below known variants', async () => {
  const { client, get } = setup(new Response([
    playlist,
    '#EXT-X-STREAM-INF:NAME="unknown"',
    '/other.m3u8',
    '#EXT-X-STREAM-INF:NAME="toString"',
    '/other2.m3u8',
    '#EXT-X-STREAM-INF:NAME="UD"',
    '/ud.m3u8',
  ].join('\n')))
  const result = await client.getM3u8('example?#&/')
  expect(get.mock.calls[0][0]).toBe('https://115.com/api/video/m3u8/example%3F%23%26%2F.m3u8')
  expect(result.map(item => item.quality)).toEqual([1080, 720, 0, 0])
})
