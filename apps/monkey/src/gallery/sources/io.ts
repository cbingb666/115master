import type { PauseableClock } from '@115master/movie-source/service'
import type { GalleryImage, GalleryRequest, OriginVerificationState, SourceContext } from './types'
import { Share } from '@115master/drive115'
import { untilAbort } from '@115master/movie-source'
import { createPauseableClock, parseRetryAfter } from '@115master/movie-source/service'
import { GalleryReadError, isRedirectStatus } from '../media/read'
import { createOriginVerificationState, SourceError } from './types'

export const WEB_API = Share.CONSTANT.URL_115.WEB_API
export { untilAbort }

const MiB = 1024 * 1024
const NFO_LIMIT = 2 * MiB

export function sourceClock(): PauseableClock {
  return createPauseableClock({
    createTimeoutError: () => new SourceError('unavailable', undefined, '请求超时'),
  })
}

export function createIO(
  session: AbortSignal,
  clock: PauseableClock,
  invalidate?: (origin: string) => void,
  verification: OriginVerificationState = createOriginVerificationState(),
) {
  const limited = new Map<string, number>()
  async function requestResponse(ctx: SourceContext, req: GalleryRequest) {
    const signal = AbortSignal.any([session, ctx.signal])
    signal.throwIfAborted()
    const origin = new URL(req.url).origin
    const retryAt = limited.get(origin)
    if (retryAt && retryAt > Date.now()) {
      const error = Object.assign(new SourceError('unavailable', retryAt, '请求过于频繁（HTTP 429）'), {
        httpStatus: 429,
        retryAfter: String(Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))),
      })
      throw error
    }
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
      return response
    }
    catch (cause) {
      signal.throwIfAborted()
      const error = cause as { status?: number, retryAfter?: string }
      if (error?.status === 401 && !req.send)
        invalidate?.(origin)
      if (error?.status === 429) {
        const until = parseRetryAfter(error.retryAfter)
        limited.set(origin, until)
        throw Object.assign(new SourceError('unavailable', until, '请求过于频繁（HTTP 429）'), {
          httpStatus: 429,
          retryAfter: error.retryAfter ?? String(Math.max(1, Math.ceil((until - Date.now()) / 1000))),
        })
      }
      throw cause
    }
  }
  async function request(ctx: SourceContext, req: GalleryRequest) {
    const response = await requestResponse(ctx, req)
    return response.bytes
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
  function image(
    source: string,
    id: string,
    kind: 'poster' | 'still',
    target: string | Share.Entity.FileItem,
    referer?: string,
  ): GalleryImage {
    return {
      source,
      online: typeof target === 'string',
      id: `${source}:${id}`,
      async load(ctx) {
        const bytes = typeof target === 'string'
          ? await request(ctx, { kind, url: target, online: true, limit: 3 * MiB, ...(referer ? { referer } : {}) })
          : await file(ctx, target, kind)
        session.throwIfAborted()
        ctx.signal.throwIfAborted()
        return new Blob([bytes])
      },
    }
  }
  return { request, requestResponse, file, image, verification }
}

export type SourceIO = ReturnType<typeof createIO>
