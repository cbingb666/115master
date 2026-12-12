import type { Drive115CoreDeps } from '../core/deps.ts'
import { describe, expect, it, vi } from 'vitest'
import { VideoApiClient } from '../clients/video/client.ts'
import { Crypto115 } from '../core/crypto.ts'
import { Drive115ErrorCode } from '../core/error.ts'

const downloadUrl = 'https://example.com/video.mp4'

function setup(response: Response, decode?: Drive115CoreDeps['proApiRequest']['postDecoded']) {
  const get = vi.fn().mockImplementation(async () => Response.json({ state: true, file_url: downloadUrl }))
  const post = vi.fn().mockResolvedValue(response)
  const onError = vi.fn()
  const crypto115 = new Crypto115()
  const transport = { get, post, request: vi.fn() }
  const client = new VideoApiClient({
    fetchRequest: transport,
    proApiRequest: { ...transport, postDecoded: decode },
    crypto115,
    onError,
  })
  return { client, get, post, onError, crypto115 }
}

describe('video download sources', () => {
  it('makes one Pro request and suppresses global errors when fallback is disabled', async () => {
    const { client, get, post, onError } = setup(Response.json({ state: false }))
    await expect(client.getFileDownloadUrl('example', undefined, {
      allowFallback: false,
      silentGlobalError: true,
    })).rejects.toMatchObject({ code: Drive115ErrorCode.Unknown })
    expect(post).toHaveBeenCalledTimes(1)
    expect(get).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })

  it('still falls back to the web endpoint for an ordinary Pro failure', async () => {
    const { client, get, post } = setup(Response.json({ state: false }))
    expect(await client.getFileDownloadUrl('example')).toEqual({ url: { url: downloadUrl } })
    expect(post).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('propagates cancellation during the Pro request without falling back', async () => {
    const { client, get, post, onError } = setup(Response.json({ state: false }))
    const controller = new AbortController()
    post.mockImplementationOnce(async () => {
      controller.abort()
      throw new Error('Request failed')
    })

    const result = client.getFileDownloadUrl('example', controller.signal)
    await expect(result).rejects.toBe(controller.signal.reason)
    expect(get).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })

  it.each([
    { status: 429, body: 'Too Many Requests', error: { code: Drive115ErrorCode.RateLimited, retryAfterMs: 15_000 } },
    { status: 403, body: '<html>请求被拦截</html>', error: { code: Drive115ErrorCode.RateLimited, retryAfterMs: 15_000 } },
    { status: 200, body: JSON.stringify({ state: false, errNo: 590075 }), error: { code: Drive115ErrorCode.RateLimited, retryAfterMs: 15_000 } },
    { status: 401, body: 'Unauthorized', error: { code: Drive115ErrorCode.SessionExpired } },
    { status: 403, body: JSON.stringify({ state: false, errNo: 911 }), error: { code: Drive115ErrorCode.CaptchaRequired } },
  ])('stops on Pro HTTP $status protection response $error.code', async ({ status, body, error }) => {
    const { client, get, onError } = setup(new Response(body, { status, headers: { 'Retry-After': '15' } }))
    await expect(client.getFileDownloadUrl('example')).rejects.toMatchObject(error)
    expect(get).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledOnce()
    expect(onError).toHaveBeenCalledWith(expect.objectContaining(error))
  })

  it('preserves HTTP and business retry hints when calling the web endpoint directly', async () => {
    const { client, get, onError } = setup(Response.json({ state: false }))
    const headers = { 'Retry-After': '21' }
    get.mockResolvedValueOnce(new Response('Too Many Requests', { status: 429, headers }))
    get.mockResolvedValueOnce(Response.json({ state: false, errNo: 590075 }, { headers }))

    for (const statusCode of [429, 200]) {
      await expect(client.webApiFilesDownload('example', undefined, { silentGlobalError: true })).rejects.toMatchObject({
        code: Drive115ErrorCode.RateLimited,
        retryAfterMs: 21_000,
        statusCode,
      })
    }
    expect(onError).not.toHaveBeenCalled()
  })

  it('observes the Pro wire payload before decoding and keeps the download metadata', async () => {
    const wire = { state: true, data: 'encrypted' }
    const observe = vi.fn()
    const { client, post, crypto115 } = setup(Response.json(wire), (_url, _options, decode) => decode(Response.json(wire), observe))
    const decrypt = vi.spyOn(crypto115, 'm115_decode').mockReturnValue(JSON.stringify({
      123: { file_size: '1024', url: { url: downloadUrl } },
    }))

    await expect(client.proPostAppChromeDownurl('example')).resolves.toEqual({
      file_id: '123',
      file_size: '1024',
      url: { url: downloadUrl },
    })
    expect(post).not.toHaveBeenCalled()
    expect(observe).toHaveBeenCalledWith(wire)
    expect(observe).toHaveBeenCalledBefore(decrypt)
  })
})

it('encodes the pickcode as a single download query parameter', async () => {
  const { client, get } = setup(Response.json({ state: false }))
  const pickcode = 'example&key=1#fragment'
  await client.webApiFilesDownload(pickcode)
  expect([...new URL(get.mock.calls[0][0]).searchParams]).toEqual([['pickcode', pickcode]])
})

it('reports invalid decrypted JSON as a decoding failure', async () => {
  const { client, crypto115 } = setup(Response.json({ state: true, data: 'example' }))
  vi.spyOn(crypto115, 'm115_decode').mockReturnValue('bad json')
  await expect(client.proPostAppChromeDownurl('example')).rejects.toMatchObject({ code: Drive115ErrorCode.DecodeError })
})
