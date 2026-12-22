import type { Share } from '@115master/drive115'
import type { NfoMovie, OriginVerificationState, ScrapableMediaCategory, SourceCircuitBreaker, SourceRateLimiterPool } from '@115master/movie-source'
import type { MovieLookupErrorKind } from '@115master/movie-source/service'
import type { GalleryPermission } from '../preferences'
import { createOriginVerificationState, DEFAULT_PORTRAIT_LIMIT } from '@115master/movie-source'
import { MovieLookupError } from '@115master/movie-source/service'

export { createOriginVerificationState }
export type { OriginVerificationState }

export interface GalleryRequest {
  url: string
  online?: boolean
  referer?: string
  /** 已授权的编号查询。身份信息只在客户端闭包内存在，不能沿用到配图。 */
  send?: (signal: AbortSignal) => Promise<Response>
  kind: 'directory' | 'metadata' | 'nfo' | 'poster' | 'still'
  signal?: AbortSignal
  init?: RequestInit
  size?: number
  limit?: number
}
export type GalleryRead = (request: GalleryRequest) => Promise<{ bytes: Uint8Array<ArrayBuffer>, headers: Headers, status: number }>

export interface SourceContext {
  signal: AbortSignal
  read: GalleryRead
  retry?: boolean
  bad?: ReadonlySet<string>
}

export interface GalleryImage {
  id: string
  source: string
  online?: boolean
  load: (ctx: SourceContext) => Promise<Blob | null>
}

export const galleryPortraitLimit = DEFAULT_PORTRAIT_LIMIT

export interface GalleryMeta {
  status: 'ready' | 'incomplete' | 'ambiguous' | 'unavailable'
  category?: ScrapableMediaCategory
  movie?: NfoMovie
  source?: string
  sources?: string[]
  actorPortraits?: ReadonlyMap<string, GalleryImage>
  stills: GalleryImage[]
  retryAt?: number
  detail?: string
}

export interface GalleryResult {
  poster?: GalleryImage
  stills: GalleryImage[]
  portraits?: GalleryImage[]
  meta: GalleryMeta
  confirmed: boolean
  status?: 'unavailable'
}

export interface SourceOptions {
  history?: boolean
  cid: string
  parentDirNames?: readonly string[]
  permission: GalleryPermission
  verification?: OriginVerificationState
  rateLimiter?: SourceRateLimiterPool
  circuitBreaker?: SourceCircuitBreaker
  localNfoWindowMs?: number
  snapshot?: {
    items: readonly Share.Entity.FilesItem[]
    total: number
    order: string
    asc: number
    fcMix: number
  }
}

export type SourceErrorKind = MovieLookupErrorKind

export class SourceError extends MovieLookupError {
  constructor(
    status: Exclude<GalleryMeta['status'], 'ready'>,
    retryAt?: number,
    reason?: string,
    kind?: SourceErrorKind,
  ) {
    super(status, { retryAt, reason, kind })
    this.name = 'SourceError'
  }
}
