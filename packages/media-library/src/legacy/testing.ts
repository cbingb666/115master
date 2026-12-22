import type { LibraryClockPort, LibraryIndexedDBPort } from './types.ts'

interface FakeStoreState {
  keyPath: string | string[]
  indexes: Map<string, { keyPath: string | string[], multiEntry: boolean }>
  records: Map<string, Record<string, unknown>>
}

interface FakeDbState {
  version: number
  stores: Map<string, FakeStoreState>
}

function extractKey(record: Record<string, unknown>, keyPath: string | string[]): unknown {
  if (Array.isArray(keyPath))
    return keyPath.map(part => record[part])
  return record[keyPath]
}

function serializeKey(key: unknown): string {
  return JSON.stringify(key)
}

export interface FakeIndexedDBHarness {
  storage: LibraryIndexedDBPort
  getDbStoreNames: (dbName: string) => string[]
  getReadWriteTxCount: () => number
  resetTxCounts: () => void
}

export function createFakeIndexedDB(): FakeIndexedDBHarness {
  const databases = new Map<string, FakeDbState>()
  let readwriteTxCount = 0

  function makeReq<T>() {
    return {
      result: undefined as T,
      error: null as Error | null,
      onsuccess: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
      onupgradeneeded: null as ((ev: Event) => void) | null,
      onblocked: null as ((ev: Event) => void) | null,
    }
  }

  function makeDbHandle(dbState: FakeDbState): IDBDatabase {
    return {
      get objectStoreNames() {
        const names = [...dbState.stores.keys()]
        return {
          length: names.length,
          contains: (name: string) => dbState.stores.has(name),
          item: (i: number) => names[i] ?? null,
          [Symbol.iterator]: () => names[Symbol.iterator](),
        } as unknown as DOMStringList
      },
      onversionchange: null,
      createObjectStore(name: string, options?: IDBObjectStoreParameters) {
        const storeState: FakeStoreState = {
          keyPath: (options?.keyPath as string | string[]) ?? 'key',
          indexes: new Map(),
          records: new Map(),
        }
        dbState.stores.set(name, storeState)
        return {
          createIndex(indexName: string, keyPath: string | string[], indexOptions?: IDBIndexParameters) {
            storeState.indexes.set(indexName, {
              keyPath,
              multiEntry: Boolean(indexOptions?.multiEntry),
            })
            return {} as IDBIndex
          },
        } as unknown as IDBObjectStore
      },
      transaction(storeNames: string | string[], mode: IDBTransactionMode = 'readonly') {
        if (mode === 'readwrite')
          readwriteTxCount++
        const names = Array.isArray(storeNames) ? storeNames : [storeNames]
        let pendingOps = 0
        let completed = false
        const tx = {
          mode,
          error: null as Error | null,
          oncomplete: null as ((ev: Event) => void) | null,
          onerror: null as ((ev: Event) => void) | null,
          onabort: null as ((ev: Event) => void) | null,
          abort() {
            tx.onabort?.(new Event('abort'))
          },
          objectStore(name: string) {
            if (!names.includes(name))
              throw new Error(`Store ${name} not in transaction`)
            const state = dbState.stores.get(name)
            if (!state)
              throw new Error(`Store ${name} does not exist`)

            const finishOp = () => {
              pendingOps--
              if (pendingOps === 0 && !completed) {
                queueMicrotask(() => {
                  if (pendingOps === 0 && !completed) {
                    completed = true
                    tx.oncomplete?.(new Event('complete'))
                  }
                })
              }
            }

            const runOp = <T>(fn: () => T): IDBRequest<T> => {
              pendingOps++
              const req = makeReq<T>()
              queueMicrotask(() => {
                try {
                  req.result = fn()
                  req.onsuccess?.(new Event('success'))
                }
                catch (err) {
                  req.error = err as Error
                  req.onerror?.(new Event('error'))
                }
                finishOp()
              })
              return req as unknown as IDBRequest<T>
            }

            return {
              get(key: IDBValidKey) {
                return runOp(() => {
                  const raw = state.records.get(serializeKey(key))
                  return raw ? structuredClone(raw) : undefined
                })
              },
              getAll() {
                return runOp(() => [...state.records.values()].map(item => structuredClone(item)))
              },
              put(value: Record<string, unknown>) {
                return runOp(() => {
                  const key = extractKey(value, state.keyPath)
                  state.records.set(serializeKey(key), structuredClone(value))
                  return key as IDBValidKey
                })
              },
              delete(key: IDBValidKey) {
                return runOp(() => {
                  state.records.delete(serializeKey(key))
                  return undefined
                })
              },
              clear() {
                return runOp(() => {
                  state.records.clear()
                  return undefined
                })
              },
              index(indexName: string) {
                const idx = state.indexes.get(indexName)
                if (!idx)
                  throw new Error(`Index ${indexName} not found`)
                return {
                  get(query: IDBValidKey) {
                    return runOp(() => {
                      const target = serializeKey(query)
                      for (const record of state.records.values()) {
                        const val = extractKey(record, idx.keyPath)
                        if (idx.multiEntry && Array.isArray(val)) {
                          if (val.some(v => serializeKey(v) === target))
                            return structuredClone(record)
                        }
                        else if (serializeKey(val) === target) {
                          return structuredClone(record)
                        }
                      }
                      return undefined
                    })
                  },
                } as unknown as IDBIndex
              },
            } as unknown as IDBObjectStore
          },
        }
        queueMicrotask(() => {
          if (pendingOps === 0 && !completed) {
            completed = true
            tx.oncomplete?.(new Event('complete'))
          }
        })
        return tx as unknown as IDBTransaction
      },
      close() {},
    } as unknown as IDBDatabase
  }

  const factory: IDBFactory = {
    open(name: string, version = 1) {
      const req = makeReq<IDBDatabase>()
      queueMicrotask(() => {
        let state = databases.get(name)
        const isUpgrade = !state || state.version < version
        if (!state) {
          state = { version, stores: new Map() }
          databases.set(name, state)
        }
        else if (isUpgrade) {
          state.version = version
        }
        const handle = makeDbHandle(state)
        req.result = handle
        if (isUpgrade)
          req.onupgradeneeded?.(new Event('upgradeneeded'))
        req.onsuccess?.(new Event('success'))
      })
      return req as unknown as IDBOpenDBRequest
    },
    deleteDatabase(name: string) {
      const req = makeReq<undefined>()
      queueMicrotask(() => {
        databases.delete(name)
        req.onsuccess?.(new Event('success'))
      })
      return req as unknown as IDBOpenDBRequest
    },
    cmp: () => 0,
    databases: async () => [...databases.entries()].map(([name, s]) => ({ name, version: s.version })),
  }

  return {
    storage: { indexedDB: factory },
    getDbStoreNames: (dbName: string) => [...(databases.get(dbName)?.stores.keys() ?? [])],
    getReadWriteTxCount: () => readwriteTxCount,
    resetTxCounts: () => {
      readwriteTxCount = 0
    },
  }
}

export interface VirtualClock extends LibraryClockPort {
  advance: (ms: number) => Promise<void>
  setNow: (ms: number) => void
}

export function createVirtualClock(initialNow = 1_760_000_000_000): VirtualClock {
  let nowMs = initialNow
  let nextId = 1
  const timers = new Map<number, { fireAt: number, fn: () => void }>()

  async function flushMicrotasks() {
    for (let i = 0; i < 4; i++)
      await new Promise<void>(resolve => globalThis.setTimeout(resolve, 0))
  }

  return {
    now: () => nowMs,
    setNow(ms: number) {
      nowMs = ms
    },
    setTimeout(fn, ms) {
      const id = nextId++
      timers.set(id, { fireAt: nowMs + Math.max(0, ms), fn })
      return id as unknown as ReturnType<typeof setTimeout>
    },
    clearTimeout(handle) {
      timers.delete(handle as unknown as number)
    },
    async advance(ms: number) {
      const target = nowMs + Math.max(0, ms)
      await flushMicrotasks()
      while (true) {
        let earliestId: number | undefined
        let earliestTime = Infinity
        for (const [id, item] of timers) {
          if (item.fireAt <= target && item.fireAt < earliestTime) {
            earliestTime = item.fireAt
            earliestId = id
          }
        }
        if (earliestId === undefined)
          break
        const entry = timers.get(earliestId)!
        timers.delete(earliestId)
        nowMs = entry.fireAt
        entry.fn()
        await flushMicrotasks()
      }
      nowMs = target
      await flushMicrotasks()
    },
  }
}
