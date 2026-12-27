import type { ILogger } from '../logger/types.ts'
import type {
  CacheStats,
  DataCache,
  DataCacheEntry,
  DataCacheFetchOptions,
  DataCacheGetEntryOptions,
  DataCacheSetOptions,
  ImageCache,
  ImageCacheEntry,
  ImageCacheSetOptions,
  TwoLayerCache,
  TwoLayerCacheOptions,
} from './types.ts'
import { createAbortError, estimateDataSize, InFlightCoordinator } from './cachedFetch.ts'

export const DEFAULT_CACHE_DB_NAME = '115master_cache_v2'
export const DATA_STORE_NAME = 'data'
export const IMAGE_STORE_NAME = 'image'
export const DEFAULT_DATA_MAX_BYTES = 30 * 1024 * 1024
export const DEFAULT_IMAGE_MAX_BYTES = 250 * 1024 * 1024
export const DEFAULT_ACCESS_TOUCH_INTERVAL_MS = 5 * 60 * 1000
export const DEFAULT_EVICT_BATCH_SIZE = 32

const CACHE_DB_VERSION = 1
const INDEX_BY_NAMESPACE = 'by_namespace'
const INDEX_BY_EXPIRES_AT = 'by_expiresAt'
const INDEX_BY_ACCESSED_AT = 'by_accessedAt'

type StoreName = typeof DATA_STORE_NAME | typeof IMAGE_STORE_NAME

interface BaseStoredRecord {
  key: string
  namespace: string
  size: number
  createdAt: number
  expiresAt: number
  accessedAt: number
}

function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== 'object')
    return false
  const candidate = error as { name?: unknown, code?: unknown }
  return candidate.name === 'QuotaExceededError' || candidate.code === 22 || candidate.code === 1014
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  })
}

function waitTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error ?? new DOMException('Transaction aborted', 'AbortError'))
  })
}

function createStoreSchema(db: IDBDatabase, storeName: StoreName) {
  if (db.objectStoreNames.contains(storeName))
    return
  const store = db.createObjectStore(storeName, { keyPath: ['namespace', 'key'] })
  store.createIndex(INDEX_BY_NAMESPACE, 'namespace', { unique: false })
  store.createIndex(INDEX_BY_EXPIRES_AT, 'expiresAt', { unique: false })
  store.createIndex(INDEX_BY_ACCESSED_AT, 'accessedAt', { unique: false })
}

/** 内部单层存储控制器：提供 O(1) 大小统计、节流 accessedAt、配额 LRU 淘汰与清理竞态保护 */
class LayerStore<TRecord extends BaseStoredRecord> {
  private readonly pendingWrites = new Set<Promise<void>>()
  private clearing?: Promise<void>
  private readonly clearListeners = new Set<() => void>()
  private knownBytes?: number

  constructor(
    private readonly openDB: () => Promise<IDBDatabase>,
    private readonly storeName: StoreName,
    private readonly maxBytes: number,
    private readonly accessTouchIntervalMs: number,
    private readonly evictBatchSize: number,
    private readonly now: () => number,
    private readonly logger?: ILogger,
  ) {}

  onClear(listener: () => void): () => void {
    this.clearListeners.add(listener)
    return () => {
      this.clearListeners.delete(listener)
    }
  }

  async getRecord(
    namespace: string,
    key: string,
    includeExpired = false,
  ): Promise<TRecord | undefined> {
    await this.clearing?.catch(() => {})
    const db = await this.openDB()
    const tx = db.transaction(this.storeName, 'readonly')
    const store = tx.objectStore(this.storeName)
    const record = await requestToPromise<TRecord | undefined>(store.get([namespace, key]))
    if (!record)
      return undefined

    const current = this.now()
    if (record.expiresAt <= current) {
      if (includeExpired)
        return record
      // 过期记录立刻按未命中返回，并异步清理
      void this.deleteRecordQuietly(namespace, key, record.size)
      return undefined
    }

    // 节流刷新 accessedAt，避免每次读都触发写事务（消除读放大）
    if (current - record.accessedAt >= this.accessTouchIntervalMs)
      void this.touchAccessQuietly(namespace, key, current)

    return record
  }

  async putRecord(record: TRecord): Promise<void> {
    const clearing = this.clearing
    const write = (async () => {
      await clearing?.catch(() => {})
      await this.putWithQuotaGuard(record)
    })()
    this.pendingWrites.add(write)
    try {
      await write
    }
    finally {
      this.pendingWrites.delete(write)
    }
  }

  async deleteRecord(namespace: string, key: string): Promise<void> {
    const db = await this.openDB()
    const tx = db.transaction(this.storeName, 'readwrite')
    const done = waitTransaction(tx)
    const store = tx.objectStore(this.storeName)
    if (this.knownBytes !== undefined) {
      const getReq = store.get([namespace, key])
      getReq.onsuccess = () => {
        const existing = getReq.result as TRecord | undefined
        if (existing && this.knownBytes !== undefined)
          this.knownBytes = Math.max(0, this.knownBytes - existing.size)
        store.delete([namespace, key])
      }
    }
    else {
      store.delete([namespace, key])
    }
    await done
  }

  async clearNamespace(namespace: string): Promise<void> {
    const task = Promise.allSettled([this.clearing, ...this.pendingWrites]).then(async () => {
      const db = await this.openDB()
      const tx = db.transaction(this.storeName, 'readwrite')
      const done = waitTransaction(tx)
      const store = tx.objectStore(this.storeName)
      const index = store.index(INDEX_BY_NAMESPACE)
      const range = IDBKeyRange.only(namespace)
      const cursorReq = index.openCursor(range)
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result
        if (!cursor)
          return
        cursor.delete()
        cursor.continue()
      }
      await done
      this.knownBytes = undefined
    })
    this.clearing = task
    try {
      await task
    }
    finally {
      if (this.clearing === task)
        this.clearing = undefined
    }
  }

  async clear(): Promise<void> {
    for (const listener of this.clearListeners) {
      try {
        listener()
      }
      catch (error) {
        this.logger?.warn('执行缓存清理钩子失败', error)
      }
    }
    const task = Promise.allSettled([this.clearing, ...this.pendingWrites]).then(async () => {
      const db = await this.openDB()
      const tx = db.transaction(this.storeName, 'readwrite')
      const done = waitTransaction(tx)
      tx.objectStore(this.storeName).clear()
      await done
      this.knownBytes = 0
    })
    this.clearing = task
    try {
      await task
    }
    finally {
      if (this.clearing === task)
        this.clearing = undefined
    }
  }

  async getStats(signal?: AbortSignal): Promise<CacheStats> {
    if (signal?.aborted)
      throw createAbortError(signal)
    await this.clearing?.catch(() => {})
    return this.computeStats(signal)
  }

  private async computeStats(signal?: AbortSignal): Promise<CacheStats> {
    if (signal?.aborted)
      throw createAbortError(signal)

    const db = await this.openDB()
    if (signal?.aborted)
      throw createAbortError(signal)

    const current = this.now()
    const tx = db.transaction(this.storeName, 'readonly')
    const store = tx.objectStore(this.storeName)
    let itemCount = 0
    let estimatedSize = 0

    return new Promise<CacheStats>((resolve, reject) => {
      let settled = false
      const onAbort = () => {
        if (settled)
          return
        settled = true
        try {
          tx.abort()
        }
        catch {}
        reject(createAbortError(signal))
      }

      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort)
      }

      if (signal?.aborted) {
        onAbort()
        return
      }
      signal?.addEventListener('abort', onAbort, { once: true })

      const cursorReq = store.openCursor()
      cursorReq.onerror = () => {
        if (settled)
          return
        settled = true
        cleanup()
        reject(cursorReq.error ?? new Error('Failed to read cache stats'))
      }
      cursorReq.onsuccess = () => {
        if (settled)
          return
        if (signal?.aborted) {
          onAbort()
          return
        }
        const cursor = cursorReq.result
        if (!cursor) {
          settled = true
          cleanup()
          this.knownBytes = estimatedSize
          resolve({ itemCount, estimatedSize })
          return
        }
        const record = cursor.value as TRecord
        if (record.expiresAt > current) {
          itemCount++
          estimatedSize += record.size
        }
        cursor.continue()
      }
    })
  }

  private async putWithQuotaGuard(record: TRecord): Promise<void> {
    if (this.knownBytes === undefined) {
      const stats = await this.computeStats()
      this.knownBytes = stats.estimatedSize
    }

    if (this.knownBytes + record.size > this.maxBytes) {
      const targetBytes = Math.max(0, Math.floor(this.maxBytes * 0.85) - record.size)
      await this.evict(targetBytes, 0)
    }

    try {
      await this.writeSingle(record)
    }
    catch (error) {
      if (!isQuotaExceededError(error))
        throw error
      const targetBytes = Math.max(0, Math.floor(this.maxBytes * 0.75) - record.size)
      await this.evict(targetBytes, this.evictBatchSize)
      await this.writeSingle(record)
    }
  }

  private async writeSingle(record: TRecord): Promise<void> {
    const db = await this.openDB()
    const tx = db.transaction(this.storeName, 'readwrite')
    const done = waitTransaction(tx)
    const store = tx.objectStore(this.storeName)
    let previousSize = 0
    if (this.knownBytes !== undefined) {
      const getReq = store.get([record.namespace, record.key])
      getReq.onsuccess = () => {
        const existing = getReq.result as TRecord | undefined
        previousSize = existing?.size ?? 0
        store.put(record)
      }
    }
    else {
      store.put(record)
    }
    await done
    if (this.knownBytes !== undefined)
      this.knownBytes = Math.max(0, this.knownBytes - previousSize + record.size)
  }

  private async evict(targetBytes: number, minEvictCount: number): Promise<void> {
    const db = await this.openDB()
    const current = this.now()
    const tx = db.transaction(this.storeName, 'readwrite')
    const done = waitTransaction(tx)
    const store = tx.objectStore(this.storeName)

    let totalBytes = this.knownBytes ?? 0
    let evictedCount = 0

    /** 在同一事务内同步串联：先按 by_expiresAt 删过期项，再按 by_accessedAt 批量淘汰最旧项 */
    const startLruPass = () => {
      if (totalBytes <= targetBytes && evictedCount >= minEvictCount)
        return
      const accessedReq = store.index(INDEX_BY_ACCESSED_AT).openCursor()
      accessedReq.onsuccess = () => {
        const cursor = accessedReq.result
        if (!cursor || (totalBytes <= targetBytes && evictedCount >= minEvictCount))
          return
        const record = cursor.value as TRecord
        totalBytes = Math.max(0, totalBytes - record.size)
        evictedCount++
        cursor.delete()
        cursor.continue()
      }
    }

    const expiredReq = store.index(INDEX_BY_EXPIRES_AT).openCursor(IDBKeyRange.upperBound(current))
    expiredReq.onsuccess = () => {
      const cursor = expiredReq.result
      if (!cursor) {
        startLruPass()
        return
      }
      const record = cursor.value as TRecord
      totalBytes = Math.max(0, totalBytes - record.size)
      evictedCount++
      cursor.delete()
      cursor.continue()
    }

    await done
    this.knownBytes = totalBytes
  }

  private async deleteRecordQuietly(namespace: string, key: string, size: number): Promise<void> {
    try {
      const db = await this.openDB()
      const tx = db.transaction(this.storeName, 'readwrite')
      const done = waitTransaction(tx)
      tx.objectStore(this.storeName).delete([namespace, key])
      await done
      if (this.knownBytes !== undefined)
        this.knownBytes = Math.max(0, this.knownBytes - size)
    }
    catch {}
  }

  private async touchAccessQuietly(namespace: string, key: string, timestamp: number): Promise<void> {
    try {
      const db = await this.openDB()
      const tx = db.transaction(this.storeName, 'readwrite')
      const done = waitTransaction(tx)
      const store = tx.objectStore(this.storeName)
      const getReq = store.get([namespace, key])
      getReq.onsuccess = () => {
        const current = getReq.result as TRecord | undefined
        if (!current || current.expiresAt <= timestamp)
          return
        if (timestamp - current.accessedAt < this.accessTouchIntervalMs)
          return
        store.put({ ...current, accessedAt: timestamp })
      }
      await done
    }
    catch {}
  }
}

/**
 * 创建原生 IndexedDB 两层缓存引擎（数据层 `data` + 图像层 `image`）。
 * 两层独立统计、独立软配额与 LRU 淘汰，互不挤占。
 */
export function createTwoLayerCache(options: TwoLayerCacheOptions = {}): TwoLayerCache {
  const dbName = options.dbName ?? DEFAULT_CACHE_DB_NAME
  const dataMaxBytes = options.dataMaxBytes ?? DEFAULT_DATA_MAX_BYTES
  const imageMaxBytes = options.imageMaxBytes ?? DEFAULT_IMAGE_MAX_BYTES
  const accessTouchIntervalMs = options.accessTouchIntervalMs ?? DEFAULT_ACCESS_TOUCH_INTERVAL_MS
  const evictBatchSize = options.evictBatchSize ?? DEFAULT_EVICT_BATCH_SIZE
  const now = options.now ?? Date.now
  const logger = options.logger
  const getIdb = () => options.indexedDB ?? globalThis.indexedDB

  let dbPromise: Promise<IDBDatabase> | undefined
  let activeDb: IDBDatabase | undefined

  function openDB(): Promise<IDBDatabase> {
    if (dbPromise)
      return dbPromise
    const idb = getIdb()
    if (!idb)
      return Promise.reject(new Error('IndexedDB is unavailable in this environment'))

    const pending = new Promise<IDBDatabase>((resolve, reject) => {
      const request = idb.open(dbName, CACHE_DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        createStoreSchema(db, DATA_STORE_NAME)
        createStoreSchema(db, IMAGE_STORE_NAME)
      }
      request.onsuccess = () => {
        const db = request.result
        activeDb = db
        db.onversionchange = () => {
          db.close()
          if (activeDb === db)
            activeDb = undefined
          if (dbPromise === pending)
            dbPromise = undefined
        }
        resolve(db)
      }
      request.onerror = () => {
        if (dbPromise === pending)
          dbPromise = undefined
        reject(request.error ?? new Error(`Failed to open IndexedDB "${dbName}"`))
      }
      request.onblocked = () => {
        logger?.warn(`IndexedDB "${dbName}" 升级被其他标签页阻塞`)
      }
    })
    dbPromise = pending
    return pending
  }

  function close() {
    activeDb?.close()
    activeDb = undefined
    dbPromise = undefined
  }

  const dataStore = new LayerStore<DataCacheEntry>(
    openDB,
    DATA_STORE_NAME,
    dataMaxBytes,
    accessTouchIntervalMs,
    evictBatchSize,
    now,
    logger,
  )

  const imageStore = new LayerStore<ImageCacheEntry>(
    openDB,
    IMAGE_STORE_NAME,
    imageMaxBytes,
    accessTouchIntervalMs,
    evictBatchSize,
    now,
    logger,
  )

  const coordinator = new InFlightCoordinator()

  const data: DataCache = {
    async get<T>(namespace: string, key: string): Promise<T | null | undefined> {
      const entry = await dataStore.getRecord(namespace, key, false)
      if (!entry)
        return undefined
      return entry.negative ? null : (entry.value as T)
    },
    async getEntry<T>(
      namespace: string,
      key: string,
      getOptions?: DataCacheGetEntryOptions,
    ): Promise<DataCacheEntry<T> | undefined> {
      return await dataStore.getRecord(namespace, key, Boolean(getOptions?.includeExpired)) as DataCacheEntry<T> | undefined
    },
    async set<T>(
      namespace: string,
      key: string,
      value: T | null,
      setOptions: DataCacheSetOptions,
    ): Promise<void> {
      const current = now()
      const record: DataCacheEntry<T> = {
        key,
        namespace,
        value,
        ...(setOptions.negative ? { negative: true } : {}),
        size: setOptions.negative ? 0 : estimateDataSize(value),
        createdAt: current,
        expiresAt: current + Math.max(0, setOptions.ttlMs),
        accessedAt: current,
      }
      await dataStore.putRecord(record)
    },
    async remove(namespace: string, key: string): Promise<void> {
      coordinator.invalidateKey(namespace, key)
      await dataStore.deleteRecord(namespace, key)
    },
    async clearNamespace(namespace: string): Promise<void> {
      coordinator.invalidateNamespace(namespace)
      await dataStore.clearNamespace(namespace)
    },
    async clear(): Promise<void> {
      coordinator.invalidateAll()
      await dataStore.clear()
    },
    getStats(signal?: AbortSignal): Promise<CacheStats> {
      return dataStore.getStats(signal)
    },
    cachedFetch<T>(
      namespace: string,
      key: string,
      fetcher: () => Promise<T | null | undefined>,
      fetchOptions: DataCacheFetchOptions<T>,
    ): Promise<T | null | undefined> {
      return coordinator.run(data, namespace, key, fetcher, fetchOptions)
    },
  }

  const image: ImageCache = {
    async updateMeta<M>(namespace: string, key: string, update: (current: M | undefined) => M | undefined) {
      const db = await openDB()
      const tx = db.transaction(IMAGE_STORE_NAME, 'readwrite')
      const done = waitTransaction(tx)
      const store = tx.objectStore(IMAGE_STORE_NAME)
      const request = store.get([namespace, key])
      request.onsuccess = () => {
        const current = request.result as ImageCacheEntry<M> | undefined
        if (!current || current.expiresAt <= now())
          return
        const meta = update(current.meta)
        if (meta !== undefined)
          store.put({ ...current, meta })
      }
      await done
    },
    async get<M = unknown>(namespace: string, key: string): Promise<ImageCacheEntry<M> | undefined> {
      return await imageStore.getRecord(namespace, key, false) as ImageCacheEntry<M> | undefined
    },
    async set<M = unknown>(
      namespace: string,
      key: string,
      blob: Blob,
      setOptions: ImageCacheSetOptions<M>,
    ): Promise<void> {
      const current = now()
      const record: ImageCacheEntry<M> = {
        key,
        namespace,
        blob,
        ...(setOptions.meta !== undefined ? { meta: setOptions.meta } : {}),
        size: blob.size,
        createdAt: current,
        expiresAt: current + Math.max(0, setOptions.ttlMs),
        accessedAt: current,
      }
      await imageStore.putRecord(record)
    },
    remove(namespace: string, key: string): Promise<void> {
      return imageStore.deleteRecord(namespace, key)
    },
    clearNamespace(namespace: string): Promise<void> {
      return imageStore.clearNamespace(namespace)
    },
    clear(): Promise<void> {
      return imageStore.clear()
    },
    getStats(signal?: AbortSignal): Promise<CacheStats> {
      return imageStore.getStats(signal)
    },
    onClear(listener: () => void): () => void {
      return imageStore.onClear(listener)
    },
  }

  return {
    dbName,
    data,
    image,
    close,
  }
}
