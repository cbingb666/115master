import type { GalleryRead } from './read'

export interface GalleryContext {
  read: GalleryRead
  signal: AbortSignal
  decode: <T>(run: () => Promise<T>) => Promise<T>
  reduced: boolean
  retry: boolean
  bad: ReadonlySet<string>
}

export interface GalleryImage {
  id: string
  load: (context: GalleryContext) => Promise<Blob | Uint8Array | null>
}

export interface GallerySource<Meta> {
  meta?: Meta
  poster?: GalleryImage
  stills: readonly GalleryImage[]
  confirmed: boolean
  status?: 'budget' | 'unavailable'
}

export interface GalleryRow<Meta> {
  id: string
  version: string
  hasCover: boolean
  pickCode?: string
  resolve?: (context: GalleryContext) => Promise<GallerySource<Meta>>
}

export interface GalleryViewport<Meta> {
  scope: string
  rows: readonly GalleryRow<Meta>[]
  top: number
  height: number
  scrolled: boolean
  paused: boolean
  reduced: boolean
}

export interface GalleryPicture {
  id: string
  url: string
  time?: number
}

export interface GalleryState<Meta> {
  meta?: Meta
  poster?: string
  posterId?: string
  items: GalleryPicture[]
  total?: number
  bad: ReadonlySet<string>
  status: 'loading' | 'done' | 'budget' | 'failed' | 'reduced' | 'unconfirmed' | 'unavailable'
  retryable: boolean
  retryAt?: number
}

export interface GalleryOptions<Meta> {
  update: (id: string, state: GalleryState<Meta> | undefined) => void
  sourceUrl?: (pickCode: string) => string
}

export function isGalleryReduced(saveData: boolean, device: {
  hardwareConcurrency?: number
  connection?: { saveData?: boolean, downlink?: number, rtt?: number }
} = navigator) {
  const { connection, hardwareConcurrency } = device
  return saveData || connection?.saveData === true
    || (connection?.downlink !== undefined && connection.downlink <= 1)
    || (connection?.rtt !== undefined && connection.rtt >= 300)
    || (hardwareConcurrency !== undefined && hardwareConcurrency <= 2)
}
