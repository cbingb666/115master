import type { VideoCoverRaw } from '@/hooks/useVideoCover'
import { CacheCore } from '@115master/shared'
import { clearRecentVideoCovers } from '@/hooks/useVideoCover/memory'
import { appLogger } from '@/utils/logger'
import { STORE_NAME } from './const'

type VideoCoverCacheValue = VideoCoverRaw

const VIDEO_COVER_CACHE_KEY = 'video_cover_cache_v1'
class VideoCoverCache {
  private writes = new Set<Promise<void>>()
  private clearing?: Promise<void>
  private store = new CacheCore<VideoCoverCacheValue>({
    name: STORE_NAME,
    storeName: VIDEO_COVER_CACHE_KEY,
    logger: appLogger.sub('VideoCoverCache'),
  })

  getStats(signal?: AbortSignal) {
    return this.store.getStats(signal)
  }

  async get(key: string) {
    await this.clearing?.catch(() => {})
    return this.store.get(key)
  }

  async set(key: string, value: VideoCoverCacheValue) {
    const clearing = this.clearing
    const write = (async () => {
      await clearing?.catch(() => {})
      await this.store.set(key, value)
    })()
    this.writes.add(write)
    try {
      await write
    }
    finally {
      this.writes.delete(write)
    }
  }

  async clear() {
    clearRecentVideoCovers()
    const clearing = Promise.allSettled([this.clearing, ...this.writes]).then(() => this.store.clear())
    this.clearing = clearing
    try {
      await clearing
    }
    finally {
      if (this.clearing === clearing)
        this.clearing = undefined
    }
  }
}

export const videoCoverCache = new VideoCoverCache()
