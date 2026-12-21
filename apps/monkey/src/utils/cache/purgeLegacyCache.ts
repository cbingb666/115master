import type { SubtitlePreference } from './subtitlePreference'
import { appLogger } from '@/utils/logger'
import { LEGACY_CACHE_DB_NAMES, LEGACY_PURGED_STORAGE_KEY, SUBTITLE_PREFERENCE_STORE } from './const'
import { subtitlePreference } from './subtitlePreference'

const logger = appLogger.sub('LegacyCachePurge')

export interface PurgeLegacyCacheOptions {
  indexedDB?: IDBFactory
  storage?: Pick<Storage, 'getItem' | 'setItem'>
  legacyDbNames?: readonly string[]
  storageKey?: string
  importSubtitlePreferences?: (entries: ReadonlyArray<readonly [string, SubtitlePreference]>) => Promise<number>
}

export interface PurgeLegacyCacheResult {
  status: 'already-purged' | 'purged' | 'deferred' | 'skipped'
  migratedCount: number
  deletedDatabases: string[]
}

function isSubtitlePreference(value: unknown): value is SubtitlePreference {
  return Boolean(value && typeof value === 'object' && 'id' in value && typeof (value as { id?: unknown }).id === 'string')
}

function unwrapLegacySubtitleValue(raw: unknown): SubtitlePreference | undefined {
  if (raw && typeof raw === 'object' && 'value' in raw) {
    const inner = (raw as { value?: unknown }).value
    if (isSubtitlePreference(inner))
      return inner
  }
  if (isSubtitlePreference(raw))
    return raw
  return undefined
}

async function listExistingDatabases(idb: IDBFactory): Promise<Set<string> | null> {
  if (typeof idb.databases !== 'function')
    return null
  try {
    const list = await idb.databases()
    return new Set(list.map(item => item.name).filter((name): name is string => typeof name === 'string'))
  }
  catch {
    return null
  }
}

/**
 * 以只读方式打开可能存在的旧库并读取其中的 `subtitle_preference` 全部条目。
 * 若旧库不存在，则在 `onupgradeneeded`（oldVersion === 0）中止事务避免创建空库。
 */
function readLegacySubtitlePreferences(
  idb: IDBFactory,
  dbName: string,
): Promise<{ entries: Array<[string, SubtitlePreference]>, blocked?: boolean }> {
  return new Promise((resolve, reject) => {
    let abortedNewDb = false
    const request = idb.open(dbName)
    request.onupgradeneeded = (event) => {
      const oldVersion = (event as IDBVersionChangeEvent).oldVersion ?? 0
      if (oldVersion === 0) {
        abortedNewDb = true
        request.transaction?.abort()
      }
    }
    request.onblocked = () => {
      resolve({ entries: [], blocked: true })
    }
    request.onerror = () => {
      if (abortedNewDb) {
        resolve({ entries: [] })
        return
      }
      reject(request.error ?? new Error(`Failed to inspect legacy DB "${dbName}"`))
    }
    request.onsuccess = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(SUBTITLE_PREFERENCE_STORE)) {
        db.close()
        resolve({ entries: [] })
        return
      }

      const entries: Array<[string, SubtitlePreference]> = []
      const tx = db.transaction(SUBTITLE_PREFERENCE_STORE, 'readonly')
      const store = tx.objectStore(SUBTITLE_PREFERENCE_STORE)
      const cursorReq = store.openCursor()
      cursorReq.onerror = () => {
        db.close()
        reject(cursorReq.error ?? new Error(`Failed to read legacy store "${SUBTITLE_PREFERENCE_STORE}"`))
      }
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result
        if (!cursor) {
          db.close()
          resolve({ entries })
          return
        }
        const key = typeof cursor.key === 'string' ? cursor.key : String(cursor.key)
        const unwrapped = unwrapLegacySubtitleValue(cursor.value)
        if (unwrapped)
          entries.push([key, unwrapped])
        cursor.continue()
      }
    }
  })
}

function deleteDatabaseSafe(idb: IDBFactory, dbName: string): Promise<'deleted' | 'blocked' | 'error'> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (status: 'deleted' | 'blocked' | 'error') => {
      if (settled)
        return
      settled = true
      resolve(status)
    }

    try {
      const request = idb.deleteDatabase(dbName)
      request.onsuccess = () => finish('deleted')
      request.onerror = () => finish('error')
      request.onblocked = () => finish('blocked')
    }
    catch {
      finish('error')
    }
  })
}

/**
 * 一次性、幂等的升级旧缓存清理任务：
 * 1. 已清理标记存在时直接 O(1) 返回；
 * 2. 先从旧库 `115master_cache`（含 `-dev`）迁出用户 `subtitle_preference` 到独立偏好库；
 * 3. 迁移确认完成后，删除全部旧缓存 IndexedDB 数据库；
 * 4. 仅在迁移和删除均无阻塞/异常时写入完成标记，否则安全降级待下次启动重试。
 */
export async function purgeLegacyCache(options: PurgeLegacyCacheOptions = {}): Promise<PurgeLegacyCacheResult> {
  const storage = options.storage ?? globalThis.localStorage
  const storageKey = options.storageKey ?? LEGACY_PURGED_STORAGE_KEY
  try {
    if (storage?.getItem(storageKey) === '1')
      return { status: 'already-purged', migratedCount: 0, deletedDatabases: [] }
  }
  catch {
    return { status: 'skipped', migratedCount: 0, deletedDatabases: [] }
  }

  const idb = options.indexedDB ?? globalThis.indexedDB
  if (!idb)
    return { status: 'skipped', migratedCount: 0, deletedDatabases: [] }

  const legacyDbNames = options.legacyDbNames ?? LEGACY_CACHE_DB_NAMES
  const importPrefs = options.importSubtitlePreferences ?? (entries => subtitlePreference.importLegacyEntries(entries))

  try {
    const existingNames = await listExistingDatabases(idb)
    const candidates = existingNames
      ? legacyDbNames.filter(name => existingNames.has(name))
      : [...legacyDbNames]

    let migratedCount = 0
    for (const dbName of candidates) {
      if (!dbName.startsWith('115master_cache'))
        continue
      const { entries, blocked } = await readLegacySubtitlePreferences(idb, dbName)
      if (blocked) {
        logger.warn(`旧缓存库 "${dbName}" 被占用，稍后启动重试迁移与清理`)
        return { status: 'deferred', migratedCount, deletedDatabases: [] }
      }
      if (entries.length)
        migratedCount += await importPrefs(entries)
    }

    const deletedDatabases: string[] = []
    let allSucceeded = true
    for (const dbName of candidates) {
      const outcome = await deleteDatabaseSafe(idb, dbName)
      if (outcome === 'deleted') {
        deletedDatabases.push(dbName)
      }
      else {
        allSucceeded = false
        logger.warn(`删除旧缓存库 "${dbName}" 未完成（${outcome}），下次启动将重试`)
      }
    }

    if (!allSucceeded)
      return { status: 'deferred', migratedCount, deletedDatabases }

    try {
      storage?.setItem(storageKey, '1')
    }
    catch {}

    return { status: 'purged', migratedCount, deletedDatabases }
  }
  catch (error) {
    logger.warn('清理旧缓存库失败，将安全降级并在下次启动重试', error)
    return { status: 'deferred', migratedCount: 0, deletedDatabases: [] }
  }
}

let purgeTask: Promise<PurgeLegacyCacheResult> | undefined

/** 应用启动与首次读取字幕偏好共用的单次迁移清理入口 */
export function ensureLegacyCachePurged(): Promise<PurgeLegacyCacheResult> {
  purgeTask ??= purgeLegacyCache().then((result) => {
    if (result.status === 'deferred')
      purgeTask = undefined
    return result
  })
  return purgeTask
}

/** 仅供单测重置模块级任务缓存 */
export function resetLegacyCachePurgeTask() {
  purgeTask = undefined
}

// 绑定字幕偏好的首读迁移守卫，避免在旧库迁出完成前读空字幕偏好
subtitlePreference.setMigrationGuard?.(ensureLegacyCachePurged)
