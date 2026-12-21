import type { MovieTransport } from '@115master/movie-source'
import type { GallerySite } from '@/gallery/preferences'
import type { SourceIO } from '@/gallery/sources/io'
import type { SourceContext } from '@/gallery/sources/types'
import { GalleryReadError } from '@/gallery/media/read'
import { SourceError } from '@/gallery/sources/types'
import { GMRequest, GMRequestInstance } from '@/utils/request/gmRequest'

const METADATA_LIMIT = 1024 * 1024
let anonymousGMRequest: GMRequest | undefined

function getAnonymousGMRequest() {
  anonymousGMRequest ??= new GMRequest({ credentials: 'omit' })
  return anonymousGMRequest
}

/** 匿名 GM 传输（用于 JavBus / JavDB 播放页、旧列表与连接测试）。 */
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

/** 将长廊授权 API 请求（StashDB / ThePornDB / TMDB）适配到 GalleryPool + SourceIO。 */
export function createGalleryApiTransport(
  site: GallerySite,
  ctx: SourceContext,
  io: SourceIO,
  onFailure: (error: unknown) => void,
): MovieTransport {
  return async (url, options) => {
    if (new URL(url).origin !== site.origin)
      throw new SourceError('unavailable', undefined, '请求地址与已授权来源不一致')
    try {
      const bytes = await io.request(ctx, {
        url,
        online: true,
        kind: 'metadata',
        limit: METADATA_LIMIT,
        send: signal => GMRequestInstance.request(url, {
          ...options,
          signal,
          maxResponseBytes: METADATA_LIMIT,
          responseType: 'arraybuffer',
        }),
      })
      return new Response(bytes)
    }
    catch (error) {
      if ((site.name === 'ThePornDB' || site.name === 'TMDB') && error instanceof Error && 'status' in error && error.status === 404)
        return new Response(null, { status: 404 })
      onFailure(error)
      throw error
    }
  }
}
