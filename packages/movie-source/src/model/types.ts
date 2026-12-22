import type { ExplicitMediaIds, MediaCategory, MediaIdentity, ParsedMediaIdentity, TmdbQuery } from '@115master/movie-code'
import type { IRequest } from '@115master/shared'
import type { NamedItem, NfoMovie } from './nfo.ts'

export type { ExplicitMediaIds, MediaCategory, MediaIdentity, ParsedMediaIdentity, TmdbQuery }

export type MovieSourceId
  = | 'JavDB'
    | 'JavBus'
    | 'Douban'
    | 'JustWatch'
    | 'IMDb'
    | 'TVmaze'
    | 'Bangumi'
    | 'AniList'
    | 'TMDB'
    | 'StashDB'
    | 'ThePornDB'

export type MovieSourceCapability = 'code' | 'oshash' | 'tmdbId' | 'titleYear' | 'mediaQuery' | 'tv' | 'anime' | 'comments'

export type MovieSourceAuthType = 'none' | 'apiKey' | 'bearerToken'

export type MovieTransport = IRequest['request']

export interface MovieSourceProviderMeta {
  id: MovieSourceId | 'NFO'
  name: string
  baseUrl?: string
  detailUrl?: string
  searchUrl?: string
}

export interface MovieSourceExtra {
  publishers?: NamedItem[]
  viewCount?: number
  downloadCount?: number
}

export interface ArtworkHandle<Ctx = unknown> {
  id: string
  role: 'poster' | 'thumb' | 'fanart' | 'actor'
  actor?: string
  source: string
  online: boolean
  url?: string
  preview?: string
  referer?: string
  load?: (ctx: Ctx) => Promise<Blob | Uint8Array | null>
}

export interface MovieSourceArtwork<Ctx = unknown> {
  poster?: ArtworkHandle<Ctx>
  stills: ArtworkHandle<Ctx>[]
  portraits: ArtworkHandle<Ctx>[]
}

export interface MovieSourceResult<Ctx = unknown> {
  movie: NfoMovie
  provider: MovieSourceProviderMeta
  sources: string[]
  artwork?: MovieSourceArtwork<Ctx>
  extra?: MovieSourceExtra
}

export type XmlDocumentParser = (raw: string) => Document
export type HtmlDocumentParser = (html: string) => Document
