import type { IdbKeyRangeFactory } from './idbStore.ts'
import type { FileIndexStore, IndexedEntry, ScopeState, SourceId } from './types.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { createIdbFileIndexStore } from './idbStore.ts'
import { createMemoryFileIndexStore } from './memoryStore.ts'
import { createSqliteFileIndexStore } from './sqliteStore.ts'
import { createFileUid, createSourceId } from './types.ts'

/** Lightweight in-memory IndexedDB test stub supporting composite keys, indexes, ranges, cursors, and transaction counting. */
interface FakeRange {
  lower: unknown
  upper: unknown
  lowerOpen: boolean
  upperOpen: boolean
}

function compareIdbKeys(a: unknown, b: unknown): number {
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.min(a.length, b.length)
    for (let i = 0; i < len; i += 1) {
      const cmp = compareIdbKeys(a[i], b[i])
      if (cmp !== 0)
        return cmp
    }
    return a.length - b.length
  }
  if (typeof a === 'number' && typeof b === 'number')
    return a - b
  const sa = String(a)
  const sb = String(b)
  if (sa < sb)
    return -1
  if (sa > sb)
    return 1
  return 0
}

function isKeyInRange(key: unknown, range?: FakeRange): boolean {
  if (!range)
    return true
  const lowCmp = compareIdbKeys(key, range.lower)
  if (range.lowerOpen ? lowCmp <= 0 : lowCmp < 0)
    return false
  const highCmp = compareIdbKeys(key, range.upper)
  if (range.upperOpen ? highCmp >= 0 : highCmp > 0)
    return false
  return true
}

function extractKey(value: Record<string, unknown>, keyPath: string | string[]): unknown {
  if (Array.isArray(keyPath))
    return keyPath.map(k => value[k])
  return value[keyPath]
}

function serializeKey(key: unknown): string {
  return JSON.stringify(key)
}

function createFakeIdbEnvironment() {
  const databases = new Map<string, {
    stores: Map<string, {
      keyPath: string | string[]
      records: Map<string, { key: unknown, value: Record<string, unknown> }>
      indexes: Map<string, { keyPath: string | string[] }>
    }>
  }>()

  const stats = {
    openCount: 0,
    closeCount: 0,
    readwriteTransactions: 0,
    readonlyTransactions: 0,
  }

  const keyRange: IdbKeyRangeFactory = {
    only: value => ({ lower: value, upper: value, lowerOpen: false, upperOpen: false }) as unknown as IDBKeyRange,
    bound: (lower, upper, lowerOpen = false, upperOpen = false) =>
      ({ lower, upper, lowerOpen, upperOpen }) as unknown as IDBKeyRange,
  }

  function makeRequest<T>(executor: () => T, onScheduled?: () => void): IDBRequest<T> {
    const req = {
      result: undefined as unknown as T,
      error: null as DOMException | null,
      onsuccess: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
    }
    queueMicrotask(() => {
      try {
        req.result = executor()
        req.onsuccess?.({ target: req } as unknown as Event)
      }
      catch (err) {
        req.error = (err instanceof Error ? err : new Error(String(err))) as unknown as DOMException
        req.onerror?.({ target: req } as unknown as Event)
      }
      finally {
        onScheduled?.()
      }
    })
    return req as unknown as IDBRequest<T>
  }

  function createDatabaseHandle(dbName: string, dbData: NonNullable<ReturnType<typeof databases.get>>) {
    let closed = false

    const handle = {
      name: dbName,
      onversionchange: null as (() => void) | null,
      objectStoreNames: {
        contains: (name: string) => dbData.stores.has(name),
      },
      createObjectStore: (name: string, opts: { keyPath: string | string[] }) => {
        const storeData = {
          keyPath: opts.keyPath,
          records: new Map<string, { key: unknown, value: Record<string, unknown> }>(),
          indexes: new Map<string, { keyPath: string | string[] }>(),
        }
        dbData.stores.set(name, storeData)
        return {
          createIndex: (idxName: string, idxKeyPath: string | string[]) => {
            storeData.indexes.set(idxName, { keyPath: idxKeyPath })
          },
        }
      },
      close: () => {
        if (!closed) {
          closed = true
          stats.closeCount += 1
        }
      },
      transaction: (_storeNames: string[], mode: 'readonly' | 'readwrite') => {
        if (closed)
          throw new Error('Fake IDBDatabase is closed.')
        if (mode === 'readwrite')
          stats.readwriteTransactions += 1
        else
          stats.readonlyTransactions += 1

        let pendingOps = 0
        let completionScheduled = false
        const tx = {
          error: null as DOMException | null,
          oncomplete: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onabort: null as (() => void) | null,
          objectStore: (storeName: string) => {
            const storeData = dbData.stores.get(storeName)
            if (!storeData)
              throw new Error(`Unknown fake object store "${storeName}".`)

            const scheduleCompletionCheck = () => {
              if (completionScheduled)
                return
              completionScheduled = true
              queueMicrotask(() => {
                completionScheduled = false
                if (pendingOps === 0)
                  tx.oncomplete?.()
              })
            }

            const track = <T>(fn: () => T): IDBRequest<T> => {
              pendingOps += 1
              return makeRequest(fn, () => {
                pendingOps -= 1
                if (pendingOps === 0)
                  scheduleCompletionCheck()
              })
            }

            const buildCursorRequest = (
              listFactory: () => Array<{ pk: string, indexKey: unknown, value: Record<string, unknown> }>,
              range?: FakeRange,
            ) => {
              const items = listFactory()
                .filter(item => isKeyInRange(item.indexKey, range))
                .sort((a, b) => compareIdbKeys(a.indexKey, b.indexKey))
              let idx = 0
              const req = {
                result: null as unknown,
                error: null as DOMException | null,
                onsuccess: null as ((ev: Event) => void) | null,
                onerror: null as ((ev: Event) => void) | null,
              }
              const emitNext = () => {
                pendingOps += 1
                queueMicrotask(() => {
                  if (idx >= items.length) {
                    req.result = null
                  }
                  else {
                    const current = items[idx]!
                    req.result = {
                      key: current.indexKey,
                      value: structuredClone(current.value),
                      delete: () => {
                        storeData.records.delete(current.pk)
                      },
                      continue: () => {
                        idx += 1
                        emitNext()
                      },
                    }
                  }
                  req.onsuccess?.({ target: req } as unknown as Event)
                  pendingOps -= 1
                  if (pendingOps === 0)
                    scheduleCompletionCheck()
                })
              }
              emitNext()
              return req as unknown as IDBRequest<IDBCursorWithValue | null>
            }

            return {
              get: (key: unknown) => track(() => {
                const found = storeData.records.get(serializeKey(key))
                return found ? structuredClone(found.value) : undefined
              }),
              put: (value: Record<string, unknown>) => track(() => {
                const key = extractKey(value, storeData.keyPath)
                storeData.records.set(serializeKey(key), { key, value: structuredClone(value) })
                return key
              }),
              delete: (keyOrRange: unknown) => track(() => {
                if (keyOrRange && typeof keyOrRange === 'object' && 'lower' in keyOrRange && 'upper' in keyOrRange) {
                  const range = keyOrRange as FakeRange
                  for (const [pk, entry] of [...storeData.records.entries()]) {
                    if (isKeyInRange(entry.key, range))
                      storeData.records.delete(pk)
                  }
                  return
                }
                storeData.records.delete(serializeKey(keyOrRange))
              }),
              clear: () => track(() => {
                storeData.records.clear()
              }),
              openCursor: (range?: FakeRange) =>
                buildCursorRequest(
                  () => [...storeData.records.entries()].map(([pk, entry]) => ({
                    pk,
                    indexKey: entry.key,
                    value: entry.value,
                  })),
                  range,
                ),
              index: (indexName: string) => {
                const idxDef = storeData.indexes.get(indexName)
                if (!idxDef)
                  throw new Error(`Unknown fake index "${indexName}" on "${storeName}".`)
                const listIndexEntries = () => [...storeData.records.entries()].map(([pk, entry]) => ({
                  pk,
                  indexKey: extractKey(entry.value, idxDef.keyPath),
                  value: entry.value,
                }))
                return {
                  getAll: (range?: FakeRange) => track(() =>
                    listIndexEntries()
                      .filter(item => isKeyInRange(item.indexKey, range))
                      .sort((a, b) => compareIdbKeys(a.indexKey, b.indexKey))
                      .map(item => structuredClone(item.value)),
                  ),
                  openCursor: (range?: FakeRange) => buildCursorRequest(listIndexEntries, range),
                }
              },
            }
          },
        }
        return tx as unknown as IDBTransaction
      },
    }
    return handle as unknown as IDBDatabase
  }

  const idbFactory = {
    open: (dbName: string) => {
      stats.openCount += 1
      const isNew = !databases.has(dbName)
      let dbData = databases.get(dbName)
      if (!dbData) {
        dbData = { stores: new Map() }
        databases.set(dbName, dbData)
      }
      const handle = createDatabaseHandle(dbName, dbData)
      const req = {
        result: handle,
        error: null as DOMException | null,
        onupgradeneeded: null as ((ev: Event) => void) | null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
      }
      queueMicrotask(() => {
        if (isNew)
          req.onupgradeneeded?.({ target: req } as unknown as Event)
        req.onsuccess?.({ target: req } as unknown as Event)
      })
      return req as unknown as IDBOpenDBRequest
    },
  } as unknown as IDBFactory

  return { idbFactory, keyRange, stats }
}

function makeEntry(sourceId: SourceId, nativeId: string, overrides: Partial<IndexedEntry> = {}): IndexedEntry {
  return {
    uid: createFileUid(sourceId, nativeId),
    sourceId,
    nativeId,
    parentNativeId: 'dir_root',
    name: `${nativeId}.mkv`,
    path: `/movies/${nativeId}.mkv`,
    kind: 'video',
    sizeBytes: 1024,
    modifiedAtMs: 1_700_000_000_000,
    scanEpoch: 1,
    ...overrides,
  }
}

interface StoreHarness {
  name: string
  create: (options?: { maxEvents?: number, maxAgeMs?: number, now?: () => number }) => {
    store: FileIndexStore
    reopen?: () => FileIndexStore
    cleanup: () => void
  }
}

const harnesses: StoreHarness[] = [
  {
    name: 'MemoryFileIndexStore',
    create: (options) => {
      const store = createMemoryFileIndexStore({
        changeLogPolicy: { maxEvents: options?.maxEvents, maxAgeMs: options?.maxAgeMs },
        now: options?.now,
      })
      return {
        store,
        cleanup: () => store.close(),
      }
    },
  },
  {
    name: 'SqliteFileIndexStore (node:sqlite file-backed)',
    create: (options) => {
      const dir = mkdtempSync(join(tmpdir(), 'file-index-sqlite-test-'))
      const dbPath = join(dir, 'file-index.sqlite')
      const openStore = () => createSqliteFileIndexStore(new DatabaseSync(dbPath), {
        changeLogPolicy: { maxEvents: options?.maxEvents, maxAgeMs: options?.maxAgeMs },
        now: options?.now,
      })
      const activeStores: FileIndexStore[] = []
      const first = openStore()
      activeStores.push(first)
      return {
        store: first,
        reopen: () => {
          const next = openStore()
          activeStores.push(next)
          return next
        },
        cleanup: () => {
          for (const item of activeStores)
            item.close()
          rmSync(dir, { recursive: true, force: true })
        },
      }
    },
  },
  {
    name: 'IdbFileIndexStore (in-memory IDB stub)',
    create: (options) => {
      const env = createFakeIdbEnvironment()
      const openStore = () => createIdbFileIndexStore({
        namespace: 'u1001',
        idbFactory: env.idbFactory,
        keyRange: env.keyRange,
        changeLogPolicy: { maxEvents: options?.maxEvents, maxAgeMs: options?.maxAgeMs },
        now: options?.now,
      })
      const activeStores: FileIndexStore[] = []
      const first = openStore()
      activeStores.push(first)
      return {
        store: first,
        reopen: () => {
          const next = openStore()
          activeStores.push(next)
          return next
        },
        cleanup: () => {
          for (const item of activeStores)
            item.close()
        },
      }
    },
  },
]

describe.each(harnesses)('fileIndexStore contract: $name', (harness) => {
  it('supports atomic batch writes, sibling queries (including null parent), video pagination, and query filters', async () => {
    const ctx = harness.create()
    try {
      const { store } = ctx
      const sourceA = createSourceId('local', 'nas-a')
      const sourceB = createSourceId('webdav', 'nas-b')
      const notified: Array<{ sourceId: SourceId, headSeq: number }> = []
      const unsubscribe = store.onChanges((sourceId, headSeq) => {
        notified.push({ sourceId, headSeq })
      })

      const rootDir = makeEntry(sourceA, 'dir_root', {
        parentNativeId: null,
        name: 'Movies',
        path: '/movies',
        kind: 'directory',
        sizeBytes: 0,
      })
      const vid1 = makeEntry(sourceA, 'v1', { name: 'Alpha.2024.mkv', contentHash: { algo: 'sha1', value: 'aa11' }, ext: { pickCode: 'pc1' } })
      const vid2 = makeEntry(sourceA, 'v2', { name: 'Beta.2024.mkv' })
      const vid3 = makeEntry(sourceA, 'v3', { name: 'Gamma.2024.mkv' })
      const nfo1 = makeEntry(sourceA, 'n1', { name: 'Alpha.2024.nfo', kind: 'nfo', sizeBytes: 420 })
      const otherSourceVid = makeEntry(sourceB, 'v1', { name: 'Other.mkv' })

      const scopeState: ScopeState = {
        scopeId: 'movies',
        sourceId: sourceA,
        rootNativeId: 'dir_root',
        rootPath: '/movies',
        committedEpoch: 1,
        deltaCursor: 'cur_1',
        updatedAtMs: 1_700_000_000_000,
      }

      const batch = await store.applyBatch({
        sourceId: sourceA,
        upserts: [rootDir, vid1, vid2, vid3, nfo1],
        events: [rootDir, vid1, vid2, vid3, nfo1].map(entry => ({
          sourceId: sourceA,
          uid: entry.uid,
          kind: 'added' as const,
          entry,
          occurredAtMs: 1_700_000_000_000,
        })),
        scopeStates: [scopeState],
      })

      await store.applyBatch({
        sourceId: sourceB,
        upserts: [otherSourceVid],
        events: [{
          sourceId: sourceB,
          uid: otherSourceVid.uid,
          kind: 'added',
          entry: otherSourceVid,
          occurredAtMs: 1_700_000_000_100,
        }],
      })

      expect(batch.headSeq).toBe(5)
      expect(batch.minAvailableSeq).toBe(1)
      expect(notified).toEqual([
        { sourceId: sourceA, headSeq: 5 },
        { sourceId: sourceB, headSeq: 1 },
      ])

      const fetched = await store.getEntry(vid1.uid)
      expect(fetched).toEqual(vid1)

      const rootSiblings = await store.listSiblings({ sourceId: sourceA, parentNativeId: null })
      expect(rootSiblings.map(e => e.nativeId)).toEqual(['dir_root'])

      const dirNfoSiblings = await store.listSiblings({ sourceId: sourceA, parentNativeId: 'dir_root' }, ['nfo'])
      expect(dirNfoSiblings.map(e => e.nativeId)).toEqual(['n1'])

      const page1 = await store.listAllVideos(sourceA, undefined, 2)
      expect(page1.items.map(e => e.nativeId)).toEqual(['v1', 'v2'])
      expect(page1.nextCursor).toBe(vid2.uid)

      const page2 = await store.listAllVideos(sourceA, page1.nextCursor, 2)
      expect(page2.items.map(e => e.nativeId)).toEqual(['v3'])
      expect(page2.nextCursor).toBeUndefined()

      const queryRes = await store.queryEntries({
        sourceId: sourceA,
        kinds: ['video', 'nfo'],
        nameContains: 'alpha',
        offset: 0,
        limit: 1,
      })
      expect(queryRes.total).toBe(2)
      expect(queryRes.items.map(e => e.nativeId)).toEqual(['n1'])

      const savedScope = await store.getScopeState(sourceA, 'movies')
      expect(savedScope).toEqual(scopeState)

      unsubscribe()
    }
    finally {
      ctx.cleanup()
    }
  })

  it('prunes change_log by maxEvents and maxAgeMs and keeps minAvailableSeq accurate', async () => {
    let clockMs = 10_000
    const ctx = harness.create({ maxEvents: 3, now: () => clockMs })
    try {
      const { store } = ctx
      const sourceId = createSourceId('local', 'prune-test')
      const entries = [1, 2, 3, 4, 5].map(i => makeEntry(sourceId, `f${i}`))

      await store.applyBatch({
        sourceId,
        upserts: entries,
        events: entries.map((entry, idx) => ({
          sourceId,
          uid: entry.uid,
          kind: 'added' as const,
          entry,
          occurredAtMs: 10_000 + idx * 100,
        })),
        nowMs: clockMs,
      })

      const afterCountPrune = await store.readChangesSince(sourceId, 0, 20)
      expect(afterCountPrune.headSeq).toBe(5)
      expect(afterCountPrune.minAvailableSeq).toBe(3)
      expect(afterCountPrune.events.map(e => e.seq)).toEqual([3, 4, 5])

      // Age-based pruning removes all remaining events -> minAvailableSeq becomes headSeq + 1.
      clockMs = 20_000
      const pruned = await store.pruneChangeLog(sourceId, { maxAgeMs: 1_000, nowMs: clockMs })
      expect(pruned.headSeq).toBe(5)
      expect(pruned.minAvailableSeq).toBe(6)

      const afterAgePrune = await store.readChangesSince(sourceId, 3, 20)
      expect(afterAgePrune.minAvailableSeq).toBe(6)
      expect(afterAgePrune.headSeq).toBe(5)
      expect(afterAgePrune.events).toEqual([])
    }
    finally {
      ctx.cleanup()
    }
  })

  it('prunes change_log by maxAgeMs as a contiguous prefix even with out-of-order timestamps', async () => {
    const ctx = harness.create({ maxEvents: 100 })
    try {
      const { store } = ctx
      const sourceId = createSourceId('local', 'ooo-prune')
      const timestamps = [1_000, 5_000, 2_000, 6_000]
      const entries = timestamps.map((_, i) => makeEntry(sourceId, `o${i + 1}`))

      await store.applyBatch({
        sourceId,
        upserts: entries,
        events: entries.map((entry, idx) => ({
          sourceId,
          uid: entry.uid,
          kind: 'added' as const,
          entry,
          occurredAtMs: timestamps[idx]!,
        })),
        nowMs: 6_000,
      })

      const pruned = await store.pruneChangeLog(sourceId, { maxAgeMs: 2_500, nowMs: 6_000 })
      expect(pruned.headSeq).toBe(4)
      expect(pruned.minAvailableSeq).toBe(2)
      expect(pruned.prunedCount).toBe(1)

      const batch = await store.readChangesSince(sourceId, 1, 20)
      expect(batch.minAvailableSeq).toBe(2)
      expect(batch.headSeq).toBe(4)
      expect(batch.events.map(e => e.seq)).toEqual([2, 3, 4])
    }
    finally {
      ctx.cleanup()
    }
  })

  it('preserves storeIncarnation across reopen and rotates it on clearSource / clearAll without touching other sources', async () => {
    const ctx = harness.create()
    try {
      const { store, reopen } = ctx
      const sourceA = createSourceId('local', 'a')
      const sourceB = createSourceId('local', 'b')
      const inc1 = await store.getStoreIncarnation()

      await store.applyBatch({
        sourceId: sourceA,
        upserts: [makeEntry(sourceA, 'a1')],
        events: [{ sourceId: sourceA, uid: createFileUid(sourceA, 'a1'), kind: 'added', entry: makeEntry(sourceA, 'a1'), occurredAtMs: 100 }],
      })
      await store.applyBatch({
        sourceId: sourceB,
        upserts: [makeEntry(sourceB, 'b1')],
        events: [{ sourceId: sourceB, uid: createFileUid(sourceB, 'b1'), kind: 'added', entry: makeEntry(sourceB, 'b1'), occurredAtMs: 100 }],
      })

      let active = store
      if (reopen) {
        store.close()
        active = reopen()
        expect(await active.getStoreIncarnation()).toBe(inc1)
        expect((await active.listEntriesBySource(sourceA)).length).toBe(1)
      }

      const cleared = await active.clearSource(sourceA)
      expect(cleared.storeIncarnation).not.toBe(inc1)
      expect(await active.getStoreIncarnation()).toBe(cleared.storeIncarnation)
      expect(await active.listEntriesBySource(sourceA)).toEqual([])
      expect((await active.listEntriesBySource(sourceB)).map(e => e.nativeId)).toEqual(['b1'])

      const batchA = await active.readChangesSince(sourceA, 0, 10)
      expect(batchA.headSeq).toBe(0)
      expect(batchA.minAvailableSeq).toBe(0)
      expect(batchA.storeIncarnation).toBe(cleared.storeIncarnation)

      const clearedAll = await active.clearAll()
      expect(clearedAll.storeIncarnation).not.toBe(cleared.storeIncarnation)
      expect(await active.listEntriesBySource(sourceB)).toEqual([])
    }
    finally {
      ctx.cleanup()
    }
  })
})

describe('idbFileIndexStore specific guarantees', () => {
  it('commits entries, scopes, change_log, and meta in a single readwrite transaction and supports close() for account switching', async () => {
    const env = createFakeIdbEnvironment()
    const store1 = createIdbFileIndexStore({
      namespace: 'account_1',
      idbFactory: env.idbFactory,
      keyRange: env.keyRange,
    })
    const store2 = createIdbFileIndexStore({
      namespace: 'account_2',
      idbFactory: env.idbFactory,
      keyRange: env.keyRange,
    })

    const sourceId = createSourceId('115', 'account_1')
    const entry = makeEntry(sourceId, 'fid_1')

    await store1.getStoreIncarnation()
    const txBefore = env.stats.readwriteTransactions

    await store1.applyBatch({
      sourceId,
      upserts: [entry],
      events: [{ sourceId, uid: entry.uid, kind: 'added', entry, occurredAtMs: 1000 }],
      scopeStates: [{
        scopeId: 'all',
        sourceId,
        rootNativeId: '0',
        committedEpoch: 1,
        updatedAtMs: 1000,
      }],
    })

    expect(env.stats.readwriteTransactions - txBefore).toBe(1)

    // Account 2 database is completely isolated from account 1.
    expect(await store2.listEntriesBySource(sourceId)).toEqual([])

    const closeBefore = env.stats.closeCount
    store1.close()
    store2.close()
    expect(env.stats.closeCount - closeBefore).toBe(2)
  })

  it('reads storeIncarnation, seq metadata, and change_log in a single readonly transaction and closes immediately if close() races open()', async () => {
    const env = createFakeIdbEnvironment()
    const store = createIdbFileIndexStore({
      namespace: 'atomic_read',
      idbFactory: env.idbFactory,
      keyRange: env.keyRange,
    })
    const sourceId = createSourceId('115', 'atomic_read')
    const entry = makeEntry(sourceId, 'f_1')

    await store.applyBatch({
      sourceId,
      upserts: [entry],
      events: [{ sourceId, uid: entry.uid, kind: 'added', entry, occurredAtMs: 1000 }],
    })

    const readonlyBefore = env.stats.readonlyTransactions
    const batch = await store.readChangesSince(sourceId, 0, 10)
    expect(env.stats.readonlyTransactions - readonlyBefore).toBe(1)
    expect(batch.storeIncarnation.length).toBeGreaterThan(0)
    expect(batch.headSeq).toBe(1)
    expect(batch.events.map(e => e.seq)).toEqual([1])
    store.close()

    /** Calling close() while factory.open() is still pending must close the opened handle immediately on success. */
    const raceStore = createIdbFileIndexStore({
      namespace: 'close_race',
      idbFactory: env.idbFactory,
      keyRange: env.keyRange,
    })
    const closeBeforeRace = env.stats.closeCount
    const pendingOpen = raceStore.getStoreIncarnation()
    raceStore.close()
    await expect(pendingOpen).rejects.toThrow(/closed before IndexedDB finished opening/)
    expect(env.stats.closeCount - closeBeforeRace).toBe(1)

    /** Subsequent calls after close() reopen cleanly. */
    expect((await raceStore.getStoreIncarnation()).length).toBeGreaterThan(0)
    raceStore.close()
  })
})

describe('sqliteFileIndexStore specific guarantees', () => {
  it('rolls back entire transaction if a statement throws during applyBatch', async () => {
    const db = new DatabaseSync(':memory:')
    const store = createSqliteFileIndexStore(db)
    const sourceId = createSourceId('local', 'tx-rollback')
    const entry = makeEntry(sourceId, 'ok_1')

    // Force a UNIQUE constraint error on change_log by pre-inserting seq=1 directly.
    db.exec(`INSERT INTO change_log (source_id, seq, uid, kind, occurred_at_ms) VALUES ('${sourceId}', 1, 'conflict', 'added', 1)`)

    await expect(store.applyBatch({
      sourceId,
      upserts: [entry],
      events: [{ sourceId, uid: entry.uid, kind: 'added', entry, occurredAtMs: 100 }],
    })).rejects.toThrow()

    // Entry upsert must have been rolled back.
    expect(await store.getEntry(entry.uid)).toBeUndefined()
    store.close()
  })
})
