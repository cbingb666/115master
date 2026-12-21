import type { DataCache, DataCacheFetchOptions } from './types.ts'

const textEncoder = new TextEncoder()

/** 一次性估算待写入数据值的字节数（支持嵌套 Blob / ArrayBuffer / TypedArray） */
export function estimateDataSize(value: unknown): number {
  if (value === null || value === undefined)
    return 0
  if (typeof value === 'string')
    return textEncoder.encode(value).byteLength
  if (value instanceof Blob)
    return value.size
  if (value instanceof ArrayBuffer)
    return value.byteLength
  if (ArrayBuffer.isView(value))
    return value.byteLength

  let binaryBytes = 0
  try {
    const json = JSON.stringify(value, (_key, current) => {
      if (current instanceof Blob) {
        binaryBytes += current.size
        return ''
      }
      if (current instanceof ArrayBuffer) {
        binaryBytes += current.byteLength
        return ''
      }
      if (ArrayBuffer.isView(current)) {
        binaryBytes += current.byteLength
        return ''
      }
      return current
    })
    return binaryBytes + (json ? textEncoder.encode(json).byteLength : 0)
  }
  catch {
    return binaryBytes
  }
}

export function createAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error)
    return signal.reason
  return new DOMException('The operation was aborted.', 'AbortError')
}

export function compoundKey(namespace: string, key: string): string {
  return `${namespace}\0${key}`
}

/**
 * 供 DataCache 实现共用的 in-flight 并发合并与 TTL/负缓存编排器。
 * 支持按全局 / 命名空间 / 单键维度跟踪代数，防止清理或删除期间的在途请求回写陈旧数据。
 */
export class InFlightCoordinator {
  private readonly inFlight = new Map<string, { promise: Promise<unknown>, signal?: AbortSignal }>()
  private globalGen = 0
  private readonly namespaceGen = new Map<string, number>()
  private readonly keyGen = new Map<string, number>()

  invalidateAll() {
    this.globalGen++
    this.namespaceGen.clear()
    this.keyGen.clear()
    this.inFlight.clear()
  }

  invalidateNamespace(namespace: string) {
    this.namespaceGen.set(namespace, (this.namespaceGen.get(namespace) ?? 0) + 1)
    const prefix = `${namespace}\0`
    for (const fullKey of this.inFlight.keys()) {
      if (fullKey.startsWith(prefix))
        this.inFlight.delete(fullKey)
    }
    for (const fullKey of this.keyGen.keys()) {
      if (fullKey.startsWith(prefix))
        this.keyGen.delete(fullKey)
    }
  }

  invalidateKey(namespace: string, key: string) {
    const fullKey = compoundKey(namespace, key)
    this.keyGen.set(fullKey, (this.keyGen.get(fullKey) ?? 0) + 1)
    this.inFlight.delete(fullKey)
  }

  run<T>(
    cache: Pick<DataCache, 'getEntry' | 'set'>,
    namespace: string,
    key: string,
    fetcher: () => Promise<T | null | undefined>,
    options: DataCacheFetchOptions<T>,
    canWrite: () => boolean = () => true,
    readEntrySync?: () => { hit: boolean, value: T | null | undefined },
  ): Promise<T | null | undefined> {
    if (readEntrySync) {
      if (!options.bypassCache) {
        const synced = readEntrySync()
        if (synced.hit)
          return Promise.resolve(synced.value)
      }
      return this.execute(cache, namespace, key, fetcher, options, canWrite)
    }

    return (async () => {
      if (!options.bypassCache) {
        try {
          const entry = await cache.getEntry<T>(namespace, key)
          if (entry)
            return entry.negative ? null : entry.value
        }
        catch {}
      }
      return this.execute(cache, namespace, key, fetcher, options, canWrite)
    })()
  }

  private execute<T>(
    cache: Pick<DataCache, 'set'>,
    namespace: string,
    key: string,
    fetcher: () => Promise<T | null | undefined>,
    options: DataCacheFetchOptions<T>,
    canWrite: () => boolean,
  ): Promise<T | null | undefined> {
    const fullKey = compoundKey(namespace, key)
    if (!options.bypassCache) {
      const existing = this.inFlight.get(fullKey)
      if (existing && !existing.signal?.aborted)
        return existing.promise as Promise<T | null | undefined>
    }

    const snapshotGlobal = this.globalGen
    const snapshotNs = this.namespaceGen.get(namespace) ?? 0
    const snapshotKey = this.keyGen.get(fullKey) ?? 0
    const isFresh = () =>
      canWrite()
      && this.globalGen === snapshotGlobal
      && (this.namespaceGen.get(namespace) ?? 0) === snapshotNs
      && (this.keyGen.get(fullKey) ?? 0) === snapshotKey

    const isNegative = options.isNegative ?? (value => value === null || value === undefined)
    const negativeTtlMs = options.negativeTtlMs ?? 0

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
          if (negativeTtlMs > 0 && isFresh()) {
            try {
              await cache.set<T>(namespace, key, null, { ttlMs: negativeTtlMs, negative: true })
            }
            catch {}
          }
          return result
        }
        if (options.ttlMs > 0 && isFresh()) {
          try {
            await cache.set<T>(namespace, key, result as T, { ttlMs: options.ttlMs })
          }
          catch {}
        }
        return result
      }
      catch (error) {
        if (options.isNegativeError?.(error)) {
          if (negativeTtlMs > 0 && isFresh()) {
            try {
              await cache.set<T>(namespace, key, null, { ttlMs: negativeTtlMs, negative: true })
            }
            catch {}
          }
          return null
        }
        throw error
      }
    })()

    if (!options.bypassCache) {
      const entry = { promise: task, signal: options.signal }
      this.inFlight.set(fullKey, entry)
      const removeIfCurrent = () => {
        if (this.inFlight.get(fullKey) === entry)
          this.inFlight.delete(fullKey)
      }
      options.signal?.addEventListener('abort', removeIfCurrent, { once: true })
      void task.finally(() => {
        options.signal?.removeEventListener('abort', removeIfCurrent)
        removeIfCurrent()
      }).catch(() => {})
    }

    return task
  }
}

/** 统一的数据缓存读取、TTL、短负缓存与并发合并包装器 */
export function cachedFetch<T>(
  cache: DataCache,
  namespace: string,
  key: string,
  fetcher: () => Promise<T | null | undefined>,
  options: DataCacheFetchOptions<T>,
): Promise<T | null | undefined> {
  return cache.cachedFetch(namespace, key, fetcher, options)
}

/** `cachedFetch` 的便捷别名 */
export const withCache = cachedFetch
