import type { MovieSourceResult } from '@115master/movie-source'
import { CacheCore } from '@115master/shared'
import { appLogger } from '@/utils/logger'
import { STORE_NAME } from './const'

const JAV_CACHE_KEY = 'jav_cache'
class JavCache extends CacheCore<MovieSourceResult | Record<string, unknown>> {
  constructor() {
    super({
      name: STORE_NAME,
      storeName: JAV_CACHE_KEY,
      version: 2,
      logger: appLogger.sub('JavCache'),
    })
  }
}

export const javCache = new JavCache()
