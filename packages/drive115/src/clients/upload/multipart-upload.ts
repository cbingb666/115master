import type { UploadApiClient } from './client.ts'
import type { Initialized, RegisteredUpload, SampleCompleteUpload, StsToken } from './res.ts'
import { md5 } from '@noble/hashes/legacy'
import { sha1 } from '@noble/hashes/sha1'
import { bytesToHex } from '@noble/hashes/utils'
import { Drive115Error, Drive115ErrorCode, toDrive115Error } from '../../core/error.ts'
import { normalizeResponse, parseJsonResponse } from '../../core/response.ts'
import { MAX_UPLOAD_PAGINATION_PAGES, uploadPaginationSignal } from './pagination.ts'

export type UploadState = 'idle' | 'hashing' | 'uploading' | 'registering' | 'paused' | 'failed' | 'completed' | 'aborted'
export type UploadStage = 'hashing' | 'initializing' | 'creating-multipart' | 'uploading' | 'registering'
export interface Progress { completed: number, total: number, percent: number }
export interface PartState {
  partNumber: number
  size: number
  etag: string
  /** 直接收到 PUT 回执或已核对分片摘要。旧断点可能存有未经核验的列表记录。 */
  confirmed?: true
}
export interface UploadSession {
  version: 1
  filename: string
  filesize: number
  userid: string
  target: string
  sha1: string
  bucket: string
  object: string
  pickcode: string
  callback: { callback: string, callback_var: string }
  uploadId: string
  partSize: number
  parts: PartState[]
  phase: 'uploading' | 'registering' | 'completed'
}

/** 文件数据源 */
export interface FileSource {
  size: number
  read: (offset: number, length: number) => Promise<Uint8Array>
}

/** 浏览器端 Blob 数据源（通过 Blob.slice 实现随机读取） */
export class BlobFileSource implements FileSource {
  readonly size: number
  private readonly blob: Blob

  constructor(blob: Blob) {
    this.blob = blob
    this.size = blob.size
  }

  async read(offset: number, length: number): Promise<Uint8Array> {
    const slice = this.blob.slice(offset, offset + length)
    const buf = await slice.arrayBuffer()
    return new Uint8Array(buf)
  }
}

interface Options {
  source: FileSource
  filename: string
  userid: string
  target: string
  client: UploadApiClient
  onProgress?: (progress: Progress) => void
  onState?: (state: UploadState) => void
  onStage?: (stage: UploadStage) => Promise<void> | void
  onCheckpoint?: (session: UploadSession) => Promise<void> | void
  onFingerprint?: (hash: string) => Promise<void> | void
  expectedSha1?: string
}

/** 同一片号可被覆盖。没有本地回执时，按 OSS UploadPart 的分片 MD5 核对列表中的 ETag。 */
function matchesListedPart(part: PartState, data: Uint8Array) {
  const digest = bytesToHex(md5(data))
  const etag = part.etag.toLowerCase()
  return etag === digest || etag === `"${digest}"`
}

export class MultipartUpload {
  private static fingerprints = new WeakMap<BlobFileSource, string>()
  onProgress?: (progress: Progress) => void
  private status: UploadState = 'idle'
  private checkpoint?: UploadSession
  private controller = new AbortController()
  private running?: Promise<RegisteredUpload>

  constructor(private options: Options) {
    this.onProgress = options.onProgress
  }

  get state() { return this.status }
  get session(): UploadSession | null { return this.checkpoint ? structuredClone(this.checkpoint) : null }
  get parts(): readonly PartState[] { return this.session?.parts ?? [] }

  /** 分块摘要也用于刷新后重新选择文件的完整内容校验。 */
  static async fingerprint(source: FileSource, signal?: AbortSignal, progress?: (progress: Progress) => void): Promise<string> {
    signal?.throwIfAborted()
    const cached = source instanceof BlobFileSource ? MultipartUpload.fingerprints.get(source) : undefined
    if (cached) {
      progress?.({ completed: source.size, total: source.size, percent: 100 })
      signal?.throwIfAborted()
      return cached
    }
    const digest = sha1.create()
    for (let offset = 0; offset < source.size; offset += 1024 * 1024) {
      signal?.throwIfAborted()
      const length = Math.min(1024 * 1024, source.size - offset)
      const data = await source.read(offset, length)
      if (data.length !== length)
        throw new Drive115Error('本地文件读取不完整', Drive115ErrorCode.DecodeError)
      digest.update(data)
      progress?.({ completed: offset + length, total: source.size, percent: (offset + length) / source.size * 100 })
    }
    signal?.throwIfAborted()
    const hash = bytesToHex(digest.digest()).toUpperCase()
    if (source instanceof BlobFileSource)
      MultipartUpload.fingerprints.set(source, hash)
    return hash
  }

  static async resume(session: UploadSession, source: FileSource, client: UploadApiClient, options: Partial<Pick<Options, 'onProgress' | 'onState' | 'onStage' | 'onCheckpoint' | 'onFingerprint' | 'expectedSha1'>> = {}) {
    if (session.version !== 1 || source.size !== session.filesize || !session.uploadId || !session.pickcode || !Number.isSafeInteger(session.partSize) || session.partSize < 100 * 1024)
      throw new Drive115Error('上传记录无效或文件大小不匹配', Drive115ErrorCode.DecodeError)
    const upload = new MultipartUpload({ ...session, source, client, ...options })
    upload.checkpoint = structuredClone(session)
    upload.status = 'paused'
    return upload
  }

  /** 仅核对远端登记，不读取本地文件或发起补传。 */
  static async confirm(session: UploadSession, client: UploadApiClient, signal?: AbortSignal): Promise<RegisteredUpload | null> {
    if (session.phase === 'uploading')
      return null
    await client.account(session.userid, signal)
    const pickcode = await client.registered(session, signal)
    return pickcode ? { pickcode, sha1: session.sha1, instant: false } : null
  }

  start(): Promise<RegisteredUpload> {
    if (this.running || this.status === 'completed' || this.status === 'aborted')
      return Promise.reject(new Drive115Error('任务不能重复启动', Drive115ErrorCode.Unknown))
    this.controller = new AbortController()
    this.running = this.run().catch((error) => {
      this.stateChanged(this.controller.signal.aborted ? 'paused' : 'failed')
      throw toDrive115Error(error)
    }).finally(() => { this.running = undefined })
    return this.running
  }

  async pause() {
    this.controller.abort()
    if (!this.running && this.status !== 'completed' && this.status !== 'aborted')
      this.stateChanged('paused')
    await this.running?.catch(() => undefined)
  }

  async abort() {
    await this.pause()
    if (this.status === 'completed')
      return
    if (this.checkpoint) {
      await this.options.client.account(this.options.userid)
      if (this.checkpoint.phase !== 'uploading') {
        const pickcode = await this.options.client.registered(this.checkpoint)
        if (pickcode) {
          this.checkpoint.pickcode = pickcode
          this.checkpoint.phase = 'completed'
          await this.save()
          this.stateChanged('completed')
          return
        }
        throw new Drive115Error('登记结果尚未确认，请核对后重试', Drive115ErrorCode.DecodeError)
      }
      const credentials = await this.options.client.credentials()
      await this.options.client.transfer(this.checkpoint, credentials, 'DELETE', { uploadId: this.checkpoint.uploadId })
    }
    this.stateChanged('aborted')
  }

  private stateChanged(state: UploadState) {
    this.status = state
    this.options.onState?.(state)
  }

  private async save() {
    if (this.checkpoint)
      await this.options.onCheckpoint?.(structuredClone(this.checkpoint))
  }

  private async run(): Promise<RegisteredUpload> {
    const signal = this.controller.signal
    if (this.checkpoint && this.checkpoint.phase !== 'uploading') {
      this.stateChanged('registering')
      await this.options.onStage?.('registering')
      const result = await MultipartUpload.confirm(this.checkpoint, this.options.client, signal)
      if (result) {
        this.checkpoint.pickcode = result.pickcode
        this.checkpoint.phase = 'completed'
        await this.save()
        this.stateChanged('completed')
        return result
      }
    }
    this.stateChanged('hashing')
    await this.options.onStage?.('hashing')
    const hash = await MultipartUpload.fingerprint(this.options.source, signal, this.onProgress)
    if ((this.checkpoint && this.checkpoint.sha1 !== hash) || (this.options.expectedSha1 && this.options.expectedSha1 !== hash))
      throw new Drive115Error('所选文件内容与原上传文件不一致', Drive115ErrorCode.DecodeError)
    await this.options.onFingerprint?.(hash)
    signal.throwIfAborted()
    if (!this.checkpoint) {
      await this.options.onStage?.('initializing')
      const params = { filename: this.options.filename, userid: this.options.userid, target: this.options.target, filesize: this.options.source.size, fileid: hash }
      let result: Initialized = await this.options.client.initialize(params, signal)
      if (result.status === 7) {
        signal.throwIfAborted()
        const range = /^(\d+)-(\d+)$/.exec(result.sign_check ?? '')
        const start = Number(range?.[1])
        const end = Number(range?.[2])
        if (!range || !result.sign_key || !Number.isSafeInteger(end) || start > end || end >= this.options.source.size)
          throw new Drive115Error('上传摘要校验范围无效', Drive115ErrorCode.DecodeError)
        const challenge: FileSource = { size: end + 1 - start, read: (offset, length) => this.options.source.read(start + offset, length) }
        result = await this.options.client.initialize({ ...params, sign_key: result.sign_key, sign_val: await MultipartUpload.fingerprint(challenge, signal) }, signal)
      }
      if (result.status === 2 && result.pickcode) {
        this.stateChanged('completed')
        return { pickcode: result.pickcode, sha1: hash, instant: true }
      }
      if (result.status !== 1 || !result.pickcode || !result.bucket || !result.object || !result.callback)
        throw new Drive115Error('上传初始化未成功', Drive115ErrorCode.Unknown)
      const info = { bucket: result.bucket, object: result.object }
      await this.options.onStage?.('creating-multipart')
      /** 115 登记回调依赖 OSS 计算整文件 SHA-1，分片必须按顺序上传。 */
      const { response, credentials } = await this.withCredentials(await this.options.client.credentials(signal), token =>
        this.options.client.transfer(info, token, 'POST', { 'uploads': '', 'sequential': '', 'x-oss-enable-sha1': '' }, { signal }))
      const id = (await response.text()).match(/<UploadId>([^<]+)<\/UploadId>/)?.[1]
      if (!id)
        throw new Drive115Error('缺少分片会话标识', Drive115ErrorCode.DecodeError)
      this.checkpoint = { version: 1, ...params, sha1: hash, ...info, pickcode: result.pickcode, callback: result.callback, uploadId: id, partSize: Math.max(8 * 1024 * 1024, Math.ceil(params.filesize / 10000)), parts: [], phase: 'uploading' }
      await this.save()
      signal.throwIfAborted()
      return this.send(credentials, false)
    }
    signal.throwIfAborted()
    await this.options.onStage?.('initializing')
    await this.options.client.account(this.options.userid, signal)
    return this.send(await this.options.client.credentials(signal), true)
  }

  /** 创建与合并不可盲目重放，只在 OSS 明确拒绝过期凭据时重试一次。 */
  private async withCredentials(credentials: StsToken, send: (token: StsToken) => Promise<Response>) {
    const { signal } = this.controller
    const { client } = this.options
    signal.throwIfAborted()
    if (Date.parse(credentials.Expiration) < Date.now() + 60_000)
      credentials = await client.credentials(signal)
    signal.throwIfAborted()
    try {
      return { response: await send(credentials), credentials }
    }
    catch (error) {
      signal.throwIfAborted()
      const failure = toDrive115Error(error)
      if (!['SecurityTokenExpired', 'ExpiredToken'].includes(failure.ossCode || '') || !client.shouldRetryTransfer(failure))
        throw failure
      credentials = await client.credentials(signal)
      signal.throwIfAborted()
      return { response: await send(credentials), credentials }
    }
  }

  private async send(credentials: StsToken, restore: boolean): Promise<RegisteredUpload> {
    const session = this.checkpoint!
    const signal = this.controller.signal
    const count = Math.max(1, Math.ceil(session.filesize / session.partSize))
    await this.options.onStage?.('uploading')
    const readPart = async (number: number) => {
      signal.throwIfAborted()
      const offset = (number - 1) * session.partSize
      const length = Math.min(session.partSize, session.filesize - offset)
      const data = await this.options.source.read(offset, length)
      signal.throwIfAborted()
      if (data.length !== length)
        throw new Drive115Error('本地文件读取不完整', Drive115ErrorCode.DecodeError)
      return data
    }
    const listParts = async (after = 0) => {
      const parts: PartState[] = []
      const seen = new Set<number>()
      const paginationSignal = uploadPaginationSignal(signal)
      let marker = after ? String(after) : ''
      let page = 0
      do {
        if (page++ >= MAX_UPLOAD_PAGINATION_PAGES)
          throw new Drive115Error('分片分页超过页数上限', Drive115ErrorCode.DecodeError)
        paginationSignal.throwIfAborted()
        const response = await this.options.client.transfer(session, credentials, 'GET', { uploadId: session.uploadId, ...(marker ? { 'part-number-marker': marker } : {}) }, { signal: paginationSignal })
        const xml = await response.text()
        paginationSignal.throwIfAborted()
        const uploadId = xml.match(/<UploadId>([^<]*)<\/UploadId>/)?.[1]
        if (uploadId !== undefined && uploadId !== session.uploadId)
          throw new Drive115Error('分片会话标识不匹配', Drive115ErrorCode.DecodeError)
        for (const match of xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g)) {
          const number = Number(match[1].match(/<PartNumber>(\d+)<\/PartNumber>/)?.[1])
          const size = Number(match[1].match(/<Size>(\d+)<\/Size>/)?.[1])
          const etag = match[1].match(/<ETag>([^<]+)<\/ETag>/)?.[1]?.trim().replace(/&quot;/g, '"').replace(/&amp;/g, '&')
          if (!Number.isSafeInteger(number) || number < 1 || number > count || seen.has(number) || size !== Math.min(session.partSize, session.filesize - (number - 1) * session.partSize) || !etag)
            throw new Drive115Error('服务端分片记录无效', Drive115ErrorCode.DecodeError)
          seen.add(number)
          parts.push({ partNumber: number, size, etag })
        }
        const next = xml.includes('<IsTruncated>true</IsTruncated>') ? xml.match(/<NextPartNumberMarker>(\d+)<\/NextPartNumberMarker>/)?.[1] : ''
        if (next === undefined || (next && (Number(next) <= Number(marker) || Number(next) > count)))
          throw new Drive115Error('分片分页响应无效', Drive115ErrorCode.DecodeError)
        marker = next
      } while (marker)
      return parts
    }
    if (restore) {
      const parts = await listParts()
      const saved = new Map(session.parts.map(part => [part.partNumber, part]))
      for (const part of parts) {
        const receipt = saved.get(part.partNumber)
        const confirmed = receipt?.confirmed === true && receipt.size === part.size && receipt.etag === part.etag
        if (!confirmed && !matchesListedPart(part, await readPart(part.partNumber))) {
          session.parts = parts.filter(item => item.confirmed)
          await this.save()
          throw new Drive115Error('无法确认服务端分片与本地文件一致，请重新上传', Drive115ErrorCode.UnverifiedUploadPart)
        }
        part.confirmed = true
      }
      session.parts = parts
      await this.save()
    }
    this.stateChanged('uploading')
    const confirmed = session.parts.reduce((sum, part) => sum + part.size, 0)
    this.onProgress?.({ completed: confirmed, total: session.filesize, percent: session.filesize ? confirmed / session.filesize * 100 : 0 })
    for (let number = 1; number <= count; number++) {
      signal.throwIfAborted()
      if (session.parts.some(part => part.partNumber === number))
        continue
      const data = await readPart(number)
      const send = async (): Promise<Response> => {
        for (let attempt = 0; ; attempt++) {
          signal.throwIfAborted()
          if (Date.parse(credentials.Expiration) < Date.now() + 60000)
            credentials = await this.options.client.credentials(signal)
          try {
            return await this.options.client.transfer(session, credentials, 'PUT', { partNumber: String(number), uploadId: session.uploadId }, { signal, body: new Blob([data as BlobPart]), headers: { 'Content-Type': 'application/octet-stream' } })
          }
          catch (error) {
            signal.throwIfAborted()
            const failure = toDrive115Error(error)
            if (attempt >= 2 || (failure.statusCode && !failure.retryable) || !this.options.client.shouldRetryTransfer(failure))
              throw failure
            if (failure.ossCode === 'SecurityTokenExpired' || failure.ossCode === 'ExpiredToken')
              credentials = await this.options.client.credentials(signal)
            await new Promise<void>((resolve) => {
              setTimeout(resolve, 250 * 2 ** attempt)
            })
          }
        }
      }
      const response = await send()
      let etag = response.headers.get('etag')
      if (!etag) {
        const part = (await listParts(number - 1)).find(part => part.partNumber === number)
        if (!part)
          throw new Drive115Error('分片响应缺少 ETag', Drive115ErrorCode.DecodeError)
        if (!matchesListedPart(part, data))
          throw new Drive115Error('无法确认服务端分片与本地文件一致', Drive115ErrorCode.DecodeError)
        etag = part.etag
      }
      session.parts.push({ partNumber: number, size: data.length, etag, confirmed: true })
      await this.save()
      const completed = session.parts.reduce((sum, part) => sum + part.size, 0)
      this.onProgress?.({ completed, total: session.filesize, percent: session.filesize ? completed / session.filesize * 100 : 100 })
    }
    signal.throwIfAborted()
    this.stateChanged('registering')
    await this.options.onStage?.('registering')
    session.phase = 'registering'
    await this.save()
    const base64 = (value: string) => btoa(String.fromCharCode(...new TextEncoder().encode(value)))
    const { response } = await this.withCredentials(credentials, token => this.options.client.transfer(session, token, 'POST', { uploadId: session.uploadId }, {
      headers: { 'Content-Type': 'application/xml', 'x-oss-callback': base64(session.callback.callback), 'x-oss-callback-var': base64(session.callback.callback_var) },
      body: `<CompleteMultipartUpload>${session.parts.sort((a, b) => a.partNumber - b.partNumber).map(part => `<Part><PartNumber>${part.partNumber}</PartNumber><ETag>${part.etag.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</ETag></Part>`).join('')}</CompleteMultipartUpload>`,
    }))
    const registered = normalizeResponse<SampleCompleteUpload>(await parseJsonResponse(response), undefined, response)
    if (!registered.state || !registered.data?.file_id || !registered.data.pick_code
      || registered.data.sha1?.toUpperCase() !== session.sha1 || Number(registered.data.file_size) !== session.filesize
      || `U_1_${registered.data.cid}` !== session.target) {
      throw new Drive115Error('网盘登记未确认，请核对目标目录', Drive115ErrorCode.DecodeError)
    }
    session.pickcode = registered.data.pick_code
    session.phase = 'completed'
    await this.save()
    this.stateChanged('completed')
    return { pickcode: session.pickcode, sha1: session.sha1, instant: false }
  }
}
