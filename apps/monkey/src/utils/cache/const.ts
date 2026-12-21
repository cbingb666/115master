/** 新版两层原生 IndexedDB 缓存数据库名 */
export const CACHE_DB_NAME = `115master_cache_v2${import.meta.env.DEV ? '-dev' : ''}`

/** 待升级清理的历史缓存数据库名列表 */
export const LEGACY_CACHE_DB_NAMES: readonly string[] = import.meta.env.DEV
  ? ['115master_cache-dev', '115master_cache', 'app_cache']
  : ['115master_cache', 'app_cache']

/** 历史缓存清理完成的一次性标记键 */
export const LEGACY_PURGED_STORAGE_KEY = '115master_cache_legacy_purged_v2'

/** 独立用户偏好数据库名（不归缓存层管理，清除缓存不会删除） */
export const PREFERENCES_DB_NAME = `115master_preferences${import.meta.env.DEV ? '-dev' : ''}`

/** 字幕偏好 ObjectStore 名称 */
export const SUBTITLE_PREFERENCE_STORE = 'subtitle_preference'

/** 第一层数据缓存命名空间 */
export const DATA_CACHE_NAMESPACES = {
  movie: 'movie',
  actress: 'actress',
  subtitle: 'subtitle',
  http: 'http',
} as const

/** 第二层图像缓存命名空间 */
export const IMAGE_CACHE_NAMESPACES = {
  remote: 'remote',
  videoCover: 'video-cover',
} as const

export const MOVIE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const MOVIE_NEGATIVE_TTL_MS = 10 * 60 * 1000
export const ACTRESS_CACHE_TTL_MS = 24 * 60 * 60 * 1000
export const SUBTITLE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const HTTP_CACHE_TTL_MS = 60 * 60 * 1000
export const IMAGE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const VIDEO_COVER_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000
