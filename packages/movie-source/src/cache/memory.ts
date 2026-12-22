import type {
  KeyValueCache,
  KeyValueCacheEntry,
  KeyValueCacheFetchOptions,
  KeyValueCacheGetEntryOptions,
  KeyValueCacheSetOptions,
  MemoryKeyValueCacheOptions,
} from '../model/types.ts'

const DEFAULT_MAX_ENTRIES = 256

interface MemoryEntry<T = unknown> extends KeyValueCacheEntry<T> {
  expiresAt: number
}

function compoundKey(namespace: string, key: string): string {
  return `${namespace}\0${key}`
}

/**
 * 创建零外部依赖的纯内存键值缓存（实现 KeyValueCache 端口）：
 * - 支持 TTL 过期、LRU 淘汰与 `includeExpired` 离线兜底读取
 * - 支持短负缓存与 in-flight 并发合并，并按代数防清理期间脏回写
 * - 绑定 AbortSignal 后撤权即刻清空并禁止后续写入
 */
export function createMemoryKeyValueCache(options: MemoryKeyValueCacheOptions = {}): KeyValueCache {
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES)
  const now = options.now ?? Date.now
  const signal = options.signal
  const entries = new Map<string, MemoryEntry>()
  const inFlight = new Map<string, { promise: Promise<unknown>, signal?: AbortSignal }>()
  let globalGen = 0
  const namespaceGen = new Map<string, number>()
  const keyGen = new Map<string, number>()
  let disposed = Boolean(signal?.aborted)

  function invalidateAll() {
    globalGen++
    namespaceGen.clear()
    keyGen.clear()
    inFlight.clear()
  }

  function dispose() {
    disposed = true
    entries.clear()
    invalidateAll()
  }

  if (signal && !signal.aborted)
    signal.addEventListener('abort', dispose, { once: true })

  function isActive(): boolean {
    if (signal?.aborted && !disposed)
      dispose()
    return !disposed
  }

  function getEntrySync<T>(
    namespace: string,
    key: string,
    getOptions?: KeyValueCacheGetEntryOptions,
  ): MemoryEntry<T> | undefined {
    if (!isActive())
      return undefined

    const fullKey = compoundKey(namespace, key)
    const entry = entries.get(fullKey)
    if (!entry)
      return undefined

    if (entry.expiresAt <= now()) {
      if (getOptions?.includeExpired)
        return entry as MemoryEntry<T>
      entries.delete(fullKey)
      return undefined
    }

    // LRU 提升：删除再插入移至末尾
    entries.delete(fullKey)
    entries.set(fullKey, entry)
    return entry as MemoryEntry<T>
  }

  async function getEntry<T>(
    namespace: string,
    key: string,
    getOptions?: KeyValueCacheGetEntryOptions,
  ): Promise<KeyValueCacheEntry<T> | undefined> {
    return getEntrySync<T>(namespace, key, getOptions)
  }

  async function get<T>(namespace: string, key: string): Promise<T | null | undefined> {
    const entry = getEntrySync<T>(namespace, key)
    if (!entry)
      return undefined
    return entry.negative ? null : entry.value
  }

  async function set<T>(
    namespace: string,
    key: string,
    value: T | null,
    setOptions: KeyValueCacheSetOptions,
  ): Promise<void> {
    if (!isActive())
      return

    const fullKey = compoundKey(namespace, key)
    const entry: MemoryEntry<T> = {
      value,
      ...(setOptions.negative ? { negative: true } : {}),
      expiresAt: now() + Math.max(0, setOptions.ttlMs),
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
    const fullKey = compoundKey(namespace, key)
    keyGen.set(fullKey, (keyGen.get(fullKey) ?? 0) + 1)
    inFlight.delete(fullKey)
    entries.delete(fullKey)
  }

  async function clearNamespace(namespace: string): Promise<void> {
    namespaceGen.set(namespace, (namespaceGen.get(namespace) ?? 0) + 1)
    const prefix = `${namespace}\0`
    for (const fullKey of inFlight.keys()) {
      if (fullKey.startsWith(prefix))
        inFlight.delete(fullKey)
    }
    for (const fullKey of keyGen.keys()) {
      if (fullKey.startsWith(prefix))
        keyGen.delete(fullKey)
    }
    for (const fullKey of entries.keys()) {
      if (fullKey.startsWith(prefix))
        entries.delete(fullKey)
    }
  }

  async function clear(): Promise<void> {
    invalidateAll()
    entries.clear()
  }

  function cachedFetch<T>(
    namespace: string,
    key: string,
    fetcher: () => Promise<T | null | undefined>,
    fetchOptions: KeyValueCacheFetchOptions<T>,
  ): Promise<T | null | undefined> {
    if (!fetchOptions.bypassCache) {
      const hit = getEntrySync<T>(namespace, key)
      if (hit)
        return Promise.resolve(hit.negative ? null : hit.value)
    }

    const fullKey = compoundKey(namespace, key)
    if (!fetchOptions.bypassCache) {
      const existing = inFlight.get(fullKey)
      if (existing && !existing.signal?.aborted)
        return existing.promise as Promise<T | null | undefined>
    }

    const snapshotGlobal = globalGen
    const snapshotNs = namespaceGen.get(namespace) ?? 0
    const snapshotKey = keyGen.get(fullKey) ?? 0
    const isFresh = () =>
      isActive()
      && globalGen === snapshotGlobal
      && (namespaceGen.get(namespace) ?? 0) === snapshotNs
      && (keyGen.get(fullKey) ?? 0) === snapshotKey

    const isNegative = fetchOptions.isNegative ?? (value => value === null || value === undefined)
    const negativeTtlMs = fetchOptions.negativeTtlMs ?? 0

    let rawPromise: Promise<T | null | undefined>
    try {
      rawPromise = fetcher()
    }
    catch (error) {
      rawPromise = Promise.reject(error)
    }

    const task = (async (): Promise<T | null | undefined> => {
      try {
        const result = await rawPromise
        if (isNegative(result)) {
          if (negativeTtlMs > 0 && isFresh())
            await set<T>(namespace, key, null, { ttlMs: negativeTtlMs, negative: true })
          return result
        }
        if (fetchOptions.ttlMs > 0 && isFresh())
          await set<T>(namespace, key, result as T, { ttlMs: fetchOptions.ttlMs })
        return result
      }
      catch (error) {
        if (fetchOptions.isNegativeError?.(error)) {
          if (negativeTtlMs > 0 && isFresh())
            await set<T>(namespace, key, null, { ttlMs: negativeTtlMs, negative: true })
          return null
        }
        throw error
      }
    })()

    if (!fetchOptions.bypassCache) {
      const entry = { promise: task, signal: fetchOptions.signal }
      inFlight.set(fullKey, entry)
      const removeIfCurrent = () => {
        if (inFlight.get(fullKey) === entry)
          inFlight.delete(fullKey)
      }
      fetchOptions.signal?.addEventListener('abort', removeIfCurrent, { once: true })
      void task.finally(() => {
        fetchOptions.signal?.removeEventListener('abort', removeIfCurrent)
        removeIfCurrent()
      }).catch(() => {})
    }

    return task
  }

  return {
    get,
    getEntry,
    set,
    remove,
    clearNamespace,
    clear,
    cachedFetch,
  }
}
