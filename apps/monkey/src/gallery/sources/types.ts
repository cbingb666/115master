import type { Share } from '@115master/drive115'
import type { GalleryPermission } from '../preferences'

export interface GalleryRequest {
  url: string
  online?: boolean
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

export const galleryPortraitLimit = 3

export interface Movie {
  tmdbIds?: string[]
  actors?: { name: string, portrait?: GalleryImage }[]
  source: string
  title?: string
  year?: string
  genres?: string[]
  plot?: string
  rating?: { name: string, value: number, max: number }
}

export interface Artwork {
  movie?: Movie
  poster?: GalleryImage
  stills: GalleryImage[]
}

export interface GalleryMeta {
  status: 'ready' | 'incomplete' | 'ambiguous' | 'unavailable'
  movie?: Movie
  stills: GalleryImage[]
  retryAt?: number
  detail?: string
}

export interface GalleryResult extends Artwork {
  portraits?: GalleryImage[]
  meta: GalleryMeta
  confirmed: boolean
  status?: 'unavailable'
}

export interface OriginVerificationState {
  blocked: Map<string, number>
  allowed: Set<string>
  pending: Map<string, Promise<void>>
}

export function createOriginVerificationState(): OriginVerificationState {
  return {
    blocked: new Map(),
    allowed: new Set(),
    pending: new Map(),
  }
}

export interface SourceOptions {
  history?: boolean
  cid: string
  permission: GalleryPermission
  verification?: OriginVerificationState
  snapshot?: {
    items: readonly Share.Entity.FilesItem[]
    total: number
    order: string
    asc: number
    fcMix: number
  }
}

export type SourceErrorKind = 'verification' | 'redirect'

export class SourceError extends Error {
  constructor(
    readonly status: Exclude<GalleryMeta['status'], 'ready'>,
    readonly retryAt?: number,
    readonly reason?: string,
    readonly kind?: SourceErrorKind,
  ) {
    super(status)
  }
}
