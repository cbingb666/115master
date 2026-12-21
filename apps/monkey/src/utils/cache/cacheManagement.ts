import type { CacheStats } from '@115master/shared'
import { dataCache, imageCache } from './twoLayerCache'

export type CacheLayerId = 'data' | 'image'

export type CacheLayerStats = CacheStats

export type CacheLayerResult<T> = { id: CacheLayerId } & PromiseSettledResult<T>

export const CACHE_LAYER_INFO: Record<CacheLayerId, { label: string, description: string }> = {
  data: { label: '数据缓存', description: '已缓存的影片资料、演员索引、字幕结果与接口数据' },
  image: { label: '图像缓存', description: '已缓存的封面、剧照、头像与视频截帧' },
}

interface ManagedLayer {
  getStats: (signal?: AbortSignal) => Promise<CacheLayerStats>
  clear: () => Promise<void>
}

/** 仅管理可重新获取的两层缓存，不包含用户字幕偏好、应用设置和上传记录。 */
const cacheLayers: Record<CacheLayerId, ManagedLayer> = {
  data: dataCache,
  image: imageCache,
}

const cacheLayerIds = Object.keys(cacheLayers) as CacheLayerId[]

export function getCacheLayerStats(id: CacheLayerId, signal?: AbortSignal): Promise<CacheLayerStats> {
  return cacheLayers[id].getStats(signal)
}

export function clearCacheLayer(id: CacheLayerId): Promise<void> {
  return cacheLayers[id].clear()
}

async function runForAllLayers<T>(operation: (id: CacheLayerId) => Promise<T>): Promise<CacheLayerResult<T>[]> {
  const results = await Promise.allSettled(cacheLayerIds.map(operation))
  return results.map((result, index) => ({ id: cacheLayerIds[index], ...result }))
}

export function getAllCacheLayerStats(signal?: AbortSignal): Promise<CacheLayerResult<CacheLayerStats>[]> {
  return runForAllLayers(id => getCacheLayerStats(id, signal))
}

export function clearAllCacheLayers(): Promise<CacheLayerResult<void>[]> {
  return runForAllLayers(clearCacheLayer)
}
