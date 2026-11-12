import type { ProcessedSubtitle } from '@115master/subtitle-source'
import { CacheCore } from '@115master/shared'
import { appLogger } from '@/utils/logger'
import { STORE_NAME } from './const'

/** 字幕缓存项 */
interface SubtitleCacheItem {
  /** 字幕列表 */
  subtitles: ProcessedSubtitle[]
  /** 时间戳 */
  timestamp: number
  /** 过期时间 */
  expiresIn: number
}

/** 字幕缓存 */
export class SubtitleCache extends CacheCore<SubtitleCacheItem> {
  /** 日志 */
  protected logger = appLogger.sub('SubtitleCache')
  /** 缓存前缀 */
  private readonly CACHE_PREFIX = '115master_subtitle_'
  /** 默认缓存时间 (ms) */
  private readonly DEFAULT_EXPIRES_IN = 7 * 24 * 60 * 60 * 1000

  constructor() {
    super({
      name: STORE_NAME,
      storeName: 'subtitle_cache',
      /** 旧缓存可能已被请求层转码，不能再作为原始字节识别编码。 */
      version: 3,
      logger: appLogger.sub('SubtitleCache'),
    })
  }

  /** 获取缓存 */
  async getCache(
    keyword: string,
    language: string,
  ): Promise<ProcessedSubtitle[] | null> {
    try {
      const cacheKey = this.getCacheKey(keyword, language)
      const cacheItem = await super.get(cacheKey)

      if (!cacheItem) {
        this.logger.info('缓存未命中', { language })
        return null
      }

      // 检查是否过期
      if (Date.now() - cacheItem.value.timestamp > cacheItem.value.expiresIn) {
        this.logger.info('缓存已过期', { language })
        await this.remove(cacheKey)
        return null
      }

      this.logger.info('缓存命中', {
        language,
        count: cacheItem.value.subtitles.length,
      })
      return cacheItem.value.subtitles
    }
    catch {
      this.logger.error('获取缓存失败')
      return null
    }
  }

  /** 添加缓存 */
  async addCache(
    keyword: string,
    language: string,
    subtitles: ProcessedSubtitle[],
    expiresIn: number = this.DEFAULT_EXPIRES_IN,
  ): Promise<void> {
    try {
      const cacheKey = this.getCacheKey(keyword, language)
      const cacheItem: SubtitleCacheItem = {
        subtitles,
        timestamp: Date.now(),
        expiresIn,
      }

      await super.set(cacheKey, cacheItem)
      this.logger.info('设置缓存成功', {
        language,
        count: subtitles.length,
      })
    }
    catch {
      this.logger.error('设置缓存失败')
    }
  }

  /** 清除所有缓存 */
  async clear(): Promise<void> {
    try {
      await super.clear()
      this.logger.info('清除所有缓存成功')
    }
    catch (error) {
      this.logger.error('清除缓存失败')
      throw error
    }
  }

  /** 生成缓存键 */
  private getCacheKey(keyword: string, language: string): string {
    return `${this.CACHE_PREFIX}${keyword}_${language}`
  }
}

/** 字幕缓存实例 */
export const subtitleCache = new SubtitleCache()
