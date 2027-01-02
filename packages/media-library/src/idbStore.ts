import type { FileUid, SourceId } from '@115master/file-index'
import type { MovieSourceEntry, MovieSourceResult } from '@115master/movie-source'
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
  MediaRecordArtwork,
  MediaRecordRow,
  RecentMatchedItem,
} from './types.ts'
import { areMovieCodesEquivalent, normalizeMovieCodeKey } from '@115master/movie-code'
import { getMovieAvNumber, isLibreDmmCompatibleFile } from '@115master/movie-source'
import { buildMediaRecordFromResult, groupFieldSources, isPersistableImageUrl, normalizeRatings, recordFieldOwners } from './recordBuilder.ts'
import {
  adjustBindingCounts,
  buildAuditRow,
  buildAuditSearchText,
  buildMediaVersionGroup,
  buildRecentMatchedFromBindings,
  cloneOverride,
  cloneRecord,
  collectReferencedMediaKeys,
  computeCountsFromBindings,
  matchesQueue,
  normalizeLibraryCounts,
} from './utils.ts'

export function needsJavDbRating(record: MediaRecordRow): boolean {
  return record.mediaType === 'jav' && Boolean(record.ids.javCode) && record.sources.includes('JavDB')
    && !record.javDbRatingChecked && record.primaryRating === undefined && !record.ratings.length
}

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

const DB_VERSION = 6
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
  return binding.pendingRetry
    ? { ...binding, _pendingRetryFlag: 1 }
    : binding
}

function fromIdbBindingRow(row: IdbBindingRow): MediaBinding {
  const { _pendingRetryFlag: _flag, ...binding } = row
  return binding
}

const SUMMARY_KEY = 'bindingSummary'
const HOME_KEY = 'homeIndex'
const RANKS_KEY = 'homeRanks'

export interface HomeRank {
  mediaKey: MediaKey
  title: string
  addedAtMs: number
  rating?: number
}

export interface HomePreview {
  sourceId: SourceId
  storeIncarnation: string
  headSeq: number
  total: number
  highRated: number
  keys: MediaKey[]
}

interface HomeIndex {
  revision: number
  dirty: MediaKey[]
  preview?: HomePreview
}

function homeRequest(tx: IDBTransaction) {
  return tx.objectStore(IDB_STORE_SETTINGS).get(HOME_KEY) as IDBRequest<HomeIndex | undefined>
}

/** 与绑定和影片同事务记下受影响的组。大批量导入只使快照失效，不无限累积变更。 */
function markHomeChanged(tx: IDBTransaction, keys?: Iterable<MediaKey>) {
  const request = homeRequest(tx)
  request.onsuccess = () => {
    const previous = request.result
    const revision = (previous?.revision ?? 0) + 1
    const store = tx.objectStore(IDB_STORE_SETTINGS)
    if (keys && previous?.preview) {
      const dirty = new Set([...previous.dirty, ...keys])
      if (dirty.size <= 256) {
        store.put({ key: HOME_KEY, revision, dirty: [...dirty], preview: previous.preview })
        return
      }
    }
    store.put({ key: HOME_KEY, revision, dirty: [] })
    if (previous?.preview || !keys)
      store.delete(RANKS_KEY)
  }
}

interface BindingSummary {
  key: typeof SUMMARY_KEY
  counts: LibraryCounts
  bySource: Map<SourceId, { counts: LibraryCounts, unindexedRecent: number }>
}

function emptySummary(): BindingSummary {
  return { key: SUMMARY_KEY, counts: computeCountsFromBindings([]), bySource: new Map() }
}

function normalizeSummary(raw: BindingSummary | undefined): BindingSummary {
  if (!raw)
    return emptySummary()
  const bySource = new Map<SourceId, { counts: LibraryCounts, unindexedRecent: number }>()
  const rawBySource = raw.bySource
  if (rawBySource instanceof Map) {
    for (const [sourceId, entry] of rawBySource) {
      bySource.set(sourceId, {
        counts: normalizeLibraryCounts(entry?.counts),
        unindexedRecent: entry?.unindexedRecent ?? 0,
      })
    }
  }
  return {
    key: SUMMARY_KEY,
    counts: normalizeLibraryCounts(raw.counts),
    bySource,
  }
}

function adjustSummary(summary: BindingSummary, binding: MediaBinding, delta: 1 | -1) {
  let source = summary.bySource.get(binding.sourceId)
  if (!source) {
    source = { counts: computeCountsFromBindings([]), unindexedRecent: 0 }
    summary.bySource.set(binding.sourceId, source)
  }
  adjustBindingCounts(summary.counts, binding, delta)
  adjustBindingCounts(source.counts, binding, delta)
  const time = binding.scrapedAtMs
  const indexed = binding.mediaKey && time !== undefined && time >= 0 && time <= MAX_NUMERIC_KEY
  if (binding.status === 'matched' && binding.presence === 'present' && !indexed)
    source.unindexedRecent += delta
  if (!source.counts.totalFiles)
    summary.bySource.delete(binding.sourceId)
}

function summaryRequest(tx: IDBTransaction) {
  return tx.objectStore(IDB_STORE_SETTINGS).get(SUMMARY_KEY) as IDBRequest<BindingSummary | undefined>
}

function writeBindings(tx: IDBTransaction, changes: readonly (MediaBinding | FileUid)[], recordKey?: MediaKey) {
  const dirty = new Set<MediaKey>()
  if (recordKey)
    dirty.add(recordKey)
  if (!changes.length) {
    if (recordKey)
      markHomeChanged(tx, dirty)
    return
  }
  const store = tx.objectStore(IDB_STORE_BINDINGS)
  const summary = summaryRequest(tx)
  let current: BindingSummary
  summary.onsuccess = () => {
    current = normalizeSummary(summary.result)
  }
  let remaining = changes.length
  try {
    for (const change of changes) {
      const uid = typeof change === 'string' ? change : change.fileUid
      const next = typeof change === 'string' ? undefined : { ...change }
      const previous = store.get(uid) as IDBRequest<MediaBinding | undefined>
      previous.onsuccess = () => {
        if (previous.result)
          adjustSummary(current, previous.result, -1)
        if (next)
          adjustSummary(current, next, 1)
        if (previous.result?.mediaKey && previous.result.presence === 'present')
          dirty.add(previous.result.mediaKey)
        if (next?.mediaKey && next.presence === 'present')
          dirty.add(next.mediaKey)
        if (--remaining === 0) {
          tx.objectStore(IDB_STORE_SETTINGS).put(current)
          if (dirty.size)
            markHomeChanged(tx, dirty)
        }
      }
      if (next)
        store.put(toIdbBindingRow(next))
      else
        store.delete(uid)
    }
  }
  catch (error) {
    // put 遇到不可克隆的数据会同步抛错，必须撤销已排队的写入和计数。
    tx.abort()
    throw error
  }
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

  async getVersionGroups(sourceId: SourceId, keys: readonly MediaKey[]) {
    if (!keys.length)
      return []
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_BINDINGS, IDB_STORE_RECORDS])
    const index = tx.objectStore(IDB_STORE_BINDINGS).index(INDEX_MEDIA_KEY)
    const [records, rows] = await Promise.all([
      this.fetchRecordsByKeys(tx, keys),
      Promise.all(keys.map(key => requestToPromise(
        index.getAll(this.requireKeyRange().only(key)) as IDBRequest<IdbBindingRow[]>,
        'Failed to read version group.',
      ))),
    ])
    return keys.flatMap((key, i) => {
      const bindings = rows[i]!.filter(row => row.sourceId === sourceId && row.presence === 'present')
        .sort((a, b) => a.fileUid.localeCompare(b.fileUid))
      return bindings.length ? [buildMediaVersionGroup(key, bindings, records.get(key))] : []
    })
  }

  async getHomeIndex(): Promise<HomeIndex> {
    const db = await this.getDb()
    return await requestToPromise(homeRequest(db.transaction(IDB_STORE_SETTINGS)), 'Failed to read home index.')
      ?? { revision: 0, dirty: [] }
  }

  async getHomeRanks(): Promise<HomeRank[] | undefined> {
    const db = await this.getDb()
    const request = db.transaction(IDB_STORE_SETTINGS).objectStore(IDB_STORE_SETTINGS).get(RANKS_KEY)
    const row = await requestToPromise(request as IDBRequest<{ ranks: HomeRank[] } | undefined>, 'Failed to read home ranks.')
    return row?.ranks
  }

  async saveHomeIndex(revision: number, preview: HomePreview, ranks: HomeRank[]): Promise<boolean> {
    const db = await this.getDb()
    const tx = db.transaction(IDB_STORE_SETTINGS, 'readwrite')
    const request = homeRequest(tx)
    let saved = false
    request.onsuccess = () => {
      // 跨标签页读取期间若有写入，保留新一轮变更，禁止旧结果覆盖。
      if ((request.result?.revision ?? 0) !== revision)
        return
      const store = tx.objectStore(IDB_STORE_SETTINGS)
      store.put({ key: RANKS_KEY, ranks })
      store.put({ key: HOME_KEY, revision: revision + 1, preview, dirty: [] })
      saved = true
    }
    await waitTransactionComplete(tx, 'Failed to save home index.')
    return saved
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
    const tx = db.transaction([IDB_STORE_BINDINGS, IDB_STORE_SETTINGS], 'readwrite')
    writeBindings(tx, bindings)
    await waitTransactionComplete(tx, 'Failed to upsert bindings to IndexedDB.')
  }

  async deleteBindings(fileUids: readonly FileUid[]): Promise<void> {
    if (fileUids.length === 0)
      return
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_BINDINGS, IDB_STORE_SETTINGS], 'readwrite')
    writeBindings(tx, fileUids)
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
    const tx = db.transaction([IDB_STORE_RECORDS, IDB_STORE_SETTINGS], 'readwrite')
    const next = cloneRecord(record)
    if (next.unreferencedSinceMs === undefined)
      delete next.unreferencedSinceMs
    tx.objectStore(IDB_STORE_RECORDS).put(next)
    markHomeChanged(tx, [record.mediaKey])
    await waitTransactionComplete(tx, `Failed to upsert record "${record.mediaKey}" to IndexedDB.`)
  }

  async replaceJavArtwork(
    previous: MediaRecordRow,
    kind: 'poster' | 'backdrop',
    artwork: MediaRecordArtwork,
    signal: AbortSignal,
    origin?: MovieSourceEntry,
  ): Promise<boolean> {
    if (!isPersistableImageUrl(artwork.url))
      return false
    return this.patchJavRecord(previous, signal, (current) => {
      const expected = previous[kind]
      const actual = current[kind]
      if (expected?.url !== actual?.url || expected?.source !== actual?.source || expected?.referer !== actual?.referer
        || (actual?.url === artwork.url && actual.source === artwork.source && actual.referer === artwork.referer)) {
        return
      }
      const owners = recordFieldOwners(current)
      owners.set(kind, origin?.id === artwork.source ? origin : undefined)
      return { ...current, [kind]: artwork, fieldSources: groupFieldSources(owners) }
    })
  }

  async completeJavDbRating(previous: MediaRecordRow, result: MovieSourceResult, signal: AbortSignal): Promise<boolean> {
    const { movie, provider } = result
    const code = normalizeMovieCodeKey(previous.ids.javCode)
    if (!needsJavDbRating(previous) || !code || provider.id !== 'JavDB' || !movie.title
      || normalizeMovieCodeKey(getMovieAvNumber(movie)) !== code) {
      return false
    }
    if (previous.detailUrl && (!provider.detailUrl || !URL.canParse(previous.detailUrl) || !URL.canParse(provider.detailUrl)
      || new URL(previous.detailUrl).pathname.replace(/\/$/, '') !== new URL(provider.detailUrl).pathname.replace(/\/$/, ''))) {
      return false
    }

    const rating = normalizeRatings(movie, 'JavDB')
    return this.patchJavRecord(previous, signal, (current, bindings) => {
      if (!needsJavDbRating(current) || !bindings.some(row => row.status === 'matched' && row.matchedSource === 'JavDB' && !row.pendingRetry))
        return
      if (rating.primaryRating === undefined)
        return { ...current, javDbRatingChecked: true }
      const owners = recordFieldOwners(current)
      owners.set('primaryRating', provider)
      return { ...current, ...rating, fieldSources: groupFieldSources(owners) }
    })
  }

  async commitRecordRefresh(
    previous: MediaRecordRow,
    binding: MediaBinding,
    override: ManualOverride | undefined,
    record: MediaRecordRow,
    changed: boolean,
    signal: AbortSignal,
  ): Promise<boolean> {
    const db = await this.getDb()
    signal.throwIfAborted()
    const tx = db.transaction([IDB_STORE_RECORDS, IDB_STORE_BINDINGS, IDB_STORE_MANUAL_OVERRIDES, IDB_STORE_SETTINGS], 'readwrite')
    const complete = waitTransactionComplete(tx, 'Failed to save refreshed media record.')
    void complete.catch(() => {})
    const abort = () => {
      try {
        tx.abort()
      }
      catch {}
    }
    signal.addEventListener('abort', abort, { once: true })
    try {
      const records = tx.objectStore(IDB_STORE_RECORDS)
      const [current, linked, manual] = await Promise.all([
        requestToPromise(records.get(previous.mediaKey) as IDBRequest<MediaRecordRow | undefined>, 'Failed to read current media record.'),
        requestToPromise(tx.objectStore(IDB_STORE_BINDINGS).get(binding.fileUid) as IDBRequest<IdbBindingRow | undefined>, 'Failed to read current film binding.'),
        requestToPromise(tx.objectStore(IDB_STORE_MANUAL_OVERRIDES).get(binding.fileUid) as IDBRequest<IdbOverrideRow | undefined>, 'Failed to read current manual correction.'),
      ])
      signal.throwIfAborted()
      if (!current || JSON.stringify(current) !== JSON.stringify(previous)
        || !linked || linked.presence !== 'present' || linked.status !== 'matched'
        || linked.mediaKey !== previous.mediaKey || linked.sourceId !== binding.sourceId
        || JSON.stringify(linked.fileSnapshot) !== JSON.stringify(binding.fileSnapshot)
        || JSON.stringify(manual?.override) !== JSON.stringify(override)) {
        await complete
        return false
      }
      records.put(cloneRecord(record))
      if (changed)
        markHomeChanged(tx, [record.mediaKey])
      await complete
      return true
    }
    finally {
      signal.removeEventListener('abort', abort)
    }
  }

  async completeLibreDmmFields(previous: MediaRecordRow, previousBinding: MediaBinding, result: MovieSourceResult, signal: AbortSignal): Promise<boolean> {
    const reference = result.extra?.libreDmm
    if (result.provider.id !== 'LibreDMM' || !reference
      || !areMovieCodesEquivalent(previous.ids.javCode, getMovieAvNumber(result.movie))
      || !areMovieCodesEquivalent(previous.ids.javCode, reference.code)) {
      return false
    }
    return this.patchJavRecord(previous, signal, (current, bindings) => {
      const binding = bindings.find(row => row.fileUid === previousBinding.fileUid && row.status === 'matched' && !row.pendingRetry
        && areMovieCodesEquivalent(row.parsedIdentity.javCode, current.ids.javCode))
      if (!binding || JSON.stringify(binding.fileSnapshot) !== JSON.stringify(previousBinding.fileSnapshot)
        || !isLibreDmmCompatibleFile(binding.fileSnapshot.name)
        || (current.libreDmm && (current.libreDmm.fetchedAtMs >= reference.fetchedAtMs
          || current.libreDmm.workId !== reference.workId || current.libreDmm.productId !== reference.productId))) {
        return
      }

      const { movie } = result
      const supplement: MovieSourceResult = {
        ...result,
        provider: { ...result.provider, detailUrl: undefined },
        fieldSources: {
          ...result.fieldSources,
          ...Object.fromEntries([
            'plot',
            'year',
            'premiered',
            'runtime',
            'actors',
            'directors',
            'studios',
            'sets',
            'publisher',
            'genres',
            'poster',
            'landscape',
            'fanart',
            'primaryRating',
          ].map(field => [field, result.provider])),
        },
        movie: {
          plot: current.plot ? undefined : movie.plot,
          year: current.year === undefined ? movie.year : undefined,
          premiered: current.releaseDate ? undefined : movie.premiered,
          runtime: current.durationSec === undefined ? movie.runtime : undefined,
          actors: current.actors.length || current.actorNames.length ? undefined : movie.actors,
          directors: current.directors.length ? undefined : movie.directors,
          studios: current.studio ? undefined : movie.studios,
          sets: current.seriesName ? undefined : movie.sets,
          genres: current.genres.length ? undefined : movie.genres,
          art: {
            poster: current.poster ? undefined : movie.art?.poster,
            landscape: current.backdrop ? undefined : movie.art?.landscape,
            fanart: current.stills.length ? undefined : movie.art?.fanart,
          },
          ratings: current.primaryRating === undefined ? movie.ratings : undefined,
        },
        extra: { ...result.extra, publishers: current.publisher ? undefined : result.extra?.publishers },
      }
      return buildMediaRecordFromResult(binding, supplement, Math.max(Date.now(), current.updatedAtMs + 1), current)
    })
  }

  async commitMatch(record: MediaRecordRow, bindings: readonly MediaBinding[], scrapeStartedAtMs?: number): Promise<MediaRecordRow | void> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_RECORDS, IDB_STORE_BINDINGS, IDB_STORE_SETTINGS], 'readwrite')
    const records = tx.objectStore(IDB_STORE_RECORDS)
    const complete = waitTransactionComplete(tx, `Failed to atomically commit match "${record.mediaKey}" in IndexedDB.`)
    void complete.catch(() => {})
    const current = scrapeStartedAtMs === undefined
      ? undefined
      : await requestToPromise(records.get(record.mediaKey) as IDBRequest<MediaRecordRow | undefined>, 'Failed to check the current media record.')
    const keepRefreshed = scrapeStartedAtMs !== undefined && current?.refreshedAtMs !== undefined && current.refreshedAtMs >= scrapeStartedAtMs
    const savedWork = current?.libreDmm
    const incomingWork = record.libreDmm
    const staleLibreDmm = savedWork && incomingWork && (savedWork.fetchedAtMs > incomingWork.fetchedAtMs
      || savedWork.productId !== incomingWork.productId || savedWork.workId !== incomingWork.workId)
    const keepCurrent = Boolean(keepRefreshed || staleLibreDmm)
    const nextRecord = cloneRecord(keepCurrent && current ? current : record)
    delete nextRecord.unreferencedSinceMs
    records.put(nextRecord)
    writeBindings(tx, bindings, record.mediaKey)
    await complete
    if (keepCurrent)
      return nextRecord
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
    return this.readCounts(db.transaction(IDB_STORE_SETTINGS), sourceId)
  }

  /** 仅取未入库文件的搜索字段，不按文件回查影片或覆盖项。 */
  async listUnmatchedFiles(sourceId: SourceId) {
    const db = await this.getDb()
    const index = db.transaction(IDB_STORE_BINDINGS).objectStore(IDB_STORE_BINDINGS).index(INDEX_SOURCE_PRESENCE_STATUS)
    const groups = await Promise.all((['unmatched', 'failed', 'pending'] as const).map(async (status) => {
      const request: IDBRequest<IdbBindingRow[]> = index.getAll([sourceId, 'present', status])
      const rows = await requestToPromise(request, 'Failed to read unmatched files.')
      return rows.map(row => ({
        fileUid: row.fileUid,
        fileName: row.fileSnapshot.name,
        parentNativeId: row.fileSnapshot.parentNativeId,
        status,
        ignored: status === 'unmatched' && !matchesQueue(row, 'issues'),
        pendingRetry: row.pendingRetry,
        waitingForSource: row.waitingForSource,
        retryNotBeforeMs: row.retryNotBeforeMs,
        title: row.parsedIdentity.title,
        year: row.parsedIdentity.year,
      }))
    }))
    return groups.flat()
  }

  async queryAudit(query: AuditQuery): Promise<AuditQueryResult> {
    const db = await this.getDb()
    const tx = db.transaction([IDB_STORE_BINDINGS, IDB_STORE_SETTINGS, IDB_STORE_RECORDS, IDB_STORE_MANUAL_OVERRIDES])
    const counts = await this.readCounts(tx, query.sourceId)
    const offset = Math.max(0, Math.floor(query.offset || 0))
    const limit = Math.max(1, Math.floor(query.limit || 50))
    const keyword = query.keyword?.trim().toLowerCase() ?? ''
    const status = query.status && query.status !== 'all' ? query.status : undefined
    if (query.sourceId !== undefined && query.presence === 'present' && !keyword && !query.queue && !query.mediaType && !query.contentChangedOnly) {
      const total = status ? counts[status] : counts.presentFiles
      if (offset >= total)
        return { rows: [], total, counts }
      const prefix = status ? [query.sourceId, 'present', status] : [query.sourceId, 'present']
      const index = status ? INDEX_SOURCE_PRESENCE_STATUS_SCRAPED : INDEX_SOURCE_PRESENCE_SCRAPED
      const range = this.requireKeyRange().bound([...prefix, 0], [...prefix, MAX_NUMERIC_KEY], true)
      const page = await this.collectScrapedBindingsPage(tx, index, range, prefix.length, offset, limit)
      if (page.length === Math.min(limit, total - offset)) {
        const rows = await this.fetchAuditRowsForBindings(tx, page)
        return { rows, total, counts }
      }
    }
    return this.queryAuditGeneral(tx, query, counts, offset, limit, keyword)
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
    const summary = await requestToPromise(summaryRequest(db.transaction(IDB_STORE_SETTINGS)), 'Failed to read recent coverage.')
    if (summary?.bySource.get(sourceId)?.unindexedRecent) {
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
        const records = await this.fetchRecordsByKeys(db.transaction(IDB_STORE_RECORDS), batch.items.map(item => item.mediaKey))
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
        [IDB_STORE_BINDINGS, IDB_STORE_MANUAL_OVERRIDES, IDB_STORE_RECORDS, IDB_STORE_SETTINGS],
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

        if (result.purgedBindings) {
          const summary = emptySummary()
          for (const binding of survivingBindings)
            adjustSummary(summary, binding, 1)
          tx.objectStore(IDB_STORE_SETTINGS).put(summary)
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
        [IDB_STORE_BINDINGS, IDB_STORE_MANUAL_OVERRIDES, IDB_STORE_RECORDS, IDB_STORE_CURSORS, IDB_STORE_SETTINGS],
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
      markHomeChanged(tx)
      tx.objectStore(IDB_STORE_SETTINGS).delete(SUMMARY_KEY)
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

  /** 在同一事务内核对现有匹配，只修改补查字段，不回写网络请求前的快照。 */
  private async patchJavRecord(
    previous: MediaRecordRow,
    signal: AbortSignal,
    patch: (current: MediaRecordRow, present: MediaBinding[]) => MediaRecordRow | undefined,
  ): Promise<boolean> {
    const db = await this.getDb()
    signal.throwIfAborted()
    if (previous.mediaType !== 'jav' || !previous.ids.javCode)
      return false

    const tx = db.transaction([IDB_STORE_RECORDS, IDB_STORE_BINDINGS, IDB_STORE_SETTINGS], 'readwrite')
    const complete = waitTransactionComplete(tx, 'Failed to patch media record.')
    void complete.catch(() => {})
    const abort = () => {
      try {
        tx.abort()
      }
      catch {}
    }
    signal.addEventListener('abort', abort, { once: true })
    try {
      const records = tx.objectStore(IDB_STORE_RECORDS)
      const current = await requestToPromise(
        records.get(previous.mediaKey) as IDBRequest<MediaRecordRow | undefined>,
        'Failed to read current media record.',
      )
      if (!current || current.mediaType !== 'jav' || current.ids.javCode !== previous.ids.javCode
        || current.scrapedAtMs !== previous.scrapedAtMs || current.updatedAtMs !== previous.updatedAtMs
        || current.refreshedAtMs !== previous.refreshedAtMs
        || current.detailUrl !== previous.detailUrl || current.sources[0] !== previous.sources[0]) {
        await complete
        return false
      }
      const bindings = await requestToPromise(
        tx.objectStore(IDB_STORE_BINDINGS).index(INDEX_MEDIA_KEY).getAll(this.requireKeyRange().only(previous.mediaKey)) as IDBRequest<IdbBindingRow[]>,
        'Failed to check media ownership.',
      )
      signal.throwIfAborted()
      const present = bindings.filter(row => row.presence === 'present')
      const next = present.length && patch(current, present)
      if (!next) {
        await complete
        return false
      }
      records.put(next)
      markHomeChanged(tx, [current.mediaKey])
      await complete
      return true
    }
    finally {
      signal.removeEventListener('abort', abort)
    }
  }

  private async readCounts(tx: IDBTransaction, sourceId?: SourceId): Promise<LibraryCounts> {
    const summary = await requestToPromise(summaryRequest(tx), 'Failed to read binding counts from IndexedDB.')
    const counts = sourceId === undefined ? summary?.counts : summary?.bySource.get(sourceId)?.counts
    return normalizeLibraryCounts(counts)
  }

  private async fetchRecordsByKeys(
    tx: IDBTransaction,
    keys: readonly MediaKey[],
  ): Promise<Map<MediaKey, MediaRecordRow>> {
    const result = new Map<MediaKey, MediaRecordRow>()
    if (keys.length === 0)
      return result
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

  private async fetchAuditRowsForBindings(tx: IDBTransaction, bindings: readonly MediaBinding[]): Promise<AuditRow[]> {
    const keys = [...new Set(bindings.map(binding => binding.mediaKey).filter((key): key is MediaKey => Boolean(key)))]
    const overrides = tx.objectStore(IDB_STORE_MANUAL_OVERRIDES)
    const [records, manual] = await Promise.all([
      this.fetchRecordsByKeys(tx, keys),
      Promise.all(bindings.map(binding => requestToPromise(
        overrides.get(binding.fileUid) as IDBRequest<IdbOverrideRow | undefined>,
        'Failed to read manual override for audit from IndexedDB.',
      ))),
    ])
    return bindings.map((binding, i) => buildAuditRow(
      binding,
      binding.mediaKey ? records.get(binding.mediaKey) : undefined,
      manual[i]?.sourceId === binding.sourceId ? manual[i]?.override : undefined,
    ))
  }

  private async collectScrapedBindingsPage(
    tx: IDBTransaction,
    indexName: string,
    range: IDBKeyRange,
    scrapedAtKeyIndex: number,
    offset: number,
    limit: number,
  ): Promise<MediaBinding[]> {
    return new Promise<MediaBinding[]>((resolve, reject) => {
      const index = tx.objectStore(IDB_STORE_BINDINGS).index(indexName)
      const req = index.openCursor(range, 'prev')
      const page: MediaBinding[] = []
      let skip = offset
      let timestamp: number | undefined
      let group: IdbBindingRow[] = []
      const flush = () => {
        if (group.length > skip) {
          if (group.length > 1) {
            group.sort((a, b) =>
              a.fileSnapshot.name.localeCompare(b.fileSnapshot.name)
              || (a.fileUid < b.fileUid ? -1 : a.fileUid > b.fileUid ? 1 : 0),
            )
          }
          for (let i = skip; i < group.length && page.length < limit; i++)
            page.push(fromIdbBindingRow(group[i]!))
        }
        skip = Math.max(0, skip - group.length)
        group = []
      }
      req.onsuccess = () => {
        const cursor = req.result
        if (!cursor) {
          flush()
          resolve(page)
          return
        }
        const time = Number((cursor.key as IDBValidKey[])[scrapedAtKeyIndex])
        if (timestamp !== time) {
          flush()
          timestamp = time
          if (page.length === limit) {
            resolve(page)
            return
          }
        }
        group.push(cursor.value as IdbBindingRow)
        cursor.continue()
      }
      req.onerror = () => reject(toError(req.error, 'Failed to scan audit bindings from IndexedDB.'))
    })
  }

  private async queryAuditGeneral(
    tx: IDBTransaction,
    query: AuditQuery,
    counts: LibraryCounts,
    offset: number,
    limit: number,
    keyword: string,
  ): Promise<AuditQueryResult> {
    const keyRange = this.requireKeyRange()
    const store = tx.objectStore(IDB_STORE_BINDINGS)
    const read = (request: IDBRequest<IdbBindingRow[]>) => requestToPromise(request, 'Failed to read bindings for audit from IndexedDB.')
    let bindings: IdbBindingRow[]
    if (query.queue && query.sourceId && query.presence === 'present') {
      const index = store.index(INDEX_SOURCE_PRESENCE_STATUS)
      const statuses = query.queue === 'automatic' ? ['failed'] : ['unmatched', 'failed']
      bindings = (await Promise.all(statuses.map(status => read(index.getAll(keyRange.only([query.sourceId!, 'present', status])))))).flat()
    }
    else if (query.sourceId !== undefined && query.presence === 'present' && query.status && query.status !== 'all') {
      bindings = await read(store.index(INDEX_SOURCE_PRESENCE_STATUS).getAll(keyRange.only([query.sourceId, 'present', query.status])))
    }
    else if (query.sourceId !== undefined) {
      bindings = await read(store.index(INDEX_SOURCE_ID).getAll(keyRange.only(query.sourceId)))
    }
    else {
      bindings = await read(store.getAll())
    }

    const filtered: MediaBinding[] = []
    for (const binding of bindings) {
      if (query.sourceId !== undefined && binding.sourceId !== query.sourceId)
        continue
      if (query.presence && query.presence !== 'all' && binding.presence !== query.presence)
        continue
      if (query.status && query.status !== 'all' && binding.status !== query.status)
        continue
      if (!matchesQueue(binding, query.queue))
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
      const recordMap = await this.fetchRecordsByKeys(tx, keys)
      finalFiltered = filtered.filter((binding) => {
        const record = binding.mediaKey ? recordMap.get(binding.mediaKey) : undefined
        return buildAuditSearchText(binding, record).includes(keyword)
      })
    }

    finalFiltered.sort((a, b) =>
      (b.scrapedAtMs ?? 0) - (a.scrapedAtMs ?? 0)
      || a.fileSnapshot.name.localeCompare(b.fileSnapshot.name)
      || (a.fileUid < b.fileUid ? -1 : a.fileUid > b.fileUid ? 1 : 0),
    )
    const total = finalFiltered.length
    const page = finalFiltered.slice(offset, offset + limit)
    const rows = await this.fetchAuditRowsForBindings(tx, page)
    const retryableFailed = query.status === 'failed' && keyword
      ? finalFiltered.filter(binding => matchesQueue(binding, 'manual')).length
      : undefined
    return { rows, total, counts, retryableFailed }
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
      const records = await this.fetchRecordsByKeys(db.transaction(IDB_STORE_RECORDS), allKeys.slice(index, index + batchSize))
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

        if (!oldVersion || !bindingsStore || !upgradeTx) {
          createNewIndexes()
          return
        }
        const summary = emptySummary()
        const batchSize = 2000
        const load = (range?: IDBKeyRange) => {
          const request = bindingsStore.getAll(range, batchSize) as IDBRequest<IdbBindingRow[]>
          request.onsuccess = () => {
            for (const row of request.result) {
              adjustSummary(summary, row, 1)
              if (oldVersion < 3 && row.pendingRetry && row._pendingRetryFlag !== 1)
                bindingsStore.put(toIdbBindingRow(row))
            }
            if (request.result.length === batchSize) {
              const last = request.result[batchSize - 1]!
              load(this.requireKeyRange().bound(last.fileUid, [], true))
              return
            }
            upgradeTx.objectStore(IDB_STORE_SETTINGS).put(summary)
            createNewIndexes()
          }
        }
        load()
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
