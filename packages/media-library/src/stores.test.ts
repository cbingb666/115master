import type { FileUid, SourceId } from '@115master/file-index'
import type { IdbKeyRangeFactory, IdbMediaLibraryStoreOptions } from './idbStore.ts'
import type { AuditQuery, MediaBinding, MediaLibraryStore, MediaRecordRow } from './types.ts'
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
  if (Array.isArray(a) || Array.isArray(b))
    return Array.isArray(a) ? 1 : -1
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
    version: number
    stores: Map<string, {
      keyPath: string | string[]
      records: Map<string, { key: unknown, value: Record<string, unknown> }>
      indexes: Map<string, { keyPath: string | string[], unique: boolean }>
    }>
  }>()

  const stats = {
    openCount: 0,
    closeCount: 0,
    readwriteTx: 0,
    readonlyTx: 0,
    countCalls: 0,
    bulkReads: 0,
    cursorRows: 0,
    pendingOpens: [] as Array<() => void>,
  }

  const keyRange: IdbKeyRangeFactory = {
    only: value => ({ lower: value, upper: value, lowerOpen: false, upperOpen: false }) as unknown as IDBKeyRange,
    bound: (lower, upper, lowerOpen = false, upperOpen = false) =>
      ({ lower, upper, lowerOpen, upperOpen }) as unknown as IDBKeyRange,
  }

  function isValidIdbKey(key: unknown): boolean {
    if (typeof key === 'number')
      return Number.isFinite(key)
    if (typeof key === 'string')
      return true
    if (key instanceof Date)
      return !Number.isNaN(key.getTime())
    if (key instanceof ArrayBuffer || ArrayBuffer.isView(key))
      return true
    if (Array.isArray(key))
      return key.every(isValidIdbKey)
    return false
  }

  function extractKey(value: Record<string, unknown>, keyPath: string | string[]): unknown {
    if (Array.isArray(keyPath)) {
      const parts = keyPath.map(key => value[key])
      return parts
    }
    return value[keyPath]
  }

  function indexKeyFor(value: Record<string, unknown>, keyPath: string | string[]): unknown {
    const raw = extractKey(value, keyPath)
    if (Array.isArray(keyPath)) {
      if (raw.some(part => part === undefined || !isValidIdbKey(part)))
        return undefined
      return raw
    }
    return raw !== undefined && isValidIdbKey(raw) ? raw : undefined
  }

  function serializeKey(key: unknown): string {
    return JSON.stringify(key)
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

    const makeStoreHandle = (storeData: NonNullable<ReturnType<typeof dbData.stores.get>>) => ({
      createIndex: (idxName: string, idxKeyPath: string | string[], idxOptions?: { unique?: boolean }) => {
        const idx = { keyPath: idxKeyPath, unique: Boolean(idxOptions?.unique) }
        storeData.indexes.set(idxName, idx)
        return idx as unknown as IDBIndex
      },
      indexNames: {
        contains: (idxName: string) => storeData.indexes.has(idxName),
      },
    })

    const handle = {
      name,
      version: dbData.version,
      onversionchange: null as (() => void) | null,
      objectStoreNames: {
        contains: (storeName: string) => dbData.stores.has(storeName),
      },
      createObjectStore: (storeName: string, opts: { keyPath: string | string[] }) => {
        const storeData = {
          keyPath: opts.keyPath,
          records: new Map<string, { key: unknown, value: Record<string, unknown> }>(),
          indexes: new Map<string, { keyPath: string | string[], unique: boolean }>(),
        }
        dbData.stores.set(storeName, storeData)
        return makeStoreHandle(storeData)
      },
      deleteObjectStore: (storeName: string) => {
        dbData.stores.delete(storeName)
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

            const sortedIndexEntries = (idxDef: { keyPath: string | string[] }) => {
              const entries: Array<{ pk: unknown, indexKey: unknown, value: Record<string, unknown> }> = []
              for (const entry of storeData.records.values()) {
                const indexKey = indexKeyFor(entry.value, idxDef.keyPath)
                if (indexKey === undefined)
                  continue
                entries.push({ pk: entry.key, indexKey, value: entry.value })
              }
              entries.sort((a, b) => compareKeys(a.indexKey, b.indexKey) || compareKeys(a.pk, b.pk))
              return entries
            }

            const makeCursorRequest = (
              entries: Array<{ pk: unknown, indexKey: unknown, value: Record<string, unknown> }>,
              range: FakeRange | undefined,
              direction: IDBCursorDirection | undefined,
              withValue: boolean,
            ): IDBRequest<IDBCursorWithValue | IDBCursor | null> => {
              const filtered = entries
                .filter(item => isInRange(item.indexKey, range))
              if (direction === 'prev' || direction === 'prevunique')
                filtered.reverse()
              let index = 0
              let finished = false
              const req = {
                result: null as unknown,
                error: null as DOMException | null,
                onsuccess: null as ((ev: Event) => void) | null,
                onerror: null as ((ev: Event) => void) | null,
              }
              pendingOps += 1
              const finish = () => {
                if (finished)
                  return
                finished = true
                pendingOps -= 1
                if (pendingOps === 0)
                  checkComplete()
              }
              const emit = () => {
                queueMicrotask(() => {
                  if (finished)
                    return
                  if (index >= filtered.length) {
                    req.result = null
                    req.onsuccess?.({ target: req } as unknown as Event)
                    finish()
                    return
                  }
                  stats.cursorRows += 1
                  const current = filtered[index]!
                  let continued = false
                  const cursor: Record<string, unknown> = {
                    key: structuredClone(current.indexKey),
                    primaryKey: structuredClone(current.pk),
                    continue: () => {
                      continued = true
                      index += 1
                      emit()
                    },
                  }
                  if (withValue)
                    cursor.value = structuredClone(current.value)
                  req.result = cursor
                  req.onsuccess?.({ target: req } as unknown as Event)
                  if (!continued)
                    finish()
                })
              }
              emit()
              return req as unknown as IDBRequest<IDBCursorWithValue | IDBCursor | null>
            }

            const storeHandle = {
              ...makeStoreHandle(storeData),
              get: (key: unknown) => track(() => {
                const found = storeData.records.get(serializeKey(key))
                return found ? structuredClone(found.value) : undefined
              }),
              getAll: (range?: FakeRange) => track(() => {
                stats.bulkReads += 1
                const entries = [...storeData.records.values()]
                  .filter(entry => isInRange(entry.key, range))
                  .sort((a, b) => compareKeys(a.key, b.key))
                return entries.map(entry => structuredClone(entry.value))
              }),
              getAllKeys: (range?: FakeRange) => track(() => {
                const keys = [...storeData.records.values()]
                  .filter(entry => isInRange(entry.key, range))
                  .sort((a, b) => compareKeys(a.key, b.key))
                  .map(entry => structuredClone(entry.key))
                return keys
              }),
              count: (range?: FakeRange) => track(() => {
                stats.countCalls += 1
                if (!range)
                  return storeData.records.size
                let count = 0
                for (const entry of storeData.records.values()) {
                  if (isInRange(entry.key, range))
                    count += 1
                }
                return count
              }),
              put: (value: Record<string, unknown>) => track(() => {
                const key = extractKey(value, storeData.keyPath)
                storeData.records.set(serializeKey(key), { key, value: structuredClone(value) })
                return key
              }),
              delete: (key: unknown) => track(() => {
                storeData.records.delete(serializeKey(key))
              }),
              clear: () => track(() => {
                storeData.records.clear()
              }),
              index: (idxName: string) => {
                const idxDef = storeData.indexes.get(idxName)
                if (!idxDef)
                  throw new Error(`Unknown fake index "${idxName}".`)
                return {
                  indexDef: idxDef,
                  getAll: (range?: FakeRange) => track(() => {
                    stats.bulkReads += 1
                    return sortedIndexEntries(idxDef)
                      .filter(item => isInRange(item.indexKey, range))
                      .map(item => structuredClone(item.value))
                  }),
                  getAllKeys: (range?: FakeRange) => track(() => {
                    return sortedIndexEntries(idxDef)
                      .filter(item => isInRange(item.indexKey, range))
                      .map(item => structuredClone(item.pk))
                  }),
                  count: (range?: FakeRange) => track(() => {
                    stats.countCalls += 1
                    return sortedIndexEntries(idxDef)
                      .filter(item => isInRange(item.indexKey, range))
                      .length
                  }),
                  openCursor: (range?: FakeRange, direction?: IDBCursorDirection) =>
                    makeCursorRequest(sortedIndexEntries(idxDef), range, direction, true),
                  openKeyCursor: (range?: FakeRange, direction?: IDBCursorDirection) =>
                    makeCursorRequest(sortedIndexEntries(idxDef), range, direction, false),
                }
              },
            }
            return storeHandle
          },
        }
        return tx as unknown as IDBTransaction
      },
    }
    return handle as unknown as IDBDatabase
  }

  const factory = {
    open: (dbName: string, version = 1) => {
      stats.openCount += 1
      const req = {
        result: undefined as unknown as IDBDatabase,
        error: null as DOMException | null,
        transaction: null as IDBTransaction | null,
        onupgradeneeded: null as ((ev: IDBVersionChangeEvent) => void) | null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
      }
      const finishOpen = () => {
        let dbData = databases.get(dbName)
        let needsUpgrade = false
        let oldVersion = 0
        if (!dbData) {
          dbData = { version, stores: new Map() }
          databases.set(dbName, dbData)
          needsUpgrade = true
        }
        else if (version > dbData.version) {
          oldVersion = dbData.version
          dbData.version = version
          needsUpgrade = true
        }
        const handle = createDbHandle(dbName, dbData)
        req.result = handle
        if (needsUpgrade) {
          const upgradeTx = {
            objectStore: (storeName: string) => {
              const storeData = dbData!.stores.get(storeName)
              if (!storeData)
                throw new Error(`Unknown fake store "${storeName}" during upgrade.`)
              return {
                indexNames: { contains: (idxName: string) => storeData.indexes.has(idxName) },
                createIndex: (idxName: string, idxKeyPath: string | string[], idxOptions?: { unique?: boolean }) => {
                  storeData.indexes.set(idxName, {
                    keyPath: idxKeyPath,
                    unique: Boolean(idxOptions?.unique),
                  })
                },
                getAll: (range?: FakeRange, limit?: number) => {
                  const rows = [...storeData.records.values()]
                    .filter(entry => isInRange(entry.key, range))
                    .sort((a, b) => compareKeys(a.key, b.key))
                    .slice(0, limit)
                    .map(entry => structuredClone(entry.value))
                  const req: Record<string, unknown> = { result: rows, error: null, onerror: null }
                  Object.defineProperty(req, 'onsuccess', {
                    configurable: true,
                    get: () => null,
                    set(handler: (ev: Event) => void) {
                      handler({ target: req } as unknown as Event)
                    },
                  })
                  return req
                },
                put: (value: Record<string, unknown>) => {
                  const key = extractKey(value, storeData.keyPath)
                  storeData.records.set(serializeKey(key), { key, value: structuredClone(value) })
                  return key
                },
              }
            },
          } as unknown as IDBTransaction
          req.transaction = upgradeTx
          req.onupgradeneeded?.({ target: req, oldVersion, newVersion: version } as unknown as IDBVersionChangeEvent)
        }
        req.onsuccess?.({ target: req } as unknown as Event)
      }
      if (options?.deferOpen)
        stats.pendingOpens.push(finishOpen)
      else
        queueMicrotask(finishOpen)
      return req as unknown as IDBOpenDBRequest
    },
  } as unknown as NonNullable<IdbMediaLibraryStoreOptions['idbFactory']>

  function seedDatabase(
    dbName: string,
    version: number,
    stores: Record<string, {
      keyPath: string | string[]
      indexes?: Record<string, string | string[]>
      records: Array<Record<string, unknown>>
    }>,
  ) {
    const storeMap = new Map<string, {
      keyPath: string | string[]
      records: Map<string, { key: unknown, value: Record<string, unknown> }>
      indexes: Map<string, { keyPath: string | string[], unique: boolean }>
    }>()
    for (const [storeName, def] of Object.entries(stores)) {
      const records = new Map<string, { key: unknown, value: Record<string, unknown> }>()
      for (const record of def.records) {
        const key = extractKey(record, def.keyPath)
        records.set(serializeKey(key), { key, value: structuredClone(record) })
      }
      const indexes = new Map<string, { keyPath: string | string[], unique: boolean }>()
      for (const [indexName, keyPath] of Object.entries(def.indexes ?? {}))
        indexes.set(indexName, { keyPath, unique: false })
      storeMap.set(storeName, { keyPath: def.keyPath, records, indexes })
    }
    databases.set(dbName, { version, stores: storeMap })
  }

  return {
    factory,
    keyRange,
    stats,
    seedDatabase,
    getStoreNames: (dbName: string) => [...(databases.get(dbName)?.stores.keys() ?? [])].sort(),
    getIndexNames: (dbName: string, storeName: string) =>
      [...(databases.get(dbName)?.stores.get(storeName)?.indexes.keys() ?? [])].sort(),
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
        rec.fieldSources = [{ id: 'TMDB', detailUrl: 'https://www.themoviedb.org/movie/693134', fields: ['title'] }]
        await store.commitMatch(rec, [b1, b2])
        expect((await store.getRecord(rec.mediaKey))?.fieldSources).toEqual(rec.fieldSources)
        await store.upsertBindings([b3])

        expect(await store.listBindingUidsBySource(srcA)).toEqual([b1.fileUid, b2.fileUid])
        expect((await store.listBindingsByMediaKey(rec.mediaKey)).map(x => x.fileUid)).toEqual([b1.fileUid, b2.fileUid])
        expect((await store.findRecordByDedupeKey('movie:duneparttwo:2024'))?.title).toBe('沙丘2')

        const movedUid = createFileUid(srcA, 'f2-moved')
        await store.upsertOverride(b2.fileUid, srcA, {
          mode: 'pinned_media',
          mediaKey: rec.mediaKey,
          lockedAtMs: 2_500,
        })
        expect(await store.migrateOverrideUid(b2.fileUid, movedUid, srcA)).toBe(true)
        expect(await store.getOverride(b2.fileUid)).toBeUndefined()
        expect(await store.getOverride(movedUid)).toMatchObject({ mode: 'pinned_media', mediaKey: rec.mediaKey })
        expect(await store.migrateOverrideUid(b2.fileUid, movedUid, srcA)).toBe(false)
        expect(await store.getOverride(movedUid)).toMatchObject({ mode: 'pinned_media', mediaKey: rec.mediaKey })

        await store.saveCursor({ sourceId: srcA, storeIncarnation: 'inc-1', lastSeq: 42, updatedAtMs: 5_000 })
        expect(await store.getCursor(srcA)).toMatchObject({ sourceId: srcA, storeIncarnation: 'inc-1', lastSeq: 42 })
        await store.saveSettings({ key: 'config', enabled: true, backgroundPaused: false, policyVersion: 2, updatedAtMs: 5_000 })
        expect(await store.getSettings()).toMatchObject({ enabled: true, policyVersion: 2 })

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

    it('paginates audit listings deterministically and keeps filtered totals consistent', async () => {
      const { store, cleanup } = createStore()
      try {
        const src = createSourceId('local', 'paging')
        const bindings: MediaBinding[] = []
        const records: MediaRecordRow[] = []
        for (let i = 0; i < 53; i += 1) {
          const status: MediaBinding['status'] = i % 4 === 0 ? 'failed' : i % 4 === 1 ? 'unmatched' : 'matched'
          const mediaKey = status === 'matched' ? createMediaKey(`tmdb:movie:${i}`) : undefined
          const duplicatedName = i === 50 || i === 51
          const name = duplicatedName
            ? '普通重复影片.mkv'
            : i % 6 === 0
              ? `沙丘.${String(i).padStart(2, '0')}.mkv`
              : `普通影片-${String(i).padStart(2, '0')}.mkv`
          bindings.push(makeBinding(src, `paging-${i}`, name, {
            status,
            ...(mediaKey ? { mediaKey } : {}),
            ...(status === 'failed' ? { failureReason: '网络超时' } : {}),
            scrapedAtMs: duplicatedName ? 1_500 : i % 5 === 0 ? 2_000 : 2_000 - i,
          }))
          if (mediaKey) {
            const title = i === 2 ? '独特片名' : i === 6 ? '别的片名' : i % 6 === 0 ? `沙丘${i}` : `片名${i}`
            records.push(makeRecord(mediaKey, title))
          }
        }
        await store.upsertBindings(bindings)
        for (const record of records)
          await store.upsertRecord(record)

        const base: AuditQuery = { sourceId: src, presence: 'present' }
        const all = await store.queryAudit({ ...base, status: 'all', offset: 0, limit: 10 })
        const expectedCounts = { matched: 26, unmatched: 13, failed: 14 }
        expect(all.total).toBe(53)
        expect(all.counts).toMatchObject({ presentFiles: 53, ...expectedCounts })

        const seen: string[] = []
        for (let offset = 0; offset < 53; offset += 10) {
          const page = await store.queryAudit({ ...base, status: 'all', offset, limit: 10 })
          expect(page.total).toBe(53)
          expect(page.counts).toEqual(all.counts)
          expect(page.rows).toHaveLength(Math.min(10, 53 - offset))
          seen.push(...page.rows.map(row => row.fileUid))
        }
        expect(new Set(seen).size).toBe(53)

        const duplicateUids = [bindings[50]!.fileUid, bindings[51]!.fileUid]
        const pairStart = Math.min(...duplicateUids.map(uid => seen.indexOf(uid)))
        expect(Math.abs(seen.indexOf(duplicateUids[0]!) - seen.indexOf(duplicateUids[1]!))).toBe(1)
        const tiePage = await store.queryAudit({ ...base, status: 'all', offset: pairStart, limit: 2 })
        expect(tiePage.rows.map(row => row.fileUid)).toEqual(seen.slice(pairStart, pairStart + 2))

        const empty = await store.queryAudit({ ...base, status: 'all', offset: 53, limit: 10 })
        expect(empty).toMatchObject({ rows: [], total: 53 })
        expect(empty.counts).toEqual(all.counts)

        for (const status of ['matched', 'unmatched', 'failed'] as const) {
          const page = await store.queryAudit({ ...base, status, offset: 0, limit: 100 })
          expect(page.total).toBe(expectedCounts[status])
          expect(page.rows.every(row => row.status === status)).toBe(true)
        }

        const expectedKeywordTotal = 9
        const keywordRows: string[] = []
        for (let offset = 0; offset < expectedKeywordTotal; offset += 2) {
          const page = await store.queryAudit({ ...base, status: 'all', keyword: '沙丘', offset, limit: 2 })
          expect(page.total).toBe(expectedKeywordTotal)
          expect(page.rows.every(row => row.fileName.includes('沙丘') || row.matchedTitle?.includes('沙丘'))).toBe(true)
          keywordRows.push(...page.rows.map(row => row.fileUid))
        }
        expect(new Set(keywordRows).size).toBe(expectedKeywordTotal)

        const byTitle = await store.queryAudit({ ...base, status: 'all', keyword: '独特片名', offset: 0, limit: 10 })
        expect(byTitle.total).toBe(1)
        expect(byTitle.rows[0]?.fileUid).toBe(bindings[2]!.fileUid)
        expect(byTitle.rows[0]?.fileName).toContain('普通影片-02')

        const expectedPrefixCount = bindings.filter(binding => binding.fileSnapshot.name.includes('普通影片-0')).length
        const byPrefix = await store.queryAudit({ ...base, status: 'all', keyword: '普通影片-0', offset: 0, limit: 100 })
        expect(byPrefix.total).toBe(expectedPrefixCount)
        expect(byPrefix.rows).toHaveLength(expectedPrefixCount)

        const failedKeyword = await store.queryAudit({ ...base, status: 'failed', keyword: '沙丘', offset: 0, limit: 10 })
        expect(failedKeyword.total).toBe(5)
        expect(failedKeyword.rows.every(row => row.status === 'failed')).toBe(true)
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
        const gcEarly = await store.gcMissingAndOrphans(1_000 + 6 * DAY, 7 * DAY, DAY)
        expect(gcEarly).toEqual({ purgedBindings: 0, purgedOverrides: 0, markedOrphans: 0, purgedRecords: 0 })

        const gcMark = await store.gcMissingAndOrphans(1_000 + 7 * DAY, 7 * DAY, DAY)
        expect(gcMark).toEqual({ purgedBindings: 1, purgedOverrides: 1, markedOrphans: 1, purgedRecords: 0 })
        expect(await store.getBinding(bMissing.fileUid)).toBeUndefined()
        expect(await store.getOverride(bMissing.fileUid)).toBeUndefined()
        expect((await store.getRecord(recOrphan.mediaKey))?.unreferencedSinceMs).toBe(1_000 + 7 * DAY)

        const gcPurge = await store.gcMissingAndOrphans(1_000 + 8 * DAY, 7 * DAY, DAY)
        expect(gcPurge).toEqual({ purgedBindings: 0, purgedOverrides: 0, markedOrphans: 0, purgedRecords: 1 })
        expect(await store.getRecord(recOrphan.mediaKey)).toBeUndefined()
        expect(await store.getRecord(recKept.mediaKey)).toBeDefined()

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
        const sourceRecent = await store.getRecentMatched(3, src)
        expect(sourceRecent.map(item => item.title)).toEqual(['四十集新剧', '旧电影乙', '旧电影甲'])
      }
      finally {
        cleanup()
      }
    })

    it('keeps scoped audit/recent pages, pending-retry discovery, batch overrides and fallback ordering consistent', async () => {
      const { store, cleanup } = createStore()
      try {
        const srcA = createSourceId('local', 'scope-a')
        const srcB = createSourceId('local', 'scope-b')
        const recOld = makeRecord('tmdb:movie:11', '旧片')
        const recNew = makeRecord('tmdb:movie:12', '新片')
        const recNoTime = { ...makeRecord('tmdb:movie:13', '缺时间片'), scrapedAtMs: 7_777 }
        const recOther = makeRecord('tmdb:movie:14', '他源片')

        const bOld = makeBinding(srcA, 'a1', 'Old.2020.mkv', {
          status: 'matched',
          mediaKey: recOld.mediaKey,
          scrapedAtMs: 1_000,
          updatedAtMs: 1_000,
        })
        const bNew = makeBinding(srcA, 'a2', 'New.2021.mkv', {
          status: 'matched',
          mediaKey: recNew.mediaKey,
          scrapedAtMs: 3_000,
          updatedAtMs: 3_000,
        })
        const bNoTime = makeBinding(srcA, 'a3', 'NoTime.2022.mkv', {
          status: 'matched',
          mediaKey: recNoTime.mediaKey,
          updatedAtMs: 9_000,
        })
        const bFailedRetryable = makeBinding(srcA, 'a4', 'Retry.2023.mkv', {
          status: 'failed',
          retryCount: 1,
          retryNotBeforeMs: 5_000,
          scrapedAtMs: 2_000,
          updatedAtMs: 2_000,
        })
        const bFailedPendingRetry = makeBinding(srcA, 'a5', 'Pending.2023.mkv', {
          status: 'failed',
          pendingRetry: true,
          scrapedAtMs: 2_500,
          updatedAtMs: 2_500,
        })
        const bPlainPending = makeBinding(srcA, 'a6', 'Queued.2024.mkv', {
          status: 'pending',
          scrapedAtMs: 4_000,
          updatedAtMs: 4_000,
        })
        const bFailedPlain = makeBinding(srcA, 'a7', 'Dead.2024.mkv', {
          status: 'failed',
          updatedAtMs: 4_000,
        })
        const bMissing = makeBinding(srcA, 'a8', 'Missing.2024.mkv', {
          presence: 'missing',
          status: 'failed',
          retryNotBeforeMs: 1_000,
        })
        const bOther = makeBinding(srcB, 'b1', 'Other.2024.mkv', {
          status: 'matched',
          mediaKey: recOther.mediaKey,
          scrapedAtMs: 8_000,
          updatedAtMs: 8_000,
        })

        await store.commitMatch(recOld, [bOld])
        await store.commitMatch(recNew, [bNew])
        await store.commitMatch(recNoTime, [bNoTime])
        await store.commitMatch(recOther, [bOther])
        await store.upsertBindings([bFailedRetryable, bFailedPendingRetry, bPlainPending, bFailedPlain, bMissing])
        await store.upsertOverride(bOld.fileUid, srcA, {
          mode: 'ignored',
          lockedAtMs: 1_500,
        })

        const pending = await store.listPendingBindings()
        expect(pending.map(binding => binding.fileUid).sort()).toEqual([
          bFailedPendingRetry.fileUid,
          bFailedRetryable.fileUid,
          bPlainPending.fileUid,
        ].sort())
        expect((await store.listFailedBindingUids?.() ?? []).sort()).toEqual([
          bFailedPendingRetry.fileUid,
          bFailedPlain.fileUid,
          bFailedRetryable.fileUid,
        ].sort())

        const overrides = await store.getOverrides?.([bOld.fileUid, bNew.fileUid])
        expect(overrides?.get(bOld.fileUid)).toMatchObject({ mode: 'ignored', lockedAtMs: 1_500 })
        expect(overrides?.has(bNew.fileUid)).toBe(false)

        const counts = await store.getCounts(srcA)
        expect(counts).toMatchObject({
          totalFiles: 8,
          presentFiles: 7,
          matched: 3,
          failed: 3,
          pending: 1,
          pendingRetry: 1,
          retrying: 1,
        })

        const matchedPage = await store.queryAudit({
          sourceId: srcA,
          presence: 'present',
          status: 'matched',
          offset: 0,
          limit: 2,
        })
        expect(matchedPage.total).toBe(3)
        expect(matchedPage.rows.map(row => row.fileUid)).toEqual([bNew.fileUid, bOld.fileUid])

        const matchedTail = await store.queryAudit({
          sourceId: srcA,
          presence: 'present',
          status: 'matched',
          offset: 2,
          limit: 2,
        })
        expect(matchedTail.rows.map(row => row.fileUid)).toEqual([bNoTime.fileUid])
        expect(matchedTail.rows[0]?.overrideMode).toBeUndefined()

        const oldOverride = await store.queryAudit({
          sourceId: srcA,
          presence: 'present',
          status: 'matched',
          offset: 1,
          limit: 1,
        })
        expect(oldOverride.rows[0]?.overrideMode).toBe('ignored')

        const failedPage = await store.queryAudit({
          sourceId: srcA,
          presence: 'present',
          status: 'failed',
          offset: 0,
          limit: 10,
        })
        expect(failedPage.total).toBe(3)
        expect(failedPage.rows.map(row => row.fileUid)).toEqual([
          bFailedPendingRetry.fileUid,
          bFailedRetryable.fileUid,
          bFailedPlain.fileUid,
        ])

        const allPresent = await store.queryAudit({
          sourceId: srcA,
          presence: 'present',
          offset: 0,
          limit: 10,
        })
        expect(allPresent.total).toBe(7)
        expect(allPresent.rows.map(row => row.fileUid)).toEqual([
          bPlainPending.fileUid,
          bNew.fileUid,
          bFailedPendingRetry.fileUid,
          bFailedRetryable.fileUid,
          bOld.fileUid,
          bFailedPlain.fileUid,
          bNoTime.fileUid,
        ])

        const recentScoped = await store.getRecentMatched(2, srcA)
        expect(recentScoped.map(item => item.title)).toEqual(['缺时间片', '新片'])
        expect(recentScoped[0]?.scrapedAtMs).toBe(7_777)
        const recentOther = await store.getRecentMatched(5, srcB)
        expect(recentOther.map(item => item.title)).toEqual(['他源片'])
      }
      finally {
        cleanup()
      }
    })

    it('paginates the same issue set that is counted and separates manual work from scheduled retries', async () => {
      const { store, cleanup } = createStore()
      try {
        const sourceId = createSourceId('local', 'issues')
        const query: AuditQuery = { sourceId, presence: 'present', queue: 'issues', offset: 0, limit: 50 }
        await store.upsertBindings([
          makeBinding(sourceId, '1', 'Missing.mkv', { status: 'unmatched' }),
          makeBinding(sourceId, '2', 'Ignored.mkv', { status: 'unmatched', failureReason: '已手动忽略' }),
          makeBinding(sourceId, '3', 'Ready.mkv', { status: 'matched' }),
          makeBinding(sourceId, '4', 'Failed.mkv', { status: 'failed' }),
          makeBinding(sourceId, '5', 'Queued.mkv', { status: 'failed', pendingRetry: true }),
          makeBinding(sourceId, '6', 'Later.mkv', { status: 'failed', retryNotBeforeMs: 5000 }),
          makeBinding(sourceId, '7', 'Gone.mkv', { status: 'failed', presence: 'missing' }),
        ])
        const issues = await store.queryAudit(query)
        expect(issues.total).toBe(4)
        expect(issues.counts).toMatchObject({ ignored: 1, queuedFailed: 1, retrying: 1 })
        expect((await store.queryAudit({ ...query, queue: 'manual' })).rows.map(row => row.fileName).sort()).toEqual(['Failed.mkv', 'Missing.mkv'])
        expect((await store.queryAudit({ ...query, queue: 'automatic' })).rows.map(row => row.fileName).sort()).toEqual(['Later.mkv', 'Queued.mkv'])
        expect((await store.queryAudit({ ...query, offset: 3, limit: 2 })).rows).toHaveLength(1)
        expect((await store.queryAudit({ ...query, keyword: 'Ignored' })).total).toBe(0)
      }
      finally {
        cleanup()
      }
    })

    it('tracks retrying separately from pendingRetry across failure, cooldown, success, exhaustion and missing', async () => {
      const { store, cleanup } = createStore()
      try {
        const src = createSourceId('local', 'retrying')
        const other = createSourceId('local', 'other')
        const failedRetry = makeBinding(src, 'r1', 'Retry.2024.mkv', {
          status: 'failed',
          retryCount: 1,
          retryNotBeforeMs: 9_000,
        })
        const cooldown = makeBinding(src, 'r2', 'Cooldown.2024.mkv', {
          status: 'failed',
          retryCount: 0,
          retryNotBeforeMs: 9_000,
          failureReason: '全源冷却中',
        })
        const pendingRetry = makeBinding(src, 'r3', 'PendingRetry.2024.mkv', {
          status: 'failed',
          pendingRetry: true,
          retryNotBeforeMs: 9_000,
        })
        const exhausted = makeBinding(src, 'r4', 'Exhausted.2024.mkv', {
          status: 'failed',
          retryCount: 6,
        })
        const missing = makeBinding(src, 'r5', 'Missing.2024.mkv', {
          presence: 'missing',
          status: 'failed',
          retryCount: 1,
          retryNotBeforeMs: 9_000,
        })
        const otherSource = makeBinding(other, 'o1', 'Other.2024.mkv', {
          status: 'failed',
          retryCount: 1,
          retryNotBeforeMs: 9_000,
        })

        await store.upsertBindings([failedRetry, cooldown, pendingRetry, exhausted, missing, otherSource])
        expect(await store.getCounts()).toMatchObject({ failed: 5, pendingRetry: 1, retrying: 3 })
        expect(await store.getCounts(src)).toMatchObject({ failed: 4, pendingRetry: 1, retrying: 2 })
        expect(await store.getCounts(other)).toMatchObject({ failed: 1, pendingRetry: 0, retrying: 1 })

        await store.upsertBindings([{
          ...cooldown,
          status: 'matched',
          matchedSource: 'JustWatch',
          retryNotBeforeMs: undefined,
          failureReason: undefined,
        }])
        expect(await store.getCounts(src)).toMatchObject({ matched: 1, failed: 3, pendingRetry: 1, retrying: 1 })

        await store.upsertBindings([{ ...failedRetry, retryCount: 2, retryNotBeforeMs: undefined }])
        expect(await store.getCounts(src)).toMatchObject({ failed: 3, pendingRetry: 1, retrying: 0 })

        await store.deleteBindings([pendingRetry.fileUid, missing.fileUid, exhausted.fileUid])
        expect(await store.getCounts(src)).toMatchObject({ totalFiles: 2, failed: 1, pendingRetry: 0, retrying: 0 })

        await store.resetDerivedState({ keepManualOverrides: true })
        expect(await store.getCounts()).toMatchObject({ totalFiles: 0, pendingRetry: 0, retrying: 0 })
      }
      finally {
        cleanup()
      }
    })

    it('matches audit keywords by source id and display name and exposes queued retry flags', async () => {
      const { store, cleanup } = createStore()
      try {
        const src = createSourceId('local', 'source-search')
        const matched = makeBinding(src, 's1', 'Dune.2024.mkv', {
          status: 'matched',
          mediaKey: createMediaKey('douban:movie:1'),
          matchedSource: 'Douban',
        })
        const failed = makeBinding(src, 's2', 'Failed.2024.mkv', {
          status: 'failed',
          matchedSource: 'JavBus',
          failureReason: '超时',
          pendingRetry: true,
          retryNotBeforeMs: 12_000,
        })
        await store.commitMatch(makeRecord('douban:movie:1', '沙丘'), [matched])
        await store.upsertBindings([failed])

        const byId = await store.queryAudit({ keyword: 'javbus', offset: 0, limit: 10 })
        expect(byId.rows.map(row => row.fileUid)).toEqual([failed.fileUid])
        expect(byId.rows[0]?.pendingRetry).toBe(true)
        expect(byId.rows[0]?.retryNotBeforeMs).toBe(12_000)

        const byDisplayName = await store.queryAudit({ keyword: '豆瓣', offset: 0, limit: 10 })
        expect(byDisplayName.rows.map(row => row.fileUid)).toEqual([matched.fileUid])
        expect(byDisplayName.rows[0]?.pendingRetry).toBeUndefined()

        const bySourceId = await store.queryAudit({ keyword: 'douban', offset: 0, limit: 10 })
        expect(bySourceId.rows.map(row => row.fileUid)).toEqual([matched.fileUid])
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
  it('按来源读取完整在库版本，转绑同时更新两组，旧页面不能覆盖新的变更', async () => {
    const env = createFakeIdbEnv()
    const options = { namespace: 'a', idbFactory: env.factory, keyRange: env.keyRange }
    const writer = createIdbMediaLibraryStore(options)
    const reader = createIdbMediaLibraryStore(options)
    const other = createIdbMediaLibraryStore({ ...options, namespace: 'b' })
    const sourceId = createSourceId('115', 'a')
    const a = makeRecord('movie:a', '甲')
    const b = makeRecord('movie:b', '乙')
    const first = makeBinding(sourceId, '1', 'a.mkv', { mediaKey: a.mediaKey })
    const second = makeBinding(sourceId, '2', 'b.mkv', { mediaKey: a.mediaKey, episode: 2 })
    const preview = { sourceId, storeIncarnation: 'index', headSeq: 1, total: 1, highRated: 1, keys: [a.mediaKey] }
    const ranks = [{ mediaKey: a.mediaKey, title: a.title, addedAtMs: 1 }]
    try {
      await writer.commitMatch(a, [
        second,
        first,
        makeBinding(sourceId, '3', 'c.mkv', { mediaKey: a.mediaKey, presence: 'missing' }),
        makeBinding(createSourceId('115', 'b'), '4', 'd.mkv', { mediaKey: a.mediaKey }),
      ])
      const initial = await reader.getHomeIndex()
      expect(await writer.saveHomeIndex(initial.revision, preview, ranks)).toBe(true)
      expect(await reader.getHomeRanks()).toEqual(ranks)
      expect((await other.getHomeIndex()).preview).toBeUndefined()
      expect(await other.getHomeRanks()).toBeUndefined()
      const [group] = await reader.getVersionGroups(sourceId, [a.mediaKey, b.mediaKey])
      expect(group?.versions.map(row => row.fileUid)).toEqual([first.fileUid, second.fileUid])
      expect(group?.record?.title).toBe('甲')
      const ready = await reader.getHomeIndex()
      await writer.commitMatch(b, [{ ...first, mediaKey: b.mediaKey }])
      expect(await reader.saveHomeIndex(ready.revision, preview, ranks)).toBe(false)
      const changed = await reader.getHomeIndex()
      expect(new Set(changed.dirty)).toEqual(new Set([a.mediaKey, b.mediaKey]))
      expect(await writer.saveHomeIndex(changed.revision, preview, ranks)).toBe(true)
      await writer.upsertRecord({ ...a, title: '新片名' })
      await writer.deleteBindings([first.fileUid])
      expect(new Set((await reader.getHomeIndex()).dirty)).toEqual(new Set([a.mediaKey, b.mediaKey]))
      await writer.resetDerivedState({ keepManualOverrides: false })
      expect((await reader.getHomeIndex()).preview).toBeUndefined()
      expect(await reader.getHomeRanks()).toBeUndefined()
    }
    finally {
      writer.close()
      reader.close()
      other.close()
    }
  })
  it('commits a refresh without changing bindings and prevents older matching results from replacing it', async () => {
    const env = createFakeIdbEnv()
    const store = createIdbMediaLibraryStore({ idbFactory: env.factory, keyRange: env.keyRange })
    const sourceId = createSourceId('115', 'refresh')
    const old = makeRecord('movie:refresh', '旧资料')
    const next = { ...old, title: '新资料', updatedAtMs: 20, refreshedAtMs: 20 }
    const binding = makeBinding(sourceId, '1', '片名.mkv', { mediaKey: old.mediaKey, status: 'matched' })
    const signal = new AbortController().signal
    try {
      await store.commitMatch(old, [binding])
      const before = await store.getHomeIndex()
      await store.upsertOverride(binding.fileUid, sourceId, { mode: 'pinned_media', mediaKey: old.mediaKey, lockedAtMs: 1 })
      expect(await store.commitRecordRefresh(old, binding, undefined, next, true, signal)).toBe(false)
      expect(await store.getRecord(old.mediaKey)).toEqual(old)
      const override = await store.getOverride(binding.fileUid)
      expect(await store.commitRecordRefresh(old, binding, override, next, true, signal)).toBe(true)
      expect(await store.getBinding(binding.fileUid)).toEqual(binding)
      expect(await store.getOverride(binding.fileUid)).toEqual(override)
      expect((await store.getHomeIndex()).revision).toBeGreaterThan(before.revision)
      expect((await store.getVersionGroups(sourceId, [old.mediaKey]))[0]?.record).toEqual(next)
      expect(await store.commitRecordRefresh(old, binding, override, old, true, signal)).toBe(false)
      expect(await store.commitMatch(old, [binding], 10)).toEqual(next)
      expect(await store.getRecord(old.mediaKey)).toEqual(next)
      const abort = AbortSignal.abort(new DOMException('切换影片', 'AbortError'))
      await expect(store.commitRecordRefresh(next, binding, override, old, true, abort)).rejects.toThrow('切换影片')
      expect(await store.getRecord(old.mediaKey)).toEqual(next)
    }
    finally {
      store.close()
    }
  })

  it('fills missing LibreDMM fields while preserving the linked film and its primary rating', async () => {
    const env = createFakeIdbEnv()
    const store = createIdbMediaLibraryStore({ idbFactory: env.factory, keyRange: env.keyRange })
    const provider = { id: 'LibreDMM', name: 'LibreDMM', detailUrl: 'https://www.libredmm.com/movies/DEMO-123' } as const
    const previous: MediaRecordRow = {
      ...makeRecord('jav:DEMO-123', '原名'),
      mediaType: 'jav',
      ids: { javCode: 'DEMO-123' },
      sources: ['JavDB'],
      ratings: [{ source: 'JavDB', score: 4.1, max: 5, votes: 91 }],
      primaryRating: 8.2,
      primaryRatingSource: 'JavDB',
    }
    const binding = makeBinding(createSourceId('local', 'idb'), '2', 'DEMO-123.mp4', {
      status: 'matched',
      mediaKey: previous.mediaKey,
      matchedSource: 'JavDB',
    })
    const work = { workId: '456', code: 'DEMO-123', productId: 'demo00123', detailUrl: provider.detailUrl, productService: 'digital/videoa', fetchedAtMs: 50 } as const
    const result = {
      provider,
      sources: ['LibreDMM'],
      movie: { title: '数字版标题', uniqueIds: [{ type: 'jav', value: 'DEMO-123' }], actors: [{ name: '新演员' }] },
      extra: { libreDmm: work },
    }
    const { signal } = new AbortController()
    try {
      await store.commitMatch(previous, [binding])
      const replaced = { ...binding, fileSnapshot: { ...binding.fileSnapshot, modifiedAtMs: 20 } }
      await store.upsertBindings([replaced])
      expect(await store.completeLibreDmmFields(previous, binding, result, signal)).toBe(false)
      expect(await store.getRecord(previous.mediaKey)).toEqual(previous)
      expect(await store.completeLibreDmmFields(previous, replaced, result, signal)).toBe(true)
      const saved = await store.getRecord(previous.mediaKey)
      expect(saved).toMatchObject({
        title: previous.title,
        actorNames: ['新演员'],
        primaryRating: previous.primaryRating,
        ratings: previous.ratings,
        libreDmm: work,
        fieldSources: [{ id: 'LibreDMM', detailUrl: provider.detailUrl, fields: ['actors'] }],
      })
      expect(await store.completeLibreDmmFields(previous, replaced, result, signal)).toBe(false)
      expect(await store.commitMatch({ ...previous, libreDmm: { ...work, productId: 'other01', fetchedAtMs: 51 } }, [binding], 49)).toEqual(saved)
      expect(await store.getRecord(previous.mediaKey)).toEqual(saved)
    }
    finally {
      store.close()
    }
  })

  it('patches only a live, unchanged JavDB match, once, preserving unrelated concurrent changes', async () => {
    const env = createFakeIdbEnv()
    const store = createIdbMediaLibraryStore({ namespace: 'ratings', idbFactory: env.factory, keyRange: env.keyRange })
    const provider = { id: 'JavDB', name: 'JavDB', detailUrl: 'https://javdb.com/v/demo' } as const
    const record: MediaRecordRow = {
      ...makeRecord('jav:DEMO-123', '原名'),
      mediaType: 'jav',
      ids: { javCode: 'DEMO-123' },
      sources: ['JavDB'],
      detailUrl: provider.detailUrl,
      ratings: [],
      primaryRating: undefined,
    }
    const item = makeBinding(createSourceId('local', 'idb'), '1', 'DEMO-123.mp4', { status: 'matched', mediaKey: record.mediaKey, matchedSource: 'JavDB' })
    const signal = new AbortController().signal
    const movie = { title: '其他标题', uniqueIds: [{ type: 'jav', value: 'DEMO-123' }] }
    const missing = { provider, sources: ['JavDB'], movie }
    const result = { ...missing, movie: { ...movie, ratings: [{ name: 'JavDB', value: 4.15, max: 5, votes: 103 }] } }
    const commit = () => store.completeJavDbRating(record, result, signal)
    try {
      await store.commitMatch(record, [item])
      expect(await store.completeJavDbRating(record, { ...result, provider: { ...provider, detailUrl: 'https://javdb.com/v/other' } }, signal)).toBe(false)
      expect(await store.completeJavDbRating(record, { ...result, movie: { ...movie, uniqueIds: [] } }, signal)).toBe(false)
      await store.upsertRecord({ ...record, updatedAtMs: record.updatedAtMs + 1 })
      expect(await commit()).toBe(false)
      await store.upsertRecord({ ...record, plot: '并发更新' })
      expect(await commit()).toBe(true)
      expect(await commit()).toBe(false)
      expect(await store.getRecord(record.mediaKey)).toMatchObject({
        title: '原名',
        plot: '并发更新',
        primaryRating: 8.3,
        primaryRatingSource: 'JavDB',
        ratings: [{ source: 'JavDB', score: 4.15, max: 5, votes: 103 }],
        fieldSources: [{ id: 'JavDB', detailUrl: provider.detailUrl, fields: ['primaryRating'] }],
      })
      await store.upsertRecord(record)
      expect(await store.completeJavDbRating(record, missing, signal)).toBe(true)
      expect(await store.getRecord(record.mediaKey)).toMatchObject({ ratings: [], javDbRatingChecked: true })
      expect(await commit()).toBe(false)
      await store.commitMatch(record, [{ ...item, matchedSource: 'JavBus' }])
      expect(await commit()).toBe(false)
      await store.deleteBindings([item.fileUid])
      expect(await commit()).toBe(false)
    }
    finally {
      store.close()
    }
  })

  it('writes decoded artwork once and preserves a newer record or a removed binding', async () => {
    const env = createFakeIdbEnv()
    const store = createIdbMediaLibraryStore({ namespace: 'artwork', idbFactory: env.factory, keyRange: env.keyRange })
    const record: MediaRecordRow = {
      ...makeRecord('jav:DEMO-123', '示例'),
      mediaType: 'jav',
      ids: { javCode: 'DEMO-123' },
    }
    const item = makeBinding(createSourceId('local', 'idb'), '1', 'DEMO-123.mp4', { status: 'matched', mediaKey: record.mediaKey })
    const artwork = { url: 'https://c0.jdbstatic.com/example.jpg', source: 'JavDB' }
    const signal = new AbortController().signal
    try {
      await store.commitMatch(record, [item])
      const origin = { id: 'JavDB', detailUrl: 'https://javdb.com/v/demo' } as const
      expect(await store.replaceJavArtwork(record, 'poster', artwork, signal, origin)).toBe(true)
      const decoded = (await store.getRecord(record.mediaKey))!
      expect(decoded).toEqual({ ...record, poster: artwork, fieldSources: [{ ...origin, fields: ['poster'] }] })
      expect(await store.replaceJavArtwork(decoded, 'poster', artwork, signal)).toBe(false)
      expect(await store.replaceJavArtwork(record, 'poster', { ...artwork, url: 'https://c0.jdbstatic.com/stale.jpg' }, signal)).toBe(false)
      expect(await store.getRecord(record.mediaKey)).toEqual(decoded)
      await store.upsertBindings([{ ...item, presence: 'missing' }])
      expect(await store.replaceJavArtwork(decoded, 'backdrop', artwork, signal)).toBe(false)
    }
    finally {
      store.close()
    }
  })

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

  it('migrates a multi-batch v3 library and reads only the requested page during scraping', async () => {
    const env = createFakeIdbEnv()
    const sourceId = createSourceId('local', 'large')
    const bindings = Array.from({ length: 2010 }, (_, i) => {
      const match: Partial<MediaBinding> = i < 1700 ? {} : { status: 'matched', scrapedAtMs: i, mediaKey: createMediaKey(`movie:${i}`) }
      return makeBinding(sourceId, String(i), `Movie-${i}.mkv`, match)
    })
    env.seedDatabase('large', 3, {
      bindings: { keyPath: 'fileUid', records: bindings as unknown as Array<Record<string, unknown>> },
      settings: { keyPath: 'key', records: [] },
    })
    const store = createIdbMediaLibraryStore({ dbName: 'large', idbFactory: env.factory, keyRange: env.keyRange })
    const query = { sourceId, presence: 'present', offset: 0, limit: 200 } as const
    const first = await store.queryAudit(query)
    expect(first.counts).toMatchObject({ presentFiles: 2010, pending: 1700, matched: 310 })
    expect(first.rows.map(row => row.fileUid)).toEqual(bindings.slice(-200).reverse().map(row => row.fileUid))
    expect(env.stats).toMatchObject({ countCalls: 0, bulkReads: 0, cursorRows: 201, readonlyTx: 1 })

    const changed = { ...bindings[0]!, status: 'matched' as const, scrapedAtMs: 3000, mediaKey: createMediaKey('movie:0') }
    await store.commitMatch(makeRecord(changed.mediaKey, 'New'), [changed])
    const filtered = await store.queryAudit({ ...query, status: 'matched' })
    expect(filtered.total).toBe(311)
    expect(filtered.rows[0]).toMatchObject({ fileUid: changed.fileUid, matchedTitle: 'New' })
    expect(await store.getCounts()).toMatchObject({ matched: 311, pending: 1699 })
    await store.getRecentMatched(3, sourceId)
    expect(env.stats).toMatchObject({ countCalls: 0, bulkReads: 0 })
    store.close()
  })

  it('keeps source and global counts exact across duplicate keys, retries, GC and reset', async () => {
    const env = createFakeIdbEnv()
    const options = { dbName: 'counts', idbFactory: env.factory, keyRange: env.keyRange }
    const writer = createIdbMediaLibraryStore(options)
    const reader = createIdbMediaLibraryStore(options)
    const source = createSourceId('local', 'a')
    const other = createSourceId('local', 'b')
    const a = makeBinding(source, '1', 'a.mkv', { status: 'failed', pendingRetry: true })
    const b = makeBinding(other, '1', 'b.mkv', { status: 'unmatched' })
    await writer.upsertBindings([a, b, a])
    expect(await reader.getCounts()).toMatchObject({ totalFiles: 2, failed: 1, unmatched: 1, pendingRetry: 1, retrying: 0 })
    await writer.upsertBindings([{ ...a, status: 'matched' }, { ...a, presence: 'missing', missingAtMs: 1 }])
    expect(await reader.getCounts(source)).toMatchObject({ totalFiles: 1, missingFiles: 1, processed: 0, pendingRetry: 0, retrying: 0 })
    await writer.gcMissingAndOrphans(10, 1, 1)
    expect(await reader.getCounts(source)).toMatchObject({ totalFiles: 0, missingFiles: 0 })
    expect(await reader.getCounts()).toEqual(await reader.getCounts(other))
    await writer.deleteBindings([b.fileUid, b.fileUid])
    expect(await reader.getCounts()).toMatchObject({ totalFiles: 0, processed: 0 })
    await writer.upsertBindings([a, b])
    await writer.resetDerivedState({ keepManualOverrides: true })
    expect(await reader.getCounts()).toMatchObject({ totalFiles: 0, pendingRetry: 0, retrying: 0 })
    writer.close()
    reader.close()
  })

  it('keeps filename order across tied timestamps, zero and undated page boundaries', async () => {
    const env = createFakeIdbEnv()
    const store = createIdbMediaLibraryStore({ idbFactory: env.factory, keyRange: env.keyRange })
    const sourceId = createSourceId('local', 'ties')
    await store.upsertBindings([
      makeBinding(sourceId, '1', 'C.mkv', { status: 'failed', scrapedAtMs: 0 }),
      makeBinding(sourceId, '2', 'B.mkv', { status: 'failed', scrapedAtMs: 2 }),
      makeBinding(sourceId, '3', 'A.mkv', { status: 'failed', scrapedAtMs: 2 }),
      makeBinding(sourceId, '4', 'D.mkv', { status: 'failed' }),
    ])
    const query = { sourceId, status: 'failed', presence: 'present', limit: 2 } as const
    for (const [offset, names] of [['A.mkv', 'B.mkv'], ['B.mkv', 'C.mkv'], ['C.mkv', 'D.mkv'], ['D.mkv'], []].entries()) {
      const result = await store.queryAudit({ ...query, offset })
      expect(result.total).toBe(4)
      expect(result.rows.map(row => row.fileName)).toEqual(names)
    }
    const sameName = makeBinding(sourceId, '5', 'B.mkv', { status: 'failed', scrapedAtMs: 2 })
    await store.upsertBindings([sameName])
    const previous = await store.queryAudit({ ...query, offset: 0 })
    const next = await store.queryAudit({ ...query, offset: 2 })
    expect(previous.rows[1]?.fileUid).toBe(createFileUid(sourceId, '2'))
    expect(next.rows[0]?.fileUid).toBe(sameName.fileUid)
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

    for (const finish of env.stats.pendingOpens)
      finish()

    await expect(pendingRead).rejects.toThrow(/closed before IndexedDB finished opening/)
    expect(env.stats.closeCount).toBe(1)
  })

  it('upgrades existing v2 IndexedDB rows: migrates pendingRetry index field and serves indexed queries', async () => {
    const env = createFakeIdbEnv()
    const src = createSourceId('local', 'upgrade')
    const rec = makeRecord('tmdb:movie:77', '升级影片')
    const bRetry = makeBinding(src, 'u1', 'Upgrade.Retry.2024.mkv', {
      status: 'failed',
      pendingRetry: true,
      updatedAtMs: 3_000,
    })
    const bFailedRetry = makeBinding(src, 'u2', 'Upgrade.Failed.2024.mkv', {
      status: 'failed',
      retryCount: 1,
      retryNotBeforeMs: 5_000,
      scrapedAtMs: 2_000,
      updatedAtMs: 2_000,
    })
    const bMatched = makeBinding(src, 'u3', 'Upgrade.Matched.2024.mkv', {
      status: 'matched',
      mediaKey: rec.mediaKey,
      scrapedAtMs: 4_000,
      updatedAtMs: 4_000,
    })
    env.seedDatabase('upgrade_test', 2, {
      bindings: {
        keyPath: 'fileUid',
        indexes: {
          sourceId: 'sourceId',
          mediaKey: 'mediaKey',
          status: 'status',
          presence: 'presence',
        },
        records: [bRetry, bFailedRetry, bMatched] as unknown as Array<Record<string, unknown>>,
      },
      records: {
        keyPath: 'mediaKey',
        records: [rec] as unknown as Array<Record<string, unknown>>,
      },
      manual_overrides: {
        keyPath: 'fileUid',
        records: [],
      },
      cursors: { keyPath: 'sourceId', records: [] },
      settings: { keyPath: 'key', records: [] },
    })

    const store = createIdbMediaLibraryStore({
      dbName: 'upgrade_test',
      idbFactory: env.factory,
      keyRange: env.keyRange,
    })
    try {
      const counts = await store.getCounts(src)
      expect(counts).toMatchObject({
        totalFiles: 3,
        presentFiles: 3,
        matched: 1,
        failed: 2,
        pending: 0,
        pendingRetry: 1,
        retrying: 1,
      })
      expect((await store.listPendingBindings()).map(binding => binding.fileUid).sort()).toEqual([
        bFailedRetry.fileUid,
        bRetry.fileUid,
      ].sort())
      expect(await store.getBinding(bRetry.fileUid)).toEqual(bRetry)
      expect((await store.getRecentMatched(3, src)).map(item => item.title)).toEqual(['升级影片'])
      const audit = await store.queryAudit({
        sourceId: src,
        presence: 'present',
        status: 'matched',
        offset: 0,
        limit: 10,
      })
      expect(audit.total).toBe(1)
      expect(audit.rows[0]?.fileUid).toBe(bMatched.fileUid)
      expect(await store.getBinding(bMatched.fileUid)).toEqual(bMatched)
    }
    finally {
      store.close()
    }
  })

  it('upgrades existing v4 summary missing retrying and keeps the field exact within write transactions', async () => {
    const env = createFakeIdbEnv()
    const src = createSourceId('local', 'summary-upgrade')
    const retryingBinding = makeBinding(src, 's1', 'Retrying.2024.mkv', {
      status: 'failed',
      retryCount: 1,
      retryNotBeforeMs: 9_000,
    })
    const exhaustedBinding = makeBinding(src, 's2', 'Exhausted.2024.mkv', {
      status: 'failed',
      retryCount: 6,
    })
    const oldCounts = {
      totalFiles: 2,
      presentFiles: 2,
      missingFiles: 0,
      matched: 0,
      unmatched: 0,
      failed: 2,
      pending: 0,
      processed: 2,
      pendingRetry: 0,
    }
    const oldSummary = {
      key: 'bindingSummary',
      counts: oldCounts,
      bySource: new Map([[src, { counts: oldCounts, unindexedRecent: 0 }]]),
    }
    env.seedDatabase('summary_upgrade', 4, {
      bindings: {
        keyPath: 'fileUid',
        records: [retryingBinding, exhaustedBinding] as unknown as Array<Record<string, unknown>>,
      },
      manual_overrides: { keyPath: 'fileUid', records: [] },
      records: { keyPath: 'mediaKey', records: [] },
      cursors: { keyPath: 'sourceId', records: [] },
      settings: { keyPath: 'key', records: [oldSummary as unknown as Record<string, unknown>] },
    })
    const store = createIdbMediaLibraryStore({
      dbName: 'summary_upgrade',
      idbFactory: env.factory,
      keyRange: env.keyRange,
    })
    try {
      expect(await store.getCounts()).toMatchObject({ totalFiles: 2, failed: 2, pendingRetry: 0, retrying: 1 })
      expect(await store.getCounts(src)).toMatchObject({ failed: 2, retrying: 1 })
      await store.upsertBindings([{ ...retryingBinding, retryNotBeforeMs: undefined }])
      expect(await store.getCounts()).toMatchObject({ failed: 2, retrying: 0 })
      await store.upsertBindings([{ ...retryingBinding, status: 'matched', matchedSource: 'Local', retryNotBeforeMs: undefined }])
      expect(await store.getCounts()).toMatchObject({ matched: 1, failed: 1, retrying: 0 })
    }
    finally {
      store.close()
    }
  })
})
