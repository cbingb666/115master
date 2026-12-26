import type { DriveListChange, UseDriveListOptions } from './core'
import { schedulePreviewRequest } from '@/components/ImagePreviewer/previewRequests'
import { drive115 } from '@/utils/drive115Instance'
import { useDriveListCore } from './core'
import { createImagePreviewCache, createImagePreviewSource as createPreviewSource } from './imagePreviewSource'

export type { DriveListChange }

export function useDriveList(options: UseDriveListOptions) {
  const previewCache = createImagePreviewCache()
  return useDriveListCore({
    ...options,
    client: drive115.file,
    scheduleFavoriteRead: (read, signal) => schedulePreviewRequest(read, signal, { priority: 'foreground' }),
    createPreview: previewOptions => createPreviewSource({
      ...previewOptions,
      cache: previewCache,
    }),
    clearPreviewCache: () => previewCache.clear(),
  })
}
