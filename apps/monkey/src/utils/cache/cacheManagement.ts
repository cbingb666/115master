import { actressFaceCache } from './actressFaceCache'
import { clearFileImagePreviewUrls } from './fileImagePreviewUrls'
import { gmRequestCache } from './gmRequestCache'
import { imageCache } from './imageCache'
import { javCache } from './javCache'
import { subtitleCache } from './subtitleCache'
import { videoCoverCache } from './videoCoverCache'

export type CacheGroupId = 'images' | 'metadata' | 'subtitles' | 'network'

export interface CacheGroupStats {
  itemCount: number
  estimatedSize: number
}

export type CacheGroupResult<T> = { id: CacheGroupId } & PromiseSettledResult<T>

export const CACHE_GROUP_INFO: Record<CacheGroupId, { label: string, description: string }> = {
  images: { label: '图片与封面', description: '已加载的图片、视频封面和演员头像索引' },
  metadata: { label: '影视信息', description: '已查询的影片资料' },
  subtitles: { label: '字幕', description: '已搜索的字幕结果' },
  network: { label: '网络数据', description: '已缓存的网络请求响应' },
}

interface ManagedCache {
  getStats: (signal?: AbortSignal) => Promise<CacheGroupStats>
  clear: () => Promise<void>
}

/** 仅管理可重新获取的缓存，不包含字幕偏好、应用设置和上传记录。 */
const cacheGroups: Record<CacheGroupId, ManagedCache[]> = {
  images: [imageCache, videoCoverCache, actressFaceCache],
  metadata: [javCache],
  subtitles: [subtitleCache],
  network: [gmRequestCache.getCacheCore()],
}

const cacheGroupIds = Object.keys(cacheGroups) as CacheGroupId[]

export async function getCacheGroupStats(id: CacheGroupId, signal?: AbortSignal): Promise<CacheGroupStats> {
  const stats = await Promise.all(cacheGroups[id].map(cache => cache.getStats(signal)))
  return stats.reduce((total, current) => ({
    itemCount: total.itemCount + current.itemCount,
    estimatedSize: total.estimatedSize + current.estimatedSize,
  }), { itemCount: 0, estimatedSize: 0 })
}

export async function clearCacheGroup(id: CacheGroupId): Promise<void> {
  if (id === 'images')
    clearFileImagePreviewUrls()
  const results = await Promise.allSettled(cacheGroups[id].map(cache => cache.clear()))
  const failure = results.find(result => result.status === 'rejected')
  if (failure?.status === 'rejected')
    throw failure.reason
}

async function runForAllGroups<T>(operation: (id: CacheGroupId) => Promise<T>): Promise<CacheGroupResult<T>[]> {
  const results = await Promise.allSettled(cacheGroupIds.map(operation))
  return results.map((result, index) => ({ id: cacheGroupIds[index], ...result }))
}

export function getAllCacheGroupStats(signal?: AbortSignal): Promise<CacheGroupResult<CacheGroupStats>[]> {
  return runForAllGroups(id => getCacheGroupStats(id, signal))
}

export function clearAllCacheGroups(): Promise<CacheGroupResult<void>[]> {
  return runForAllGroups(clearCacheGroup)
}
