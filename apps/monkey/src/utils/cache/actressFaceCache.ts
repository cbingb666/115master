import type { ActressFaceCacheData, ActressImageEntry, ActressImageInfo } from '@115master/movie-source/actress'
import { CacheCore } from '@115master/shared'
import { appLogger } from '@/utils/logger'
import { STORE_NAME } from './const'

const ACTRESS_FACE_CACHE_KEY = 'actress_face_json_cache'

export type ActressFaceData = ActressFaceCacheData

class ActressFaceCache extends CacheCore<ActressFaceData | ActressImageInfo> {
  constructor() {
    super({
      name: STORE_NAME,
      storeName: ACTRESS_FACE_CACHE_KEY,
      logger: appLogger.sub('ActressFaceCache'),
    })
  }

  /** 获取演员头像数据 */
  async getActressData(): Promise<ActressFaceData | null> {
    const cache = await this.get('actress_data')
    return cache ? (cache.value as ActressFaceData) : null
  }

  /** 保存演员头像数据 */
  async saveActressData(
    imageMap: Array<[string, ActressImageEntry[]]>,
    timestamp: number,
  ): Promise<void> {
    await this.set('actress_data', {
      imageMap,
      timestamp,
    })
  }
}

export const actressFaceCache = new ActressFaceCache()
