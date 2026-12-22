import type { FileUid, SourceId } from '@115master/file-index'
import type { IdbKeyRangeFactory, IdbMediaLibraryStoreOptions } from './idbStore.ts'
import type { MediaBinding, MediaLibraryStore, MediaRecordRow } from './types.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createFileUid, createSourceId } from '@115master/file-index'
import { parseMediaIdentity } from '@115master/movie-code'
import { describe, expect, it } from 'vitest'
import {
  createIdbMediaLibraryStore,
  IDB_STORE_BINDINGS,
  IDB_STORE_CURSORS,
  IDB_STORE_MANUAL_OVERRIDES,
  IDB_STORE_RECORDS,
  IDB_STORE_SETTINGS,
} from './idbStore.ts'
import { createMemoryMediaLibraryStore } from './memoryStore.ts'
import { createSqliteMediaLibraryStore } from './sqliteStore.ts'
import { createMediaKey, MEDIA_LIBRARY_SCHEMA_VERSION } from './types.ts'

interface FakeRange {
  lower: unknown
  upper: unknown
  lowerOpen: boolean
  upperOpen: boolean
}

function compareKeys(a: unknown, b: unknown): number {
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.min(a.length, b.length)
    for (let i = 0; i < len; i += 1) {
      const cmp = compareKeys(a[i], b[i])
      if (cmp !== 0)
        return cmp
    }
    return a.length - b.length
  }
  if (typeof a === 'number' && typeof b === 'number')
    return a - b
  const sa = String(a)
  const sb = String(b)
  return sa < sb ? -1 : sa > sb ? 1 : 0
}

function isInRange(key: unknown, range?: FakeRange): boolean {
  if (!range)
    return true
  const lowCmp = compareKeys(key, range.lower)
  if (range.lowerOpen ? lowCmp <= 0 : lowCmp < 0)
    return false
  const highCmp = compareKeys(key, range.upper)
  if (range.upperOpen ? highCmp >= 0 : highCmp > 0)
    return false
  return true
}

function createFakeIdbEnv(options?: { deferOpen?: boolean }) {
  const databases = new Map<string, {
    stores: Map<string, {
      keyPath: string
      records: Map<string, Record<string, unknown>>
      indexes: Map<string, { keyPath: string }>
    }>
  }>()

  const stats = {
    openCount: 0,
    closeCount: 0,
    readwriteTx: 0,
    readonlyTx: 0,
    pendingOpens: [] as Array<() => void>,
  }

  const keyRange: IdbKeyRangeFactory = {
    only: value => ({ lower: value, upper: value, lowerOpen: false, upperOpen: false }) as unknown as IDBKeyRange,
    bound: (lower, upper, lowerOpen = false, upperOpen = false) =>
      ({ lower, upper, lowerOpen, upperOpen }) as unknown as IDBKeyRange,
  }

  function makeReq<T>(exec: () => T, onDone?: () => void): IDBRequest<T> {
    const req = {
      result: undefined as unknown as T,
      error: null as DOMException | null,
      onsuccess: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
    }
    queueMicrotask(() => {
      try {
        req.result = exec()
        req.onsuccess?.({ target: req } as unknown as Event)
      }
      catch (err) {
        req.error = (err instanceof Error ? err : new Error(String(err))) as unknown as DOMException
        req.onerror?.({ target: req } as unknown as Event)
      }
      finally {
        onDone?.()
      }
    })
    return req as unknown as IDBRequest<T>
  }

  function createDbHandle(name: string, dbData: NonNullable<ReturnType<typeof databases.get>>) {
    let closed = false
    const handle = {
      name,
      onversionchange: null as (() => void) | null,
      objectStoreNames: {
        contains: (storeName: string) => dbData.stores.has(storeName),
      },
      createObjectStore: (storeName: string, opts: { keyPath: string }) => {
        const storeData = {
          keyPath: opts.keyPath,
          records: new Map<string, Record<string, unknown>>(),
          indexes: new Map<string, { keyPath: string }>(),
        }
        dbData.stores.set(storeName, storeData)
        return {
          createIndex: (idxName: string, idxKeyPath: string) => {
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
      transaction: (_names: string[], mode: 'readonly' | 'readwrite') => {
        if (closed)
          throw new Error('Fake IDBDatabase is closed.')
        if (mode === 'readwrite')
          stats.readwriteTx += 1
        else
          stats.readonlyTx += 1

        let pendingOps = 0
        let scheduled = false
        const tx = {
          error: null as DOMException | null,
          oncomplete: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onabort: null as (() => void) | null,
          objectStore: (storeName: string) => {
            const storeData = dbData.stores.get(storeName)
            if (!storeData)
              throw new Error(`Unknown fake store "${storeName}".`)

            const checkComplete = () => {
              if (scheduled)
                return
              scheduled = true
              queueMicrotask(() => {
                scheduled = false
                if (pendingOps === 0)
                  tx.oncomplete?.()
              })
            }

            const track = <T>(fn: () => T): IDBRequest<T> => {
              pendingOps += 1
              return makeReq(fn, () => {
                pendingOps -= 1
                if (pendingOps === 0)
                  checkComplete()
              })
            }

            return {
              get: (key: unknown) => track(() => {
                const found = storeData.records.get(String(key))
                return found ? structuredClone(found) : undefined
              }),
              getAll: (range?: FakeRange) => track(() => {
                const values: Record<string, unknown>[] = []
                for (const record of storeData.records.values()) {
                  const key = record[storeData.keyPath]
                  if (isInRange(key, range))
                    values.push(structuredClone(record))
                }
                return values
              }),
              put: (value: Record<string, unknown>) => track(() => {
                const key = String(value[storeData.keyPath])
                storeData.records.set(key, structuredClone(value))
                return key
              }),
              delete: (key: unknown) => track(() => {
                storeData.records.delete(String(key))
              }),
              clear: () => track(() => {
                storeData.records.clear()
              }),
              index: (idxName: string) => {
                const idx = storeData.indexes.get(idxName)
                if (!idx)
                  throw new Error(`Unknown fake index "${idxName}".`)
                return {
                  getAll: (range?: FakeRange) => track(() => {
                    const values: Record<string, unknown>[] = []
                    for (const record of storeData.records.values()) {
                      const val = record[idx.keyPath]
                      if (val !== undefined && isInRange(val, range))
                        values.push(structuredClone(record))
                    }
                    return values
                  }),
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

  const factory = {
    open: (dbName: string) => {
      stats.openCount += 1
      const req = {
        result: undefined as unknown as IDBDatabase,
        error: null as DOMException | null,
        onupgradeneeded: null as ((ev: IDBVersionChangeEvent) => void) | null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
      }
      const finishOpen = () => {
        const isNew = !databases.has(dbName)
        if (isNew)
          databases.set(dbName, { stores: new Map() })
        const handle = createDbHandle(dbName, databases.get(dbName)!)
        req.result = handle
        if (isNew)
          req.onupgradeneeded?.({ target: req } as unknown as IDBVersionChangeEvent)
        req.onsuccess?.({ target: req } as unknown as Event)
      }
      if (options?.deferOpen)
        stats.pendingOpens.push(finishOpen)
      else
        queueMicrotask(finishOpen)
      return req as unknown as IDBOpenDBRequest
    },
  } as unknown as NonNullable<IdbMediaLibraryStoreOptions['idbFactory']>

  return {
    factory,
    keyRange,
    stats,
    getStoreNames: (dbName: string) => [...(databases.get(dbName)?.stores.keys() ?? [])].sort(),
  }
}

function makeBinding(
  sourceId: SourceId,
  nativeId: string,
  name: string,
  overrides: Partial<MediaBinding> = {},
): MediaBinding {
  const fileUid = createFileUid(sourceId, nativeId)
  return {
    fileUid,
    sourceId,
    fileSnapshot: {
      name,
      parentNativeId: 'root',
      path: `/movies/${name}`,
      sizeBytes: 1_500_000_000,
      modifiedAtMs: 1_760_000_000_000,
    },
    presence: 'present',
    parsedIdentity: parseMediaIdentity(name),
    qualityTags: ['4K'],
    status: 'pending',
    policyVersion: 1,
    retryCount: 0,
    updatedAtMs: 1_760_000_000_000,
    ...overrides,
  }
}

function makeRecord(key: string, title: string, dedupeQueryKey?: string): MediaRecordRow {
  return {
    mediaKey: createMediaKey(key),
    mediaType: 'movie',
    title,
    aliases: [],
    year: 2024,
    ids: { tmdb: key.split(':').pop() },
    genres: ['Sci-Fi'],
    tags: [],
    countries: ['US'],
    languages: ['en'],
    ratings: [{ source: 'TMDB', score: 8.6, max: 10 }],
    primaryRating: 8.6,
    directors: [],
    actors: [],
    actorNames: [],
    stills: [],
    sources: ['TMDB'],
    schemaVersion: MEDIA_LIBRARY_SCHEMA_VERSION,
    scrapedAtMs: 1_760_000_000_000,
    updatedAtMs: 1_760_000_000_000,
    ...(dedupeQueryKey ? { dedupeQueryKey } : {}),
  }
}

function defineStoreContractSuite(
  label: string,
  createStore: () => { store: MediaLibraryStore, cleanup: () => void },
) {
  describe(`MediaLibraryStore contract (${label})`, () => {
    it('supports 5-table CRUD, atomic commitMatch, migrateOverrideUid, and paginated queryAudit', async () => {
      const { store, cleanup } = createStore()
      try {
        const srcA = createSourceId('local', 'nas')
        const srcB = createSourceId('webdav', 'dav')

        const b1 = makeBinding(srcA, 'f1', 'Dune.Part.Two.2024.4K.mkv', {
          edition: '4K',
          status: 'matched',
          mediaKey: createMediaKey('tmdb:movie:693134'),
          matchedSource: 'TMDB',
          scrapedAtMs: 2_000,
        })
        const b2 = makeBinding(srcA, 'f2', 'Dune.Part.Two.2024.REMUX.mkv', {
          edition: 'REMUX',
          status: 'matched',
          mediaKey: createMediaKey('tmdb:movie:693134'),
          matchedSource: 'TMDB',
          scrapedAtMs: 3_000,
          contentChangedWarning: true,
        })
        const b3 = makeBinding(srcB, 'f3', 'Arrival.2016.mkv', {
          status: 'failed',
          failureReason: '网络超时',
          retryCount: 1,
          retryNotBeforeMs: 99_000,
          scrapedAtMs: 1_000,
        })

        const rec = makeRecord('tmdb:movie:693134', '沙丘2', 'movie:duneparttwo:2024')
        await store.commitMatch(rec, [b1, b2])
        await store.upsertBindings([b3])

        expect(await store.listBindingUidsBySource(srcA)).toEqual([b1.fileUid, b2.fileUid])
        expect((await store.listBindingsByMediaKey(rec.mediaKey)).map(x => x.fileUid)).toEqual([b1.fileUid, b2.fileUid])
        expect((await store.findRecordByDedupeKey('movie:duneparttwo:2024'))?.title).toBe('沙丘2')

        /** Manual override + migration + replay idempotency */
        const movedUid = createFileUid(srcA, 'f2-moved')
        await store.upsertOverride(b2.fileUid, srcA, {
          mode: 'pinned_media',
          mediaKey: rec.mediaKey,
          lockedAtMs: 2_500,
        })
        expect(await store.migrateOverrideUid(b2.fileUid, movedUid, srcA)).toBe(true)
        expect(await store.getOverride(b2.fileUid)).toBeUndefined()
        expect(await store.getOverride(movedUid)).toMatchObject({ mode: 'pinned_media', mediaKey: rec.mediaKey })
        // Idempotent replay
        expect(await store.migrateOverrideUid(b2.fileUid, movedUid, srcA)).toBe(false)
        expect(await store.getOverride(movedUid)).toMatchObject({ mode: 'pinned_media', mediaKey: rec.mediaKey })

        // Cursor & Settings
        await store.saveCursor({ sourceId: srcA, storeIncarnation: 'inc-1', lastSeq: 42, updatedAtMs: 5_000 })
        expect(await store.getCursor(srcA)).toMatchObject({ sourceId: srcA, storeIncarnation: 'inc-1', lastSeq: 42 })
        await store.saveSettings({ key: 'config', enabled: true, backgroundPaused: false, policyVersion: 2, updatedAtMs: 5_000 })
        expect(await store.getSettings()).toMatchObject({ enabled: true, policyVersion: 2 })

        /** Paginated audit & filters */
        const page1 = await store.queryAudit({ offset: 0, limit: 2 })
        expect(page1.total).toBe(3)
        expect(page1.rows).toHaveLength(2)
        expect(page1.counts).toMatchObject({ totalFiles: 3, presentFiles: 3, matched: 2, failed: 1, processed: 3 })

        const changedOnly = await store.queryAudit({ contentChangedOnly: true, offset: 0, limit: 10 })
        expect(changedOnly.total).toBe(1)
        expect(changedOnly.rows[0]?.fileUid).toBe(b2.fileUid)

        const byKeyword = await store.queryAudit({ keyword: '沙丘2', offset: 0, limit: 10 })
        expect(byKeyword.total).toBe(2)

        const recent = await store.getRecentMatched(5)
        expect(recent).toHaveLength(1)
        expect(recent[0]?.title).toBe('沙丘2')
      }
      finally {
        cleanup()
      }
    })

    it('runs two-phase missing & orphan GC and preserves pinned overrides on resetDerivedState', async () => {
      const { store, cleanup } = createStore()
      try {
        const src = createSourceId('local', 'gc')
        const recKept = makeRecord('tmdb:movie:100', '保留影片')
        const recOrphan = makeRecord('tmdb:movie:200', '待清理影片')

        const bKept = makeBinding(src, 'k1', 'Kept.2024.mkv', {
          status: 'matched',
          mediaKey: recKept.mediaKey,
          scrapedAtMs: 1_000,
        })
        const bMissing = makeBinding(src, 'm1', 'Gone.2024.mkv', {
          presence: 'missing',
          missingAtMs: 1_000,
          status: 'matched',
          mediaKey: recOrphan.mediaKey,
          scrapedAtMs: 1_000,
        })

        await store.commitMatch(recKept, [bKept])
        await store.commitMatch(recOrphan, [bMissing])
        await store.upsertOverride(bKept.fileUid, src, {
          mode: 'pinned_media',
          mediaKey: recKept.mediaKey,
          lockedAtMs: 1_000,
        })
        await store.upsertOverride(bMissing.fileUid, src, {
          mode: 'pinned_media',
          mediaKey: recOrphan.mediaKey,
          lockedAtMs: 1_000,
        })

        const DAY = 24 * 60 * 60 * 1000
        /** Before 7-day missing grace: nothing purged */
        const gcEarly = await store.gcMissingAndOrphans(1_000 + 6 * DAY, 7 * DAY, DAY)
        expect(gcEarly).toEqual({ purgedBindings: 0, purgedOverrides: 0, markedOrphans: 0, purgedRecords: 0 })

        /** Past 7-day missing grace: purges missing binding + its override, and phase-1 marks orphan record */
        const gcMark = await store.gcMissingAndOrphans(1_000 + 7 * DAY, 7 * DAY, DAY)
        expect(gcMark).toEqual({ purgedBindings: 1, purgedOverrides: 1, markedOrphans: 1, purgedRecords: 0 })
        expect(await store.getBinding(bMissing.fileUid)).toBeUndefined()
        expect(await store.getOverride(bMissing.fileUid)).toBeUndefined()
        expect((await store.getRecord(recOrphan.mediaKey))?.unreferencedSinceMs).toBe(1_000 + 7 * DAY)

        /** Past 24-hour orphan grace: phase-2 physically deletes orphan record */
        const gcPurge = await store.gcMissingAndOrphans(1_000 + 8 * DAY, 7 * DAY, DAY)
        expect(gcPurge).toEqual({ purgedBindings: 0, purgedOverrides: 0, markedOrphans: 0, purgedRecords: 1 })
        expect(await store.getRecord(recOrphan.mediaKey)).toBeUndefined()
        expect(await store.getRecord(recKept.mediaKey)).toBeDefined()

        /** Add another unpinned record & cursor, then resetDerivedState({ keepManualOverrides: true }) */
        const recExtra = makeRecord('tmdb:movie:300', '未锁定影片')
        const bExtra = makeBinding(src, 'e1', 'Extra.2024.mkv', { status: 'matched', mediaKey: recExtra.mediaKey })
        await store.commitMatch(recExtra, [bExtra])
        await store.saveCursor({ sourceId: src, storeIncarnation: 'inc-x', lastSeq: 10 })

        await store.resetDerivedState({ keepManualOverrides: true })
        expect(await store.listAllBindings()).toHaveLength(0)
        expect(await store.getCursor(src)).toBeUndefined()
        expect(await store.getOverride(bKept.fileUid)).toMatchObject({ mode: 'pinned_media', mediaKey: recKept.mediaKey })
        expect(await store.getRecord(recKept.mediaKey)).toBeDefined()
        expect(await store.getRecord(recExtra.mediaKey)).toBeUndefined()

        // Full reset clears overrides & records too
        await store.resetDerivedState({ keepManualOverrides: false })
        expect(await store.listAllOverrides()).toHaveLength(0)
        expect(await store.listAllRecords()).toHaveLength(0)
      }
      finally {
        cleanup()
      }
    })

    it('returns all distinct recent matched titles when 40 episodes of one show are newer than older movies', async () => {
      const { store, cleanup } = createStore()
      try {
        const src = createSourceId('local', 'recent')
        const movie1 = makeRecord('tmdb:movie:1', '旧电影甲')
        const movie2 = makeRecord('tmdb:movie:2', '旧电影乙')
        const show = {
          ...makeRecord('tmdb:tv:99', '四十集新剧'),
          mediaType: 'tv' as const,
        }

        await store.commitMatch(movie1, [
          makeBinding(src, 'm1', 'Movie1.2020.mkv', {
            status: 'matched',
            mediaKey: movie1.mediaKey,
            scrapedAtMs: 1_000,
          }),
        ])
        await store.commitMatch(movie2, [
          makeBinding(src, 'm2', 'Movie2.2021.mkv', {
            status: 'matched',
            mediaKey: movie2.mediaKey,
            scrapedAtMs: 2_000,
          }),
        ])
        const episodes = Array.from({ length: 40 }, (_, i) =>
          makeBinding(src, `ep_${i + 1}`, `NewShow.S01E${String(i + 1).padStart(2, '0')}.mkv`, {
            status: 'matched',
            mediaKey: show.mediaKey,
            season: 1,
            episode: i + 1,
            scrapedAtMs: 3_000 + i,
          }))
        await store.commitMatch(show, episodes)

        const recent = await store.getRecentMatched(3)
        expect(recent.map(item => item.title)).toEqual(['四十集新剧', '旧电影乙', '旧电影甲'])
      }
      finally {
        cleanup()
      }
    })
  })
}

defineStoreContractSuite('MemoryMediaLibraryStore', () => {
  const store = createMemoryMediaLibraryStore()
  return { store, cleanup: () => store.close() }
})

defineStoreContractSuite('SqliteMediaLibraryStore (node:sqlite)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ml-sqlite-store-'))
  const db = new DatabaseSync(join(dir, 'library.sqlite'))
  const store = createSqliteMediaLibraryStore(db)
  return {
    store,
    cleanup: () => {
      store.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
})

defineStoreContractSuite('IdbMediaLibraryStore (stub)', () => {
  const env = createFakeIdbEnv()
  const store = createIdbMediaLibraryStore({
    namespace: 'unit-test',
    idbFactory: env.factory,
    keyRange: env.keyRange,
  })
  return { store, cleanup: () => store.close() }
})

describe('idbMediaLibraryStore specific invariants', () => {
  it('creates exactly 5 object stores and performs atomic commitMatch in 1 readwrite tx', async () => {
    const env = createFakeIdbEnv()
    const store = createIdbMediaLibraryStore({
      dbName: 'test_5_stores',
      idbFactory: env.factory,
      keyRange: env.keyRange,
    })

    const src = createSourceId('local', 'idb')
    const rec = makeRecord('tmdb:movie:1', 'Interstellar')
    const b = makeBinding(src, '1', 'Interstellar.2014.mkv', { status: 'matched', mediaKey: rec.mediaKey })

    await store.commitMatch(rec, [b])
    expect(env.getStoreNames('test_5_stores')).toEqual([
      IDB_STORE_BINDINGS,
      IDB_STORE_CURSORS,
      IDB_STORE_MANUAL_OVERRIDES,
      IDB_STORE_RECORDS,
      IDB_STORE_SETTINGS,
    ].sort())
    expect(env.stats.readwriteTx).toBe(1)
    store.close()
  })

  it('guards against close() racing with an in-flight open() via openGeneration', async () => {
    const env = createFakeIdbEnv({ deferOpen: true })
    const store = createIdbMediaLibraryStore({
      dbName: 'race_test',
      idbFactory: env.factory,
      keyRange: env.keyRange,
    })

    const uid = createFileUid(createSourceId('local', 'race'), '1')
    const pendingRead = store.getBinding(uid as FileUid)
    store.close()

    // Flush the deferred IDB open callback after close()
    for (const finish of env.stats.pendingOpens)
      finish()

    await expect(pendingRead).rejects.toThrow(/closed before IndexedDB finished opening/)
    expect(env.stats.closeCount).toBe(1)
  })
})
