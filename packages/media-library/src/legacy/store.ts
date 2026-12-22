import type {
  AuditQuery,
  AuditQueryResult,
  AuditRow,
  LibraryCounts,
  LibraryFileRow,
  LibraryIndexedDBPort,
  LibraryScope,
  LibrarySettingRow,
  MediaRecordRow,
  RecentMatchedItem,
  SyncStateRow,
} from './types.ts'
import {
  MEDIA_LIBRARY_DB_PREFIX,
  MEDIA_LIBRARY_DB_VERSION,
  STORE_FILES,
  STORE_MEDIA_RECORDS,
  STORE_SETTINGS,
  STORE_SYNC_STATE,
} from './types.ts'

export function getMediaLibraryDbName(uid: string): string {
  return `${MEDIA_LIBRARY_DB_PREFIX}${uid}`
}

export function createDefaultSettings(now: number): LibrarySettingRow {
  return {
    key: 'config',
    enabled: false,
    backgroundPaused: false,
    scopeMode: 'all',
    folders: [],
    updatedAt: now,
  }
}

export function computeCountsFromFiles(files: readonly LibraryFileRow[]): LibraryCounts {
  let matched = 0
  let unmatched = 0
  let failed = 0
  let pending = 0
  let pendingRetry = 0

  for (const file of files) {
    if (file.pendingRetry)
      pendingRetry++
    if (file.status === 'matched')
      matched++
    else if (file.status === 'unmatched')
      unmatched++
    else if (file.status === 'failed')
      failed++
    else
      pending++
  }

  return {
    totalFiles: files.length,
    matched,
    unmatched,
    failed,
    pending,
    processed: matched + unmatched + failed,
    pendingRetry,
  }
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  })
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
  })
}

function getAllFromStore<T>(store: IDBObjectStore): Promise<T[]> {
  if (typeof store.getAll === 'function')
    return requestToPromise(store.getAll() as IDBRequest<T[]>)
  return new Promise<T[]>((resolve, reject) => {
    const items: T[] = []
    const req = store.openCursor()
    req.onsuccess = () => {
      const cursor = req.result
      if (!cursor) {
        resolve(items)
        return
      }
      items.push(cursor.value as T)
      cursor.continue()
    }
    req.onerror = () => reject(req.error ?? new Error('IndexedDB cursor failed'))
  })
}

export interface LibraryStore {
  readonly dbName: string
  open: () => Promise<void>
  close: () => void
  clearAll: () => Promise<void>

  /** 表 1: files */
  getFile: (fid: string) => Promise<LibraryFileRow | undefined>
  getAllFiles: () => Promise<LibraryFileRow[]>
  putFile: (row: LibraryFileRow) => Promise<void>
  /** 每页 1 次 IDB 事务批量写入 files，不阻塞、不碰 media_records */
  upsertFilesBatch: (rows: readonly LibraryFileRow[]) => Promise<{ inserted: LibraryFileRow[], updated: LibraryFileRow[], unchanged: number }>
  deleteFiles: (fids: readonly string[]) => Promise<number>
  deleteFilesByEpochLessThan: (epoch: number) => Promise<string[]>
  deleteFilesOutsideSet: (allowedFids: ReadonlySet<string>) => Promise<string[]>

  /** 表 2: media_records */
  getMediaRecord: (mediaKey: string) => Promise<MediaRecordRow | undefined>
  getAllMediaRecords: () => Promise<MediaRecordRow[]>
  findMediaRecordByDedupeKey: (dedupeQueryKey: string) => Promise<MediaRecordRow | undefined>
  putMediaRecord: (record: MediaRecordRow) => Promise<void>
  pruneOrphanMediaRecords: () => Promise<number>

  /** 表 3: sync_state */
  getSyncState: (scopeKey: string) => Promise<SyncStateRow | undefined>
  getAllSyncStates: () => Promise<SyncStateRow[]>
  putSyncState: (state: SyncStateRow) => Promise<void>
  clearSyncStates: () => Promise<void>

  /** 表 4: settings */
  getSettings: () => Promise<LibrarySettingRow | undefined>
  putSettings: (settings: LibrarySettingRow) => Promise<void>

  /** 聚合查询 */
  getCounts: () => Promise<LibraryCounts>
  queryAudit: (query: AuditQuery) => Promise<AuditQueryResult>
  getRecentMatched: (limit?: number) => Promise<RecentMatchedItem[]>
  getFileWithRecord: (fid: string) => Promise<{ file?: LibraryFileRow, record?: MediaRecordRow }>
}

function resolveDefaultStorage(): LibraryIndexedDBPort | undefined {
  const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB
  if (!idb)
    return undefined
  return {
    indexedDB: idb,
    IDBKeyRange: (globalThis as { IDBKeyRange?: typeof IDBKeyRange }).IDBKeyRange,
  }
}

function shouldResetScrapeStatus(existing: LibraryFileRow, incoming: LibraryFileRow): boolean {
  if (existing.fileName !== incoming.fileName)
    return true
  if (existing.sha1 && incoming.sha1 && existing.sha1 !== incoming.sha1)
    return true
  return false
}

export function mergeIncomingFileRow(existing: LibraryFileRow | undefined, incoming: LibraryFileRow): {
  row: LibraryFileRow
  changed: boolean
  isNew: boolean
} {
  if (!existing)
    return { row: incoming, changed: true, isNew: true }

  const reset = shouldResetScrapeStatus(existing, incoming)
  const merged: LibraryFileRow = reset
    ? {
        ...incoming,
        status: incoming.parsedIdentity.category === 'unknown' ? 'unmatched' : 'pending',
        failureReason: incoming.parsedIdentity.category === 'unknown' ? '未识别出影片名称或番号' : undefined,
      }
    : {
        ...existing,
        parentId: incoming.parentId,
        pickCode: incoming.pickCode,
        fileName: incoming.fileName,
        sizeBytes: incoming.sizeBytes,
        sha1: incoming.sha1 ?? existing.sha1,
        videoDurationSec: incoming.videoDurationSec ?? existing.videoDurationSec,
        vdi: incoming.vdi ?? existing.vdi,
        updatedAt: incoming.updatedAt,
        qualityTags: incoming.qualityTags.length ? incoming.qualityTags : existing.qualityTags,
        // 若已有增强解析（含父目录名）且新入参无片名，则保留更完整解析结果
        parsedIdentity: (!incoming.parsedIdentity.title && existing.parsedIdentity.title)
          ? existing.parsedIdentity
          : incoming.parsedIdentity,
        dedupeQueryKey: incoming.dedupeQueryKey ?? existing.dedupeQueryKey,
        season: incoming.season ?? existing.season,
        episode: incoming.episode ?? existing.episode,
        scanEpoch: Math.max(existing.scanEpoch, incoming.scanEpoch),
      }

  const changed = reset
    || existing.parentId !== merged.parentId
    || existing.pickCode !== merged.pickCode
    || existing.sizeBytes !== merged.sizeBytes
    || existing.updatedAt !== merged.updatedAt
    || existing.scanEpoch !== merged.scanEpoch

  return { row: merged, changed, isNew: false }
}

/** 精简 4 表 IndexedDB 持久化实现（严控 files / media_records / sync_state / settings） */
export function createLibraryStore(uid: string, storagePort?: LibraryIndexedDBPort): LibraryStore {
  const dbName = getMediaLibraryDbName(uid)
  const storage = storagePort ?? resolveDefaultStorage()
  let db: IDBDatabase | null = null
  let opening: Promise<IDBDatabase> | null = null
  let closed = false

  function ensureDb(): Promise<IDBDatabase> {
    if (closed)
      return Promise.reject(new Error(`LibraryStore(${dbName}) is closed`))
    if (db)
      return Promise.resolve(db)
    if (opening)
      return opening
    if (!storage?.indexedDB)
      return Promise.reject(new Error('IndexedDB is unavailable in current environment'))

    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = storage.indexedDB.open(dbName, MEDIA_LIBRARY_DB_VERSION)
      request.onupgradeneeded = () => {
        const database = request.result
        if (!database.objectStoreNames.contains(STORE_FILES)) {
          const filesStore = database.createObjectStore(STORE_FILES, { keyPath: 'fid' })
          filesStore.createIndex('parentId', 'parentId', { unique: false })
          filesStore.createIndex('mediaKey', 'mediaKey', { unique: false })
          filesStore.createIndex('status', 'status', { unique: false })
          filesStore.createIndex('status_updatedAt', ['status', 'updatedAt'], { unique: false })
          filesStore.createIndex('scanEpoch', 'scanEpoch', { unique: false })
          filesStore.createIndex('dedupeQueryKey', 'dedupeQueryKey', { unique: false })
        }
        if (!database.objectStoreNames.contains(STORE_MEDIA_RECORDS)) {
          const recordsStore = database.createObjectStore(STORE_MEDIA_RECORDS, { keyPath: 'mediaKey' })
          recordsStore.createIndex('mediaType', 'mediaType', { unique: false })
          recordsStore.createIndex('year', 'year', { unique: false })
          recordsStore.createIndex('primaryRating', 'primaryRating', { unique: false })
          recordsStore.createIndex('seriesKey', 'seriesKey', { unique: false })
          recordsStore.createIndex('genres', 'genres', { unique: false, multiEntry: true })
          recordsStore.createIndex('actorNames', 'actorNames', { unique: false, multiEntry: true })
          recordsStore.createIndex('scrapedAt', 'scrapedAt', { unique: false })
          recordsStore.createIndex('dedupeQueryKey', 'dedupeQueryKey', { unique: false })
        }
        if (!database.objectStoreNames.contains(STORE_SYNC_STATE)) {
          database.createObjectStore(STORE_SYNC_STATE, { keyPath: 'scopeKey' })
        }
        if (!database.objectStoreNames.contains(STORE_SETTINGS)) {
          database.createObjectStore(STORE_SETTINGS, { keyPath: 'key' })
        }
      }
      request.onsuccess = () => {
        const database = request.result
        database.onversionchange = () => {
          database.close()
          if (db === database)
            db = null
        }
        if (closed) {
          database.close()
          reject(new Error(`LibraryStore(${dbName}) closed during open`))
          return
        }
        db = database
        opening = null
        resolve(database)
      }
      request.onerror = () => {
        opening = null
        reject(request.error ?? new Error(`Failed to open IndexedDB ${dbName}`))
      }
    })
    return opening
  }

  async function withStore<T>(
    storeName: string,
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore, tx: IDBTransaction) => Promise<T>,
  ): Promise<T> {
    const database = await ensureDb()
    const tx = database.transaction(storeName, mode)
    const store = tx.objectStore(storeName)
    const done = transactionDone(tx)
    const result = await fn(store, tx)
    await done
    return result
  }

  return {
    dbName,

    async open() {
      await ensureDb()
    },

    close() {
      closed = true
      if (db) {
        db.close()
        db = null
      }
    },

    async clearAll() {
      const database = await ensureDb()
      const tx = database.transaction(
        [STORE_FILES, STORE_MEDIA_RECORDS, STORE_SYNC_STATE, STORE_SETTINGS],
        'readwrite',
      )
      const done = transactionDone(tx)
      tx.objectStore(STORE_FILES).clear()
      tx.objectStore(STORE_MEDIA_RECORDS).clear()
      tx.objectStore(STORE_SYNC_STATE).clear()
      tx.objectStore(STORE_SETTINGS).clear()
      await done
    },

    async getFile(fid) {
      return withStore(STORE_FILES, 'readonly', store =>
        requestToPromise(store.get(fid) as IDBRequest<LibraryFileRow | undefined>))
    },

    async getAllFiles() {
      return withStore(STORE_FILES, 'readonly', store => getAllFromStore<LibraryFileRow>(store))
    },

    async putFile(row) {
      await withStore(STORE_FILES, 'readwrite', async (store) => {
        await requestToPromise(store.put(row))
      })
    },

    async upsertFilesBatch(rows) {
      if (!rows.length)
        return { inserted: [], updated: [], unchanged: 0 }
      const inserted: LibraryFileRow[] = []
      const updated: LibraryFileRow[] = []
      let unchanged = 0

      await withStore(STORE_FILES, 'readwrite', async (store) => {
        const existingList = await Promise.all(
          rows.map(row => requestToPromise(store.get(row.fid) as IDBRequest<LibraryFileRow | undefined>)),
        )
        const writes: Promise<IDBValidKey>[] = []
        for (let i = 0; i < rows.length; i++) {
          const incoming = rows[i]!
          const existing = existingList[i]
          const { row, changed, isNew } = mergeIncomingFileRow(existing, incoming)
          if (isNew) {
            inserted.push(row)
            writes.push(requestToPromise(store.put(row)))
          }
          else if (changed) {
            updated.push(row)
            writes.push(requestToPromise(store.put(row)))
          }
          else {
            unchanged++
          }
        }
        await Promise.all(writes)
      })

      return { inserted, updated, unchanged }
    },

    async deleteFiles(fids) {
      if (!fids.length)
        return 0
      return withStore(STORE_FILES, 'readwrite', async (store) => {
        await Promise.all(fids.map(fid => requestToPromise(store.delete(fid))))
        return fids.length
      })
    },

    async deleteFilesByEpochLessThan(epoch) {
      const removed: string[] = []
      await withStore(STORE_FILES, 'readwrite', async (store) => {
        const all = await getAllFromStore<LibraryFileRow>(store)
        const writes: Promise<undefined>[] = []
        for (const row of all) {
          if (row.scanEpoch < epoch) {
            removed.push(row.fid)
            writes.push(requestToPromise(store.delete(row.fid)))
          }
        }
        await Promise.all(writes)
      })
      return removed
    },

    async deleteFilesOutsideSet(allowedFids) {
      const removed: string[] = []
      await withStore(STORE_FILES, 'readwrite', async (store) => {
        const all = await getAllFromStore<LibraryFileRow>(store)
        const writes: Promise<undefined>[] = []
        for (const row of all) {
          if (!allowedFids.has(row.fid)) {
            removed.push(row.fid)
            writes.push(requestToPromise(store.delete(row.fid)))
          }
        }
        await Promise.all(writes)
      })
      return removed
    },

    async getMediaRecord(mediaKey) {
      return withStore(STORE_MEDIA_RECORDS, 'readonly', store =>
        requestToPromise(store.get(mediaKey) as IDBRequest<MediaRecordRow | undefined>))
    },

    async getAllMediaRecords() {
      return withStore(STORE_MEDIA_RECORDS, 'readonly', store => getAllFromStore<MediaRecordRow>(store))
    },

    async findMediaRecordByDedupeKey(dedupeQueryKey) {
      if (!dedupeQueryKey)
        return undefined
      return withStore(STORE_MEDIA_RECORDS, 'readonly', async (store) => {
        if (typeof store.index === 'function') {
          try {
            const idx = store.index('dedupeQueryKey')
            const direct = await requestToPromise(idx.get(dedupeQueryKey) as IDBRequest<MediaRecordRow | undefined>)
            if (direct)
              return direct
          }
          catch {
            // Fallback to full scan if fake IDB index get is unsupported
          }
        }
        const all = await getAllFromStore<MediaRecordRow>(store)
        return all.find(record => record.dedupeQueryKey === dedupeQueryKey)
      })
    },

    async putMediaRecord(record) {
      await withStore(STORE_MEDIA_RECORDS, 'readwrite', async (store) => {
        await requestToPromise(store.put(record))
      })
    },

    async pruneOrphanMediaRecords() {
      const database = await ensureDb()
      const tx = database.transaction([STORE_FILES, STORE_MEDIA_RECORDS], 'readwrite')
      const done = transactionDone(tx)
      const filesStore = tx.objectStore(STORE_FILES)
      const recordsStore = tx.objectStore(STORE_MEDIA_RECORDS)
      const [files, records] = await Promise.all([
        getAllFromStore<LibraryFileRow>(filesStore),
        getAllFromStore<MediaRecordRow>(recordsStore),
      ])
      const referenced = new Set<string>()
      for (const file of files) {
        if (file.mediaKey)
          referenced.add(file.mediaKey)
      }
      let pruned = 0
      const deletes: Promise<undefined>[] = []
      for (const record of records) {
        if (!referenced.has(record.mediaKey)) {
          pruned++
          deletes.push(requestToPromise(recordsStore.delete(record.mediaKey)))
        }
      }
      await Promise.all(deletes)
      await done
      return pruned
    },

    async getSyncState(scopeKey) {
      return withStore(STORE_SYNC_STATE, 'readonly', store =>
        requestToPromise(store.get(scopeKey) as IDBRequest<SyncStateRow | undefined>))
    },

    async getAllSyncStates() {
      return withStore(STORE_SYNC_STATE, 'readonly', store => getAllFromStore<SyncStateRow>(store))
    },

    async putSyncState(state) {
      await withStore(STORE_SYNC_STATE, 'readwrite', async (store) => {
        await requestToPromise(store.put(state))
      })
    },

    async clearSyncStates() {
      await withStore(STORE_SYNC_STATE, 'readwrite', async (store) => {
        await requestToPromise(store.clear())
      })
    },

    async getSettings() {
      return withStore(STORE_SETTINGS, 'readonly', store =>
        requestToPromise(store.get('config') as IDBRequest<LibrarySettingRow | undefined>))
    },

    async putSettings(settings) {
      await withStore(STORE_SETTINGS, 'readwrite', async (store) => {
        await requestToPromise(store.put(settings))
      })
    },

    async getCounts() {
      const files = await this.getAllFiles()
      return computeCountsFromFiles(files)
    },

    async queryAudit(query) {
      const database = await ensureDb()
      const tx = database.transaction([STORE_FILES, STORE_MEDIA_RECORDS], 'readonly')
      const done = transactionDone(tx)
      const [files, records] = await Promise.all([
        getAllFromStore<LibraryFileRow>(tx.objectStore(STORE_FILES)),
        getAllFromStore<MediaRecordRow>(tx.objectStore(STORE_MEDIA_RECORDS)),
      ])
      await done

      const counts = computeCountsFromFiles(files)
      const recordMap = new Map<string, MediaRecordRow>()
      for (const record of records)
        recordMap.set(record.mediaKey, record)

      const keyword = query.keyword?.trim().toLowerCase()
      const filtered = files.filter((file) => {
        if (query.status && query.status !== 'all' && file.status !== query.status)
          return false
        if (query.mediaType && file.parsedIdentity.category !== query.mediaType)
          return false
        if (keyword) {
          const record = file.mediaKey ? recordMap.get(file.mediaKey) : undefined
          const hay = [
            file.fileName,
            file.parsedIdentity.title,
            file.parsedIdentity.altTitle,
            file.parsedIdentity.javCode,
            record?.title,
            record?.originalTitle,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
          if (!hay.includes(keyword))
            return false
        }
        return true
      })

      // 默认最近结果在前（scrapedAt 降序，其次 updatedAt 降序）
      filtered.sort((a, b) => {
        const timeA = a.scrapedAt ?? 0
        const timeB = b.scrapedAt ?? 0
        if (timeA !== timeB)
          return timeB - timeA
        return b.updatedAt - a.updatedAt
      })

      const start = Math.max(0, query.offset)
      const end = query.limit > 0 ? start + query.limit : filtered.length
      const rows: AuditRow[] = filtered.slice(start, end).map((file) => {
        const record = file.mediaKey ? recordMap.get(file.mediaKey) : undefined
        return {
          fid: file.fid,
          parentId: file.parentId,
          fileName: file.fileName,
          parsedIdentity: file.parsedIdentity,
          status: file.status,
          ...(record?.title ? { matchedTitle: record.title } : {}),
          ...(record?.year !== undefined ? { matchedYear: record.year } : {}),
          ...(file.matchedSource ? { matchedSource: file.matchedSource } : {}),
          ...(record?.ids ? { ids: record.ids } : {}),
          ...(file.elapsedMs !== undefined ? { elapsedMs: file.elapsedMs } : {}),
          ...(file.failureReason ? { failureReason: file.failureReason } : {}),
          ...(file.scrapedAt !== undefined ? { scrapedAt: file.scrapedAt } : {}),
          ...(file.mediaKey ? { mediaKey: file.mediaKey } : {}),
        }
      })

      return { rows, total: filtered.length, counts }
    },

    async getRecentMatched(limit = 3) {
      const database = await ensureDb()
      const tx = database.transaction([STORE_FILES, STORE_MEDIA_RECORDS], 'readonly')
      const done = transactionDone(tx)
      const [files, records] = await Promise.all([
        getAllFromStore<LibraryFileRow>(tx.objectStore(STORE_FILES)),
        getAllFromStore<MediaRecordRow>(tx.objectStore(STORE_MEDIA_RECORDS)),
      ])
      await done

      const recordMap = new Map<string, MediaRecordRow>()
      for (const record of records)
        recordMap.set(record.mediaKey, record)

      const matched = files
        .filter(file => file.status === 'matched' && file.mediaKey && recordMap.has(file.mediaKey))
        .sort((a, b) => (b.scrapedAt ?? 0) - (a.scrapedAt ?? 0))

      const seenMedia = new Set<string>()
      const items: RecentMatchedItem[] = []
      for (const file of matched) {
        const key = file.mediaKey!
        if (seenMedia.has(key))
          continue
        seenMedia.add(key)
        const record = recordMap.get(key)!
        items.push({
          fid: file.fid,
          mediaKey: key,
          title: record.title,
          mediaType: record.mediaType,
          ...(record.year !== undefined ? { year: record.year } : {}),
          ...(record.poster ? { poster: record.poster } : {}),
          scrapedAt: file.scrapedAt ?? record.scrapedAt,
        })
        if (items.length >= limit)
          break
      }
      return items
    },

    async getFileWithRecord(fid) {
      const database = await ensureDb()
      const tx = database.transaction([STORE_FILES, STORE_MEDIA_RECORDS], 'readonly')
      const done = transactionDone(tx)
      const file = await requestToPromise(
        tx.objectStore(STORE_FILES).get(fid) as IDBRequest<LibraryFileRow | undefined>,
      )
      const record = file?.mediaKey
        ? await requestToPromise(
            tx.objectStore(STORE_MEDIA_RECORDS).get(file.mediaKey) as IDBRequest<MediaRecordRow | undefined>,
          )
        : undefined
      await done
      return { file, record }
    },
  }
}

export function normalizeLibraryScope(scope: LibraryScope): LibraryScope {
  if (scope.mode === 'all')
    return { mode: 'all', folders: [] }
  const seen = new Set<string>()
  const folders = scope.folders
    .filter((folder) => {
      const cid = folder.cid.trim()
      if (!cid || seen.has(cid))
        return false
      seen.add(cid)
      return true
    })
    .map(folder => ({
      cid: folder.cid.trim(),
      name: folder.name.trim() || folder.cid.trim(),
      ...(folder.path ? { path: folder.path } : {}),
    }))
  return { mode: 'folders', folders }
}

export function isSameScope(a: LibraryScope, b: LibraryScope): boolean {
  if (a.mode !== b.mode)
    return false
  if (a.mode === 'all')
    return true
  if (a.folders.length !== b.folders.length)
    return false
  const idsA = a.folders.map(item => item.cid).sort()
  const idsB = b.folders.map(item => item.cid).sort()
  return idsA.every((id, index) => id === idsB[index])
}
