import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cachedFetch,
  createMemoryDataCache,
  createTwoLayerCache,
  DATA_STORE_NAME,
  DEFAULT_CACHE_DB_NAME,
  estimateDataSize,
  IMAGE_STORE_NAME,
  withCache,
} from './index.ts'

interface FakeKeyRange {
  kind: 'only' | 'upperBound'
  value: unknown
}

function compareKeys(a: unknown, b: unknown): number {
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.min(a.length, b.length)
    for (let i = 0; i < len; i++) {
      const diff = compareKeys(a[i], b[i])
      if (diff !== 0)
        return diff
    }
    return a.length - b.length
  }
  if (typeof a === 'number' && typeof b === 'number')
    return a - b
  return String(a).localeCompare(String(b))
}

function matchesRange(key: unknown, range?: FakeKeyRange | null): boolean {
  if (!range)
    return true
  if (range.kind === 'only')
    return compareKeys(key, range.value) === 0
  return compareKeys(key, range.value) <= 0
}

function extractKey(record: Record<string, unknown>, keyPath: string | string[]): unknown {
  if (Array.isArray(keyPath))
    return keyPath.map(part => record[part])
  return record[keyPath]
}

function serializeKey(key: unknown): string {
  return JSON.stringify(key)
}

interface FakeStoreState {
  keyPath: string | string[]
  indexes: Map<string, string>
  records: Map<string, Record<string, unknown>>
}

interface FakeDbState {
  version: number
  stores: Map<string, FakeStoreState>
}

function createFakeIndexedDB() {
  const databases = new Map<string, FakeDbState>()
  const stats = {
    readonlyTxCount: 0,
    readwriteTxCount: 0,
    putFailOnceWithQuota: false,
    putHook: undefined as ((storeName: string, record: Record<string, unknown>) => Promise<void> | void) | undefined,
  }

  function createRequest<T>() {
    const req: {
      result: T
      error: Error | null
      onsuccess: ((ev: Event) => void) | null
      onerror: ((ev: Event) => void) | null
      onupgradeneeded: ((ev: Event) => void) | null
      onblocked: ((ev: Event) => void) | null
    } = {
      result: undefined as T,
      error: null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
      onblocked: null,
    }
    return req
  }

  function makeCursorRequest(
    entries: Array<{ pk: string, sortKey: unknown, value: Record<string, unknown> }>,
    records: Map<string, Record<string, unknown>>,
    isAborted: () => boolean,
    scheduleDone: () => void,
  ) {
    const req = createRequest<IDBCursorWithValue | null>()
    let index = 0

    const step = () => {
      queueMicrotask(() => {
        if (isAborted())
          return
        if (index >= entries.length) {
          req.result = null
          req.onsuccess?.(new Event('success'))
          scheduleDone()
          return
        }
        const current = entries[index++]!
        let continued = false
        const cursor = {
          key: current.sortKey,
          primaryKey: current.pk,
          value: current.value,
          delete() {
            records.delete(current.pk)
          },
          continue() {
            continued = true
            step()
          },
        }
        req.result = cursor as unknown as IDBCursorWithValue
        req.onsuccess?.(new Event('success'))
        if (!continued)
          scheduleDone()
      })
    }

    step()
    return req as unknown as IDBRequest<IDBCursorWithValue | null>
  }

  function createDbHandle(dbState: FakeDbState): IDBDatabase {
    const handle = {
      get objectStoreNames() {
        const names = [...dbState.stores.keys()]
        return {
          length: names.length,
          contains: (name: string) => dbState.stores.has(name),
          item: (i: number) => names[i] ?? null,
          [Symbol.iterator]: () => names[Symbol.iterator](),
        } as unknown as DOMStringList
      },
      onversionchange: null as (() => void) | null,
      createObjectStore(name: string, options?: IDBObjectStoreParameters) {
        const storeState: FakeStoreState = {
          keyPath: (options?.keyPath as string | string[]) ?? 'key',
          indexes: new Map(),
          records: new Map(),
        }
        dbState.stores.set(name, storeState)
        return {
          createIndex(indexName: string, keyPath: string) {
            storeState.indexes.set(indexName, keyPath)
            return {} as IDBIndex
          },
        } as unknown as IDBObjectStore
      },
      transaction(storeNames: string | string[], mode: IDBTransactionMode = 'readonly') {
        if (mode === 'readwrite')
          stats.readwriteTxCount++
        else
          stats.readonlyTxCount++

        const storeName = Array.isArray(storeNames) ? storeNames[0]! : storeNames
        const storeState = dbState.stores.get(storeName)
        if (!storeState)
          throw new Error(`ObjectStore "${storeName}" not found`)

        let aborted = false
        let failed: Error | null = null
        let pendingOps = 0
        let completionScheduled = false

        const tx = {
          error: null as Error | null,
          oncomplete: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onabort: null as (() => void) | null,
          abort() {
            if (aborted)
              return
            aborted = true
            tx.error = new DOMException('Aborted', 'AbortError')
            queueMicrotask(() => tx.onabort?.())
          },
          objectStore() {
            const checkDone = () => {
              if (aborted || failed || pendingOps > 0 || completionScheduled)
                return
              completionScheduled = true
              queueMicrotask(() => {
                if (!aborted && !failed && pendingOps === 0)
                  tx.oncomplete?.()
                else
                  completionScheduled = false
              })
            }

            const failTx = (err: Error) => {
              if (failed || aborted)
                return
              failed = err
              tx.error = err
              queueMicrotask(() => tx.onerror?.())
            }

            return {
              get(key: unknown) {
                const req = createRequest<unknown>()
                pendingOps++
                queueMicrotask(() => {
                  pendingOps--
                  if (aborted || failed)
                    return
                  req.result = storeState.records.get(serializeKey(key))
                  req.onsuccess?.(new Event('success'))
                  checkDone()
                })
                return req as unknown as IDBRequest
              },
              put(value: Record<string, unknown>) {
                const req = createRequest<unknown>()
                pendingOps++
                void (async () => {
                  await Promise.resolve()
                  if (aborted || failed) {
                    pendingOps--
                    return
                  }
                  if (stats.putFailOnceWithQuota) {
                    stats.putFailOnceWithQuota = false
                    pendingOps--
                    const quotaErr = new DOMException('Quota exceeded', 'QuotaExceededError')
                    req.error = quotaErr
                    req.onerror?.(new Event('error'))
                    failTx(quotaErr)
                    return
                  }
                  if (stats.putHook)
                    await stats.putHook(storeName, value)
                  const pk = serializeKey(extractKey(value, storeState.keyPath))
                  storeState.records.set(pk, { ...value })
                  pendingOps--
                  req.result = pk
                  req.onsuccess?.(new Event('success'))
                  checkDone()
                })()
                return req as unknown as IDBRequest
              },
              delete(key: unknown) {
                const req = createRequest<void>()
                pendingOps++
                queueMicrotask(() => {
                  pendingOps--
                  if (aborted || failed)
                    return
                  storeState.records.delete(serializeKey(key))
                  req.onsuccess?.(new Event('success'))
                  checkDone()
                })
                return req as unknown as IDBRequest
              },
              clear() {
                const req = createRequest<void>()
                pendingOps++
                queueMicrotask(() => {
                  pendingOps--
                  if (aborted || failed)
                    return
                  storeState.records.clear()
                  req.onsuccess?.(new Event('success'))
                  checkDone()
                })
                return req as unknown as IDBRequest
              },
              openCursor(range?: FakeKeyRange | null) {
                pendingOps++
                const list = [...storeState.records.entries()]
                  .map(([pk, value]) => ({ pk, sortKey: extractKey(value, storeState.keyPath), value }))
                  .filter(item => matchesRange(item.sortKey, range))
                  .sort((a, b) => compareKeys(a.sortKey, b.sortKey))
                return makeCursorRequest(list, storeState.records, () => aborted || !!failed, () => {
                  pendingOps--
                  checkDone()
                })
              },
              index(indexName: string) {
                const indexField = storeState.indexes.get(indexName)
                if (!indexField)
                  throw new Error(`Index "${indexName}" not found`)
                return {
                  openCursor(range?: FakeKeyRange | null) {
                    pendingOps++
                    const list = [...storeState.records.entries()]
                      .map(([pk, value]) => ({ pk, sortKey: value[indexField], value }))
                      .filter(item => matchesRange(item.sortKey, range))
                      .sort((a, b) => compareKeys(a.sortKey, b.sortKey))
                    return makeCursorRequest(list, storeState.records, () => aborted || !!failed, () => {
                      pendingOps--
                      checkDone()
                    })
                  },
                } as unknown as IDBIndex
              },
            } as unknown as IDBObjectStore
          },
        }
        return tx as unknown as IDBTransaction
      },
      close() {},
    }
    return handle as unknown as IDBDatabase
  }

  const factory = {
    open(name: string, version = 1) {
      const req = createRequest<IDBDatabase>()
      queueMicrotask(() => {
        let state = databases.get(name)
        const isUpgrade = !state || state.version < version
        if (!state) {
          state = { version, stores: new Map() }
          databases.set(name, state)
        }
        else {
          state.version = Math.max(state.version, version)
        }
        const handle = createDbHandle(state)
        req.result = handle
        if (isUpgrade)
          req.onupgradeneeded?.(new Event('upgradeneeded'))
        req.onsuccess?.(new Event('success'))
      })
      return req as unknown as IDBOpenDBRequest
    },
    deleteDatabase(name: string) {
      const req = createRequest<undefined>()
      queueMicrotask(() => {
        databases.delete(name)
        req.onsuccess?.(new Event('success'))
      })
      return req as unknown as IDBOpenDBRequest
    },
    async databases() {
      return [...databases.entries()].map(([name, state]) => ({ name, version: state.version }))
    },
  } as unknown as IDBFactory

  return { factory, databases, stats }
}

function flushMicrotasks() {
  return new Promise<void>(resolve => setTimeout(resolve, 0))
}

beforeEach(() => {
  vi.stubGlobal('IDBKeyRange', {
    only: (value: unknown): FakeKeyRange => ({ kind: 'only', value }),
    upperBound: (value: unknown): FakeKeyRange => ({ kind: 'upperBound', value }),
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('createTwoLayerCache (native IndexedDB)', () => {
  it('更新图片元数据时保留原过期时间和大小，跳过换图、过期与清空', async () => {
    const fake = createFakeIndexedDB()
    let clock = 10
    const cache = createTwoLayerCache({ indexedDB: fake.factory, now: () => clock })
    const image = cache.image
    const write = (id: number) => image.set('remote', 'cover', new Blob(['test']), { ttlMs: 100, meta: { id } })
    const update = vi.fn((meta?: { id: number }) => meta?.id === 1 ? { id: 1, left: true } : undefined)
    await write(1)
    clock = 20
    await image.updateMeta('remote', 'cover', update)
    expect(await image.get('remote', 'cover')).toMatchObject({
      meta: { id: 1, left: true },
      size: 4,
      createdAt: 10,
      expiresAt: 110,
      accessedAt: 10,
    })
    await write(2)
    await image.updateMeta('remote', 'cover', update)
    expect((await image.get('remote', 'cover'))?.meta).toEqual({ id: 2 })
    clock = 120
    await image.updateMeta('remote', 'cover', update)
    await image.clear()
    await image.updateMeta('remote', 'cover', update)
    expect(update).toHaveBeenCalledTimes(2)
    expect(await image.get('remote', 'cover')).toBeUndefined()
    cache.close()
  })

  it('creates data and image stores with native indexes and isolates namespaces', async () => {
    const fake = createFakeIndexedDB()
    const clock = 1_000
    const cache = createTwoLayerCache({ indexedDB: fake.factory, now: () => clock })

    expect(cache.dbName).toBe(DEFAULT_CACHE_DB_NAME)

    await cache.data.set('movie', 'ABC-123', { title: '海风' }, { ttlMs: 60_000 })
    await cache.data.set('subtitle', 'ABC-123', ['zh'], { ttlMs: 60_000 })
    await cache.image.set('remote', 'cover-1', new Blob(['hello-img']), { ttlMs: 60_000 })

    const dbState = fake.databases.get(DEFAULT_CACHE_DB_NAME)!
    expect([...dbState.stores.keys()].sort()).toEqual([DATA_STORE_NAME, IMAGE_STORE_NAME])
    for (const storeName of [DATA_STORE_NAME, IMAGE_STORE_NAME]) {
      const store = dbState.stores.get(storeName)!
      expect(store.keyPath).toEqual(['namespace', 'key'])
      expect([...store.indexes.keys()].sort()).toEqual(['by_accessedAt', 'by_expiresAt', 'by_namespace'])
    }

    expect(await cache.data.get('movie', 'ABC-123')).toEqual({ title: '海风' })
    expect(await cache.data.get('subtitle', 'ABC-123')).toEqual(['zh'])

    await cache.data.clearNamespace('movie')
    expect(await cache.data.get('movie', 'ABC-123')).toBeUndefined()
    expect(await cache.data.get('subtitle', 'ABC-123')).toEqual(['zh'])
    expect((await cache.image.get('remote', 'cover-1'))?.blob.size).toBe(9)

    cache.close()
  })

  it('respects TTL, negative cache, includeExpired fallback, and in-flight deduplication', async () => {
    const fake = createFakeIndexedDB()
    let clock = 10_000
    const cache = createTwoLayerCache({ indexedDB: fake.factory, now: () => clock })

    let resolveFirst!: (value: { title: string }) => void
    const fetcher = vi.fn(() => new Promise<{ title: string }>((resolve) => {
      resolveFirst = resolve
    }))

    const p1 = cache.data.cachedFetch('movie', 'TST-1', fetcher, { ttlMs: 5_000 })
    const p2 = withCache(cache.data, 'movie', 'TST-1', fetcher, { ttlMs: 5_000 })
    await flushMicrotasks()
    expect(fetcher).toHaveBeenCalledOnce()

    resolveFirst({ title: '合并命中' })
    expect(await Promise.all([p1, p2])).toEqual([{ title: '合并命中' }, { title: '合并命中' }])
    expect(await cachedFetch(cache.data, 'movie', 'TST-1', fetcher, { ttlMs: 5_000 })).toEqual({ title: '合并命中' })
    expect(fetcher).toHaveBeenCalledOnce()

    /** 负缓存：isNegativeError 写入 negative: true 且返回 null，随后命中缓存不再发起请求 */
    const notFoundFetcher = vi.fn().mockRejectedValue(new Error('NOT_FOUND'))
    const miss = await cache.data.cachedFetch('movie', 'MISS-1', notFoundFetcher, {
      ttlMs: 60_000,
      negativeTtlMs: 3_000,
      isNegativeError: err => err instanceof Error && err.message === 'NOT_FOUND',
    })
    expect(miss).toBeNull()
    expect(await cache.data.get('movie', 'MISS-1')).toBeNull()
    expect(await cache.data.cachedFetch('movie', 'MISS-1', notFoundFetcher, { ttlMs: 60_000, negativeTtlMs: 3_000 })).toBeNull()
    expect(notFoundFetcher).toHaveBeenCalledOnce()

    // 负缓存过期后再次允许请求；includeExpired 仍可读过期正缓存
    clock += 6_000
    expect(await cache.data.get('movie', 'MISS-1')).toBeUndefined()
    const stale = await cache.data.getEntry<{ title: string }>('movie', 'TST-1', { includeExpired: true })
    expect(stale?.value).toEqual({ title: '合并命中' })
    // 正常读取已过期项返回 undefined 并异步清理
    expect(await cache.data.get('movie', 'TST-1')).toBeUndefined()
    await flushMicrotasks()
    expect(await cache.data.getEntry('movie', 'TST-1', { includeExpired: true })).toBeUndefined()
  })

  it('throttles accessedAt refresh so repeated reads cause zero write amplification', async () => {
    const fake = createFakeIndexedDB()
    let clock = 100_000
    const cache = createTwoLayerCache({
      indexedDB: fake.factory,
      accessTouchIntervalMs: 5 * 60 * 1000,
      now: () => clock,
    })

    await cache.data.set('movie', 'K1', { title: 'NoWriteAmp' }, { ttlMs: 60 * 60 * 1000 })
    const writesAfterSet = fake.stats.readwriteTxCount

    // 5 分钟内连续读取 5 次：不应触发任何 readwrite 事务
    for (let i = 0; i < 5; i++) {
      clock += 30_000
      expect(await cache.data.get('movie', 'K1')).toEqual({ title: 'NoWriteAmp' })
    }
    await flushMicrotasks()
    expect(fake.stats.readwriteTxCount).toBe(writesAfterSet)

    // 超过 5 分钟后读取：触发一次异步 accessedAt 刷新
    clock += 5 * 60 * 1000
    expect(await cache.data.get('movie', 'K1')).toEqual({ title: 'NoWriteAmp' })
    await flushMicrotasks()
    expect(fake.stats.readwriteTxCount).toBe(writesAfterSet + 1)
    expect((await cache.data.getEntry('movie', 'K1'))?.accessedAt).toBe(clock)
  })

  it('evicts expired then LRU entries on soft quota and retries once on QuotaExceededError', async () => {
    const fake = createFakeIndexedDB()
    let clock = 1_000
    const cache = createTwoLayerCache({
      indexedDB: fake.factory,
      dataMaxBytes: 120,
      imageMaxBytes: 25,
      evictBatchSize: 2,
      now: () => clock,
    })

    // 写入 3 张 10 字节图片（总计 30 > 25）：触发软配额淘汰，先删过期再删最旧访问项
    await cache.image.set('remote', 'expired', new Blob(['0123456789']), { ttlMs: 500 })
    clock += 100
    await cache.image.set('remote', 'oldest', new Blob(['0123456789']), { ttlMs: 10_000 })
    clock += 600 // 'expired' 已过期
    await cache.image.set('remote', 'newest', new Blob(['0123456789']), { ttlMs: 10_000 })

    expect(await cache.image.get('remote', 'expired')).toBeUndefined()
    expect(await cache.image.get('remote', 'oldest')).toBeDefined()
    expect(await cache.image.get('remote', 'newest')).toBeDefined()

    // 再写入 10 字节（当前 20 + 10 > 25）：淘汰最旧的 'oldest'
    clock += 100
    await cache.image.set('remote', 'third', new Blob(['0123456789']), { ttlMs: 10_000 })
    expect(await cache.image.get('remote', 'oldest')).toBeUndefined()
    expect(await cache.image.get('remote', 'third')).toBeDefined()

    // 模拟 QuotaExceededError：淘汰一批后自动重试一次写入成功
    fake.stats.putFailOnceWithQuota = true
    clock += 100
    await cache.image.set('remote', 'after-quota', new Blob(['12345']), { ttlMs: 10_000 })
    expect(await cache.image.get('remote', 'after-quota')).toBeDefined()
  })

  it('computes accurate stats per layer and supports AbortSignal cancellation', async () => {
    const fake = createFakeIndexedDB()
    let clock = 1_000
    const cache = createTwoLayerCache({ indexedDB: fake.factory, now: () => clock })

    const payload = { title: '测试', raw: new Blob(['binary-data']) }
    await cache.data.set('subtitle', 's1', payload, { ttlMs: 10_000 })
    await cache.data.set('movie', 'expired', { a: 1 }, { ttlMs: 500 })
    await cache.image.set('video-cover', 'c1', new Blob(['0123456789']), {
      ttlMs: 10_000,
      meta: { width: 640, height: 360, frameTime: 20, seekTime: 20 },
    })

    clock += 1_000
    const dataStats = await cache.data.getStats()
    expect(dataStats).toEqual({ itemCount: 1, estimatedSize: estimateDataSize(payload) })

    const imageStats = await cache.image.getStats()
    expect(imageStats).toEqual({ itemCount: 1, estimatedSize: 10 })

    const controller = new AbortController()
    controller.abort()
    await expect(cache.data.getStats(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    await expect(cache.image.getStats(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('triggers image onClear hooks and serializes concurrent set/clear without stale write-back', async () => {
    const fake = createFakeIndexedDB()
    const cache = createTwoLayerCache({ indexedDB: fake.factory })
    const hook = vi.fn()
    const unsubscribe = cache.image.onClear(hook)

    let releaseFirstWrite!: () => void
    let firstWriteStarted!: () => void
    const started = new Promise<void>(resolve => firstWriteStarted = resolve)
    const gate = new Promise<void>(resolve => releaseFirstWrite = resolve)
    const operations: string[] = []

    fake.stats.putHook = async (_store, record) => {
      if (record.key === 'existing') {
        firstWriteStarted()
        await gate
      }
      operations.push(String(record.key))
    }

    const existingWrite = cache.image.set('video-cover', 'existing', new Blob(['old']), { ttlMs: 60_000 })
    await started
    const clearPromise = cache.image.clear().then(() => operations.push('clear'))
    const laterWrite = cache.image.set('video-cover', 'later', new Blob(['new']), { ttlMs: 60_000 })

    expect(hook).toHaveBeenCalledOnce()
    releaseFirstWrite()
    await Promise.all([existingWrite, clearPromise, laterWrite])

    expect(operations).toEqual(['existing', 'clear', 'later'])
    expect(await cache.image.get('video-cover', 'existing')).toBeUndefined()
    expect((await cache.image.get('video-cover', 'later'))?.blob.size).toBe(3)

    unsubscribe()
    await cache.image.clear()
    expect(hook).toHaveBeenCalledOnce()
  })

  it('prevents stale in-flight cachedFetch results from writing back after clear()', async () => {
    const fake = createFakeIndexedDB()
    const cache = createTwoLayerCache({ indexedDB: fake.factory })
    let finish!: (value: string) => void
    const pending = cache.data.cachedFetch('movie', 'RACE-1', () => new Promise<string>(resolve => finish = resolve), {
      ttlMs: 60_000,
    })

    await flushMicrotasks()
    await cache.data.clear()
    finish('stale-value')
    expect(await pending).toBe('stale-value')
    expect(await cache.data.get('movie', 'RACE-1')).toBeUndefined()
  })

  it('degrades gracefully when IndexedDB is unavailable and isolates aborted in-flight callers', async () => {
    const brokenCache = createTwoLayerCache({ indexedDB: undefined as unknown as IDBFactory })
    const fetcher = vi.fn().mockResolvedValue({ title: '直连返回' })
    expect(await brokenCache.data.cachedFetch('movie', 'NO-IDB', fetcher, { ttlMs: 60_000 })).toEqual({ title: '直连返回' })
    expect(fetcher).toHaveBeenCalledOnce()

    const mem = createMemoryDataCache()
    const c1 = new AbortController()
    const c2 = new AbortController()
    const p1 = mem.cachedFetch('movie', 'ABORT-RACE', () => new Promise<string>((_res, rej) => {
      c1.signal.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')), { once: true })
    }), { ttlMs: 60_000, signal: c1.signal })
    c1.abort()
    const p2 = mem.cachedFetch('movie', 'ABORT-RACE', async () => 'fresh-ok', { ttlMs: 60_000, signal: c2.signal })
    await expect(p1).rejects.toMatchObject({ name: 'AbortError' })
    expect(await p2).toBe('fresh-ok')
  })
})

describe('createMemoryDataCache', () => {
  it('supports TTL, negative cache, LRU eviction, in-flight dedupe, and clears immediately on signal abort', async () => {
    let clock = 5_000
    const controller = new AbortController()
    const cache = createMemoryDataCache({ maxEntries: 2, signal: controller.signal, now: () => clock })

    await cache.set('movie', 'a', { title: 'A' }, { ttlMs: 10_000 })
    await cache.set('movie', 'b', { title: 'B' }, { ttlMs: 10_000 })
    // 访问 'a' 使其成为最近使用，再写入 'c' 应淘汰 'b'
    expect(await cache.get('movie', 'a')).toEqual({ title: 'A' })
    await cache.set('movie', 'c', { title: 'C' }, { ttlMs: 10_000 })
    expect(await cache.get('movie', 'b')).toBeUndefined()
    expect(await cache.get('movie', 'a')).toEqual({ title: 'A' })
    expect(await cache.get('movie', 'c')).toEqual({ title: 'C' })

    /** 并发合并 + 撤权期间阻止回写 */
    let resolveInFlight!: (value: { title: string }) => void
    const fetcher = vi.fn(() => new Promise<{ title: string }>(resolve => resolveInFlight = resolve))
    const p1 = cache.cachedFetch('movie', 'd', fetcher, { ttlMs: 10_000 })
    const p2 = cache.cachedFetch('movie', 'd', fetcher, { ttlMs: 10_000 })
    await flushMicrotasks()
    expect(fetcher).toHaveBeenCalledOnce()

    controller.abort()
    // 撤权立刻清空且禁止后续写入
    expect(await cache.get('movie', 'a')).toBeUndefined()
    expect(await cache.getStats()).toEqual({ itemCount: 0, estimatedSize: 0 })
    resolveInFlight({ title: 'D' })
    await Promise.all([p1, p2])
    expect(await cache.get('movie', 'd')).toBeUndefined()

    await cache.set('movie', 'after-abort', { title: 'Nope' }, { ttlMs: 10_000 })
    expect(await cache.get('movie', 'after-abort')).toBeUndefined()

    /** 时钟过期验证（新实例） */
    const fresh = createMemoryDataCache({ now: () => clock })
    await fresh.set('movie', 'neg', null, { ttlMs: 2_000, negative: true })
    expect(await fresh.get('movie', 'neg')).toBeNull()
    clock += 3_000
    expect(await fresh.get('movie', 'neg')).toBeUndefined()
  })
})
