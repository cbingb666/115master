import type { CacheCoreOptions, CacheStats, CacheValue } from './types.ts'
import localforage from 'localforage'
import { Logger } from '../logger/logger.ts'
import { DEFAULT_STORE_NAME } from './const.ts'
import { QuotaManager } from './quotaManager.ts'

const ESTIMATE_YIELD_INTERVAL = 2000
const STRING_YIELD_INTERVAL = 64 * 1024
const STATS_READ_BATCH_SIZE = 16

function utf8Size(value: string): number {
  let size = 0
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code < 0x80) {
      size += 1
    }
    else if (code < 0x800) {
      size += 2
    }
    else if (code >= 0xD800 && code <= 0xDBFF && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1)
      if (next >= 0xDC00 && next <= 0xDFFF) {
        size += 4
        index += 1
      }
      else {
        size += 3
      }
    }
    else {
      size += 3
    }
  }
  return size
}

function yieldToMainThread(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0))
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted)
    throw signal.reason ?? new DOMException('操作已取消', 'AbortError')
}

async function jsonStringSize(value: string, signal?: AbortSignal): Promise<number> {
  let size = 2
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code === 0x22 || code === 0x5C || code === 0x08 || code === 0x09 || code === 0x0A || code === 0x0C || code === 0x0D) {
      size += 2
    }
    else if (code < 0x20) {
      size += 6
    }
    else if (code < 0x80) {
      size += 1
    }
    else if (code < 0x800) {
      size += 2
    }
    else if (code >= 0xD800 && code <= 0xDBFF && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1)
      if (next >= 0xDC00 && next <= 0xDFFF) {
        size += 4
        index += 1
      }
      else {
        size += 6
      }
    }
    else if (code >= 0xD800 && code <= 0xDFFF) {
      size += 6
    }
    else {
      size += 3
    }

    if ((index + 1) % STRING_YIELD_INTERVAL === 0 && index + 1 < value.length) {
      await yieldToMainThread()
      throwIfAborted(signal)
    }
  }
  return size
}

/**
 * 缓存核心类
 * @description 基于 localforage 的通用缓存基类，支持版本淘汰、年龄查询、大小估算与配额超限自动清理
 */
export class CacheCore<T> {
  /** 存储实例 */
  storage: LocalForage
  /** 储存配置 */
  storageOptions: LocalForageOptions
  /** 日志 */
  protected logger
  /** 空间限额管理器 */
  private quotaManager: QuotaManager
  /** 是否启用空间限额管理 */
  private enableQuotaManagement: boolean
  /** 缓存名称 */
  private name: string
  /** 存储实例名称 */
  private storeName: string

  /**
   * 构造函数
   * @param options 存储配置
   */
  constructor(options: CacheCoreOptions = {}) {
    const { enableQuotaManagement = true, logger = new Logger('Cache'), ...storageOptions } = options
    this.storageOptions = storageOptions
    this.logger = logger

    this.name = storageOptions.name || DEFAULT_STORE_NAME
    this.storeName = storageOptions.storeName || 'cache'

    this.storage = localforage.createInstance({
      name: this.name,
      storeName: this.storeName,
      version: 1,
      description: 'cache',
      driver: localforage.INDEXEDDB,
      ...storageOptions,
    })

    this.enableQuotaManagement = enableQuotaManagement
    this.quotaManager = new QuotaManager(
      async key => this.storage.removeItem(key),
      this.name,
      this.storeName,
      logger,
    )
  }

  /**
   * 获取缓存项
   * @param key 缓存键
   * @returns 缓存值
   */
  async get(key: string): Promise<CacheValue<T> | null> {
    const cache = await this.storage.getItem<CacheValue<T>>(key)

    if (!cache)
      return null
    if ((cache.version ?? 0) < (this.storageOptions.version ?? 0)) {
      await this.remove(key)
      return null
    }
    if (this.enableQuotaManagement)
      await this.quotaManager.recordAccess(key, cache.size)

    return cache
  }

  /**
   * 设置缓存项
   * @param key 缓存键
   * @param value 缓存值
   */
  async set(key: string, value: T): Promise<void> {
    try {
      let size: number | undefined
      if (this.enableQuotaManagement)
        size = await this.estimateSize(value)

      const now = Date.now()
      const existingCache = await this.storage.getItem<CacheValue<T>>(key)

      const cacheValue: CacheValue<T> = {
        value,
        ...(size !== undefined ? { size } : {}),
        createdAt: existingCache?.createdAt || now,
        updatedAt: now,
        version: this.storageOptions.version,
      }

      let recovered = false
      try {
        await this.storage.setItem(key, cacheValue)
      }
      catch (error) {
        if (!this.enableQuotaManagement || !(error instanceof DOMException) || error.name !== 'QuotaExceededError')
          throw error
        /** 浏览器的估算可能滞后。实际超限时只淘汰一批并重试一次。 */
        const cleaned = await this.quotaManager.cleanup(undefined, true)
        if (!cleaned.length)
          throw error
        recovered = true
        await this.storage.setItem(key, cacheValue)
      }

      if (this.enableQuotaManagement) {
        await this.quotaManager.recordAccess(
          key,
          size,
          cacheValue.createdAt,
          cacheValue.updatedAt,
        )

        if (!recovered)
          await this.quotaManager.autoCleanup()
      }
    }
    catch (error) {
      this.logger.error(error instanceof DOMException && error.name === 'QuotaExceededError' ? '缓存失败: 超出配额' : '缓存失败')
    }
  }

  /**
   * 删除缓存项
   * @param key 缓存键
   */
  async remove(key: string) {
    await this.storage.removeItem(key)

    if (this.enableQuotaManagement)
      await this.quotaManager.recordRemoval(key)
  }

  /**
   * 清空缓存
   */
  async clear() {
    await this.storage.clear()

    if (this.enableQuotaManagement)
      await this.quotaManager.clearAllMeta()
  }

  /**
   * 统计实际缓存条目及值的估算大小，不包含数据库索引和存储开销。
   * @param signal 可选的取消信号
   * @returns 缓存条目数与估算大小（字节）
   */
  async getStats(signal?: AbortSignal): Promise<CacheStats> {
    const stats: CacheStats = { itemCount: 0, estimatedSize: 0 }
    throwIfAborted(signal)
    const keys = await this.storage.keys()
    throwIfAborted(signal)
    for (let offset = 0; offset < keys.length; offset += STATS_READ_BATCH_SIZE) {
      const batchKeys = keys.slice(offset, offset + STATS_READ_BATCH_SIZE)
      const caches = await Promise.all(
        batchKeys.map(key => this.storage.getItem<CacheValue<T>>(key)),
      )
      throwIfAborted(signal)
      for (const cache of caches) {
        if (!cache)
          continue
        stats.itemCount += 1
        stats.estimatedSize += await this.estimateSize(cache.value, signal) ?? 0
      }
      if (offset + STATS_READ_BATCH_SIZE < keys.length)
        await yieldToMainThread()
      throwIfAborted(signal)
    }
    return stats
  }

  /**
   * 获取空间限额管理器
   * @returns 空间限额管理器实例
   */
  getQuotaManager(): QuotaManager {
    return this.quotaManager
  }

  /**
   * 获取缓存项的创建时间
   * @param key 缓存键
   * @returns 创建时间戳，如果缓存项不存在则返回 undefined
   */
  async getCreatedAt(key: string): Promise<number | undefined> {
    const cache = await this.storage.getItem<CacheValue<T>>(key)
    return cache?.createdAt
  }

  /**
   * 获取缓存项的更新时间
   * @param key 缓存键
   * @returns 更新时间戳，如果缓存项不存在则返回 undefined
   */
  async getUpdatedAt(key: string): Promise<number | undefined> {
    const cache = await this.storage.getItem<CacheValue<T>>(key)
    return cache?.updatedAt
  }

  /**
   * 获取缓存项的年龄（从创建到现在的时间）
   * @param key 缓存键
   * @returns 缓存项年龄（毫秒），如果缓存项不存在则返回 undefined
   */
  async getAge(key: string): Promise<number | undefined> {
    const createdAt = await this.getCreatedAt(key)
    if (createdAt === undefined)
      return undefined
    return Date.now() - createdAt
  }

  /**
   * 获取缓存项的新鲜度（从上次更新到现在的时间）
   * @param key 缓存键
   * @returns 缓存项新鲜度（毫秒），如果缓存项不存在则返回 undefined
   */
  async getFreshness(key: string): Promise<number | undefined> {
    const updatedAt = await this.getUpdatedAt(key)
    if (updatedAt === undefined)
      return undefined
    return Date.now() - updatedAt
  }

  /**
   * 估算数据大小
   * @param value 需要估算大小的数据
   * @returns 估算的数据大小（字节）或 undefined（如果无法估算）
   */
  private async estimateSize(value: T, signal?: AbortSignal): Promise<number | undefined> {
    try {
      const visited = new WeakSet<object>()
      type Pending
        = | { type: 'value', value: unknown }
          | { type: 'array', value: unknown[], index: number }
      const pending: Pending[] = [{ type: 'value', value }]
      let estimatedSize = 0
      let processed = 0

      while (pending.length > 0) {
        throwIfAborted(signal)
        const task = pending.pop()!
        if (task.type === 'array') {
          if (task.index < task.value.length) {
            pending.push({ ...task, index: task.index + 1 })
            pending.push({ type: 'value', value: task.value[task.index] })
          }
          processed += 1
          if (processed >= ESTIMATE_YIELD_INTERVAL && pending.length > 0) {
            processed = 0
            await yieldToMainThread()
          }
          continue
        }

        const item = task.value
        if (item instanceof Blob) {
          estimatedSize += item.size
        }
        else if (item instanceof ArrayBuffer || ArrayBuffer.isView(item)) {
          estimatedSize += item.byteLength
        }
        else if (item !== null && typeof item === 'object') {
          if (!visited.has(item)) {
            visited.add(item)

            if ('toJSON' in item && typeof item.toJSON === 'function') {
              pending.push({ type: 'value', value: item.toJSON() })
            }
            else if (Array.isArray(item)) {
              pending.push({ type: 'array', value: item, index: 0 })
            }
            else {
              for (const [key, entry] of Object.entries(item)) {
                estimatedSize += utf8Size(key)
                pending.push({ type: 'value', value: entry })
              }
            }
          }
        }
        else if (typeof item === 'string') {
          estimatedSize += await jsonStringSize(item, signal)
        }
        else {
          const serialized = JSON.stringify(item)
          if (serialized !== undefined)
            estimatedSize += utf8Size(serialized)
        }

        processed += 1
        if (processed >= ESTIMATE_YIELD_INTERVAL && pending.length > 0) {
          processed = 0
          await yieldToMainThread()
        }
      }
      return estimatedSize
    }
    catch (error) {
      if (signal?.aborted)
        throw error
      this.logger.warn('无法估算缓存项的大小')
      return undefined
    }
  }
}
