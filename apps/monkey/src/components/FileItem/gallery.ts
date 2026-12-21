import type { Share } from '@115master/drive115'
import { getFilesItemId } from '@/utils/filesItem'

export interface GalleryPicture {
  id: string
  seconds?: number
  src?: string
  /** 打开图集后按可见范围读取。null 表示永久损坏，临时失败抛错。 */
  load?: (signal: AbortSignal) => Promise<Blob | string | null>
}

export interface GalleryRowData {
  reserveFilm?: boolean
  actors?: { name: string, src?: string }[]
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
  detail?: string
  onRetry?: () => void | Promise<void>
  retryAt?: number
  onPictureError?: (id: string) => void
  onViewerChange?: (open: boolean) => void
  onMorePictures?: () => void
  isPreviewPaused?: () => boolean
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
  const names = new Map<string, string>()
  const groups = new Map<string, Share.Entity.FilesItem[]>()
  const conflicts = new Set<Share.Entity.FilesItem[]>()
  for (const item of items) {
    const base = galleryBaseName(item)
    names.set(getFilesItemId(item), base)
    const key = base.toLowerCase()
    const group = groups.get(key)
    if (group) {
      group.push(item)
      conflicts.add(group)
    }
    else {
      groups.set(key, [item])
    }
  }

  // 恢复全名可能撞上另一个短名。Set 迭代会继续处理新增的组，每组只处理一次。
  for (const group of conflicts) {
    for (const item of group) {
      names.set(getFilesItemId(item), item.n)
      const next = groups.get(item.n.toLowerCase())
      if (next)
        conflicts.add(next)
    }
  }
  return names
}
