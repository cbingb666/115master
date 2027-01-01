import type { MovieTransport } from '@115master/movie-source'
import type { GallerySite } from '@/gallery/preferences'
import type { SourceIO } from '@/gallery/sources/io'
import type { SourceContext } from '@/gallery/sources/types'
import { DOUBAN_REXXAR_ORIGIN, DOUBAN_WEB_ORIGIN } from '@115master/movie-source'
import { GalleryReadError } from '@/gallery/media/read'
import { SourceError } from '@/gallery/sources/types'
import { GMRequest, GMRequestInstance } from '@/utils/request/gmRequest'

const METADATA_LIMIT = 1024 * 1024
const KEY_FREE_API_SOURCES = new Set<GallerySite['name']>(['Douban', 'JustWatch', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'AniList', 'LibreDMM'])
let anonymousGMRequest: GMRequest | undefined

function getAnonymousGMRequest() {
  anonymousGMRequest ??= new GMRequest({ credentials: 'omit' })
  return anonymousGMRequest
}

/** 匿名 GM 传输（用于免 Key 源单文件查询、旧列表与连接测试）。 */
export const gmAnonymousTransport: MovieTransport = (url, options) => {
  const client = getAnonymousGMRequest()
  if (!options?.method || options.method.toUpperCase() === 'GET')
    return client.get(url, options)
  return client.request(url, options)
}

/** 带配置选项的 GM 传输（用于 StashDB / ThePornDB）。 */
export const gmRequestTransport: MovieTransport = (url, options) => GMRequestInstance.request(url, options)

/** 限长 1 MiB 的 GM 传输（用于 TMDB）。 */
export const gmBoundedTransport: MovieTransport = (url, options) => GMRequestInstance.request(url, {
  ...options,
  maxResponseBytes: METADATA_LIMIT,
})

/** 将长廊 HTML 站点请求适配到 GalleryPool + SourceIO（禁重定向、限长 1 MiB、匿名无凭据）。 */
export function createGalleryHtmlTransport(ctx: SourceContext, io: SourceIO): MovieTransport {
  return async (url) => {
    try {
      const bytes = await io.request(ctx, { kind: 'metadata', url, online: true, limit: METADATA_LIMIT })
      const html = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    }
    catch (error) {
      if (error instanceof GalleryReadError && error.code === 'redirect') {
        const headers = new Headers()
        if (error.location)
          headers.set('location', error.location)
        return new Response(null, { status: error.status ?? 302, headers })
      }
      if (error instanceof Error && 'status' in error && error.status === 404)
        return new Response(null, { status: 404 })
      throw error
    }
  }
}

function isAllowedApiOrigin(site: GallerySite, origin: string): boolean {
  if (site.name === 'Douban')
    return origin === DOUBAN_WEB_ORIGIN || origin === DOUBAN_REXXAR_ORIGIN
  return origin === site.origin
}

/** 将长廊 API 请求（含免 Key JSON/GraphQL 源与授权 API 源）适配到 GalleryPool + SourceIO。 */
export function createGalleryApiTransport(
  site: GallerySite,
  ctx: SourceContext,
  io: SourceIO,
  onFailure: (error: unknown) => void,
): MovieTransport {
  const isKeyFree = KEY_FREE_API_SOURCES.has(site.name)

  return async (url, options) => {
    if (!isAllowedApiOrigin(site, new URL(url).origin))
      throw new SourceError('unavailable', undefined, '请求地址与已授权来源不一致')
    try {
      const response = await io.requestResponse(ctx, {
        url,
        online: true,
        kind: 'metadata',
        limit: METADATA_LIMIT,
        send: signal => GMRequestInstance.request(url, {
          ...options,
          ...(isKeyFree ? { credentials: 'omit' } : {}),
          signal,
          maxResponseBytes: METADATA_LIMIT,
          responseType: 'arraybuffer',
        }),
      })
      return new Response(response.bytes, {
        status: response.status,
        headers: response.headers,
      })
    }
    catch (error) {
      if (isKeyFree) {
        if (error instanceof GalleryReadError && error.code === 'redirect') {
          const headers = new Headers()
          if (error.location)
            headers.set('location', error.location)
          return new Response(null, { status: error.status ?? 302, headers })
        }
        const status = error && typeof error === 'object'
          ? (typeof (error as { httpStatus?: unknown }).httpStatus === 'number'
              ? (error as { httpStatus: number }).httpStatus
              : typeof (error as { status?: unknown }).status === 'number'
                ? (error as { status: number }).status
                : undefined)
          : undefined
        if (status !== undefined) {
          const headers = new Headers()
          if ('retryAfter' in (error as Record<string, unknown>) && typeof (error as { retryAfter?: unknown }).retryAfter === 'string')
            headers.set('retry-after', (error as { retryAfter: string }).retryAfter)
          return new Response(null, { status, headers })
        }
      }
      if ((site.name === 'ThePornDB' || site.name === 'TMDB') && error instanceof Error && 'status' in error && error.status === 404)
        return new Response(null, { status: 404 })
      onFailure(error)
      throw error
    }
  }
}
