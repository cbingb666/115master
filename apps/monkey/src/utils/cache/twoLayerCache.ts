import { createTwoLayerCache } from '@115master/shared'
import { clearRecentVideoCovers } from '@/hooks/useVideoCover/memory'
import { appLogger } from '@/utils/logger'
import { CACHE_DB_NAME } from './const'
import { clearFileImagePreviewUrls } from './fileImagePreviewUrls'

/** 115Master 两层原生 IndexedDB 缓存单例（数据层 + 图像层） */
export const twoLayerCache = createTwoLayerCache({
  dbName: CACHE_DB_NAME,
  logger: appLogger.sub('Cache'),
})

/** 第一层：数据缓存（movie / actress / subtitle / http） */
export const dataCache = twoLayerCache.data

/** 第二层：图像缓存（remote / video-cover） */
export const imageCache = twoLayerCache.image

imageCache.onClear(() => {
  clearFileImagePreviewUrls()
  clearRecentVideoCovers()
})
