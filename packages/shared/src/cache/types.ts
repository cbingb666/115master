import type { ILogger } from '../logger/types.ts'

/** 缓存内容统计 */
export interface CacheStats {
  /** 当前存储中的未过期缓存条目数 */
  itemCount: number
  /** 缓存值的估算总大小（字节） */
  estimatedSize: number
}

/** 数据层缓存记录 */
export interface DataCacheEntry<T = unknown> {
  key: string
  namespace: string
  value: T | null
  negative?: boolean
  size: number
  createdAt: number
  expiresAt: number
  accessedAt: number
}

/** 数据层读取选项 */
export interface DataCacheGetEntryOptions {
  /** 为 true 时即使记录已过期仍返回（不删除），用于离线降级场景 */
  includeExpired?: boolean
}

/** 数据层写入选项 */
export interface DataCacheSetOptions {
  /** 过期时长（毫秒） */
  ttlMs: number
  /** 标记为负缓存（如 not_found） */
  negative?: boolean
}

/** 带并发合并与负缓存的拉取选项 */
export interface DataCacheFetchOptions<T> {
  /** 正常结果的缓存时长（毫秒） */
  ttlMs: number
  /** 负缓存时长（毫秒）；未设置或 <= 0 时不写入负缓存 */
  negativeTtlMs?: number
  /** 判断返回值是否按负缓存处理（默认 value === null || value === undefined） */
  isNegative?: (value: T | null | undefined) => boolean
  /** 判断抛出的异常是否应按负缓存处理（返回 true 时写入负缓存并返回 null） */
  isNegativeError?: (error: unknown) => boolean
  /** 跳过已有缓存直接重新拉取 */
  bypassCache?: boolean
  /** 调用方取消信号：若在途请求关联的信号已中止，后续新请求不再复用该在途任务 */
  signal?: AbortSignal
}

/** 统一数据缓存接口（持久化 IndexedDB 与纯内存实现共享同一契约） */
export interface DataCache {
  /** 读取缓存值：未命中或已过期返回 undefined；负缓存命中返回 null；正缓存命中返回 T */
  get: <T>(namespace: string, key: string) => Promise<T | null | undefined>
  /** 读取完整缓存记录 */
  getEntry: <T>(namespace: string, key: string, options?: DataCacheGetEntryOptions) => Promise<DataCacheEntry<T> | undefined>
  /** 写入缓存记录 */
  set: <T>(namespace: string, key: string, value: T | null, options: DataCacheSetOptions) => Promise<void>
  /** 删除单条缓存 */
  remove: (namespace: string, key: string) => Promise<void>
  /** 清除指定命名空间的全部缓存 */
  clearNamespace: (namespace: string) => Promise<void>
  /** 清除整个数据层缓存 */
  clear: () => Promise<void>
  /** 统计当前未过期条目数与总大小 */
  getStats: (signal?: AbortSignal) => Promise<CacheStats>
  /** 统一缓存读取、TTL、短负缓存与 in-flight 并发合并 */
  cachedFetch: <T>(
    namespace: string,
    key: string,
    fetcher: () => Promise<T | null | undefined>,
    options: DataCacheFetchOptions<T>,
  ) => Promise<T | null | undefined>
}

/** 图像层缓存记录 */
export interface ImageCacheEntry<M = unknown> {
  key: string
  namespace: string
  blob: Blob
  meta?: M
  size: number
  createdAt: number
  expiresAt: number
  accessedAt: number
}

/** 图像层写入选项 */
export interface ImageCacheSetOptions<M = unknown> {
  /** 过期时长（毫秒） */
  ttlMs: number
  /** 附带元数据（例如视频截帧尺寸、时间戳等） */
  meta?: M
}

/** 图像缓存接口 */
export interface ImageCache {
  /** 读取图像缓存记录，未命中或已过期返回 undefined */
  get: <M = unknown>(namespace: string, key: string) => Promise<ImageCacheEntry<M> | undefined>
  /** 写入图像缓存记录 */
  set: <M = unknown>(namespace: string, key: string, blob: Blob, options: ImageCacheSetOptions<M>) => Promise<void>
  /** 在同一个读写事务中更新未过期图片的元数据，返回 undefined 则跳过。 */
  updateMeta: <M>(namespace: string, key: string, update: (current: M | undefined) => M | undefined) => Promise<void>
  /** 删除单条图像缓存 */
  remove: (namespace: string, key: string) => Promise<void>
  /** 清除指定命名空间的全部图像缓存 */
  clearNamespace: (namespace: string) => Promise<void>
  /** 清除整个图像层缓存，并触发已注册的内存 L1 清理钩子 */
  clear: () => Promise<void>
  /** 统计当前未过期图像条目数与总大小 */
  getStats: (signal?: AbortSignal) => Promise<CacheStats>
  /** 注册清除钩子（用于联动释放内存 ObjectURL 等 L1 资源），返回取消注册函数 */
  onClear: (listener: () => void) => () => void
}

/** 两层缓存引擎实例 */
export interface TwoLayerCache {
  readonly dbName: string
  readonly data: DataCache
  readonly image: ImageCache
  /** 关闭底层 IndexedDB 连接 */
  close: () => void
}

/** 两层缓存引擎配置 */
export interface TwoLayerCacheOptions {
  /** IndexedDB 数据库名称，默认 '115master_cache_v2' */
  dbName?: string
  /** 数据层软配额上限（字节），默认 30 MiB */
  dataMaxBytes?: number
  /** 图像层软配额上限（字节），默认 250 MiB */
  imageMaxBytes?: number
  /** accessedAt 节流刷新间隔（毫秒），默认 5 分钟 */
  accessTouchIntervalMs?: number
  /** QuotaExceededError 重试时每批最少淘汰条目数，默认 32 */
  evictBatchSize?: number
  /** 日志实例 */
  logger?: ILogger
  /** 可注入的 IndexedDB 工厂（默认 globalThis.indexedDB） */
  indexedDB?: IDBFactory
  /** 可注入的时钟（默认 Date.now） */
  now?: () => number
}

/** 纯内存数据缓存配置 */
export interface MemoryDataCacheOptions {
  /** 最大缓存条目数，默认 256 */
  maxEntries?: number
  /** 关联的生命周期信号；中止时立刻清空全部缓存并阻止后续写入 */
  signal?: AbortSignal
  /** 可注入的时钟（默认 Date.now） */
  now?: () => number
}
