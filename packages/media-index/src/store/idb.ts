import type {
  CompositeKey,
  MediaIndexStore,
  MediaIndexTx,
  StoreTableMap,
  StoreTableName,
} from './types.ts'
import { MEDIA_INDEX_SCHEMA_VERSION } from '../types.ts'
import {
  ALL_STORE_TABLES,
  compareCompositeKeys,
  extractRecordKey,
  isQuotaError,
  matchesKeyPrefix,
  MediaIndexStorageError,
  TABLE_INDEXES,
  TABLE_KEY_PATHS,
} from './types.ts'

export const DEFAULT_MEDIA_INDEX_DB_NAME = '115master_media_index_v1'

export interface IndexedDBMediaIndexStoreOptions {
  dbName?: string
  indexedDB?: IDBFactory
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

function createSchema(db: IDBDatabase) {
  for (const table of ALL_STORE_TABLES) {
    if (db.objectStoreNames.contains(table))
      continue
    const keyPath = [...TABLE_KEY_PATHS[table]]
    const store = db.createObjectStore(table, { keyPath })
    for (const index of TABLE_INDEXES[table]) {
      store.createIndex(index.name, [...index.keyPath], { unique: Boolean(index.unique) })
    }
  }
}

function buildPrefixRange(table: StoreTableName, prefix: CompositeKey): IDBKeyRange | undefined {
  if (typeof IDBKeyRange === 'undefined' || !prefix.length)
    return undefined
  const keyLen = TABLE_KEY_PATHS[table].length
  if (prefix.length >= keyLen)
    return IDBKeyRange.only([...prefix])

  const lower: (string | number)[] = [...prefix]
  const upper: (string | number)[] = [...prefix]
  for (let i = prefix.length; i < keyLen; i++) {
    lower.push(-Infinity)
    upper.push('\uFFFF')
  }
  return IDBKeyRange.bound(lower, upper)
}

/**
 * 同源单 IndexedDB 持久化引擎：
 * - 全部 15 张表均以 `scopeId` 为复合主键首列，天然支持多账号 / 多空间隔离
 * - 真正的多表原子 `readwrite` / `readonly` 事务，配额错误映射为 `MediaIndexStorageError('quota')`
 */
export class IndexedDBMediaIndexStore implements MediaIndexStore {
  private readonly dbName: string
  private readonly getFactory: () => IDBFactory | undefined
  private dbPromise?: Promise<IDBDatabase>
  private activeDb?: IDBDatabase

  constructor(options: IndexedDBMediaIndexStoreOptions = {}) {
    this.dbName = options.dbName ?? DEFAULT_MEDIA_INDEX_DB_NAME
    this.getFactory = () => options.indexedDB ?? globalThis.indexedDB
  }

  async transaction<R>(
    tables: readonly StoreTableName[],
    mode: 'readonly' | 'readwrite',
    fn: (tx: MediaIndexTx) => Promise<R>,
  ): Promise<R> {
    const db = await this.openDB()
    const idbTx = db.transaction([...tables], mode)
    const done = waitTransaction(idbTx)

    const tx: MediaIndexTx = {
      get: async <T extends StoreTableName>(table: T, key: CompositeKey) => {
        const store = idbTx.objectStore(table)
        return requestToPromise<StoreTableMap[T] | undefined>(store.get([...key]))
      },
      put: async <T extends StoreTableName>(table: T, record: StoreTableMap[T]) => {
        const store = idbTx.objectStore(table)
        await requestToPromise(store.put(record))
      },
      delete: async <T extends StoreTableName>(table: T, key: CompositeKey) => {
        const store = idbTx.objectStore(table)
        await requestToPromise(store.delete([...key]))
      },
      listByScope: async <T extends StoreTableName>(table: T, scopeId: string) => {
        return tx.listByPrefix(table, [scopeId])
      },
      listByPrefix: async <T extends StoreTableName>(table: T, prefix: CompositeKey) => {
        const store = idbTx.objectStore(table)
        const range = buildPrefixRange(table, prefix)
        const results: StoreTableMap[T][] = []
        await new Promise<void>((resolve, reject) => {
          const cursorReq = range ? store.openCursor(range) : store.openCursor()
          cursorReq.onerror = () => reject(cursorReq.error ?? new Error('Cursor failed'))
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result
            if (!cursor) {
              resolve()
              return
            }
            const record = cursor.value as StoreTableMap[T]
            const key = extractRecordKey(table, record)
            if (matchesKeyPrefix(key, prefix))
              results.push(record)
            cursor.continue()
          }
        })
        results.sort((a, b) => compareCompositeKeys(extractRecordKey(table, a), extractRecordKey(table, b)))
        return results
      },
      deleteByPrefix: async <T extends StoreTableName>(table: T, prefix: CompositeKey) => {
        const store = idbTx.objectStore(table)
        const range = buildPrefixRange(table, prefix)
        let deleted = 0
        await new Promise<void>((resolve, reject) => {
          const cursorReq = range ? store.openCursor(range) : store.openCursor()
          cursorReq.onerror = () => reject(cursorReq.error ?? new Error('Cursor delete failed'))
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result
            if (!cursor) {
              resolve()
              return
            }
            const record = cursor.value as StoreTableMap[T]
            const key = extractRecordKey(table, record)
            if (matchesKeyPrefix(key, prefix)) {
              cursor.delete()
              deleted++
            }
            cursor.continue()
          }
        })
        return deleted
      },
    }

    try {
      const result = await fn(tx)
      await done
      return result
    }
    catch (error) {
      try {
        idbTx.abort()
      }
      catch {}
      await done.catch(() => {})
      if (error instanceof MediaIndexStorageError)
        throw error
      if (isQuotaError(error))
        throw new MediaIndexStorageError('quota', 'IndexedDB quota exceeded', error)
      throw error
    }
  }

  async clearScope(scopeId: string): Promise<void> {
    await this.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      for (const table of ALL_STORE_TABLES)
        await tx.deleteByPrefix(table, [scopeId])
    })
  }

  close(): void {
    this.activeDb?.close()
    this.activeDb = undefined
    this.dbPromise = undefined
  }

  private openDB(): Promise<IDBDatabase> {
    if (this.dbPromise)
      return this.dbPromise
    const factory = this.getFactory()
    if (!factory)
      return Promise.reject(new MediaIndexStorageError('storage', 'IndexedDB is unavailable'))

    const pending = new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(this.dbName, MEDIA_INDEX_SCHEMA_VERSION)
      request.onupgradeneeded = () => {
        createSchema(request.result)
      }
      request.onsuccess = () => {
        const db = request.result
        this.activeDb = db
        db.onversionchange = () => {
          db.close()
          if (this.activeDb === db)
            this.activeDb = undefined
          if (this.dbPromise === pending)
            this.dbPromise = undefined
        }
        resolve(db)
      }
      request.onerror = () => {
        if (this.dbPromise === pending)
          this.dbPromise = undefined
        const err = request.error
        reject(new MediaIndexStorageError(isQuotaError(err) ? 'quota' : 'storage', 'Failed to open MediaIndex IndexedDB', err))
      }
    })
    this.dbPromise = pending
    return pending
  }
}

export function createIndexedDBMediaIndexStore(options?: IndexedDBMediaIndexStoreOptions): IndexedDBMediaIndexStore {
  return new IndexedDBMediaIndexStore(options)
}
