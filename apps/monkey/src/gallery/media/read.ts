import { GMRequestInstance } from '@/utils/request/gmRequest'

const KiB = 1024
const MiB = 1024 * KiB
export const IMAGE_CACHE_BYTES = 32 * MiB
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

export function isRedirectStatus(status: number) {
  return REDIRECT_STATUSES.has(status)
}

export interface GalleryRequest {
  url: string
  online?: boolean
  /** 可选图片或元数据防盗链 Referer（如豆瓣图床要求 https://m.douban.com/），仅经 GM_xmlhttpRequest 匿名发送。 */
  referer?: string
  /** 已授权的编号查询。身份信息只在客户端闭包内存在，不能沿用到配图。 */
  send?: (signal: AbortSignal) => Promise<Response>
  kind: 'directory' | 'metadata' | 'nfo' | 'poster' | 'still' | 'source' | 'playlist' | 'segment'
  signal?: AbortSignal
  init?: RequestInit
  size?: number
  limit?: number
  range?: { start: number, end: number }
}

export interface GalleryResponse {
  bytes: Uint8Array<ArrayBuffer>
  headers: Headers
  status: number
}

export type GalleryRead = (request: GalleryRequest) => Promise<GalleryResponse>

export class GalleryReadError extends Error {
  retryAt?: number
  constructor(
    readonly code: 'cache' | 'range' | 'length' | 'unsafe' | 'http' | 'redirect',
    readonly status?: number,
    readonly retryAfter?: string,
    readonly location?: string,
  ) {
    super(code)
  }
}

function requestLimit({ kind, range, size, limit }: GalleryRequest) {
  if (range || kind === 'segment') {
    if (!range || kind !== 'segment' || !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end)
      || range.start < 0 || range.end < range.start || !Number.isSafeInteger(range.end - range.start + 1)) {
      throw new GalleryReadError('range')
    }
    return range.end - range.start + 1
  }
  if (kind === 'nfo')
    limit = Math.min(limit ?? 2 * MiB, 2 * MiB)
  if (kind === 'poster' || kind === 'still')
    limit = Math.min(limit ?? 3 * MiB, IMAGE_CACHE_BYTES)
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit <= 0))
    throw new GalleryReadError('length')
  if (size !== undefined && (!Number.isSafeInteger(size) || size <= 0 || (limit !== undefined && size > limit)))
    throw new GalleryReadError('length')
  return size ?? limit
}

function expectedLength(response: Response, { range, size }: GalleryRequest, limit: number | undefined) {
  const { headers, status } = response
  if (response.type === 'opaqueredirect')
    throw new GalleryReadError('redirect')
  if (response.redirected || response.type === 'opaque')
    throw new GalleryReadError('unsafe')
  if (isRedirectStatus(status))
    throw new GalleryReadError('redirect', status, undefined, headers.get('location') ?? undefined)
  if (!response.ok)
    throw new GalleryReadError('http', status, headers.get('retry-after') ?? undefined)
  if (!response.body)
    throw new GalleryReadError('unsafe')
  const raw = headers.get('content-length')
  const length = raw === null ? undefined : /^\d+$/.test(raw) ? Number(raw) : Number.NaN
  if (length !== undefined && (!Number.isSafeInteger(length) || (limit !== undefined && length > limit)))
    throw new GalleryReadError('length')
  const compressed = ![null, 'identity'].includes(headers.get('content-encoding'))
  if (range) {
    if (status !== 206 || compressed)
      throw new GalleryReadError('range')
    const contentRange = headers.get('content-range')
    if (contentRange === null) {
      if (!length)
        throw new GalleryReadError('range')
      return length
    }
    const match = contentRange.match(/^bytes (\d+)-(\d+)\/(\d+)$/i)
    const total = Number(match?.[3])
    const end = Math.min(range.end, total - 1)
    if (!Number.isSafeInteger(total)
      || Number(match?.[1]) !== range.start || Number(match?.[2]) !== end
      || end < range.start || (length !== undefined && length !== end - range.start + 1)) {
      throw new GalleryReadError('range')
    }
    return end - range.start + 1
  }
  if (status !== 200)
    throw new GalleryReadError('http', status, headers.get('retry-after') ?? undefined)
  if (!compressed && size !== undefined && length !== undefined && length !== size)
    throw new GalleryReadError('length')
  return size ?? (compressed ? undefined : length)
}

interface Job { kind: GalleryRequest['kind'] | 'decode', video: string, origin?: string }

function isDriveIoKind(kind: Job['kind']): boolean {
  return kind === 'directory' || kind === 'nfo' || kind === 'source' || kind === 'playlist' || kind === 'segment'
}

function isImageKind(kind: Job['kind']): boolean {
  return kind === 'poster' || kind === 'still'
}

/** 已读满时只等流关闭。分块结束标志可能稍后到达，不能再读一个字节探测。 */
async function confirmEnd(closed: Promise<void>, signal: AbortSignal) {
  let timer: ReturnType<typeof setTimeout>
  let abort: () => void
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new GalleryReadError('length')), 500)
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    await Promise.race([closed, limit])
  }
  finally {
    clearTimeout(timer!)
    signal.removeEventListener('abort', abort!)
  }
}

/** 每页一个队列。请求和解码器实际退出后才释放并发名额。 */
export class GalleryPool {
  private pending = new Set<() => void>()
  private running = new Set<Job>()
  private blocked = new Set<Job['kind']>()
  private paused = false

  constructor(private retryAt = new Map<string, number>()) {}

  configure(paused: boolean) {
    this.paused = paused
    this.pump()
  }

  decode<T>(signal: AbortSignal, run: () => Promise<T>) {
    return this.schedule({ kind: 'decode', video: '' }, signal, run)
  }

  read(request: GalleryRequest, video: string, signal: AbortSignal) {
    const { kind, init } = request
    const signals = [signal]
    if (request.signal)
      signals.push(request.signal)
    if (init?.signal)
      signals.push(init.signal)
    const active = AbortSignal.any(signals)
    const origin = new URL(request.url).origin
    return this.schedule({ kind, video, origin }, active, () => {
      const deadline = this.retryAt.get(origin) ?? 0
      const delay = deadline - Date.now()
      if (delay > 0) {
        const error = new GalleryReadError('http', 429, String(Math.ceil(delay / 1000)))
        error.retryAt = deadline
        throw error
      }
      return this.transfer(request, active).catch((error) => {
        if (error instanceof GalleryReadError && error.status === 429) {
          const value = error.retryAfter?.trim() ?? ''
          const until = /^\d+$/.test(value) ? Date.now() + Number(value) * 1000 : Date.parse(value)
          const retry = Number.isFinite(until) ? until : Date.now() + 30_000
          error.retryAt = Math.max(this.retryAt.get(origin) ?? 0, retry)
          this.retryAt.set(origin, error.retryAt)
        }
        throw error
      })
    })
  }

  private pump() {
    for (const start of this.pending)
      start()
  }

  /**
   * 三层舱壁隔离：
   * - 解码池：并发 ≤ 2
   * - 舱壁 A（115 网盘 I/O 池：directory / nfo / source / playlist / segment）：总并发 ≤ 4，directory ≤ 2，nfo ≤ 2，segment ≤ 2 且同视频互斥
   * - 舱壁 B（外部元数据池：metadata）：与网盘 I/O 和图片池彻底隔离，由上层分源限流桶控制各源速率，总上限 8
   * - 舱壁 C（图片加载池：poster / still）：总并发 ≤ 6，单域名图床 ≤ 3
   */
  private hasSlot({ kind, video, origin }: Job) {
    const running = [...this.running]
    if (kind === 'decode')
      return running.filter(job => job.kind === 'decode').length < 2

    if (kind === 'metadata')
      return running.filter(job => job.kind === 'metadata').length < 8

    if (isImageKind(kind)) {
      const images = running.filter(job => isImageKind(job.kind))
      if (images.length >= 6)
        return false
      if (origin && images.filter(job => job.origin === origin).length >= 3)
        return false
      return true
    }

    if (isDriveIoKind(kind)) {
      const driveIo = running.filter(job => isDriveIoKind(job.kind))
      if (driveIo.length >= 4)
        return false
      const same = driveIo.filter(job => job.kind === kind)
      if (kind === 'directory')
        return same.length < 2
      if (kind === 'nfo')
        return same.length < 2
      if (kind === 'segment')
        return same.length < 2 && same.every(job => job.video !== video)
      return true
    }

    return true
  }

  private schedule<T>(job: Job, signal: AbortSignal, start: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const pending = this.pending
      const run = () => {
        if (this.paused || !this.hasSlot(job))
          return
        try {
          signal.throwIfAborted()
          if (this.blocked.has(job.kind))
            throw new GalleryReadError('unsafe')
          const result = start()
          this.running.add(job)
          void result.finally(() => {
            this.running.delete(job)
            this.pump()
          }).then(resolve, reject)
        }
        catch (error) {
          reject(error)
        }
        this.pending.delete(run)
        signal.removeEventListener('abort', abort)
      }
      function abort() {
        pending.delete(run)
        reject(signal.reason)
      }
      signal.throwIfAborted()
      signal.addEventListener('abort', abort, { once: true })
      this.pending.add(run)
      run()
    })
  }

  private async transfer(request: GalleryRequest, active: AbortSignal) {
    const limit = requestLimit(request)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new DOMException('读取超时', 'TimeoutError')), 5000)
    const signal = AbortSignal.any([active, controller.signal])
    let response: Response | undefined
    let reader: ReadableStreamDefaultReader<Uint8Array> | ReadableStreamBYOBReader | undefined
    try {
      const headers = new Headers(request.init?.headers)
      headers.delete('Range')
      if (request.range)
        headers.set('Range', `bytes=${request.range.start}-${request.range.end}`)
      if (request.send) {
        response = await request.send(signal)
      }
      else if (request.online) {
        response = await GMRequestInstance.get(request.url, {
          credentials: 'omit',
          signal,
          redirect: request.kind === 'metadata' ? 'manual' : 'error',
          responseType: 'arraybuffer',
          maxResponseBytes: limit,
          cache: 'no-cache',
          ...(request.referer ? { headers: { Referer: request.referer } } : {}),
        })
      }
      else {
        response = await fetch(request.url, {
          credentials: 'omit',
          ...request.init,
          signal,
          headers,
          redirect: 'error',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
        })
      }
      signal.throwIfAborted()
      const expected = expectedLength(response, request, limit)
      /** 限长资源用指定大小的缓冲区读取，避免收到超长尾块。 */
      let received = 0
      const body = response.body!
      let next: () => Promise<ReadableStreamReadResult<Uint8Array>>
      try {
        if (response.url && limit !== undefined) {
          const bounded = body.getReader({ mode: 'byob' })
          reader = bounded
          next = () => bounded.read(new Uint8Array(Math.min(64 * KiB, limit - received)))
        }
        else {
          const local = body.getReader()
          reader = local
          next = () => local.read()
        }
      }
      catch {
        this.blocked.add(request.kind)
        throw new GalleryReadError('unsafe')
      }
      const chunks: Uint8Array[] = []
      while (received !== limit) {
        const { done, value } = await next()
        if (done)
          break
        received += value.byteLength
        if ((limit !== undefined && received > limit) || (expected !== undefined && received > expected))
          throw new GalleryReadError('length')
        signal.throwIfAborted()
        chunks.push(value)
      }
      if (received === limit)
        await confirmEnd(reader.closed, signal)
      signal.throwIfAborted()
      if (expected !== undefined && received !== expected)
        throw new GalleryReadError('length')
      const bytes = new Uint8Array(received)
      let offset = 0
      for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
      }
      return { bytes, headers: response.headers, status: response.status }
    }
    catch (error) {
      const reason = signal.aborted ? signal.reason : error
      controller.abort()
      await (reader ?? response?.body)?.cancel().catch(() => {})
      throw reason
    }
    finally {
      clearTimeout(timer)
      reader?.releaseLock()
    }
  }
}
