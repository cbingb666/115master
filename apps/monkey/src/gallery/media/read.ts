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
  interactive?: boolean | (() => boolean)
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

interface Job { kind: GalleryRequest['kind'] | 'decode', video: string, scope?: string, interactive?: GalleryRequest['interactive'] }

const DEFAULT_IMAGE_POLICY = { concurrency: 1, intervalMs: 1000 }
const DMM_IMAGE_HOST = 'pics.dmm.co.jp'
/** 仅对实测的图片主机调整节拍，自定义来源和其他图床沿用保守值。 */
const IMAGE_HOST_POLICIES = new Map([
  ['www.javbus.com', { concurrency: 1, intervalMs: 500 }],
  [DMM_IMAGE_HOST, { concurrency: 1, intervalMs: 500 }],
])
const IMAGE_COOLDOWN_MS = 30_000

function imagePolicy(host: string) {
  return IMAGE_HOST_POLICIES.get(host) ?? DEFAULT_IMAGE_POLICY
}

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
  private pending = new Map<() => void, Job>()
  private running = new Set<Job>()
  private blocked = new Set<Job['kind']>()
  private paused = false

  private imageStarts = new Map<string, { nextAt: number, wake?: ReturnType<typeof setTimeout> }>()
  /** 每页仅缩短 DMM 实测的四张图之间的三个间隔，队列清空后也不重置。 */
  private remainingDmmShortIntervals = 3

  constructor(private retryAt = new Map<string, number>(), private paceImages = false) {}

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
    const url = new URL(request.url)
    /** 在线图片跨来源、协议和端口共享同一主机的额度，其他请求仍按 origin 隔离。 */
    const paced = this.paceImages && isImageKind(kind)
    const scope = paced ? url.hostname.toLowerCase().replace(/\.+$/, '') : url.origin
    return this.schedule({ kind, video, scope, interactive: request.interactive }, active, () => {
      const deadline = this.retryAt.get(scope) ?? 0
      const delay = deadline - Date.now()
      if (delay > 0) {
        const error = new GalleryReadError('http', 429, String(Math.ceil(delay / 1000)))
        error.retryAt = deadline
        throw error
      }
      if (paced) {
        let { intervalMs } = imagePolicy(scope)
        if (scope === DMM_IMAGE_HOST && this.remainingDmmShortIntervals > 0) {
          this.remainingDmmShortIntervals--
          intervalMs = 400
        }
        this.imageStarts.set(scope, { nextAt: Date.now() + intervalMs })
      }
      return this.transfer(request, active).catch((cause: unknown) => {
        const transient = this.paceImages && !active.aborted
          && (cause instanceof TypeError || (cause instanceof DOMException && cause.name === 'TimeoutError'))
        const error = transient ? new GalleryReadError('http', 503) : cause
        const status = error instanceof GalleryReadError ? error.status : undefined
        if (error instanceof GalleryReadError && (status === 429
          || (this.paceImages && ([401, 403, 405, 418].includes(status ?? 0) || (status ?? 0) >= 500)))) {
          const value = error.retryAfter?.trim() ?? ''
          const until = /^\d+$/.test(value) ? Date.now() + Number(value) * 1000 : Date.parse(value)
          const retry = Math.max(Number.isFinite(until) ? until : 0, Date.now() + (this.paceImages || !Number.isFinite(until) ? IMAGE_COOLDOWN_MS : 0))
          error.retryAt = Math.max(this.retryAt.get(scope) ?? 0, retry)
          this.retryAt.set(scope, error.retryAt)
        }
        throw error
      })
    })
  }

  private pump() {
    const now = Date.now()
    for (const [host, start] of this.imageStarts) {
      if (start.nextAt <= now) {
        clearTimeout(start.wake)
        this.imageStarts.delete(host)
      }
    }
    const priority = ({ interactive }: Job) => Number(typeof interactive === 'function' ? interactive() : !!interactive)
    const jobs = [...this.pending].sort(([, a], [, b]) => priority(b) - priority(a))
    for (const [start] of jobs)
      start()
  }

  private hasSlot({ kind, video, scope }: Job) {
    const running = [...this.running]
    if (kind === 'decode')
      return running.filter(job => job.kind === 'decode').length < 2

    if (kind === 'metadata')
      return running.filter(job => job.kind === 'metadata').length < 8

    if (isImageKind(kind)) {
      const images = running.filter(job => isImageKind(job.kind))
      if (images.length >= 6)
        return false
      if (this.paceImages && scope) {
        // 冷却中的任务直接返回 retryAt，不占用网络名额或推进下一次启动时间。
        if ((this.retryAt.get(scope) ?? 0) > Date.now())
          return true
        if (images.filter(job => job.scope === scope).length >= imagePolicy(scope).concurrency)
          return false
        const start = this.imageStarts.get(scope)
        const delay = (start?.nextAt ?? 0) - Date.now()
        if (start && delay > 0) {
          start.wake ??= setTimeout(() => {
            start.wake = undefined
            this.pump()
          }, delay)
          return false
        }
        return true
      }
      return !scope || images.filter(job => job.scope === scope).length < 3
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
      this.pending.set(run, job)
      this.pump()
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
      if (this.paceImages && response.ok && /\btext\/html\b/i.test(response.headers.get('content-type') ?? ''))
        throw new GalleryReadError('http', 403, response.headers.get('retry-after') ?? undefined)
      const expected = expectedLength(response, request, limit)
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

export const onlineArtworkPool = new GalleryPool(undefined, true)
