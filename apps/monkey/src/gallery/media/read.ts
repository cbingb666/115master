const KiB = 1024
export const ROUND_BYTES = 3072 * KiB
const SEGMENT_BYTES = 376 * KiB

export interface GalleryRequest {
  url: string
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
    readonly code: 'budget' | 'range' | 'length' | 'unsafe' | 'http',
    readonly status?: number,
    readonly retryAfter?: string,
  ) {
    super(code)
  }
}

export class GalleryBudget {
  received = 0
  reserved = 0
  tail = 0
  constructor(readonly capacity = ROUND_BYTES) {}

  get remaining() {
    return Math.max(0, this.capacity - this.received - this.reserved)
  }
}

function reservation({ kind, range, size, limit = ROUND_BYTES }: GalleryRequest, budget: GalleryBudget) {
  if (range || kind === 'segment') {
    if (!range || kind !== 'segment' || !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end)
      || range.start < 0 || range.end < range.start || range.end - range.start >= SEGMENT_BYTES) {
      throw new GalleryReadError('range')
    }
    size = range.end - range.start + 1
  }
  if (kind === 'nfo')
    limit = Math.min(limit, 2048 * KiB)
  if (!Number.isSafeInteger(limit) || limit <= 0 || (size !== undefined && (!Number.isSafeInteger(size) || size < 0 || size > limit)))
    throw new GalleryReadError('budget')
  const amount = size ?? Math.min(limit, budget.remaining)
  if (amount > budget.remaining || amount === 0 || (size === undefined && amount < limit && budget.reserved)) {
    if (budget.reserved)
      return
    throw new GalleryReadError('budget')
  }
  return amount
}

function expectedLength(response: Response, { range, size }: GalleryRequest, amount: number) {
  const { headers, status } = response
  if (response.redirected || response.type === 'opaque')
    throw new GalleryReadError('unsafe')
  if (!response.ok)
    throw new GalleryReadError('http', status, headers.get('retry-after') ?? undefined)
  if (!response.body)
    throw new GalleryReadError('unsafe')
  const raw = headers.get('content-length')
  const length = raw === null ? undefined : /^\d+$/.test(raw) ? Number(raw) : Number.NaN
  if (length !== undefined && (!Number.isSafeInteger(length) || length > amount))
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

interface Job { kind: GalleryRequest['kind'] | 'decode', video: string }

/** 已读满时只等流关闭。分块结束标志可能稍后到达，不能再读一个字节探测。 */
async function confirmEnd(closed: Promise<void>, signal: AbortSignal) {
  let timer: ReturnType<typeof setTimeout>
  let abort: () => void
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new GalleryReadError('budget')), 500)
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

/** 每页一个队列。取消中的请求、解码器和未结算预留都等实际退出后再释放。 */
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

  read(request: GalleryRequest, budget: GalleryBudget, video: string, signal: AbortSignal) {
    const { kind, init } = request
    const signals = [signal]
    if (request.signal)
      signals.push(request.signal)
    if (init?.signal)
      signals.push(init.signal)
    const active = AbortSignal.any(signals)
    return this.schedule({ kind, video }, active, () => {
      const origin = new URL(request.url).origin
      const deadline = this.retryAt.get(origin) ?? 0
      const delay = deadline - Date.now()
      if (delay > 0) {
        const error = new GalleryReadError('http', 429, String(Math.ceil(delay / 1000)))
        error.retryAt = deadline
        throw error
      }
      const amount = reservation(request, budget)
      if (!amount)
        return
      budget.reserved += amount
      return this.transfer(request, active, budget, amount).catch((error) => {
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

  private hasSlot({ kind, video }: Job) {
    const running = [...this.running]
    if (kind === 'decode')
      return running.filter(job => job.kind === 'decode').length < 2
    if (running.filter(job => job.kind !== 'decode').length >= 4)
      return false
    const same = running.filter(job => job.kind === kind)
    if (kind === 'nfo')
      return !same.length
    if (kind === 'segment')
      return same.length < 2 && same.every(job => job.video !== video)
    return true
  }

  private schedule<T>(job: Job, signal: AbortSignal, start: () => Promise<T> | undefined): Promise<T> {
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
          if (!result)
            return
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

  private async transfer(request: GalleryRequest, active: AbortSignal, budget: GalleryBudget, amount: number) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new DOMException('读取超时', 'TimeoutError')), 5000)
    const signal = AbortSignal.any([active, controller.signal])
    let left = amount
    let response: Response | undefined
    let reader: ReadableStreamDefaultReader<Uint8Array> | ReadableStreamBYOBReader | undefined
    try {
      const headers = new Headers(request.init?.headers)
      headers.delete('Range')
      if (request.range)
        headers.set('Range', `bytes=${request.range.start}-${request.range.end}`)
      response = await fetch(request.url, {
        credentials: 'omit',
        ...request.init,
        signal,
        headers,
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      })
      signal.throwIfAborted()
      const expected = expectedLength(response, request, amount)
      /** 真实网络响应必须支持调用方指定缓冲区，避免浏览器一次交付任意大小的尾块。 */
      const body = response.body!
      let next: () => Promise<ReadableStreamReadResult<Uint8Array>>
      try {
        if (response.url) {
          const bounded = body.getReader({ mode: 'byob' })
          reader = bounded
          next = () => bounded.read(new Uint8Array(Math.min(64 * KiB, left)))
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
      while (left > 0) {
        const { done, value } = await next()
        if (done)
          break
        const used = Math.min(value.byteLength, left)
        const tail = value.byteLength - used
        budget.received += value.byteLength
        budget.reserved -= used
        left -= used
        budget.tail += tail
        if (tail > 64 * KiB || budget.tail > 256 * KiB) {
          this.blocked.add(request.kind)
          throw new GalleryReadError('unsafe')
        }
        if (tail || (expected !== undefined && amount - left > expected))
          throw new GalleryReadError(tail ? 'budget' : 'length')
        signal.throwIfAborted()
        chunks.push(value)
      }
      if (!left)
        await confirmEnd(reader.closed, signal)
      signal.throwIfAborted()
      if (expected !== undefined && amount - left !== expected)
        throw new GalleryReadError('length')
      const bytes = new Uint8Array(amount - left)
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
      budget.reserved -= left
      reader?.releaseLock()
    }
  }
}
