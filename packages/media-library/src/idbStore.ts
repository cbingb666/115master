import type { FileUid, SourceId } from '@115master/file-index'
import type {
  AuditQuery,
  AuditQueryResult,
  AuditRow,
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
  buildAuditRow,
  buildRecentMatchedFromBindings,
  cloneOverride,
  cloneRecord,
  collectReferencedMediaKeys,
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

const DB_VERSION = 3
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

/** 计数与分页查询专用复合索引，避免全表反序列化 */
const INDEX_PRESENCE_STATUS = 'presenceStatus'
const INDEX_SOURCE_PRESENCE_STATUS = 'sourcePresenceStatus'
const INDEX_PENDING_RETRY = 'pendingRetry'
const INDEX_RECENT_SOURCE = 'recentSource'
const INDEX_SOURCE_PRESENCE_SCRAPED = 'sourcePresenceScraped'
const INDEX_SOURCE_PRESENCE_STATUS_SCRAPED = 'sourcePresenceStatusScraped'

const MAX_NUMERIC_KEY = Number.MAX_SAFE_INTEGER
const MAX_STRING_KEY = '\uFFFF'
/** IndexedDB 索引键不允许 boolean，落盘时把 pendingRetry 映射为 0/1 数值并在读出时剥离 */
const PENDING_RETRY_FLAG_FIELD = '_pendingRetryFlag'
type IdbBindingRow = MediaBinding & { _pendingRetryFlag?: 0 | 1 }

function toIdbBindingRow(binding: MediaBinding): IdbBindingRow {
  /** 仅 pendingRetry=true 的绑定写入数值标记进入索引，false 时不写字段避免给全表建立无用索引项 */
  return binding.pendingRetry
    ? { ...binding, _pendingRetryFlag: 1 }
    : binding
}

function fromIdbBindingRow(row: IdbBindingRow): MediaBinding {
  const { _pendingRetryFlag: _flag, ...binding } = row
  return binding
}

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
      tx.objectStore(IDB_STORE_BINDINGS).get(fileUid) as IDBRequest<IdbBindingRow | undefined>,
      `Failed to read binding "${fileUid}" from IndexedDB.`,
    )
    return row ? fromIdbBindingRow(row) : undefined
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
          store.get(uid) as IDBRequest<IdbBindingRow | undefined>,
          `Failed to read binding "${uid}" from IndexedDB.`,
        ),
      ),
    )
    return rows
      .filter((row): row is IdbBindingRow => row !== undefined)
      .map(fromIdbBindingRow)
  }

  async upsertBindings(bindings: readonly MediaBinding[]): Promise<void> {
    if (bindings.length === 0)
      return
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readwrite')
    const store = tx.objectStore(IDB_STORE_BINDINGS)
    for (const binding of bindings)
      store.put(toIdbBindingRow(binding))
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
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    const keys = await requestToPromise(
      tx.objectStore(IDB_STORE_BINDINGS).index(INDEX_SOURCE_ID).getAllKeys(keyRange.only(sourceId)) as unknown as IDBRequest<FileUid[]>,
      `Failed to list binding uid keys for "${sourceId}" from IndexedDB.`,
    )
    return keys
  }

  async listBindingsBySource(sourceId: SourceId): Promise<MediaBinding[]> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    const rows = await requestToPromise(
      tx.objectStore(IDB_STORE_BINDINGS).index(INDEX_SOURCE_ID).getAll(keyRange.only(sourceId)) as IDBRequest<IdbBindingRow[]>,
      `Failed to list bindings for "${sourceId}" from IndexedDB.`,
    )
    rows.sort((a, b) => a.fileUid.localeCompare(b.fileUid))
    return rows.map(fromIdbBindingRow)
  }

  async listBindingsByMediaKey(mediaKey: MediaKey): Promise<MediaBinding[]> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    const rows = await requestToPromise(
      tx.objectStore(IDB_STORE_BINDINGS).index(INDEX_MEDIA_KEY).getAll(keyRange.only(mediaKey)) as IDBRequest<IdbBindingRow[]>,
      `Failed to list bindings by mediaKey "${mediaKey}" from IndexedDB.`,
    )
    rows.sort((a, b) => a.fileUid.localeCompare(b.fileUid))
    return rows.map(fromIdbBindingRow)
  }

  async listAllBindings(): Promise<MediaBinding[]> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    const rows = await requestToPromise(
      tx.objectStore(IDB_STORE_BINDINGS).getAll() as IDBRequest<IdbBindingRow[]>,
      'Failed to list all bindings from IndexedDB.',
    )
    return rows.map(fromIdbBindingRow)
  }

  async listBindingSourceIds(): Promise<SourceId[]> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    const index = tx.objectStore(IDB_STORE_BINDINGS).index(INDEX_SOURCE_ID)
    return await new Promise<SourceId[]>((resolve, reject) => {
      const req = index.openKeyCursor()
      const sources = new Set<SourceId>()
      req.onsuccess = () => {
        const cursor = req.result
        if (!cursor) {
          resolve([...sources])
          return
        }
        sources.add(cursor.key as SourceId)
        cursor.continue()
      }
      req.onerror = () => reject(toError(req.error, 'Failed to list binding source ids from IndexedDB.'))
    })
  }

  async listFailedBindingUids(): Promise<FileUid[]> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    return await requestToPromise(
      tx.objectStore(IDB_STORE_BINDINGS).index(INDEX_PRESENCE_STATUS).getAllKeys(
        keyRange.only(['present', 'failed']),
      ) as unknown as IDBRequest<FileUid[]>,
      'Failed to list failed binding uids from IndexedDB.',
    )
  }

  async listPendingBindings(): Promise<MediaBinding[]> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    const store = tx.objectStore(IDB_STORE_BINDINGS)
    const [pendingRows, retryRows, failedRows] = await Promise.all([
      requestToPromise(
        store.index(INDEX_PRESENCE_STATUS).getAll(keyRange.only(['present', 'pending'])) as IDBRequest<IdbBindingRow[]>,
        'Failed to list pending status bindings from IndexedDB.',
      ),
      requestToPromise(
        store.index(INDEX_PENDING_RETRY).getAll(
          keyRange.bound(['present', '', 1], ['present', MAX_STRING_KEY, 1]),
        ) as IDBRequest<IdbBindingRow[]>,
        'Failed to list pending retry bindings from IndexedDB.',
      ),
      requestToPromise(
        store.index(INDEX_STATUS).getAll(keyRange.only('failed')) as IDBRequest<IdbBindingRow[]>,
        'Failed to list failed bindings from IndexedDB.',
      ),
    ])
    const byUid = new Map<FileUid, MediaBinding>()
    for (const row of [...pendingRows, ...retryRows, ...failedRows]) {
      if (row.presence !== 'present')
        continue
      if (
        row.status === 'pending'
        || row.pendingRetry
        || (row.status === 'failed' && row.retryNotBeforeMs !== undefined)
      ) {
        byUid.set(row.fileUid, fromIdbBindingRow(row))
      }
    }
    return [...byUid.values()]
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

  async getOverrides(fileUids: readonly FileUid[]): Promise<Map<FileUid, ManualOverride>> {
    const result = new Map<FileUid, ManualOverride>()
    if (fileUids.length === 0)
      return result
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_MANUAL_OVERRIDES], 'readonly')
    const store = tx.objectStore(IDB_STORE_MANUAL_OVERRIDES)
    const rows = await Promise.all(
      fileUids.map(uid =>
        requestToPromise(
          store.get(uid) as IDBRequest<IdbOverrideRow | undefined>,
          `Failed to get manual override "${uid}" from IndexedDB.`,
        ),
      ),
    )
    for (const row of rows) {
      if (row)
        result.set(row.fileUid, cloneOverride(row.override))
    }
    return result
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
    return await requestToPromise(
      tx.objectStore(IDB_STORE_RECORDS).get(mediaKey) as IDBRequest<MediaRecordRow | undefined>,
      `Failed to read media record "${mediaKey}" from IndexedDB.`,
    )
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
    return rows[0]
  }

  async listRecordsByDedupeKeyPrefix(prefix: string): Promise<MediaRecordRow[]> {
    if (!prefix)
      return []
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([IDB_STORE_RECORDS], 'readonly')
    return await requestToPromise(
      tx.objectStore(IDB_STORE_RECORDS).index(INDEX_DEDUPE_QUERY_KEY).getAll(
        keyRange.bound(prefix, `${prefix}${MAX_STRING_KEY}`),
      ) as IDBRequest<MediaRecordRow[]>,
      `Failed to query records by dedupe key prefix "${prefix}" from IndexedDB.`,
    )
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
      bindingsStore.put(toIdbBindingRow(binding))
    await waitTransactionComplete(tx, `Failed to atomically commit match "${record.mediaKey}" in IndexedDB.`)
  }

  async listAllRecords(): Promise<MediaRecordRow[]> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_RECORDS], 'readonly')
    return await requestToPromise(
      tx.objectStore(IDB_STORE_RECORDS).getAll() as IDBRequest<MediaRecordRow[]>,
      'Failed to list all records from IndexedDB.',
    )
  }

  async getCounts(sourceId?: SourceId): Promise<LibraryCounts> {
    const db = await this.getDb()
    return await this.readCounts(db, sourceId)
  }

  async queryAudit(query: AuditQuery): Promise<AuditQueryResult> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const counts = await this.readCounts(db, query.sourceId)
    const offset = Math.max(0, Math.floor(query.offset || 0))
    const limit = Math.max(1, Math.floor(query.limit || 50))
    const keyword = query.keyword?.trim().toLowerCase() ?? ''
    const statusFilter = query.status && query.status !== 'all' ? query.status : undefined
    const canUsePresentIndex = query.sourceId !== undefined
      && query.presence === 'present'
      && !keyword
      && !query.mediaType
      && !query.contentChangedOnly
      && (statusFilter === undefined || statusFilter === 'matched' || statusFilter === 'unmatched' || statusFilter === 'failed')

    if (canUsePresentIndex) {
      const sourceId = query.sourceId as SourceId
      try {
        if (statusFilter !== undefined) {
          const total = statusFilter === 'matched'
            ? counts.matched
            : statusFilter === 'unmatched' ? counts.unmatched : counts.failed
          const range = keyRange.bound(
            [sourceId, 'present', statusFilter, 0],
            [sourceId, 'present', statusFilter, MAX_NUMERIC_KEY],
          )
          const countTx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
          const indexedCount = await requestToPromise(
            countTx.objectStore(IDB_STORE_BINDINGS)
              .index(INDEX_SOURCE_PRESENCE_STATUS_SCRAPED)
              .count(range) as IDBRequest<number>,
            'Failed to count audit bindings from IndexedDB.',
          )
          if (indexedCount === total) {
            const pageBindings = total === 0
              ? []
              : await this.collectScrapedBindingsPage(
                  db,
                  INDEX_SOURCE_PRESENCE_STATUS_SCRAPED,
                  range,
                  3,
                  offset,
                  limit,
                )
            const rows = await this.fetchAuditRowsForBindings(db, pageBindings, sourceId)
            return { rows, total, counts }
          }
        }
        else {
          const total = counts.presentFiles
          const allRange = keyRange.bound(
            [sourceId, 'present', 0],
            [sourceId, 'present', MAX_NUMERIC_KEY],
          )
          const statusRange = (status: 'matched' | 'unmatched' | 'failed') => keyRange.bound(
            [sourceId, 'present', status, 0],
            [sourceId, 'present', status, MAX_NUMERIC_KEY],
          )
          const countTx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
          const bindingsStore = countTx.objectStore(IDB_STORE_BINDINGS)
          const [scrapedCount, matchedIndexed, unmatchedIndexed, failedIndexed] = await Promise.all([
            requestToPromise(
              bindingsStore.index(INDEX_SOURCE_PRESENCE_SCRAPED).count(allRange) as IDBRequest<number>,
              'Failed to count scraped bindings from IndexedDB.',
            ),
            requestToPromise(
              bindingsStore.index(INDEX_SOURCE_PRESENCE_STATUS_SCRAPED).count(statusRange('matched')) as IDBRequest<number>,
              'Failed to count matched bindings from IndexedDB.',
            ),
            requestToPromise(
              bindingsStore.index(INDEX_SOURCE_PRESENCE_STATUS_SCRAPED).count(statusRange('unmatched')) as IDBRequest<number>,
              'Failed to count unmatched bindings from IndexedDB.',
            ),
            requestToPromise(
              bindingsStore.index(INDEX_SOURCE_PRESENCE_STATUS_SCRAPED).count(statusRange('failed')) as IDBRequest<number>,
              'Failed to count failed bindings from IndexedDB.',
            ),
          ])
          if (
            matchedIndexed === counts.matched
            && unmatchedIndexed === counts.unmatched
            && failedIndexed === counts.failed
            && scrapedCount <= total
          ) {
            let missingPending: MediaBinding[] = []
            if (total > scrapedCount) {
              const pendingTx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
              const pendingRows = await requestToPromise(
                pendingTx.objectStore(IDB_STORE_BINDINGS)
                  .index(INDEX_SOURCE_PRESENCE_STATUS)
                  .getAll(keyRange.only([sourceId, 'present', 'pending'])) as IDBRequest<IdbBindingRow[]>,
                'Failed to read pending bindings for audit from IndexedDB.',
              )
              missingPending = pendingRows
                .map(fromIdbBindingRow)
                .filter(binding => binding.scrapedAtMs === undefined)
                .sort((a, b) => a.fileSnapshot.name.localeCompare(b.fileSnapshot.name))
              if (missingPending.length !== total - scrapedCount)
                missingPending = []
            }
            if (missingPending.length === total - scrapedCount) {
              let pageBindings: MediaBinding[] = []
              if (offset < scrapedCount) {
                const takeScraped = Math.min(limit, scrapedCount - offset)
                pageBindings = await this.collectScrapedBindingsPage(
                  db,
                  INDEX_SOURCE_PRESENCE_SCRAPED,
                  allRange,
                  2,
                  offset,
                  takeScraped,
                )
                const remaining = limit - pageBindings.length
                if (remaining > 0 && offset + takeScraped >= scrapedCount)
                  pageBindings = pageBindings.concat(missingPending.slice(0, remaining))
              }
              else if (offset < total) {
                pageBindings = missingPending.slice(offset - scrapedCount, offset - scrapedCount + limit)
              }
              const rows = await this.fetchAuditRowsForBindings(db, pageBindings, sourceId)
              return { rows, total, counts }
            }
          }
        }
      }
      catch {
        // 任意索引异常都回退到通用查询，保证行为一致
      }
    }

    return await this.queryAuditGeneral(db, query, counts, offset, limit, keyword)
  }

  async getRecentMatched(limit = 3, sourceId?: SourceId): Promise<RecentMatchedItem[]> {
    const db = await this.getDb()
    const keyRange = this.requireKeyRange()
    const want = Math.max(1, Math.floor(limit))
    if (sourceId === undefined) {
      const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
      const rows = await requestToPromise(
        tx.objectStore(IDB_STORE_BINDINGS)
          .index(INDEX_STATUS)
          .getAll(keyRange.only('matched')) as IDBRequest<IdbBindingRow[]>,
        'Failed to read recent matched bindings from IndexedDB.',
      )
      return await this.collectRecentMatchedFallback(db, rows.map(fromIdbBindingRow), want)
    }

    const prefix: unknown[] = [sourceId, 'matched', 'present']
    const lowerLimit: unknown[] = [...prefix, 0, '']
    const upperLimit: unknown[] = [...prefix, MAX_NUMERIC_KEY, MAX_STRING_KEY]
    const checkTx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    const checkStore = checkTx.objectStore(IDB_STORE_BINDINGS)
    const [matchedTotal, indexedTotal] = await Promise.all([
      requestToPromise(
        checkStore.index(INDEX_SOURCE_PRESENCE_STATUS).count(
          keyRange.only([sourceId, 'present', 'matched']),
        ) as IDBRequest<number>,
        'Failed to count matched bindings from IndexedDB.',
      ),
      requestToPromise(
        checkStore.index(INDEX_RECENT_SOURCE).count(
          keyRange.bound(lowerLimit, upperLimit),
        ) as IDBRequest<number>,
        'Failed to count indexed recent bindings from IndexedDB.',
      ),
    ])
    if (matchedTotal !== indexedTotal) {
      const fallbackTx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
      const rows = await requestToPromise(
        fallbackTx.objectStore(IDB_STORE_BINDINGS).index(INDEX_SOURCE_ID).getAll(
          keyRange.only(sourceId),
        ) as IDBRequest<IdbBindingRow[]>,
        'Failed to read recent matched bindings from IndexedDB.',
      )
      return await this.collectRecentMatchedFallback(db, rows.map(fromIdbBindingRow), want, sourceId)
    }

    const candidateBatchSize = Math.max(16, want * 4)
    const seenMediaKeys = new Set<string>()
    const result: RecentMatchedItem[] = []
    let upperKey: unknown[] = upperLimit
    let upperOpen = false

    while (result.length < want) {
      const batch = await new Promise<{
        items: Array<{ fileUid: FileUid, sourceId: SourceId, mediaKey: MediaKey, scrapedAtMs: number }>
        lastKey?: unknown[]
        exhausted: boolean
      }>((resolve, reject) => {
        const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
        const index = tx.objectStore(IDB_STORE_BINDINGS).index(INDEX_RECENT_SOURCE)
        const range = keyRange.bound(lowerLimit, upperKey, false, upperOpen)
        const req = index.openKeyCursor(range, 'prev')
        const items: Array<{ fileUid: FileUid, sourceId: SourceId, mediaKey: MediaKey, scrapedAtMs: number }> = []
        const batchKeys = new Set<string>()
        let lastKey: unknown[] | undefined
        let settled = false
        req.onsuccess = () => {
          if (settled)
            return
          const cursor = req.result
          if (!cursor) {
            settled = true
            resolve({ items, lastKey, exhausted: true })
            return
          }
          const key = cursor.key as unknown as unknown[]
          const fileUid = cursor.primaryKey as unknown as FileUid
          const mediaKey = key[4] as string | undefined
          const scrapedAtMs = Number(key[3])
          lastKey = key
          if (mediaKey && Number.isFinite(scrapedAtMs) && !seenMediaKeys.has(mediaKey) && !batchKeys.has(mediaKey)) {
            batchKeys.add(mediaKey)
            items.push({
              fileUid,
              sourceId,
              mediaKey: mediaKey as MediaKey,
              scrapedAtMs,
            })
            if (items.length >= candidateBatchSize) {
              settled = true
              resolve({ items, lastKey, exhausted: false })
              return
            }
          }
          cursor.continue()
        }
        req.onerror = () => {
          if (!settled) {
            settled = true
            reject(toError(req.error, 'Failed to read recent matched bindings from IndexedDB.'))
          }
        }
      })

      if (batch.items.length > 0) {
        const records = await this.fetchRecordsByKeys(db, batch.items.map(item => item.mediaKey))
        for (const candidate of batch.items) {
          const record = records.get(candidate.mediaKey)
          if (!record)
            continue
          seenMediaKeys.add(candidate.mediaKey)
          result.push({
            fileUid: candidate.fileUid,
            sourceId: candidate.sourceId,
            mediaKey: record.mediaKey,
            title: record.title,
            mediaType: record.mediaType,
            ...(record.year !== undefined ? { year: record.year } : {}),
            ...(record.poster ? { poster: record.poster } : {}),
            scrapedAtMs: candidate.scrapedAtMs ?? record.scrapedAtMs,
          })
          if (result.length >= want)
            break
        }
      }
      if (result.length >= want || batch.exhausted || !batch.lastKey)
        break
      upperKey = batch.lastKey
      upperOpen = true
    }
    return result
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

      const bReq = bindingsStore.getAll() as IDBRequest<IdbBindingRow[]>
      bReq.onsuccess = () => {
        allBindings = bReq.result.map(fromIdbBindingRow)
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

  private async readCounts(db: IDBDatabase, sourceId?: SourceId): Promise<LibraryCounts> {
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    const store = tx.objectStore(IDB_STORE_BINDINGS)
    const countReq = (req: IDBRequest<number>) => requestToPromise(req, 'Failed to count bindings in IndexedDB.')
    let totalReq: IDBRequest<number>
    let missingReq: IDBRequest<number>
    let matchedReq: IDBRequest<number>
    let unmatchedReq: IDBRequest<number>
    let failedReq: IDBRequest<number>
    let pendingRetryReq: IDBRequest<number>
    if (sourceId !== undefined) {
      totalReq = store.index(INDEX_SOURCE_ID).count(keyRange.only(sourceId)) as IDBRequest<number>
      missingReq = store.index(INDEX_SOURCE_PRESENCE_STATUS).count(
        keyRange.bound([sourceId, 'missing', ''], [sourceId, 'missing', MAX_STRING_KEY]),
      ) as IDBRequest<number>
      matchedReq = store.index(INDEX_SOURCE_PRESENCE_STATUS).count(
        keyRange.only([sourceId, 'present', 'matched']),
      ) as IDBRequest<number>
      unmatchedReq = store.index(INDEX_SOURCE_PRESENCE_STATUS).count(
        keyRange.only([sourceId, 'present', 'unmatched']),
      ) as IDBRequest<number>
      failedReq = store.index(INDEX_SOURCE_PRESENCE_STATUS).count(
        keyRange.only([sourceId, 'present', 'failed']),
      ) as IDBRequest<number>
      pendingRetryReq = store.index(INDEX_PENDING_RETRY).count(
        keyRange.only(['present', sourceId, 1]),
      ) as IDBRequest<number>
    }
    else {
      totalReq = store.count() as IDBRequest<number>
      missingReq = store.index(INDEX_PRESENCE).count(keyRange.only('missing')) as IDBRequest<number>
      matchedReq = store.index(INDEX_PRESENCE_STATUS).count(
        keyRange.only(['present', 'matched']),
      ) as IDBRequest<number>
      unmatchedReq = store.index(INDEX_PRESENCE_STATUS).count(
        keyRange.only(['present', 'unmatched']),
      ) as IDBRequest<number>
      failedReq = store.index(INDEX_PRESENCE_STATUS).count(
        keyRange.only(['present', 'failed']),
      ) as IDBRequest<number>
      pendingRetryReq = store.index(INDEX_PENDING_RETRY).count(
        keyRange.bound(['present', '', 1], ['present', MAX_STRING_KEY, 1]),
      ) as IDBRequest<number>
    }
    const [totalFiles, missingFiles, matched, unmatched, failed, pendingRetry] = await Promise.all([
      countReq(totalReq),
      countReq(missingReq),
      countReq(matchedReq),
      countReq(unmatchedReq),
      countReq(failedReq),
      countReq(pendingRetryReq),
    ])
    const presentFiles = Math.max(0, totalFiles - missingFiles)
    const pending = Math.max(0, presentFiles - matched - unmatched - failed)
    return {
      totalFiles,
      presentFiles,
      missingFiles,
      matched,
      unmatched,
      failed,
      pending,
      processed: matched + unmatched + failed,
      pendingRetry,
    }
  }

  private async fetchRecordsByKeys(
    db: IDBDatabase,
    keys: readonly MediaKey[],
  ): Promise<Map<MediaKey, MediaRecordRow>> {
    const result = new Map<MediaKey, MediaRecordRow>()
    if (keys.length === 0)
      return result
    const tx = db.transaction([IDB_STORE_RECORDS], 'readonly')
    const store = tx.objectStore(IDB_STORE_RECORDS)
    const rows = await Promise.all(
      keys.map(key =>
        requestToPromise(
          store.get(key) as IDBRequest<MediaRecordRow | undefined>,
          `Failed to read media record "${key}" from IndexedDB.`,
        ),
      ),
    )
    for (const row of rows) {
      if (row)
        result.set(row.mediaKey, row)
    }
    return result
  }

  private async fetchAuditRowsForBindings(
    db: IDBDatabase,
    bindings: readonly MediaBinding[],
    sourceId?: SourceId,
  ): Promise<AuditRow[]> {
    if (bindings.length === 0)
      return []
    const keys = [...new Set(
      bindings
        .map(binding => binding.mediaKey)
        .filter((key): key is MediaKey => Boolean(key)),
    )]
    const tx = db.transaction([IDB_STORE_RECORDS, IDB_STORE_MANUAL_OVERRIDES], 'readonly')
    const recordsStore = tx.objectStore(IDB_STORE_RECORDS)
    const overridesStore = tx.objectStore(IDB_STORE_MANUAL_OVERRIDES)
    const keyRange = this.requireKeyRange()
    const overrideRowsReq = sourceId !== undefined
      ? overridesStore.index(INDEX_SOURCE_ID).getAll(keyRange.only(sourceId))
      : overridesStore.getAll()
    const [recordRows, overrideRows] = await Promise.all([
      Promise.all(keys.map(key => requestToPromise(
        recordsStore.get(key) as IDBRequest<MediaRecordRow | undefined>,
        `Failed to read media record "${key}" for audit from IndexedDB.`,
      ))),
      requestToPromise(
        overrideRowsReq as IDBRequest<IdbOverrideRow[]>,
        'Failed to read manual overrides for audit from IndexedDB.',
      ),
    ])
    const recordMap = new Map<MediaKey, MediaRecordRow>()
    for (const row of recordRows) {
      if (row)
        recordMap.set(row.mediaKey, row)
    }
    const overrideMap = new Map<FileUid, ManualOverride>()
    for (const row of overrideRows)
      overrideMap.set(row.fileUid, row.override)
    return bindings.map(binding =>
      buildAuditRow(
        binding,
        binding.mediaKey ? recordMap.get(binding.mediaKey) : undefined,
        overrideMap.get(binding.fileUid),
      ),
    )
  }

  private async collectScrapedBindingsPage(
    db: IDBDatabase,
    indexName: string,
    range: IDBKeyRange,
    scrapedAtKeyIndex: number,
    offset: number,
    limit: number,
  ): Promise<MediaBinding[]> {
    if (limit <= 0)
      return []
    return await new Promise<MediaBinding[]>((resolve, reject) => {
      const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
      const index = tx.objectStore(IDB_STORE_BINDINGS).index(indexName)
      const req = index.openCursor(range, 'prev')
      const ordered: MediaBinding[] = []
      let groupTimestamp: number | undefined
      let group: MediaBinding[] = []
      let settled = false
      const flush = () => {
        if (!group.length)
          return
        if (group.length > 1)
          group.sort((a, b) => a.fileSnapshot.name.localeCompare(b.fileSnapshot.name))
        for (const binding of group)
          ordered.push(binding)
        group = []
      }
      const finish = () => {
        if (settled)
          return
        settled = true
        flush()
        resolve(ordered.slice(offset, offset + limit))
      }
      req.onsuccess = () => {
        if (settled)
          return
        const cursor = req.result
        if (!cursor) {
          finish()
          return
        }
        const key = cursor.key as unknown as unknown[]
        const ts = Number(key[scrapedAtKeyIndex] ?? 0)
        if (groupTimestamp === undefined)
          groupTimestamp = ts
        if (ts !== groupTimestamp) {
          flush()
          groupTimestamp = ts
          if (ordered.length >= offset + limit) {
            settled = true
            resolve(ordered.slice(offset, offset + limit))
            return
          }
        }
        group.push(fromIdbBindingRow(cursor.value as IdbBindingRow))
        cursor.continue()
      }
      req.onerror = () => {
        if (!settled) {
          settled = true
          reject(toError(req.error, 'Failed to scan audit bindings from IndexedDB.'))
        }
      }
    })
  }

  private async queryAuditGeneral(
    db: IDBDatabase,
    query: AuditQuery,
    counts: LibraryCounts,
    offset: number,
    limit: number,
    keyword: string,
  ): Promise<AuditQueryResult> {
    const keyRange = this.requireKeyRange()
    const tx = db.transaction([IDB_STORE_BINDINGS], 'readonly')
    const store = tx.objectStore(IDB_STORE_BINDINGS)
    const bindingRows = await requestToPromise(
      query.sourceId !== undefined
        ? store.index(INDEX_SOURCE_ID).getAll(keyRange.only(query.sourceId)) as IDBRequest<IdbBindingRow[]>
        : store.getAll() as IDBRequest<IdbBindingRow[]>,
      'Failed to read bindings for audit from IndexedDB.',
    )
    const bindings = bindingRows.map(fromIdbBindingRow)

    const filtered: MediaBinding[] = []
    for (const binding of bindings) {
      if (query.sourceId !== undefined && binding.sourceId !== query.sourceId)
        continue
      if (query.presence && query.presence !== 'all' && binding.presence !== query.presence)
        continue
      if (query.status && query.status !== 'all' && binding.status !== query.status)
        continue
      if (query.mediaType && binding.parsedIdentity.category !== query.mediaType)
        continue
      if (query.contentChangedOnly && !binding.contentChangedWarning)
        continue
      filtered.push(binding)
    }

    let finalFiltered = filtered
    if (keyword) {
      const keys = [...new Set(
        filtered
          .map(binding => binding.mediaKey)
          .filter((key): key is MediaKey => Boolean(key)),
      )]
      const recordMap = await this.fetchRecordsByKeys(db, keys)
      finalFiltered = filtered.filter((binding) => {
        const record = binding.mediaKey ? recordMap.get(binding.mediaKey) : undefined
        const hay = [
          binding.fileSnapshot.name,
          binding.fileSnapshot.path ?? '',
          binding.parsedIdentity.title ?? '',
          binding.parsedIdentity.javCode ?? '',
          record?.title ?? '',
          binding.failureReason ?? '',
          binding.edition ?? '',
        ].join(' ').toLowerCase()
        return hay.includes(keyword)
      })
    }

    finalFiltered.sort((a, b) =>
      (b.scrapedAtMs ?? 0) - (a.scrapedAtMs ?? 0)
      || a.fileSnapshot.name.localeCompare(b.fileSnapshot.name),
    )
    const total = finalFiltered.length
    const page = finalFiltered.slice(offset, offset + limit)
    const rows = await this.fetchAuditRowsForBindings(db, page, query.sourceId)
    return { rows, total, counts }
  }

  private async collectRecentMatchedFallback(
    db: IDBDatabase,
    bindings: Iterable<MediaBinding>,
    want: number,
    sourceId?: SourceId,
  ): Promise<RecentMatchedItem[]> {
    const keys = new Set<MediaKey>()
    const collected: MediaBinding[] = []
    for (const binding of bindings) {
      if (sourceId !== undefined && binding.sourceId !== sourceId)
        continue
      if (binding.presence !== 'present' || binding.status !== 'matched' || !binding.mediaKey)
        continue
      collected.push(binding)
      keys.add(binding.mediaKey)
    }
    const recordMap = new Map<MediaKey, MediaRecordRow>()
    const allKeys = [...keys]
    const batchSize = Math.max(16, want * 4)
    for (let index = 0; index < allKeys.length; index += batchSize) {
      const records = await this.fetchRecordsByKeys(db, allKeys.slice(index, index + batchSize))
      for (const [key, record] of records)
        recordMap.set(key, record)
    }
    return buildRecentMatchedFromBindings(
      collected,
      key => (key ? recordMap.get(key) : undefined),
      want,
      sourceId,
    )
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
      openReq.onupgradeneeded = (event) => {
        const db = openReq.result
        const upgradeTx = openReq.transaction
        const oldVersion = (event as IDBVersionChangeEvent | undefined)?.oldVersion ?? 0

        const ensureStore = (name: string, keyPath: string): IDBObjectStore | undefined => {
          if (!db.objectStoreNames.contains(name))
            return db.createObjectStore(name, { keyPath })
          if (upgradeTx)
            return upgradeTx.objectStore(name)
          return undefined
        }
        const ensureIndex = (
          store: IDBObjectStore | undefined,
          name: string,
          keyPath: string | string[],
          unique = false,
        ) => {
          if (!store)
            return
          if (store.indexNames?.contains?.(name))
            return
          try {
            store.createIndex(name, keyPath, { unique })
          }
          catch {
            // Index already created by an earlier upgrade step.
          }
        }

        const bindingsStore = ensureStore(IDB_STORE_BINDINGS, 'fileUid')
        const overridesStore = ensureStore(IDB_STORE_MANUAL_OVERRIDES, 'fileUid')
        const recordsStore = ensureStore(IDB_STORE_RECORDS, 'mediaKey')
        ensureStore(IDB_STORE_CURSORS, 'sourceId')
        ensureStore(IDB_STORE_SETTINGS, 'key')

        const createNewIndexes = () => {
          ensureIndex(bindingsStore, INDEX_SOURCE_ID, 'sourceId')
          ensureIndex(bindingsStore, INDEX_MEDIA_KEY, 'mediaKey')
          ensureIndex(bindingsStore, INDEX_STATUS, 'status')
          ensureIndex(bindingsStore, INDEX_PRESENCE, 'presence')
          ensureIndex(bindingsStore, INDEX_PRESENCE_STATUS, ['presence', 'status'])
          ensureIndex(bindingsStore, INDEX_SOURCE_PRESENCE_STATUS, ['sourceId', 'presence', 'status'])
          ensureIndex(bindingsStore, INDEX_PENDING_RETRY, ['presence', 'sourceId', PENDING_RETRY_FLAG_FIELD])
          ensureIndex(bindingsStore, INDEX_RECENT_SOURCE, ['sourceId', 'status', 'presence', 'scrapedAtMs', 'mediaKey'])
          ensureIndex(bindingsStore, INDEX_SOURCE_PRESENCE_SCRAPED, ['sourceId', 'presence', 'scrapedAtMs'])
          ensureIndex(bindingsStore, INDEX_SOURCE_PRESENCE_STATUS_SCRAPED, ['sourceId', 'presence', 'status', 'scrapedAtMs'])

          ensureIndex(overridesStore, INDEX_SOURCE_ID, 'sourceId')
          ensureIndex(overridesStore, INDEX_MEDIA_KEY, 'mediaKey')

          ensureIndex(recordsStore, INDEX_DEDUPE_QUERY_KEY, 'dedupeQueryKey')
        }

        /** v2 -> v3：旧绑定没有数值型 pendingRetry 索引字段，用单次 getAll 批量补标记，避免逐行游标事件拖慢升级 */
        const needsPendingMigration = oldVersion > 0 && oldVersion < 3
          && bindingsStore !== undefined
          && typeof bindingsStore.getAll === 'function'
        if (needsPendingMigration) {
          let indexesCreated = false
          const createIndexesOnce = () => {
            if (indexesCreated)
              return
            indexesCreated = true
            createNewIndexes()
          }
          try {
            const allReq = bindingsStore!.getAll() as IDBRequest<IdbBindingRow[]>
            allReq.onsuccess = () => {
              const rows = allReq.result
              for (const row of rows) {
                if (row.pendingRetry && row._pendingRetryFlag !== 1)
                  bindingsStore!.put({ ...row, _pendingRetryFlag: 1 })
              }
              createIndexesOnce()
            }
            allReq.onerror = () => {
              try {
                createIndexesOnce()
              }
              catch {
                // ignore
              }
            }
          }
          catch {
            createIndexesOnce()
          }
        }
        else {
          createNewIndexes()
        }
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
