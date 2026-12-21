import type {
  CompositeKey,
  MediaIndexStore,
  MediaIndexTx,
  StoreTableMap,
  StoreTableName,
} from './types.ts'
import {
  ALL_STORE_TABLES,
  compareCompositeKeys,
  extractRecordKey,
  matchesKeyPrefix,
  MediaIndexStorageError,
  serializeCompositeKey,
} from './types.ts'

export interface MemoryStoreFailureRule {
  failNextWriteWith?: 'quota' | 'storage' | null
  failOnTableWrite?: Partial<Record<StoreTableName, 'quota' | 'storage'>>
}

function clone<T>(value: T): T {
  return structuredClone(value)
}

/**
 * 内存原子事务存储：与 IndexedDB 存储保持完全一致的多表原子提交与失败回滚语义，
 * 供无浏览器单测、竞态回归验证与故障注入使用。
 */
export class MemoryMediaIndexStore implements MediaIndexStore {
  readonly fault: MemoryStoreFailureRule = {}
  private readonly tables = new Map<StoreTableName, Map<string, { key: CompositeKey, value: unknown }>>()
  private queue: Promise<void> = Promise.resolve()

  constructor() {
    for (const name of ALL_STORE_TABLES)
      this.tables.set(name, new Map())
  }

  async transaction<R>(
    tableNames: readonly StoreTableName[],
    mode: 'readonly' | 'readwrite',
    fn: (tx: MediaIndexTx) => Promise<R>,
  ): Promise<R> {
    const allowed = new Set(tableNames)
    let release!: () => void
    const previous = this.queue
    this.queue = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous

    /** 写事务在提交前使用副本缓冲，任一异常自动回滚整个事务 */
    const working = new Map<StoreTableName, Map<string, { key: CompositeKey, value: unknown }>>()
    if (mode === 'readwrite') {
      for (const name of tableNames) {
        const source = this.tables.get(name)!
        const copy = new Map<string, { key: CompositeKey, value: unknown }>()
        for (const [k, entry] of source)
          copy.set(k, { key: entry.key, value: clone(entry.value) })
        working.set(name, copy)
      }
    }

    const getMap = (table: StoreTableName) => {
      if (!allowed.has(table))
        throw new MediaIndexStorageError('storage', `Table ${table} not declared in transaction`)
      return mode === 'readwrite' ? working.get(table)! : this.tables.get(table)!
    }

    const tx: MediaIndexTx = {
      get: async <T extends StoreTableName>(table: T, key: CompositeKey) => {
        const entry = getMap(table).get(serializeCompositeKey(key))
        return entry ? clone(entry.value as StoreTableMap[T]) : undefined
      },
      put: async <T extends StoreTableName>(table: T, record: StoreTableMap[T]) => {
        if (mode !== 'readwrite')
          throw new MediaIndexStorageError('storage', 'Cannot write in readonly transaction')
        this.assertWriteAllowed(table)
        const key = extractRecordKey(table, record)
        getMap(table).set(serializeCompositeKey(key), { key, value: clone(record) })
      },
      delete: async <T extends StoreTableName>(table: T, key: CompositeKey) => {
        if (mode !== 'readwrite')
          throw new MediaIndexStorageError('storage', 'Cannot delete in readonly transaction')
        this.assertWriteAllowed(table)
        getMap(table).delete(serializeCompositeKey(key))
      },
      listByScope: async <T extends StoreTableName>(table: T, scopeId: string) => {
        return tx.listByPrefix(table, [scopeId])
      },
      listByPrefix: async <T extends StoreTableName>(table: T, prefix: CompositeKey) => {
        const matched: Array<{ key: CompositeKey, value: StoreTableMap[T] }> = []
        for (const entry of getMap(table).values()) {
          if (matchesKeyPrefix(entry.key, prefix))
            matched.push({ key: entry.key, value: clone(entry.value as StoreTableMap[T]) })
        }
        matched.sort((a, b) => compareCompositeKeys(a.key, b.key))
        return matched.map(item => item.value)
      },
      deleteByPrefix: async <T extends StoreTableName>(table: T, prefix: CompositeKey) => {
        if (mode !== 'readwrite')
          throw new MediaIndexStorageError('storage', 'Cannot delete in readonly transaction')
        this.assertWriteAllowed(table)
        const map = getMap(table)
        let count = 0
        for (const [k, entry] of [...map.entries()]) {
          if (matchesKeyPrefix(entry.key, prefix)) {
            map.delete(k)
            count++
          }
        }
        return count
      },
    }

    try {
      const result = await fn(tx)
      if (mode === 'readwrite') {
        for (const [name, map] of working)
          this.tables.set(name, map)
      }
      return result
    }
    finally {
      release()
    }
  }

  async clearScope(scopeId: string): Promise<void> {
    await this.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      for (const table of ALL_STORE_TABLES)
        await tx.deleteByPrefix(table, [scopeId])
    })
  }

  close(): void {
    // No external handles to release
  }

  private assertWriteAllowed(table: StoreTableName) {
    if (this.fault.failNextWriteWith) {
      const code = this.fault.failNextWriteWith
      this.fault.failNextWriteWith = null
      throw new MediaIndexStorageError(code, `Injected ${code} failure`)
    }
    const tableFail = this.fault.failOnTableWrite?.[table]
    if (tableFail)
      throw new MediaIndexStorageError(tableFail, `Injected ${tableFail} failure on ${table}`)
  }
}

export function createMemoryMediaIndexStore(): MemoryMediaIndexStore {
  return new MemoryMediaIndexStore()
}
