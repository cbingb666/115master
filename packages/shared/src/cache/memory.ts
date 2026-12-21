import type {
  CacheStats,
  DataCache,
  DataCacheEntry,
  DataCacheFetchOptions,
  DataCacheGetEntryOptions,
  DataCacheSetOptions,
  MemoryDataCacheOptions,
} from './types.ts'
import { compoundKey, createAbortError, estimateDataSize, InFlightCoordinator } from './cachedFetch.ts'

const DEFAULT_MAX_ENTRIES = 256

/**
 * 纯内存数据缓存（与持久化 DataCache 实现同一接口）。
 * 专为 Space 长廊等隐私隔离场景设计：支持 TTL、短负缓存、in-flight 并发合并，
 * 绑定 AbortSignal 后在撤权瞬间立刻清空并阻止后续写入。
 */
export function createMemoryDataCache(options: MemoryDataCacheOptions = {}): DataCache {
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES)
  const now = options.now ?? Date.now
  const signal = options.signal
  const entries = new Map<string, DataCacheEntry>()
  const coordinator = new InFlightCoordinator()
  let disposed = Boolean(signal?.aborted)

  function dispose() {
    disposed = true
    entries.clear()
    coordinator.invalidateAll()
  }

  if (signal && !signal.aborted)
    signal.addEventListener('abort', dispose, { once: true })

  function isActive() {
    if (signal?.aborted && !disposed)
      dispose()
    return !disposed
  }

  function getEntrySync<T>(
    namespace: string,
    key: string,
    getOptions?: DataCacheGetEntryOptions,
  ): DataCacheEntry<T> | undefined {
    if (!isActive())
      return undefined

    const fullKey = compoundKey(namespace, key)
    const entry = entries.get(fullKey)
    if (!entry)
      return undefined

    const current = now()
    if (entry.expiresAt <= current) {
      if (getOptions?.includeExpired)
        return entry as DataCacheEntry<T>
      entries.delete(fullKey)
      return undefined
    }

    // LRU 提升：删除再插入移至末尾
    entry.accessedAt = current
    entries.delete(fullKey)
    entries.set(fullKey, entry)
    return entry as DataCacheEntry<T>
  }

  async function getEntry<T>(
    namespace: string,
    key: string,
    getOptions?: DataCacheGetEntryOptions,
  ): Promise<DataCacheEntry<T> | undefined> {
    return getEntrySync<T>(namespace, key, getOptions)
  }

  async function get<T>(namespace: string, key: string): Promise<T | null | undefined> {
    const entry = await getEntry<T>(namespace, key)
    if (!entry)
      return undefined
    return entry.negative ? null : entry.value
  }

  async function set<T>(
    namespace: string,
    key: string,
    value: T | null,
    setOptions: DataCacheSetOptions,
  ): Promise<void> {
    if (!isActive())
      return

    const current = now()
    const fullKey = compoundKey(namespace, key)
    const entry: DataCacheEntry<T> = {
      key,
      namespace,
      value,
      ...(setOptions.negative ? { negative: true } : {}),
      size: setOptions.negative ? 0 : estimateDataSize(value),
      createdAt: current,
      expiresAt: current + Math.max(0, setOptions.ttlMs),
      accessedAt: current,
    }
    entries.delete(fullKey)
    entries.set(fullKey, entry)

    while (entries.size > maxEntries) {
      const oldest = entries.keys().next().value
      if (oldest === undefined)
        break
      entries.delete(oldest)
    }
  }

  async function remove(namespace: string, key: string): Promise<void> {
    coordinator.invalidateKey(namespace, key)
    entries.delete(compoundKey(namespace, key))
  }

  async function clearNamespace(namespace: string): Promise<void> {
    coordinator.invalidateNamespace(namespace)
    const prefix = `${namespace}\0`
    for (const fullKey of entries.keys()) {
      if (fullKey.startsWith(prefix))
        entries.delete(fullKey)
    }
  }

  async function clear(): Promise<void> {
    coordinator.invalidateAll()
    entries.clear()
  }

  async function getStats(abortSignal?: AbortSignal): Promise<CacheStats> {
    if (abortSignal?.aborted)
      throw createAbortError(abortSignal)
    if (!isActive())
      return { itemCount: 0, estimatedSize: 0 }

    const current = now()
    let itemCount = 0
    let estimatedSize = 0
    for (const entry of entries.values()) {
      if (abortSignal?.aborted)
        throw createAbortError(abortSignal)
      if (entry.expiresAt > current) {
        itemCount++
        estimatedSize += entry.size
      }
    }
    return { itemCount, estimatedSize }
  }

  function cachedFetch<T>(
    namespace: string,
    key: string,
    fetcher: () => Promise<T | null | undefined>,
    fetchOptions: DataCacheFetchOptions<T>,
  ): Promise<T | null | undefined> {
    return coordinator.run(
      { getEntry, set },
      namespace,
      key,
      fetcher,
      fetchOptions,
      isActive,
      () => {
        const entry = getEntrySync<T>(namespace, key)
        return entry ? { hit: true, value: entry.negative ? null : entry.value } : { hit: false, value: undefined }
      },
    )
  }

  return {
    get,
    getEntry,
    set,
    remove,
    clearNamespace,
    clear,
    getStats,
    cachedFetch,
  }
}
