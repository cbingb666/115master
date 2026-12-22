import type { Share } from '@115master/drive115'
import { VIDEO_QUALITY_BY_VDI } from '@115master/drive115/offline-web'

export function isTranscodedVideo(item: Pick<Share.Entity.FilesItem, 'fc' | 'iv' | 'vdi'>): boolean {
  return item.fc === 1 && item.iv === 1 && VIDEO_QUALITY_BY_VDI.has(item.vdi ?? 0)
}

export function isUntranscodedVideo(item: Pick<Share.Entity.FilesItem, 'fc' | 'iv' | 'pc' | 'vdi'>): boolean {
  return item.fc === 1 && item.iv === 1 && Boolean(item.pc) && !isTranscodedVideo(item)
}
