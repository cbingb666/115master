import type { Api } from '@115master/drive115'
import type { GalleryRead } from './read'

export interface GalleryContext {
  read: GalleryRead
  signal: AbortSignal
  decode: <T>(run: () => Promise<T>) => Promise<T>
  retry: boolean
  bad: ReadonlySet<string>
}

export interface GalleryImage {
  source?: string
  online?: boolean
  id: string
  load: (context: GalleryContext) => Promise<Blob | Uint8Array | null>
}

export interface GallerySource<Meta> {
  meta?: Meta
  portraits?: readonly GalleryImage[]
  poster?: GalleryImage
  stills: readonly GalleryImage[]
  confirmed: boolean
  status?: 'unavailable'
}

export interface GalleryRow<Meta> {
  id: string
  version: string
  parentId?: string
  ahead?: boolean
  hasCover: boolean
  pickCode?: string
  sha1?: string
  duration?: number
  resolve?: (context: GalleryContext) => Promise<GallerySource<Meta>>
}

export interface GalleryViewport<Meta> {
  scope: string
  rows: readonly GalleryRow<Meta>[]
  height: number
  scrolling: boolean
  fast?: boolean
  paused: boolean
}

export interface GalleryPicture {
  id: string
  url: string
  time?: number
}

export interface GalleryState<Meta> {
  meta?: Meta
  poster?: string
  portraits?: ReadonlyMap<string, string>
  posterId?: string
  items: GalleryPicture[]
  total?: number
  bad: ReadonlySet<string>
  status: 'loading' | 'done' | 'failed' | 'unavailable'
  videoFailure?: boolean
  detail?: string
  retryable: boolean
  retryAt?: number
}

type Sources = Promise<Api.VideoApi.Model.M3u8Item[]>
export type GallerySources = (code: string, signal: AbortSignal, load: (signal: AbortSignal) => Sources) => Sources

export interface GalleryOptions<Meta> {
  update: (id: string, state: GalleryState<Meta> | undefined) => void
  sources?: GallerySources
  sourceUrl?: (pickCode: string) => string
}
