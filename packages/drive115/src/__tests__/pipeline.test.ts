import type { IRequest } from '@115master/shared'
import type { ErrorResult } from '../core/error.ts'
import { InfraError } from '@115master/shared'
import { describe, expect, it, vi } from 'vitest'
import { FileApiClient } from '../clients/file/client.ts'
import { Crypto115 } from '../core/crypto.ts'
import { Drive115ErrorCode } from '../core/error.ts'
import { Drive115 } from '../drive115.ts'

function createMockRequest(get = vi.fn(), post = vi.fn()): IRequest {
  return { get, post, request: vi.fn() }
}

describe('handle 边界：InfraError -> Drive115Error 转换', () => {
  it('网络层失败归一化为 NetworkError，并经 onError 投影通知', async () => {
    const infra = new InfraError('请求失败', 'https://115.com/api', undefined, true)
    const fetchRequest = createMockRequest(
      vi.fn().mockImplementation(() => Promise.reject(infra)),
    )
    const onError = vi.fn()
    const client = new FileApiClient({
      fetchRequest,
      proApiRequest: fetchRequest,
      crypto115: new Crypto115(),
      onError,
    })

    await expect(client.getFiles({} as never)).rejects.toMatchObject({
      code: Drive115ErrorCode.NetworkError,
      retryable: true,
      action: 'retry',
      url: 'https://115.com/api',
    })

    expect(onError).toHaveBeenCalledTimes(1)
    const result = onError.mock.calls[0]?.[0] as ErrorResult
    expect(result.code).toBe(Drive115ErrorCode.NetworkError)
    expect(result.action).toBe('retry')
    expect(result.retryable).toBe(true)
    expect(result.url).toBe('https://115.com/api')
  })

  it('业务层 Drive115Error（SessionExpired）直通，action=relogin 通知 onError', async () => {
    const fetchRequest = createMockRequest(
      vi.fn().mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ state: false, errNo: 990001 })))),
    )
    const onError = vi.fn()
    const client = new FileApiClient({
      fetchRequest,
      proApiRequest: fetchRequest,
      crypto115: new Crypto115(),
      onError,
    })

    await expect(client.getFiles({} as never)).rejects.toMatchObject({
      code: Drive115ErrorCode.SessionExpired,
      action: 'relogin',
    })
    expect(onError).toHaveBeenCalledTimes(1)
    expect((onError.mock.calls[0]?.[0] as ErrorResult | undefined)?.action).toBe('relogin')
  })
})

describe('jSON 接口响应边界', () => {
  const operations = [
    (drive: Drive115) => drive.file.getShortcuts(),
    (drive: Drive115) => drive.file.setShortcuts({ file_id: '1', op: 'add' }),
    (drive: Drive115) => drive.tag.getLabels({ offset: 0, limit: 1 }),
    (drive: Drive115) => drive.offline.getOfflineTorrent({ sha1: 'example' }),
    (drive: Drive115) => drive.extract.getExtractStatus('example'),
    (drive: Drive115) => drive.user.getUserAq(),
    (drive: Drive115) => drive.image.getFilesImage({ pickcode: 'example' }),
    (drive: Drive115) => drive.video.getFilesVideo({ pickcode: 'example', share_id: '', local: '' }),
    (drive: Drive115) => drive.auth.getCaptchaSign(),
    (drive: Drive115) => drive.upload.initUpload({ userid: '1', filename: 'example.txt', filesize: 1, target: 'U_1_0' }),
    (drive: Drive115) => drive.upload.credentials(),
  ]

  it.each([
    { status: 429, body: 'Retry later', error: { code: Drive115ErrorCode.RateLimited, retryAfterMs: 30000 } },
    { status: 401, body: 'Unauthorized', error: { code: Drive115ErrorCode.SessionExpired } },
    { status: 200, body: '<html>WAF</html>', error: { code: Drive115ErrorCode.RateLimited, retryAfterMs: 30000 } },
    { status: 500, body: '{"state":true}', error: { code: Drive115ErrorCode.NetworkError, retryable: true } },
  ])('hTTP $status 在解码前保留异常类型并只通知一次', async ({ status, body, error }) => {
    const request = vi.fn(async () => new Response(body, { status, headers: { 'Retry-After': '30' } }))
    const api = createMockRequest(request, request)
    const onError = vi.fn()
    const drive = new Drive115({ fetchRequest: api, proApiRequest: api, crypto115: new Crypto115(), onError })
    for (const run of operations) {
      onError.mockClear()
      await expect(run(drive)).rejects.toMatchObject({ ...error, statusCode: status })
      expect(onError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(error))
    }
  })

  it('保留业务限流的响应头，取消时不通知错误', async () => {
    const get = vi.fn().mockResolvedValueOnce(Response.json({ state: false, errNo: 590075 }, { headers: { 'Retry-After': '3' } }))
    const api = createMockRequest(get)
    const onError = vi.fn()
    const drive = new Drive115({ fetchRequest: api, proApiRequest: api, crypto115: new Crypto115(), onError })
    await expect(drive.file.getShortcuts()).rejects.toMatchObject({ retryAfterMs: 3000 })
    const controller = new AbortController()
    const reason = new Error('cancel')
    get.mockImplementationOnce(async () => {
      controller.abort(reason)
      throw new Error('request failed')
    })
    await expect(drive.file.getFiles({} as never, controller.signal)).rejects.toBe(reason)
    expect(onError).toHaveBeenCalledOnce()
  })
})
