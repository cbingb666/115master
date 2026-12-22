import type { FileUid, SourceId } from '@115master/file-index'
import type {
  AuditQuery,
  AuditQueryResult,
  GcResult,
  IndexCursorRow,
  LibraryCounts,
  ManualOverride,
  ManualOverrideRow,
  MediaBinding,
  MediaKey,
  MediaLibrarySettingsRow,
  MediaLibraryStore,
  MediaRecordRow,
  RecentMatchedItem,
} from './types.ts'
import {
  buildAuditRowsAndFilter,
  buildRecentMatchedFromBindings,
  cloneBinding,
  cloneOverride,
  cloneRecord,
  collectReferencedMediaKeys,
  computeCountsFromBindings,
} from './utils.ts'

export interface IdbKeyRangeFactory {
  only: (value: unknown) => IDBKeyRange
  bound: (lower: unknown, upper: unknown, lowerOpen?: boolean, upperOpen?: boolean) => IDBKeyRange
}

export interface IdbMediaLibraryStoreOptions {
  /** IndexedDB 数据库名；未指定时按 namespace 生成 `115master_media_library_${namespace}`。 */
  dbName?: string
  /** 账号或环境隔离命名空间，仅在未显式传入 dbName 时生效。 */
  namespace?: string
  /** 自定义 IndexedDB 工厂，默认读取 `globalThis.indexedDB`。 */
  idbFactory?: IDBFactory
  /** 自定义 IDBKeyRange 构造器，默认读取 `globalThis.IDBKeyRange`。 */
  keyRange?: IdbKeyRangeFactory
}

const DB_VERSION = 2
const DEFAULT_DB_PREFIX = '115master_media_library'

export const IDB_STORE_BINDINGS = 'bindings'
export const IDB_STORE_MANUAL_OVERRIDES = 'manual_overrides'
export const IDB_STORE_RECORDS = 'records'
export const IDB_STORE_CURSORS = 'cursors'
export const IDB_STORE_SETTINGS = 'settings'

const INDEX_SOURCE_ID = 'sourceId'
const INDEX_MEDIA_KEY = 'mediaKey'
const INDEX_STATUS = 'status'
const INDEX_PRESENCE = 'presence'
const INDEX_DEDUPE_QUERY_KEY = 'dedupeQueryKey'

interface IdbOverrideRow {
  fileUid: FileUid
  sourceId: SourceId
  mediaKey?: MediaKey
  override: ManualOverride
}

function toIdbOverrideRow(fileUid: FileUid, sourceId: SourceId, override: ManualOverride): IdbOverrideRow {
  return {
    fileUid,
    sourceId,
    ...(override.mode === 'pinned_media' ? { mediaKey: override.mediaKey } : {}),
    override: cloneOverride(override),
  }
}

function fromIdbOverrideRow(row: IdbOverrideRow): ManualOverrideRow {
  return {
    fileUid: row.fileUid,
    sourceId: row.sourceId,
    override: cloneOverride(row.override),
  }
}

function toError(error: unknown, fallbackMessage: string): Error {
  if (error instanceof Error)
    return error
  return new Error(fallbackMessage)
}

function requestToPromise<T>(request: IDBRequest<T>, fallbackMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(toError(request.error, fallbackMessage))
  })
}

function waitTransactionComplete(tx: IDBTransaction, fallbackMessage: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(toError(tx.error, fallbackMessage))
    tx.onabort = () => reject(toError(tx.error, `${fallbackMessage} (aborted)`))
  })
}

export class IdbMediaLibraryStore implements MediaLibraryStore {
  private readonly dbName: string
  private readonly idbFactory: IDBFactory | undefined
  private readonly keyRangeFactory: IdbKeyRangeFactory | undefined
  private dbPromise: Promise<IDBDatabase> | undefined
  private openDb: IDBDatabase | undefined
  private closed = false
  private openGeneration = 0

  constructor(options?: IdbMediaLibraryStoreOptions) {
    this.dbName = options?.dbName?.trim()
      || (options?.namespace?.trim() ? `${DEFAULT_DB_PREFIX}_${options.namespace.trim()}` : DEFAULT_DB_PREFIX)
    this.idbFactory = options?.idbFactory ?? globalThis.indexedDB
    this.keyRangeFactory = options?.keyRange ?? globalThis.IDBKeyRange
  }

  async getBinding(fileUid: FileUid): Promise<MediaBinding | undefined> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    const row = await requestToPromise(
      tx.objectStore(IDB_STORE_BINDINGS).get(fileUid) as IDBRequest<MediaBinding | undefined>,
      `Failed to read binding "${fileUid}" from IndexedDB.`,
    )
    return row ? cloneBinding(row) : undefined
  }

  async getBindings(fileUids: readonly FileUid[]): Promise<MediaBinding[]> {
    if (fileUids.length === 0)
      return []
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    const store = tx.objectStore(IDB_STORE_BINDINGS)
    const rows = await Promise.all(
      fileUids.map(uid =>
        requestToPromise(
          store.get(uid) as IDBRequest<MediaBinding | undefined>,
          `Failed to read binding "${uid}" from IndexedDB.`,
        ),
      ),
    )
    const result: MediaBinding[] = []
    for (const row of rows) {
      if (row)
        result.push(cloneBinding(row))
    }
    return result
  }

  async upsertBindings(bindings: readonly MediaBinding[]): Promise<void> {
    if (bindings.length === 0)
      return
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readwrite')
    const store = tx.objectStore(IDB_STORE_BINDINGS)
    for (const binding of bindings)
      store.put(cloneBinding(binding))
    await waitTransactionComplete(tx, 'Failed to upsert bindings to IndexedDB.')
  }

  async deleteBindings(fileUids: readonly FileUid[]): Promise<void> {
    if (fileUids.length === 0)
      return
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readwrite')
    const store = tx.objectStore(IDB_STORE_BINDINGS)
    for (const uid of fileUids)
      store.delete(uid)
    await waitTransactionComplete(tx, 'Failed to delete bindings from IndexedDB.')
  }

  async listBindingUidsBySource(sourceId: SourceId): Promise<FileUid[]> {
    const bindings = await this.listBindingsBySource(sourceId)
    return bindings.map(item => item.fileUid)
  }

  async listBindingsBySource(sourceId: SourceId): Promise<MediaBinding[]> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    const rows = await requestToPromise(
      tx.objectStore(IDB_STORE_BINDINGS).index(INDEX_SOURCE_ID).getAll(keyRange.only(sourceId)) as IDBRequest<MediaBinding[]>,
      `Failed to list bindings for "${sourceId}" from IndexedDB.`,
    )
    const result = rows.map(cloneBinding)
    result.sort((a, b) => a.fileUid.localeCompare(b.fileUid))
    return result
  }

  async listBindingsByMediaKey(mediaKey: MediaKey): Promise<MediaBinding[]> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    const rows = await requestToPromise(
      tx.objectStore(IDB_STORE_BINDINGS).index(INDEX_MEDIA_KEY).getAll(keyRange.only(mediaKey)) as IDBRequest<MediaBinding[]>,
      `Failed to list bindings by mediaKey "${mediaKey}" from IndexedDB.`,
    )
    const result = rows.map(cloneBinding)
    result.sort((a, b) => a.fileUid.localeCompare(b.fileUid))
    return result
  }

  async listAllBindings(): Promise<MediaBinding[]> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    const rows = await requestToPromise(
      tx.objectStore(IDB_STORE_BINDINGS).getAll() as IDBRequest<MediaBinding[]>,
      'Failed to list all bindings from IndexedDB.',
    )
    return rows.map(cloneBinding)
  }

  async listPendingBindings(): Promise<MediaBinding[]> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    const rows = await requestToPromise(
      tx.objectStore(IDB_STORE_BINDINGS).index(INDEX_PRESENCE).getAll(keyRange.only('present')) as IDBRequest<MediaBinding[]>,
      'Failed to list pending bindings from IndexedDB.',
    )
    const result: MediaBinding[] = []
    for (const row of rows) {
      if (
        row.status === 'pending'
        || row.pendingRetry
        || (row.status === 'failed' && row.retryNotBeforeMs !== undefined)
      ) {
        result.push(cloneBinding(row))
      }
    }
    return result
  }

  async getOverride(fileUid: FileUid): Promise<ManualOverride | undefined> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_MANUAL_OVERRIDES], 'readonly')
    const row = await requestToPromise(
      tx.objectStore(IDB_STORE_MANUAL_OVERRIDES).get(fileUid) as IDBRequest<IdbOverrideRow | undefined>,
      `Failed to get manual override "${fileUid}" from IndexedDB.`,
    )
    return row ? cloneOverride(row.override) : undefined
  }

  async listOverridesBySource(sourceId: SourceId): Promise<ManualOverrideRow[]> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([IDB_STORE_MANUAL_OVERRIDES], 'readonly')
    const rows = await requestToPromise(
      tx.objectStore(IDB_STORE_MANUAL_OVERRIDES).index(INDEX_SOURCE_ID).getAll(keyRange.only(sourceId)) as IDBRequest<IdbOverrideRow[]>,
      `Failed to list manual overrides for "${sourceId}" from IndexedDB.`,
    )
    return rows.map(fromIdbOverrideRow)
  }

  async listAllOverrides(): Promise<ManualOverrideRow[]> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_MANUAL_OVERRIDES], 'readonly')
    const rows = await requestToPromise(
      tx.objectStore(IDB_STORE_MANUAL_OVERRIDES).getAll() as IDBRequest<IdbOverrideRow[]>,
      'Failed to list all manual overrides from IndexedDB.',
    )
    return rows.map(fromIdbOverrideRow)
  }

  async upsertOverride(fileUid: FileUid, sourceId: SourceId, override: ManualOverride): Promise<void> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_MANUAL_OVERRIDES], 'readwrite')
    tx.objectStore(IDB_STORE_MANUAL_OVERRIDES).put(toIdbOverrideRow(fileUid, sourceId, override))
    await waitTransactionComplete(tx, `Failed to upsert manual override "${fileUid}" in IndexedDB.`)
  }

  async deleteOverride(fileUid: FileUid): Promise<void> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_MANUAL_OVERRIDES], 'readwrite')
    tx.objectStore(IDB_STORE_MANUAL_OVERRIDES).delete(fileUid)
    await waitTransactionComplete(tx, `Failed to delete manual override "${fileUid}" in IndexedDB.`)
  }

  async migrateOverrideUid(previousUid: FileUid, nextUid: FileUid, sourceId: SourceId): Promise<boolean> {
    if (previousUid === nextUid)
      return false
    const db = await this.getDb()
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction([IDB_STORE_MANUAL_OVERRIDES], 'readwrite')
      const store = tx.objectStore(IDB_STORE_MANUAL_OVERRIDES)
      let migrated = false

      tx.oncomplete = () => resolve(migrated)
      tx.onerror = () => reject(toError(tx.error, 'Failed to migrate manual override uid in IndexedDB.'))
      tx.onabort = () => reject(toError(tx.error, 'IndexedDB migrateOverrideUid aborted.'))

      let prevRow: IdbOverrideRow | undefined
      let nextRow: IdbOverrideRow | undefined
      let pending = 2

      const onReady = () => {
        if (!prevRow)
          return
        migrated = true
        if (!nextRow)
          store.put(toIdbOverrideRow(nextUid, sourceId, prevRow.override))
        store.delete(previousUid)
      }

      const prevReq = store.get(previousUid) as IDBRequest<IdbOverrideRow | undefined>
      prevReq.onsuccess = () => {
        prevRow = prevReq.result
        pending -= 1
        if (pending === 0)
          onReady()
      }

      const nextReq = store.get(nextUid) as IDBRequest<IdbOverrideRow | undefined>
      nextReq.onsuccess = () => {
        nextRow = nextReq.result
        pending -= 1
        if (pending === 0)
          onReady()
      }
    })
  }

  async getRecord(mediaKey: MediaKey): Promise<MediaRecordRow | undefined> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_RECORDS], 'readonly')
    const row = await requestToPromise(
      tx.objectStore(IDB_STORE_RECORDS).get(mediaKey) as IDBRequest<MediaRecordRow | undefined>,
      `Failed to read media record "${mediaKey}" from IndexedDB.`,
    )
    return row ? cloneRecord(row) : undefined
  }

  async findRecordByDedupeKey(dedupeQueryKey: string): Promise<MediaRecordRow | undefined> {
    if (!dedupeQueryKey)
      return undefined
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([IDB_STORE_RECORDS], 'readonly')
    const rows = await requestToPromise(
      tx.objectStore(IDB_STORE_RECORDS).index(INDEX_DEDUPE_QUERY_KEY).getAll(keyRange.only(dedupeQueryKey)) as IDBRequest<MediaRecordRow[]>,
      `Failed to query record by dedupe key "${dedupeQueryKey}" from IndexedDB.`,
    )
    return rows[0] ? cloneRecord(rows[0]) : undefined
  }

  async upsertRecord(record: MediaRecordRow): Promise<void> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_RECORDS], 'readwrite')
    const next = cloneRecord(record)
    if (next.unreferencedSinceMs === undefined)
      delete next.unreferencedSinceMs
    tx.objectStore(IDB_STORE_RECORDS).put(next)
    await waitTransactionComplete(tx, `Failed to upsert record "${record.mediaKey}" to IndexedDB.`)
  }

  async commitMatch(record: MediaRecordRow, bindings: readonly MediaBinding[]): Promise<void> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_RECORDS, IDB_STORE_BINDINGS], 'readwrite')
    const nextRecord = cloneRecord(record)
    delete nextRecord.unreferencedSinceMs
    tx.objectStore(IDB_STORE_RECORDS).put(nextRecord)
    const bindingsStore = tx.objectStore(IDB_STORE_BINDINGS)
    for (const binding of bindings)
      bindingsStore.put(cloneBinding(binding))
    await waitTransactionComplete(tx, `Failed to atomically commit match "${record.mediaKey}" in IndexedDB.`)
  }

  async listAllRecords(): Promise<MediaRecordRow[]> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_RECORDS], 'readonly')
    const rows = await requestToPromise(
      tx.objectStore(IDB_STORE_RECORDS).getAll() as IDBRequest<MediaRecordRow[]>,
      'Failed to list all records from IndexedDB.',
    )
    return rows.map(cloneRecord)
  }

  async getCounts(sourceId?: SourceId): Promise<LibraryCounts> {
    const bindings = sourceId !== undefined
      ? await this.listBindingsBySource(sourceId)
      : await this.listAllBindings()
    return computeCountsFromBindings(bindings, sourceId)
  }

  async queryAudit(query: AuditQuery): Promise<AuditQueryResult> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([IDB_STORE_BINDINGS, IDB_STORE_RECORDS, IDB_STORE_MANUAL_OVERRIDES], 'readonly')
    const bindingsReq = query.sourceId !== undefined
      ? tx.objectStore(IDB_STORE_BINDINGS).index(INDEX_SOURCE_ID).getAll(keyRange.only(query.sourceId))
      : tx.objectStore(IDB_STORE_BINDINGS).getAll()
    const recordsReq = tx.objectStore(IDB_STORE_RECORDS).getAll()
    const overridesReq = query.sourceId !== undefined
      ? tx.objectStore(IDB_STORE_MANUAL_OVERRIDES).index(INDEX_SOURCE_ID).getAll(keyRange.only(query.sourceId))
      : tx.objectStore(IDB_STORE_MANUAL_OVERRIDES).getAll()

    const [bindings, records, overrides] = await Promise.all([
      requestToPromise(bindingsReq as IDBRequest<MediaBinding[]>, 'Failed to read bindings for audit.'),
      requestToPromise(recordsReq as IDBRequest<MediaRecordRow[]>, 'Failed to read records for audit.'),
      requestToPromise(overridesReq as IDBRequest<IdbOverrideRow[]>, 'Failed to read overrides for audit.'),
    ])

    const recordMap = new Map<string, MediaRecordRow>(records.map(r => [r.mediaKey, r]))
    const overrideMap = new Map<string, ManualOverride>(overrides.map(o => [o.fileUid, o.override]))

    return buildAuditRowsAndFilter(
      bindings,
      mediaKey => (mediaKey ? recordMap.get(mediaKey) : undefined),
      fileUid => overrideMap.get(fileUid),
      query,
    )
  }

  async getRecentMatched(limit = 3, sourceId?: SourceId): Promise<RecentMatchedItem[]> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([IDB_STORE_BINDINGS, IDB_STORE_RECORDS], 'readonly')
    const bindingsReq = sourceId !== undefined
      ? tx.objectStore(IDB_STORE_BINDINGS).index(INDEX_SOURCE_ID).getAll(keyRange.only(sourceId))
      : tx.objectStore(IDB_STORE_BINDINGS).index(INDEX_STATUS).getAll(keyRange.only('matched'))
    const recordsReq = tx.objectStore(IDB_STORE_RECORDS).getAll()
    const [bindings, records] = await Promise.all([
      requestToPromise(bindingsReq as IDBRequest<MediaBinding[]>, 'Failed to read matched bindings.'),
      requestToPromise(recordsReq as IDBRequest<MediaRecordRow[]>, 'Failed to read records.'),
    ])
    const recordMap = new Map<string, MediaRecordRow>(records.map(r => [r.mediaKey, r]))
    return buildRecentMatchedFromBindings(
      bindings,
      mediaKey => (mediaKey ? recordMap.get(mediaKey) : undefined),
      Math.max(1, Math.floor(limit)),
      sourceId,
    )
  }

  async gcMissingAndOrphans(
    nowMs: number,
    missingGraceMs: number,
    orphanGraceMs: number,
  ): Promise<GcResult> {
    const db = await this.getDb()
    return await new Promise<GcResult>((resolve, reject) => {
      const tx = db.transaction(
        [IDB_STORE_BINDINGS, IDB_STORE_MANUAL_OVERRIDES, IDB_STORE_RECORDS],
        'readwrite',
      )
      const bindingsStore = tx.objectStore(IDB_STORE_BINDINGS)
      const overridesStore = tx.objectStore(IDB_STORE_MANUAL_OVERRIDES)
      const recordsStore = tx.objectStore(IDB_STORE_RECORDS)

      const result: GcResult = {
        purgedBindings: 0,
        purgedOverrides: 0,
        markedOrphans: 0,
        purgedRecords: 0,
      }

      tx.oncomplete = () => resolve(result)
      tx.onerror = () => reject(toError(tx.error, 'IndexedDB gcMissingAndOrphans transaction failed.'))
      tx.onabort = () => reject(toError(tx.error, 'IndexedDB gcMissingAndOrphans transaction aborted.'))

      let allBindings: MediaBinding[] = []
      let allOverrides: IdbOverrideRow[] = []
      let allRecords: MediaRecordRow[] = []
      let pending = 3

      const onLoaded = () => {
        const overrideMap = new Map<FileUid, IdbOverrideRow>(allOverrides.map(row => [row.fileUid, row]))
        const survivingBindings: MediaBinding[] = []

        for (const binding of allBindings) {
          if (
            binding.presence === 'missing'
            && binding.missingAtMs !== undefined
            && (nowMs - binding.missingAtMs) >= missingGraceMs
          ) {
            bindingsStore.delete(binding.fileUid)
            result.purgedBindings += 1
            if (overrideMap.delete(binding.fileUid)) {
              overridesStore.delete(binding.fileUid)
              result.purgedOverrides += 1
            }
          }
          else {
            survivingBindings.push(binding)
          }
        }

        const survivingOverrides = [...overrideMap.values()].map(fromIdbOverrideRow)
        const referenced = collectReferencedMediaKeys(survivingBindings, survivingOverrides)

        for (const record of allRecords) {
          if (referenced.has(record.mediaKey)) {
            if (record.unreferencedSinceMs !== undefined) {
              const restored = cloneRecord(record)
              delete restored.unreferencedSinceMs
              recordsStore.put(restored)
            }
            continue
          }

          if (record.unreferencedSinceMs === undefined) {
            recordsStore.put({ ...cloneRecord(record), unreferencedSinceMs: nowMs })
            result.markedOrphans += 1
          }
          else if ((nowMs - record.unreferencedSinceMs) >= orphanGraceMs) {
            recordsStore.delete(record.mediaKey)
            result.purgedRecords += 1
          }
        }
      }

      const bReq = bindingsStore.getAll() as IDBRequest<MediaBinding[]>
      bReq.onsuccess = () => {
        allBindings = bReq.result
        pending -= 1
        if (pending === 0)
          onLoaded()
      }

      const oReq = overridesStore.getAll() as IDBRequest<IdbOverrideRow[]>
      oReq.onsuccess = () => {
        allOverrides = oReq.result
        pending -= 1
        if (pending === 0)
          onLoaded()
      }

      const rReq = recordsStore.getAll() as IDBRequest<MediaRecordRow[]>
      rReq.onsuccess = () => {
        allRecords = rReq.result
        pending -= 1
        if (pending === 0)
          onLoaded()
      }
    })
  }

  async getCursor(sourceId: SourceId): Promise<IndexCursorRow | undefined> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_CURSORS], 'readonly')
    const row = await requestToPromise(
      tx.objectStore(IDB_STORE_CURSORS).get(sourceId) as IDBRequest<IndexCursorRow | undefined>,
      `Failed to read cursor for "${sourceId}" from IndexedDB.`,
    )
    return row ? { ...row } : undefined
  }

  async saveCursor(cursor: IndexCursorRow): Promise<void> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_CURSORS], 'readwrite')
    tx.objectStore(IDB_STORE_CURSORS).put({ ...cursor })
    await waitTransactionComplete(tx, `Failed to save cursor for "${cursor.sourceId}" to IndexedDB.`)
  }

  async deleteCursor(sourceId: SourceId): Promise<void> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_CURSORS], 'readwrite')
    tx.objectStore(IDB_STORE_CURSORS).delete(sourceId)
    await waitTransactionComplete(tx, `Failed to delete cursor for "${sourceId}" from IndexedDB.`)
  }

  async getSettings(): Promise<MediaLibrarySettingsRow | undefined> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_SETTINGS], 'readonly')
    const row = await requestToPromise(
      tx.objectStore(IDB_STORE_SETTINGS).get('config') as IDBRequest<MediaLibrarySettingsRow | undefined>,
      'Failed to read settings from IndexedDB.',
    )
    return row ? { ...row } : undefined
  }

  async saveSettings(settings: MediaLibrarySettingsRow): Promise<void> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_SETTINGS], 'readwrite')
    tx.objectStore(IDB_STORE_SETTINGS).put({ ...settings })
    await waitTransactionComplete(tx, 'Failed to save settings to IndexedDB.')
  }

  async resetDerivedState(options: { keepManualOverrides: boolean }): Promise<void> {
    const db = await this.getDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [IDB_STORE_BINDINGS, IDB_STORE_MANUAL_OVERRIDES, IDB_STORE_RECORDS, IDB_STORE_CURSORS],
        'readwrite',
      )
      const bindingsStore = tx.objectStore(IDB_STORE_BINDINGS)
      const overridesStore = tx.objectStore(IDB_STORE_MANUAL_OVERRIDES)
      const recordsStore = tx.objectStore(IDB_STORE_RECORDS)
      const cursorsStore = tx.objectStore(IDB_STORE_CURSORS)

      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(toError(tx.error, 'IndexedDB resetDerivedState transaction failed.'))
      tx.onabort = () => reject(toError(tx.error, 'IndexedDB resetDerivedState transaction aborted.'))

      bindingsStore.clear()
      cursorsStore.clear()

      if (!options.keepManualOverrides) {
        overridesStore.clear()
        recordsStore.clear()
        return
      }

      let overrides: IdbOverrideRow[] = []
      let records: MediaRecordRow[] = []
      let pending = 2

      const onLoaded = () => {
        const pinnedKeys = new Set<string>()
        for (const row of overrides) {
          if (row.override.mode === 'pinned_media')
            pinnedKeys.add(row.override.mediaKey)
        }
        for (const record of records) {
          if (!pinnedKeys.has(record.mediaKey)) {
            recordsStore.delete(record.mediaKey)
          }
          else if (record.unreferencedSinceMs !== undefined) {
            const cleaned = cloneRecord(record)
            delete cleaned.unreferencedSinceMs
            recordsStore.put(cleaned)
          }
        }
      }

      const oReq = overridesStore.getAll() as IDBRequest<IdbOverrideRow[]>
      oReq.onsuccess = () => {
        overrides = oReq.result
        pending -= 1
        if (pending === 0)
          onLoaded()
      }

      const rReq = recordsStore.getAll() as IDBRequest<MediaRecordRow[]>
      rReq.onsuccess = () => {
        records = rReq.result
        pending -= 1
        if (pending === 0)
          onLoaded()
      }
    })
  }

  close(): void {
    this.closed = true
    this.openGeneration += 1
    if (this.openDb) {
      this.openDb.close()
      this.openDb = undefined
    }
    this.dbPromise = undefined
  }

  private requireKeyRange(): IdbKeyRangeFactory {
    if (!this.keyRangeFactory)
      throw new Error('IDBKeyRange is unavailable in current environment; provide options.keyRange.')
    return this.keyRangeFactory
  }

  private getDb(): Promise<IDBDatabase> {
    if (this.dbPromise)
      return this.dbPromise
    if (!this.idbFactory)
      return Promise.reject(new Error('IndexedDB is unavailable in current environment; provide options.idbFactory.'))

    this.closed = false
    const generation = this.openGeneration
    const factory = this.idbFactory
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const openReq = factory.open(this.dbName, DB_VERSION)
      openReq.onupgradeneeded = () => {
        const db = openReq.result

        if (!db.objectStoreNames.contains(IDB_STORE_BINDINGS)) {
          const bindingsStore = db.createObjectStore(IDB_STORE_BINDINGS, { keyPath: 'fileUid' })
          bindingsStore.createIndex(INDEX_SOURCE_ID, 'sourceId', { unique: false })
          bindingsStore.createIndex(INDEX_MEDIA_KEY, 'mediaKey', { unique: false })
          bindingsStore.createIndex(INDEX_STATUS, 'status', { unique: false })
          bindingsStore.createIndex(INDEX_PRESENCE, 'presence', { unique: false })
        }

        if (!db.objectStoreNames.contains(IDB_STORE_MANUAL_OVERRIDES)) {
          const overridesStore = db.createObjectStore(IDB_STORE_MANUAL_OVERRIDES, { keyPath: 'fileUid' })
          overridesStore.createIndex(INDEX_SOURCE_ID, 'sourceId', { unique: false })
          overridesStore.createIndex(INDEX_MEDIA_KEY, 'mediaKey', { unique: false })
        }

        if (!db.objectStoreNames.contains(IDB_STORE_RECORDS)) {
          const recordsStore = db.createObjectStore(IDB_STORE_RECORDS, { keyPath: 'mediaKey' })
          recordsStore.createIndex(INDEX_DEDUPE_QUERY_KEY, 'dedupeQueryKey', { unique: false })
        }

        if (!db.objectStoreNames.contains(IDB_STORE_CURSORS))
          db.createObjectStore(IDB_STORE_CURSORS, { keyPath: 'sourceId' })

        if (!db.objectStoreNames.contains(IDB_STORE_SETTINGS))
          db.createObjectStore(IDB_STORE_SETTINGS, { keyPath: 'key' })
      }
      openReq.onsuccess = () => {
        const db = openReq.result
        if (this.closed || generation !== this.openGeneration) {
          db.close()
          reject(new Error(`IdbMediaLibraryStore "${this.dbName}" was closed before IndexedDB finished opening.`))
          return
        }
        this.openDb = db
        db.onversionchange = () => {
          db.close()
          if (this.openDb === db)
            this.openDb = undefined
          this.dbPromise = undefined
        }
        resolve(db)
      }
      openReq.onerror = () => {
        if (generation === this.openGeneration)
          this.dbPromise = undefined
        reject(toError(openReq.error, `Failed to open IndexedDB "${this.dbName}".`))
      }
    })
    return this.dbPromise
  }
}

export function createIdbMediaLibraryStore(
  options?: IdbMediaLibraryStoreOptions,
): IdbMediaLibraryStore {
  return new IdbMediaLibraryStore(options)
}
