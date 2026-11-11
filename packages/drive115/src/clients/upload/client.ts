import type { RequestOptions } from '@115master/shared'
import type { Drive115Response } from '../../core/response.ts'
import type { Req, Res } from './index.ts'
import type { UploadSession } from './multipart-upload.ts'
import { Drive115Error, Drive115ErrorCode } from '../../core/error.ts'
import { normalizeResponse } from '../../core/response.ts'
import { URL_115 } from '../../share/constant.ts'
import { BaseApiClient } from '../base.ts'
import { multipartBodySize, multipartStream } from './multipart.ts'
import { ossSign } from './oss-multipart.ts'
import { MAX_UPLOAD_PAGINATION_PAGES, uploadPaginationSignal } from './pagination.ts'
import { decode, encode } from './protocol.ts'

const ossErrorCodes = new Set(['AccessDenied', 'SecurityTokenExpired', 'ExpiredToken', 'InvalidSecurityToken', 'InvalidAccessKeyId', 'SignatureDoesNotMatch', 'NoSuchUpload', 'RequestTimeTooSkewed', 'RequestTimeout', 'InternalError', 'ServiceUnavailable'])

/** Error documents can contain signed requests and credentials; retain only bounded, allowlisted identifiers. */
async function readOssError(response: Response) {
  const reader = response.body?.getReader()
  const chunks: Uint8Array[] = []
  let remaining = 64 * 1024
  if (reader) {
    try {
      while (remaining > 0) {
        const { value, done } = await reader.read()
        if (done)
          break
        const chunk = value.subarray(0, remaining)
        chunks.push(chunk)
        remaining -= chunk.length
      }
    }
    finally {
      await reader.cancel().catch(() => undefined)
      reader.releaseLock()
    }
  }
  const decoder = new TextDecoder()
  const source = chunks.map(chunk => decoder.decode(chunk, { stream: true })).join('') + decoder.decode()
  const code = /<Code>([A-Za-z0-9]+)<\/Code>/.exec(source)?.[1]
  const ec = /<EC>(\d{4}-\d{8})<\/EC>/.exec(source)?.[1]
  return { ossCode: code && ossErrorCodes.has(code) ? code : undefined, ossEc: ec }
}

/**
 * 文件上传 API
 *
 * 上传流程：
 * 1. 调用 initUpload 获取 OSS 临时凭证
 * 2. 使用凭证将文件以 multipart/form-data 上传到 OSS
 * 3. OSS 在上传完成后自动回调 115 服务端完成登记
 *
 * 分片上传流程（大文件，支持断点续传）：
 * 1. initialize              → 摘要初始化，获取服务端对象和回调
 * 2. credentials             → GET 临时 STS 凭证
 * 3. OSS InitiateMultipartUpload → 获取 UploadId
 * 4. OSS UploadPart × N        → 逐片上传（可暂停/重试）
 * 5. OSS CompleteMultipartUpload → 合并分片并执行 115 登记回调
 * 6. 响应丢失时核对已登记文件；resumeupload 不是完成通知
 */
export class UploadApiClient extends BaseApiClient {
  /** 分片请求使用与应用相同的跨域传输边界。 */
  async transfer(info: { bucket: string, object: string }, credentials: Res.StsToken, method: string, params: Record<string, string>, options: RequestOptions = {}) {
    return this.checked(async () => {
      if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(info.bucket) || !info.object || info.object.split('/').some(part => part === '.' || part === '..'))
        throw new Drive115Error('上传目标无效', Drive115ErrorCode.DecodeError)
      const date = new Date().toUTCString()
      const headers = { ...Object.fromEntries(new Headers(options.headers).entries()), 'x-oss-date': date, 'x-oss-security-token': credentials.SecurityToken }
      const signature = await ossSign(method, info.bucket, info.object, credentials.AccessKeySecret, date, Object.fromEntries(Object.entries(params).filter(([name]) => name !== 'part-number-marker')), {
        ...headers,
        'Content-Type': headers['content-type' as keyof typeof headers] || '',
      })
      const response = await this.proApiRequest.request(`https://${info.bucket}.oss-cn-shenzhen.aliyuncs.com/${info.object.split('/').map(encodeURIComponent).join('/')}?${new URLSearchParams(params)}`, {
        ...options,
        method,
        timeout: 120000,
        headers: { ...headers, Authorization: `OSS ${credentials.AccessKeyId}:${signature}` },
      })
      if (!response.ok) {
        const details = await readOssError(response)
        if (response.status === 404 && details.ossCode === 'NoSuchUpload') {
          if (method === 'DELETE')
            return new Response(null, { status: 204 })
          throw new Drive115Error('上传会话已失效，请取消此任务并重新添加文件上传', Drive115ErrorCode.DecodeError, { ...details, statusCode: 404, retryable: false })
        }
        const expired = details.ossCode === 'SecurityTokenExpired' || details.ossCode === 'ExpiredToken'
        const retryable = expired || response.status >= 500
        const message = details.ossCode === 'AccessDenied'
          ? '上传被存储服务的权限策略拒绝，请检查上传请求兼容性；自动重试无法解决。'
          : expired ? '上传临时凭据已过期。' : `分片上传失败（HTTP ${response.status}）。`
        throw new Drive115Error(message, retryable ? Drive115ErrorCode.NetworkError : Drive115ErrorCode.UploadRejected, { ...details, statusCode: response.status, retryable })
      }
      return response
    })
  }

  shouldRetryTransfer(error: unknown): boolean {
    return this.deps.shouldRetryTransfer?.(error) ?? true
  }

  async registered(session: Pick<UploadSession, 'target' | 'pickcode' | 'sha1' | 'filesize' | 'filename'>, signal?: AbortSignal) {
    return this.checked(async () => {
      const cid = /^U_1_(\d+)$/.exec(session.target)?.[1]
      if (!cid)
        throw new Drive115Error('无效的上传目标', Drive115ErrorCode.Unknown)
      let offset = 0
      const matches: string[] = []
      const seen = new Set<string>()
      const paginationSignal = uploadPaginationSignal(signal)
      const searchWindow = 10_000
      for (let page = 0; page < MAX_UPLOAD_PAGINATION_PAGES && offset < searchWindow; page++) {
        paginationSignal.throwIfAborted()
        const result: Drive115Response<{ count: number, offset?: number, data: { fid?: string, cid?: string | number, n?: string, pc?: string, sha?: string, s?: number | string }[] }> = normalizeResponse(await this.proApiRequest.get(`${URL_115.WEB_API}/files/search`, { signal: paginationSignal, params: { aid: 1, cid, search_value: session.sha1, offset, limit: Math.min(100, searchWindow - offset), type: 0, show_dir: 0 } }).then(r => r.json()))
        paginationSignal.throwIfAborted()
        if (!result.state || !Array.isArray(result.data) || !Number.isSafeInteger(Number(result.count)))
          throw new Drive115Error(result.message || '无法核对上传结果', Drive115ErrorCode.DecodeError)
        // 搜索 count 可能不准确；越界时服务端也可能重置到首页，需核对是否全是已读结果。
        if (!this.deps.strictPagination && offset > 0 && result.offset === 0 && offset >= Number(result.count) && result.data.every(item => item.fid && seen.has(item.fid)))
          return matches.length === 1 ? matches[0] : false
        if (result.offset !== undefined && Number(result.offset) !== offset)
          throw new Drive115Error('上传结果搜索不完整，请稍后重试', Drive115ErrorCode.DecodeError)
        if (!result.data.length) {
          if (offset < Number(result.count) || (this.deps.strictPagination && offset > 0 && result.offset === undefined))
            throw new Drive115Error('上传结果搜索不完整，请稍后重试', Drive115ErrorCode.DecodeError)
          return matches.length === 1 ? matches[0] : false
        }
        for (const item of result.data) {
          if (item.fid) {
            if (seen.has(item.fid))
              throw new Drive115Error('上传结果搜索不完整，请稍后重试', Drive115ErrorCode.DecodeError)
            seen.add(item.fid)
          }
          if (!item.fid || !item.pc || String(item.cid) !== cid || item.sha?.toUpperCase() !== session.sha1 || Number(item.s) !== session.filesize)
            continue
          if (item.pc === session.pickcode)
            return item.pc
          if (item.n === session.filename)
            matches.push(item.pc)
        }
        offset += result.data.length
      }
      // 达到搜索上限或页数预算时，不能据此认定候选唯一。
      throw new Drive115Error('上传结果搜索不完整，请稍后重试', Drive115ErrorCode.DecodeError)
    })
  }

  async credentials(signal?: AbortSignal): Promise<Res.StsToken> {
    return this.checked(async () => {
      const response = await this.proApiRequest.get(`${URL_115.UPLB}/3.0/gettoken.php`, { signal })
      const token = await response.json() as Res.StsToken
      if (!response.ok || !token.AccessKeyId || !token.AccessKeySecret || !token.SecurityToken)
        throw new Drive115Error('无法获取上传凭证', Drive115ErrorCode.DecodeError)
      return token
    })
  }

  async account(userid: string, signal?: AbortSignal) {
    return this.checked(async () => {
      const response = await this.proApiRequest.get(`${URL_115.WEB_API}/files/uploadinfo`, { signal })
      const account = await response.json()
      if (!response.ok || String(account.user_id) !== userid || typeof account.userkey !== 'string')
        throw new Drive115Error('上传账号已变化，请重新登录', Drive115ErrorCode.SessionExpired)
      return { userkey: account.userkey as string }
    })
  }

  async initialize(params: Req.SampleInitUpload & { fileid: string, sign_key?: string, sign_val?: string }, signal?: AbortSignal) {
    const account = await this.account(params.userid, signal)
    const encoded = await encode({ ...params, userkey: account.userkey })
    return this.handle<Res.Initialized>(this.postDecoded(`${URL_115.UPLB}/4.0/initupload.php?k_ec=${encodeURIComponent(encoded.ticket)}`, {
      signal,
      body: encoded.body,
      responseType: 'arraybuffer',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': encoded.agent },
    }, (response) => {
      if (!response.ok)
        throw new Drive115Error(`上传初始化失败（HTTP ${response.status}）`, Drive115ErrorCode.NetworkError)
      return decode(response)
    }))
  }

  /**
   * 初始化上传，获取 OSS 临时凭证
   *
   * @example
   * ```ts
   * const ossInfo = await drive115.upload.initUpload({
   *   userid: '100000001',
   *   filename: 'test.txt',
   *   filesize: 1024,
   *   target: UploadApiClient.target(1, 0),
   * })
   *
   * // 拿到凭证后，用 form-data 上传文件到 OSS：
   * const form = new FormData()
   * form.append('key', ossInfo.data.object)
   * form.append('policy', ossInfo.data.policy)
   * form.append('OSSAccessKeyId', ossInfo.data.accessid)
   * form.append('success_action_status', '200')
   * form.append('callback', ossInfo.data.callback)
   * form.append('signature', ossInfo.data.signature)
   * form.append('file', fileBlob)
   * await fetch(ossInfo.data.host, { method: 'POST', body: form })
   * ```
   */
  async initUpload(params: Req.SampleInitUpload, signal?: AbortSignal): Promise<Res.SampleInitUpload> {
    const body = new URLSearchParams()
    body.append('userid', params.userid)
    body.append('filename', params.filename)
    body.append('filesize', String(params.filesize))
    body.append('target', params.target)

    const resp = await this.fetchRequest.post(
      new URL('/3.0/sampleinitupload.php', URL_115.UPLB).href,
      {
        body: body.toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal,
      },
    )
    return resp.json()
  }

  /**
   * 获取 STS 临时凭证（用于 OSS REST API 分片上传）
   *
   * @example
   * ```ts
   * const token = await drive115.upload.getToken({
   *   userid: '10001',
   *   filename: 'large.rar',
   *   filesize: 2_000_000_000,
   *   target: uploadTarget(1, 0),
   * })
   * // token.AccessKeyId, token.AccessKeySecret, token.SecurityToken
   * ```
   */
  async getToken(params: Req.GetToken): Promise<Res.StsToken> {
    const body = new URLSearchParams()
    body.append('userid', params.userid)
    body.append('filename', params.filename)
    body.append('filesize', String(params.filesize))
    body.append('target', params.target)

    const resp = await this.fetchRequest.post(
      new URL('/3.0/gettoken.php', URL_115.UPLB).href,
      {
        body: body.toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      },
    )
    return resp.json()
  }

  /**
   * 获取 OSS 上传配置（endpoint + bucket + token URL）
   *
   * @example
   * ```ts
   * const info = await drive115.upload.getUploadInfo({ userid: '10001' })
   * // info.endpoint: 'oss-cn-shenzhen.aliyuncs.com'
   * // info.bucket: 'fhnfile'
   * ```
   */
  async getUploadInfo(params: Req.GetUploadInfo): Promise<Res.UploadInfo> {
    const body = new URLSearchParams()
    body.append('userid', params.userid)

    const resp = await this.fetchRequest.post(
      new URL('/3.0/getuploadinfo.php', URL_115.UPLB).href,
      {
        body: body.toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      },
    )
    return resp.json()
  }

  /**
   * 旧版上传会话恢复接口。
   *
   * @deprecated 此接口不能确认上传完成；新任务使用 MultipartUpload 的登记回调与结果核对。
   *
   * @example
   * ```ts
   * const result = await drive115.upload.resumeUpload({
   *   userid: '10001',
   *   filename: 'large.rar',
   *   filesize: 2_000_000_000,
   *   target: uploadTarget(1, 0),
   *   pickcode: '...',
   *   object: 'xxx.bin',
   *   uploadId: '...',
   * })
   * ```
   */
  async resumeUpload(params: Req.ResumeUpload): Promise<Res.SampleCompleteUpload> {
    const body = new URLSearchParams()
    body.append('userid', params.userid)
    body.append('filename', params.filename)
    body.append('filesize', String(params.filesize))
    body.append('target', params.target)
    body.append('pickcode', params.pickcode)
    body.append('object', params.object)
    body.append('uploadId', params.uploadId)

    const resp = await this.fetchRequest.post(
      new URL('/3.0/resumeupload.php', URL_115.UPLB).href,
      {
        body: body.toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      },
    )
    return resp.json()
  }

  /**
   * 根据上传响应生成 OSS 上传所需的 multipart 参数
   */
  buildOssParams(uploadInfo: Res.SampleInitUpload): Res.OssUploadParams {
    return {
      key: uploadInfo.object,
      policy: uploadInfo.policy,
      OSSAccessKeyId: uploadInfo.accessid,
      success_action_status: '200',
      callback: uploadInfo.callback,
      signature: uploadInfo.signature,
    }
  }

  /**
   * 上传文件到 115 网盘
   *
   * 封装完整的三步流程：初始化 → OSS 上传 → 回调登记
   *
   * @example
   * ```ts
   * // Blob 方式（浏览器 / 小文件）
   * const result = await drive115.upload.upload({
   *   file: new Blob(['hello']),
   *   filename: 'hello.txt',
   *   userid: '100000001',
   *   target: uploadTarget(1, 0),
   * })
   *
   * // ReadableStream 方式（Node.js / 大文件）
   * const stream = fs.createReadStream('large.rar').toWebStream()
   * const result = await drive115.upload.upload({
   *   file: stream,
   *   filename: 'large.rar',
   *   userid: '100000001',
   *   target: uploadTarget(1, 0),
   *   filesize: fs.statSync('large.rar').size,
   * })
   * // result.data.file_id, result.data.pick_code, result.data.sha1
   * ```
   */
  async upload(params: Req.UploadFile, signal?: AbortSignal): Promise<Res.SampleCompleteUpload> {
    signal?.throwIfAborted()
    const fs = params.filesize ?? (params.file instanceof Blob ? params.file.size : undefined)
    if (fs === undefined)
      throw new Error('filesize is required when file is a ReadableStream')

    const info = await this.initUpload({
      userid: params.userid,
      filename: params.filename,
      filesize: fs,
      target: params.target,
    }, signal)
    signal?.throwIfAborted()

    /** 表单中携带 115 回调，完成后必须取得实际登记结果。 */
    function buildForm(file: Blob | File) {
      const form = new FormData()
      form.append('key', info.object)
      form.append('policy', info.policy)
      form.append('OSSAccessKeyId', info.accessid)
      form.append('success_action_status', '200')
      form.append('callback', info.callback)
      form.append('signature', info.signature)
      form.append('file', file, params.filename)
      return form
    }

    if (params.file instanceof Blob) {
      const form = buildForm(params.file)
      const resp = await this.proApiRequest.request(info.host, { method: 'POST', body: form, signal })
      return parseOssResponse(resp, info)
    }

    const boundary = `----WebKitFormBoundary${Math.random().toString(36).slice(2)}`
    const fields = [
      { name: 'key', value: info.object },
      { name: 'policy', value: info.policy },
      { name: 'OSSAccessKeyId', value: info.accessid },
      { name: 'success_action_status', value: '200' },
      { name: 'callback', value: info.callback },
      { name: 'signature', value: info.signature },
    ]

    const body = multipartStream(fields, params.file, params.filename, boundary)
    const cl = multipartBodySize(fields, fs, params.filename, boundary)

    const resp = await this.proApiRequest.request(info.host, {
      method: 'POST',
      body,
      signal,
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': String(cl),
      },
    })
    return parseOssResponse(resp, info)
  }

  /** OSS 和凭证返回形状不同，通过包装保留原值并复用统一错误边界。 */
  private async checked<T>(run: () => Promise<T>): Promise<T> {
    const result = await this.handle<{ data: T }>(run().then(data => ({ state: true, data })))
    return result.data
  }
}

/** 只有服务端回调返回的网盘身份才代表登记成功。 */
async function parseOssResponse(resp: Response, _info: Res.SampleInitUpload): Promise<Res.SampleCompleteUpload> {
  if (!resp.ok)
    throw new Drive115Error(`上传失败（HTTP ${resp.status}）`, Drive115ErrorCode.NetworkError)
  let raw: unknown
  try {
    raw = await resp.json()
  }
  catch {
    throw new Drive115Error('未取得网盘登记结果，请核对目标目录后重试', Drive115ErrorCode.DecodeError)
  }
  const result = normalizeResponse<Res.SampleCompleteUpload>(raw)
  if (!result.state)
    throw new Drive115Error(result.message || '网盘登记失败', result.code)
  if (!result.data?.file_id || !result.data.pick_code)
    throw new Drive115Error('网盘登记响应缺少文件身份', Drive115ErrorCode.DecodeError)
  return result
}
