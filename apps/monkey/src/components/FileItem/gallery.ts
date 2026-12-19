import type { Share } from '@115master/drive115'
import { getFilesItemId } from '@/utils/filesItem'

export interface GalleryPicture {
  id: string
  seconds?: number
  src?: string
  /** 仅在主动翻到该图时读取。null 表示永久损坏，临时失败抛错。 */
  load?: (signal: AbortSignal) => Promise<Blob | string | null>
}

export interface GalleryRowData {
  filename?: string
  title?: string
  year?: string | number
  genres?: readonly string[]
  plot?: string
  source?: string
  dimensions?: string
  rating?: { name: string, value: number, max: number }
  poster?: string
  pictures?: readonly GalleryPicture[]
  incomplete?: boolean
  loading?: number
  message?: string
  onRetry?: () => void | Promise<void>
  retryAt?: number
  onPictureError?: (id: string) => void
  onViewerChange?: (open: boolean) => void
  onMorePictures?: () => void
  hover?: boolean
  paused?: boolean
  onPreviewChange?: (mode?: 'manual' | 'hover') => void
  scrollLeft?: number
  onScroll?: (left: number) => void
  signal?: AbortSignal
}

export function galleryBaseName(item: Share.Entity.FilesItem) {
  const dot = item.n.lastIndexOf('.')
  return item.fc && dot > 0 && dot < item.n.length - 1 ? item.n.slice(0, dot) : item.n
}

export function galleryFileNames(items: readonly Share.Entity.FilesItem[]) {
  const counts = new Map<string, number>()
  for (const item of items) {
    if (item.fc === 0)
      continue
    const key = galleryBaseName(item).toLowerCase()
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return new Map(items.map((item) => {
    const base = galleryBaseName(item)
    return [getFilesItemId(item), counts.get(base.toLowerCase()) === 1 ? base : item.n]
  }))
}
