/**
 * 115Master Shared Package
 *
 * 这个包包含跨应用共享的工具函数、类型定义和常量
 */

// 缓存
export {
  cachedFetch,
  createMemoryDataCache,
  createTwoLayerCache,
  DATA_STORE_NAME,
  DEFAULT_ACCESS_TOUCH_INTERVAL_MS,
  DEFAULT_CACHE_DB_NAME,
  DEFAULT_DATA_MAX_BYTES,
  DEFAULT_EVICT_BATCH_SIZE,
  DEFAULT_IMAGE_MAX_BYTES,
  estimateDataSize,
  IMAGE_STORE_NAME,
  withCache,
} from './cache/index.ts'
export type {
  CacheStats,
  DataCache,
  DataCacheEntry,
  DataCacheFetchOptions,
  DataCacheGetEntryOptions,
  DataCacheSetOptions,
  ImageCache,
  ImageCacheEntry,
  ImageCacheSetOptions,
  MemoryDataCacheOptions,
  TwoLayerCache,
  TwoLayerCacheOptions,
} from './cache/index.ts'

// 错误
export { InfraError } from './error/index.ts'

// 日志
export { Logger } from './logger/index.ts'
export type { ILogger, LogEntry, LogLevel, LogMethod } from './logger/index.ts'

// 请求
export {
  budgetDayKey,
  buildRequestUrl,
  classify115Payload,
  classifyRequestLane,
  FetchRequest,
  is115Hostname,
  is115OssHostname,
  is115RequestHostname,
  is115RequestUrl,
  isWafPageText,
  minIntervalMsForRate,
  nextBudgetResetAt,
  normalizeDailyBudget,
  normalizeRatePerSecond,
  preparePost,
  recoveryMultiplier,
  REQUEST_LIMIT_LANES,
  REQUEST_LIMITS,
  REQUEST_RECOVERY_MULTIPLIERS,
} from './request/index.ts'
export type { IRequest, IRequestCache, RequestLimitLane, RequestLimitOutcome, RequestOptions, ResponseType } from './request/index.ts'
