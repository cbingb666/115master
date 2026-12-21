import type { Subtitle } from '@115master/player-features'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LEGACY_PURGED_STORAGE_KEY, SUBTITLE_PREFERENCE_STORE } from '../const'
import { purgeLegacyCache, resetLegacyCachePurgeTask } from '../purgeLegacyCache'
import { SubtitlePreferenceManager } from '../subtitlePreference'

interface FakeDb {
  version: number
  stores: Map<string, Map<string, unknown>>
}

function createFakeMigrationIDB(initialDbs: Record<string, Record<string, Record<string, unknown>>>) {
  const dbs = new Map<string, FakeDb>()
  const blockedDelete = new Set<string>()
  const deletedNames: string[] = []

  for (const [dbName, storesObj] of Object.entries(initialDbs)) {
    const stores = new Map<string, Map<string, unknown>>()
    for (const [storeName, records] of Object.entries(storesObj))
      stores.set(storeName, new Map(Object.entries(records)))
    dbs.set(dbName, { version: 1, stores })
  }

  function makeReq<T>() {
    return {
      result: undefined as T,
      error: null as Error | null,
      transaction: null as unknown,
      onsuccess: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
      onupgradeneeded: null as ((ev: Event) => void) | null,
      onblocked: null as ((ev: Event) => void) | null,
    }
  }

  function createHandle(db: FakeDb): IDBDatabase {
    return {
      get objectStoreNames() {
        const names = [...db.stores.keys()]
        return {
          length: names.length,
          contains: (name: string) => db.stores.has(name),
        } as unknown as DOMStringList
      },
      onversionchange: null,
      createObjectStore(name: string) {
        if (!db.stores.has(name))
          db.stores.set(name, new Map())
        return {} as IDBObjectStore
      },
      transaction(storeName: string) {
        const map = db.stores.get(storeName)
        if (!map)
          throw new Error(`Missing store ${storeName}`)
        let pending = 0
        let scheduled = false
        const tx = {
          error: null,
          oncomplete: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onabort: null as (() => void) | null,
          objectStore() {
            const done = () => {
              if (pending === 0 && !scheduled) {
                scheduled = true
                queueMicrotask(() => tx.oncomplete?.())
              }
            }
            return {
              get(key: string) {
                const req = makeReq<unknown>()
                pending++
                queueMicrotask(() => {
                  pending--
                  req.result = map.get(key)
                  req.onsuccess?.(new Event('success'))
                  done()
                })
                return req
              },
              put(value: unknown, key: string) {
                const req = makeReq<unknown>()
                pending++
                queueMicrotask(() => {
                  pending--
                  map.set(key, value)
                  req.onsuccess?.(new Event('success'))
                  done()
                })
                return req
              },
              delete(key: string) {
                const req = makeReq<void>()
                pending++
                queueMicrotask(() => {
                  pending--
                  map.delete(key)
                  req.onsuccess?.(new Event('success'))
                  done()
                })
                return req
              },
              openCursor() {
                const req = makeReq<IDBCursorWithValue | null>()
                const entries = [...map.entries()]
                let index = 0
                pending++
                const next = () => {
                  queueMicrotask(() => {
                    if (index >= entries.length) {
                      req.result = null
                      req.onsuccess?.(new Event('success'))
                      pending--
                      done()
                      return
                    }
                    const [key, value] = entries[index++]!
                    req.result = {
                      key,
                      value,
                      continue: () => next(),
                    } as unknown as IDBCursorWithValue
                    req.onsuccess?.(new Event('success'))
                  })
                }
                next()
                return req
              },
            }
          },
        }
        return tx as unknown as IDBTransaction
      },
      close() {},
    } as unknown as IDBDatabase
  }

  const factory = {
    open(name: string, version?: number) {
      const req = makeReq<IDBDatabase>()
      queueMicrotask(() => {
        const existed = dbs.has(name)
        let db = dbs.get(name)
        if (!db) {
          db = { version: version ?? 1, stores: new Map() }
          dbs.set(name, db)
        }
        const handle = createHandle(db)
        req.result = handle
        if (!existed) {
          let aborted = false
          req.transaction = {
            abort() {
              aborted = true
              dbs.delete(name)
            },
          }
          req.onupgradeneeded?.({ oldVersion: 0 } as unknown as Event)
          if (aborted) {
            req.error = new DOMException('Aborted', 'AbortError')
            req.onerror?.(new Event('error'))
            return
          }
        }
        req.onsuccess?.(new Event('success'))
      })
      return req as unknown as IDBOpenDBRequest
    },
    deleteDatabase(name: string) {
      const req = makeReq<undefined>()
      queueMicrotask(() => {
        if (blockedDelete.has(name)) {
          req.onblocked?.(new Event('blocked'))
          return
        }
        dbs.delete(name)
        deletedNames.push(name)
        req.onsuccess?.(new Event('success'))
      })
      return req as unknown as IDBOpenDBRequest
    },
    async databases() {
      return [...dbs.entries()].map(([name, db]) => ({ name, version: db.version }))
    },
  } as unknown as IDBFactory

  return { factory, dbs, blockedDelete, deletedNames }
}

function createMemoryStorage() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value) },
  }
}

beforeEach(() => {
  resetLegacyCachePurgeTask()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('purgeLegacyCache & subtitlePreference migration', () => {
  it('migrates legacy subtitle_preference into independent store, deletes old DBs, and stays idempotent', async () => {
    const savedSub: Subtitle = {
      id: 'sub-zh-1',
      label: '简中字幕',
      srclang: 'zh-CN',
      source: 'Subtitle Cat',
      format: 'srt',
      kind: 'subtitles',
      raw: new Blob(['sub']),
      delay: -0.5,
    }

    const fake = createFakeMigrationIDB({
      '115master_cache': {
        jav_cache: { 'JavBus:ABC-123': { value: { title: 'legacy' } } },
        image_cache: { img1: { value: 'blob' } },
        video_cover_cache_v1: { cov1: { value: 'cover' } },
        meta: { m1: { lastAccessed: 1 } },
        [SUBTITLE_PREFERENCE_STORE]: {
          subtitle_preferencePICK001: { value: savedSub, createdAt: 100, updatedAt: 100 },
        },
      },
      'app_cache': {
        legacy: { k: 'v' },
      },
    })

    const storage = createMemoryStorage()
    const prefManager = new SubtitlePreferenceManager({
      dbName: '115master_preferences',
      indexedDB: fake.factory,
    })

    const first = await purgeLegacyCache({
      indexedDB: fake.factory,
      storage,
      legacyDbNames: ['115master_cache', 'app_cache'],
      importSubtitlePreferences: entries => prefManager.importLegacyEntries(entries),
    })

    expect(first).toEqual({
      status: 'purged',
      migratedCount: 1,
      deletedDatabases: ['115master_cache', 'app_cache'],
    })
    expect(storage.getItem(LEGACY_PURGED_STORAGE_KEY)).toBe('1')
    expect(fake.dbs.has('115master_cache')).toBe(false)
    expect(fake.dbs.has('app_cache')).toBe(false)

    // 迁出的字幕偏好保存在独立库中且可正常读取
    expect(await prefManager.getPreference('PICK001.mp4')).toEqual(savedSub)

    /** 二次运行直接 O(1) 跳过，不重复操作 IndexedDB */
    const openSpy = vi.spyOn(fake.factory, 'open')
    const second = await purgeLegacyCache({
      indexedDB: fake.factory,
      storage,
      legacyDbNames: ['115master_cache', 'app_cache'],
      importSubtitlePreferences: entries => prefManager.importLegacyEntries(entries),
    })
    expect(second).toEqual({ status: 'already-purged', migratedCount: 0, deletedDatabases: [] })
    expect(openSpy).not.toHaveBeenCalled()
  })

  it('defers marking purged when legacy DB deletion is blocked, and retries cleanly next startup', async () => {
    const savedSub: Subtitle = {
      id: 'sub-retry',
      label: '字幕',
      srclang: 'zh-CN',
      source: 'Thunder',
      format: 'srt',
      kind: 'subtitles',
      raw: new Blob(['sub']),
    }
    const fake = createFakeMigrationIDB({
      '115master_cache': {
        [SUBTITLE_PREFERENCE_STORE]: {
          subtitle_preferencePICK002: { value: savedSub },
        },
      },
    })
    fake.blockedDelete.add('115master_cache')
    const storage = createMemoryStorage()
    const prefManager = new SubtitlePreferenceManager({
      dbName: '115master_preferences',
      indexedDB: fake.factory,
    })

    const blocked = await purgeLegacyCache({
      indexedDB: fake.factory,
      storage,
      legacyDbNames: ['115master_cache'],
      importSubtitlePreferences: entries => prefManager.importLegacyEntries(entries),
    })
    expect(blocked.status).toBe('deferred')
    expect(storage.getItem(LEGACY_PURGED_STORAGE_KEY)).toBeNull()
    expect(await prefManager.getPreference('PICK002')).toEqual(savedSub)

    // 解除占用后重试：不覆盖现有偏好、成功删库并写入完成标记
    fake.blockedDelete.clear()
    const retried = await purgeLegacyCache({
      indexedDB: fake.factory,
      storage,
      legacyDbNames: ['115master_cache'],
      importSubtitlePreferences: entries => prefManager.importLegacyEntries(entries),
    })
    expect(retried.status).toBe('purged')
    expect(retried.migratedCount).toBe(0)
    expect(storage.getItem(LEGACY_PURGED_STORAGE_KEY)).toBe('1')
    expect(fake.dbs.has('115master_cache')).toBe(false)
    expect(await prefManager.getPreference('PICK002')).toEqual(savedSub)
  })
})
