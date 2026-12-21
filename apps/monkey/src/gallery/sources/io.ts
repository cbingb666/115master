import type { GalleryImage, GalleryRequest, OriginVerificationState, SourceContext } from './types'
import { Share } from '@115master/drive115'
import { GalleryReadError, isRedirectStatus } from '../media/read'
import { createOriginVerificationState, SourceError } from './types'

export const WEB_API = Share.CONSTANT.URL_115.WEB_API
const MiB = 1024 * 1024
const NFO_LIMIT = 2 * MiB

export function untilAbort<T>(value: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted)
      abort()
    value.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

export function sourceClock() {
  let pausedAt: number | undefined
  let elapsedPause = 0
  const isPaused = () => pausedAt !== undefined
  const now = () => (pausedAt ?? Date.now()) - elapsedPause
  const checks = new Set<() => void>()
  function pause(value: boolean) {
    if (value && pausedAt === undefined)
      pausedAt = Date.now()
    if (!value && pausedAt !== undefined) {
      elapsedPause += Date.now() - pausedAt
      pausedAt = undefined
    }
    checks.forEach(check => check())
  }
  async function within<T>(end: number, signal: AbortSignal, start: (signal: AbortSignal) => Promise<T>) {
    const timeout = new AbortController()
    const active = AbortSignal.any([signal, timeout.signal])
    let timer: ReturnType<typeof setTimeout>
    function check() {
      clearTimeout(timer)
      if (pausedAt === undefined)
        timer = setTimeout(() => timeout.abort(timeoutError()), Math.max(0, end - now()))
    }
    while (isPaused()) {
      let resume!: () => void
      const pending = new Promise<void>((resolve) => {
        resume = resolve
        checks.add(resume)
      })
      try {
        await untilAbort(pending, active)
      }
      finally {
        checks.delete(resume)
      }
    }
    if (now() >= end)
      throw timeoutError()
    checks.add(check)
    check()
    try {
      active.throwIfAborted()
      const result = await untilAbort(start(active), active)
      active.throwIfAborted()
      if (now() > end)
        throw timeoutError()
      return result
    }
    finally {
      checks.delete(check)
      clearTimeout(timer!)
    }
  }
  return { pause, now, within }
}

function timeoutError() {
  return new SourceError('unavailable', undefined, '请求超时')
}

function retryTime(header?: string) {
  if (header && /^\d+$/.test(header))
    return Date.now() + Number(header) * 1000
  const date = Date.parse(header ?? '')
  return date > Date.now() ? date : Date.now() + 30000
}

export function createIO(
  session: AbortSignal,
  clock: ReturnType<typeof sourceClock>,
  invalidate?: (origin: string) => void,
  verification: OriginVerificationState = createOriginVerificationState(),
) {
  const limited = new Map<string, number>()
  async function request(ctx: SourceContext, req: GalleryRequest) {
    const signal = AbortSignal.any([session, ctx.signal])
    signal.throwIfAborted()
    const origin = new URL(req.url).origin
    const retryAt = limited.get(origin)
    if (retryAt && retryAt > Date.now())
      throw new SourceError('unavailable', retryAt)
    try {
      const response = await clock.within(clock.now() + 5000, signal, active => ctx.read({
        ...req,
        signal: active,
        init: {
          credentials: origin === WEB_API && (req.kind === 'directory' || req.kind === 'nfo') ? 'include' : 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
        },
      }))
      if (isRedirectStatus(response.status))
        throw new GalleryReadError('redirect', response.status, undefined, response.headers.get('location') ?? undefined)
      if (response.status !== 200)
        throw Object.assign(new Error('资料请求失败'), { status: response.status, retryAfter: response.headers.get('retry-after') })
      if (response.bytes.byteLength > (req.limit ?? Infinity) || (req.size !== undefined && req.size !== response.bytes.byteLength))
        throw new SourceError('unavailable', undefined, '返回内容的大小不符合要求')
      return response.bytes
    }
    catch (cause) {
      signal.throwIfAborted()
      const error = cause as { status?: number, retryAfter?: string }
      if (error?.status === 401 && !req.send)
        invalidate?.(origin)
      if (error?.status === 429) {
        const until = retryTime(error.retryAfter)
        limited.set(origin, until)
        throw new SourceError('unavailable', until, '请求过于频繁（HTTP 429）')
      }
      throw cause
    }
  }
  async function file(ctx: SourceContext, item: Share.Entity.FileItem, kind: 'nfo' | 'poster' | 'still') {
    const size = Number(item.s)
    if (!Number.isSafeInteger(size) || size <= 0 || !item.pc)
      throw new SourceError('incomplete')
    if (kind === 'nfo' && size > NFO_LIMIT)
      throw new SourceError('incomplete')
    const url = new URL('/files/download', WEB_API)
    url.searchParams.set('pickcode', item.pc)
    const metadata = await request(ctx, { kind: kind === 'nfo' ? 'nfo' : 'directory', url: url.href, limit: 64 * 1024 })
    const result = JSON.parse(new TextDecoder().decode(metadata))
    if (result.state !== true || typeof result.file_url !== 'string')
      throw new SourceError('unavailable', undefined, '无法获取本地资料下载地址')
    const resource = new URL(result.file_url)
    if (resource.protocol !== 'https:' || resource.username || resource.password || resource.port
      || !/(?:^|\.)115cdn\.net$/.test(resource.hostname)) {
      throw new SourceError('unavailable', undefined, '本地资料下载地址不在受信任的网盘分发域名')
    }
    return request(ctx, { kind, url: resource.href, size, limit: size })
  }
  function image(source: string, id: string, kind: 'poster' | 'still', target: string | Share.Entity.FileItem): GalleryImage {
    return {
      source,
      online: typeof target === 'string',
      id: `${source}:${id}`,
      async load(ctx) {
        const bytes = typeof target === 'string'
          ? await request(ctx, { kind, url: target, online: true, limit: 3 * MiB })
          : await file(ctx, target, kind)
        session.throwIfAborted()
        ctx.signal.throwIfAborted()
        return new Blob([bytes])
      },
    }
  }
  return { request, file, image, verification }
}

export type SourceIO = ReturnType<typeof createIO>
