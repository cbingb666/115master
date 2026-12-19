import type { RequestOptions } from '@115master/shared'
import type { Drive115Response } from '../../core/response.ts'
import type { Req, Res } from './index.ts'
import type { UploadSession } from './multipart-upload.ts'
import { Drive115Error, Drive115ErrorCode } from '../../core/error.ts'
import { normalizeResponse, parseJsonResponse, readCheckedText } from '../../core/response.ts'
import { URL_115 } from '../../share/constant.ts'
import { BaseApiClient } from '../base.ts'
import { multipartBodySize, multipartStream } from './multipart.ts'
import { isOssHost, ossSign } from './oss-multipart.ts'
import { MAX_UPLOAD_PAGINATION_PAGES, uploadPaginationSignal } from './pagination.ts'
import { decode, encode } from './protocol.ts'

const ossErrorCodes = new Set(['AccessDenied', 'SecurityTokenExpired', 'ExpiredToken', 'InvalidSecurityToken', 'InvalidAccessKeyId', 'SignatureDoesNotMatch', 'NoSuchUpload', 'RequestTimeTooSkewed', 'RequestTimeout', 'InternalError', 'ServiceUnavailable'])

function uploadFileForm(params: Req.SampleInitUpload): URLSearchParams {
  return new URLSearchParams({
    userid: params.userid,
    filename: params.filename,
    filesize: String(params.filesize),
    target: params.target,
  })
}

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
    return this.guard(async () => {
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
        credentials: 'omit',
        redirect: 'error',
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
    return this.guard(async () => {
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
        const response = await this.proApiRequest.get(`${URL_115.WEB_API}/files/search`, {
          signal: paginationSignal,
          params: { aid: 1, cid, search_value: session.sha1, offset, limit: Math.min(100, searchWindow - offset), type: 0, show_dir: 0 },
        })
        const result: Drive115Response<{ count: number, offset?: number, data: { fid?: string, cid?: string | number, n?: string, pc?: string, sha?: string, s?: number | string }[] }> = normalizeResponse(await parseJsonResponse(response, paginationSignal), undefined, response)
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
    return this.guard(async () => {
      const response = await this.proApiRequest.get(`${URL_115.UPLB}/3.0/gettoken.php`, { signal })
      const token = await parseJsonResponse(response, signal) as Res.StsToken
      if (!token?.AccessKeyId || !token.AccessKeySecret || !token.SecurityToken)
        throw new Drive115Error('无法获取上传凭证', Drive115ErrorCode.DecodeError)
      return token
    })
  }

  async account(userid: string, signal?: AbortSignal) {
    return this.guard(async () => {
      const response = await this.proApiRequest.get(`${URL_115.WEB_API}/files/uploadinfo`, { signal })
      const account = await parseJsonResponse(response, signal) as { user_id?: unknown, userkey?: unknown }
      if (String(account?.user_id) !== userid || typeof account.userkey !== 'string')
        throw new Drive115Error('上传账号已变化，请重新登录', Drive115ErrorCode.SessionExpired)
      return { userkey: account.userkey }
    })
  }

  async initialize(params: Req.SampleInitUpload & { fileid: string, sign_key?: string, sign_val?: string }, signal?: AbortSignal) {
    const account = await this.account(params.userid, signal)
    const encoded = await encode({ ...params, userkey: account.userkey })
    return this.guard(this.postDecoded(`${URL_115.UPLB}/4.0/initupload.php?k_ec=${encodeURIComponent(encoded.ticket)}`, {
      signal,
      body: encoded.body,
      responseType: 'arraybuffer',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': encoded.agent },
    }, async (response, observe) => {
      if (!response.ok)
        await readCheckedText(response, signal)
      const raw = await decode(response)
      observe(raw)
      return normalizeResponse<Res.Initialized>(raw, undefined, response)
    }), undefined, signal)
  }

  /**
   * 初始化上传，获取 OSS 临时凭证（仅用于简易表单上传；正式分片上传请使用 MultipartUpload）
   *
   * @example
   * ```ts
   * const ossInfo = await drive115.upload.initUpload({
   *   userid: '100000001',
   *   filename: 'test.txt',
   *   filesize: 1024,
   *   target: uploadTarget(1, 0),
   * })
   *
   * // 拿到凭证后，用 form-data 上传文件到 OSS：
   * const form = new FormData()
   * form.append('key', ossInfo.object)
   * form.append('policy', ossInfo.policy)
   * form.append('OSSAccessKeyId', ossInfo.accessid)
   * form.append('success_action_status', '200')
   * form.append('callback', ossInfo.callback)
   * form.append('signature', ossInfo.signature)
   * form.append('file', fileBlob)
   * await fetch(ossInfo.host, { method: 'POST', body: form })
   * ```
   */
  async initUpload(params: Req.SampleInitUpload, signal?: AbortSignal): Promise<Res.SampleInitUpload> {
    return this.postUploadForm('/3.0/sampleinitupload.php', uploadFileForm(params), { signal })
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
    return this.postUploadForm('/3.0/gettoken.php', uploadFileForm(params))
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
    return this.postUploadForm('/3.0/getuploadinfo.php', new URLSearchParams({ userid: params.userid }))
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
    const body = uploadFileForm(params)
    body.append('pickcode', params.pickcode)
    body.append('object', params.object)
    body.append('uploadId', params.uploadId)

    return this.postUploadForm('/3.0/resumeupload.php', body)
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
   * const blobResult = await drive115.upload.upload({
   *   file: new Blob(['hello']),
   *   filename: 'hello.txt',
   *   userid: '100000001',
   *   target: uploadTarget(1, 0),
   * })
   *
   * // ReadableStream 方式（Node.js / 大文件）
   * const stream = Readable.toWeb(fs.createReadStream('large.rar')) as ReadableStream<Uint8Array>
   * const streamResult = await drive115.upload.upload({
   *   file: stream,
   *   filename: 'large.rar',
   *   userid: '100000001',
   *   target: uploadTarget(1, 0),
   *   filesize: fs.statSync('large.rar').size,
   * })
   * // streamResult.data.file_id, streamResult.data.pick_code, streamResult.data.sha1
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
    if (!URL.canParse(info.host) || !isOssHost(new URL(info.host)))
      throw new Drive115Error('上传目标无效', Drive115ErrorCode.DecodeError)
    const options = { method: 'POST', credentials: 'omit', redirect: 'error', signal } as const
    const entries = Object.entries(this.buildOssParams(info))
    if (params.file instanceof Blob) {
      const form = new FormData()
      for (const [name, value] of entries)
        form.append(name, value)
      form.append('file', params.file, params.filename)
      return this.guard(this.proApiRequest.request(info.host, { ...options, body: form }).then(parseOssResponse), undefined, signal)
    }

    const boundary = `----WebKitFormBoundary${Math.random().toString(36).slice(2)}`
    const fields = entries.map(([name, value]) => ({ name, value }))
    const body = multipartStream(fields, params.file, params.filename, boundary)
    const cl = multipartBodySize(fields, fs, params.filename, boundary)

    return this.guard(this.proApiRequest.request(info.host, {
      ...options,
      body,
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': String(cl),
      },
    }).then(parseOssResponse), undefined, signal)
  }

  /** OSS 和凭证返回形状不同，通过包装保留原值并复用统一错误边界。 */
  private async postUploadForm<T>(path: string, body: URLSearchParams, options: Pick<RequestOptions, 'signal'> = {}): Promise<T> {
    const signal = options.signal ?? undefined
    return this.guard(async () => {
      const response = await this.fetchRequest.post(new URL(path, URL_115.UPLB).href, {
        body: body.toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        ...options,
      })
      return await parseJsonResponse(response, signal) as T
    }, undefined, signal)
  }
}

/** 只有服务端回调返回的网盘身份才代表登记成功。 */
async function parseOssResponse(resp: Response): Promise<Res.SampleCompleteUpload> {
  let raw: unknown
  try {
    raw = await parseJsonResponse(resp)
  }
  catch (error) {
    if (error instanceof Drive115Error && error.code === Drive115ErrorCode.DecodeError)
      throw new Drive115Error('未取得网盘登记结果，请核对目标目录后重试', Drive115ErrorCode.DecodeError)
    throw error
  }
  const result = normalizeResponse<Res.SampleCompleteUpload>(raw, undefined, resp)
  if (!result.state)
    throw new Drive115Error(result.message || '网盘登记失败', result.code)
  if (!result.data?.file_id || !result.data.pick_code)
    throw new Drive115Error('网盘登记响应缺少文件身份', Drive115ErrorCode.DecodeError)
  return result
}
