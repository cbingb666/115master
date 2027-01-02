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
import { buildAuditSearchText, cloneRecord } from './utils.ts'

export type SqliteParam = string | number | bigint | Uint8Array | null

export interface SqliteStatementLike {
  run: (...params: SqliteParam[]) => unknown
  get: (...params: SqliteParam[]) => unknown
  all: (...params: SqliteParam[]) => unknown[]
}

export interface SqliteDatabaseLike {
  exec: (sql: string) => unknown
  prepare: (sql: string) => SqliteStatementLike
  close?: () => unknown
}

export interface SqliteMediaLibraryStoreOptions {
  /** 是否在初始化时设置 WAL 与 NORMAL 同步模式，默认 true。 */
  configurePragmas?: boolean
}

interface SqliteJsonRow {
  data_json: string
}

interface SqliteUidRow {
  file_uid: string
}

interface SqliteOverrideRow {
  file_uid: string
  source_id: string
  data_json: string
}

interface SqliteCursorRow {
  source_id: string
  store_incarnation: string
  last_seq: number | bigint
  updated_at_ms: number | bigint | null
}

interface SqliteCountsRow {
  total_files: number | bigint | null
  present_files: number | bigint | null
  missing_files: number | bigint | null
  matched: number | bigint | null
  unmatched: number | bigint | null
  failed: number | bigint | null
  pending: number | bigint | null
  pending_retry: number | bigint | null
  queued_failed: number | bigint | null
  ignored: number | bigint | null
  retrying: number | bigint | null
}

interface SqliteAuditJoinedRow {
  binding_json: string
  record_json: string | null
  override_mode: string | null
}

interface SqliteRecordGcRow {
  media_key: string
  unreferenced_since_ms: number | bigint | null
  data_json: string
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS bindings (
  file_uid TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  parent_native_id TEXT,
  file_name TEXT NOT NULL,
  path TEXT,
  presence TEXT NOT NULL,
  missing_at_ms INTEGER,
  category TEXT NOT NULL,
  status TEXT NOT NULL,
  media_key TEXT,
  dedupe_query_key TEXT,
  matched_source TEXT,
  content_changed_warning INTEGER NOT NULL DEFAULT 0,
  pending_retry INTEGER NOT NULL DEFAULT 0,
  retry_count INTEGER NOT NULL DEFAULT 0,
  retry_not_before_ms INTEGER,
  scraped_at_ms INTEGER,
  updated_at_ms INTEGER NOT NULL,
  search_text TEXT NOT NULL,
  data_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bindings_source ON bindings (source_id);
CREATE INDEX IF NOT EXISTS idx_bindings_media_key ON bindings (media_key);
CREATE INDEX IF NOT EXISTS idx_bindings_status_presence ON bindings (presence, status, scraped_at_ms DESC, file_name ASC);
CREATE INDEX IF NOT EXISTS idx_bindings_source_status ON bindings (source_id, presence, status);
CREATE INDEX IF NOT EXISTS idx_bindings_retry ON bindings (presence, status, retry_not_before_ms);
CREATE INDEX IF NOT EXISTS idx_bindings_updated ON bindings (updated_at_ms);

CREATE TABLE IF NOT EXISTS manual_overrides (
  file_uid TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  media_key TEXT,
  locked_at_ms INTEGER NOT NULL,
  data_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_overrides_source ON manual_overrides (source_id);
CREATE INDEX IF NOT EXISTS idx_overrides_media_key ON manual_overrides (media_key);

CREATE TABLE IF NOT EXISTS records (
  media_key TEXT PRIMARY KEY,
  media_type TEXT NOT NULL,
  title TEXT NOT NULL,
  dedupe_query_key TEXT,
  unreferenced_since_ms INTEGER,
  scraped_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  data_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_records_dedupe ON records (dedupe_query_key);
CREATE INDEX IF NOT EXISTS idx_records_unref ON records (unreferenced_since_ms);

CREATE TABLE IF NOT EXISTS cursors (
  source_id TEXT PRIMARY KEY,
  store_incarnation TEXT NOT NULL,
  last_seq INTEGER NOT NULL,
  updated_at_ms INTEGER
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  data_json TEXT NOT NULL
);
`

function escapeSqlLikePattern(raw: string): string {
  return raw.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')
}

function buildSearchText(binding: MediaBinding): string {
  return buildAuditSearchText(binding)
}

function parseBinding(json: string): MediaBinding {
  return JSON.parse(json) as MediaBinding
}

function parseRecord(json: string): MediaRecordRow {
  return JSON.parse(json) as MediaRecordRow
}

function parseOverride(json: string): ManualOverride {
  return JSON.parse(json) as ManualOverride
}

function mapCountsRow(row: SqliteCountsRow | undefined): LibraryCounts {
  const matched = Number(row?.matched ?? 0)
  const unmatched = Number(row?.unmatched ?? 0)
  const failed = Number(row?.failed ?? 0)
  return {
    totalFiles: Number(row?.total_files ?? 0),
    presentFiles: Number(row?.present_files ?? 0),
    missingFiles: Number(row?.missing_files ?? 0),
    matched,
    unmatched,
    failed,
    pending: Number(row?.pending ?? 0),
    processed: matched + unmatched + failed,
    pendingRetry: Number(row?.pending_retry ?? 0),
    ...(row?.queued_failed ? { queuedFailed: Number(row.queued_failed) } : {}),
    ...(row?.ignored ? { ignored: Number(row.ignored) } : {}),
    retrying: Number(row?.retrying ?? 0),
  }
}

export class SqliteMediaLibraryStore implements MediaLibraryStore {
  private readonly db: SqliteDatabaseLike
  private closed = false

  private readonly stmtGetBinding: SqliteStatementLike
  private readonly stmtUpsertBinding: SqliteStatementLike
  private readonly stmtDeleteBinding: SqliteStatementLike
  private readonly stmtListBindingUidsBySource: SqliteStatementLike
  private readonly stmtListBindingsBySource: SqliteStatementLike
  private readonly stmtListBindingsByMediaKey: SqliteStatementLike
  private readonly stmtListAllBindings: SqliteStatementLike
  private readonly stmtListPendingBindings: SqliteStatementLike
  private readonly stmtListFailedBindingUids: SqliteStatementLike
  private readonly stmtListBindingSourceIds: SqliteStatementLike
  private readonly stmtCountsAll: SqliteStatementLike
  private readonly stmtCountsBySource: SqliteStatementLike

  private readonly stmtGetOverride: SqliteStatementLike
  private readonly stmtListOverridesBySource: SqliteStatementLike
  private readonly stmtListAllOverrides: SqliteStatementLike
  private readonly stmtUpsertOverride: SqliteStatementLike
  private readonly stmtDeleteOverride: SqliteStatementLike

  private readonly stmtGetRecord: SqliteStatementLike
  private readonly stmtFindRecordByDedupe: SqliteStatementLike
  private readonly stmtUpsertRecord: SqliteStatementLike
  private readonly stmtDeleteRecord: SqliteStatementLike
  private readonly stmtListAllRecords: SqliteStatementLike
  private readonly stmtListRecordsByDedupePrefix: SqliteStatementLike
  private readonly stmtListRecordsForGc: SqliteStatementLike

  private readonly stmtListExpiredMissingUids: SqliteStatementLike
  private readonly stmtListReferencedMediaKeys: SqliteStatementLike

  private readonly stmtGetCursor: SqliteStatementLike
  private readonly stmtUpsertCursor: SqliteStatementLike
  private readonly stmtDeleteCursor: SqliteStatementLike

  private readonly stmtGetSettings: SqliteStatementLike
  private readonly stmtUpsertSettings: SqliteStatementLike

  constructor(db: SqliteDatabaseLike, options?: SqliteMediaLibraryStoreOptions) {
    this.db = db

    if (options?.configurePragmas !== false) {
      try {
        this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
      }
      catch {
        // Ignore environments or drivers that restrict PRAGMA execution.
      }
    }

    this.db.exec(SCHEMA_SQL)

    this.stmtGetBinding = this.db.prepare('SELECT data_json FROM bindings WHERE file_uid = ?')
    this.stmtUpsertBinding = this.db.prepare(`
      INSERT INTO bindings (
        file_uid, source_id, parent_native_id, file_name, path, presence, missing_at_ms,
        category, status, media_key, dedupe_query_key, matched_source, content_changed_warning,
        pending_retry, retry_count, retry_not_before_ms, scraped_at_ms, updated_at_ms,
        search_text, data_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(file_uid) DO UPDATE SET
        source_id = excluded.source_id,
        parent_native_id = excluded.parent_native_id,
        file_name = excluded.file_name,
        path = excluded.path,
        presence = excluded.presence,
        missing_at_ms = excluded.missing_at_ms,
        category = excluded.category,
        status = excluded.status,
        media_key = excluded.media_key,
        dedupe_query_key = excluded.dedupe_query_key,
        matched_source = excluded.matched_source,
        content_changed_warning = excluded.content_changed_warning,
        pending_retry = excluded.pending_retry,
        retry_count = excluded.retry_count,
        retry_not_before_ms = excluded.retry_not_before_ms,
        scraped_at_ms = excluded.scraped_at_ms,
        updated_at_ms = excluded.updated_at_ms,
        search_text = excluded.search_text,
        data_json = excluded.data_json
    `)
    this.stmtDeleteBinding = this.db.prepare('DELETE FROM bindings WHERE file_uid = ?')
    this.stmtListBindingUidsBySource = this.db.prepare(
      'SELECT file_uid FROM bindings WHERE source_id = ? ORDER BY file_uid ASC',
    )
    this.stmtListBindingsBySource = this.db.prepare(
      'SELECT data_json FROM bindings WHERE source_id = ? ORDER BY file_uid ASC',
    )
    this.stmtListBindingsByMediaKey = this.db.prepare(
      'SELECT data_json FROM bindings WHERE media_key = ? ORDER BY file_uid ASC',
    )
    this.stmtListAllBindings = this.db.prepare('SELECT data_json FROM bindings ORDER BY file_uid ASC')
    this.stmtListPendingBindings = this.db.prepare(`
      SELECT data_json FROM bindings
      WHERE presence = 'present'
        AND (
          status = 'pending'
          OR pending_retry = 1
          OR (status = 'failed' AND retry_not_before_ms IS NOT NULL)
        )
    `)
    this.stmtListFailedBindingUids = this.db.prepare(
      'SELECT file_uid FROM bindings WHERE presence = \'present\' AND status = \'failed\' ORDER BY file_uid ASC',
    )
    this.stmtListBindingSourceIds = this.db.prepare(
      'SELECT DISTINCT source_id FROM bindings ORDER BY source_id ASC',
    )

    const countsSelect = `
      SELECT
        COUNT(*) AS total_files,
        SUM(CASE WHEN presence = 'present' THEN 1 ELSE 0 END) AS present_files,
        SUM(CASE WHEN presence = 'missing' THEN 1 ELSE 0 END) AS missing_files,
        SUM(CASE WHEN presence = 'present' AND status = 'matched' THEN 1 ELSE 0 END) AS matched,
        SUM(CASE WHEN presence = 'present' AND status = 'unmatched' THEN 1 ELSE 0 END) AS unmatched,
        SUM(CASE WHEN presence = 'present' AND status = 'failed' THEN 1 ELSE 0 END) AS failed,
        SUM(CASE WHEN presence = 'present' AND status = 'pending' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN presence = 'present' AND pending_retry = 1 THEN 1 ELSE 0 END) AS pending_retry,
        SUM(CASE WHEN presence = 'present' AND status = 'failed' AND pending_retry = 1 THEN 1 ELSE 0 END) AS queued_failed,
        SUM(CASE WHEN presence = 'present' AND status = 'unmatched' AND json_extract(data_json, '$.failureReason') = '已手动忽略' THEN 1 ELSE 0 END) AS ignored,
        SUM(CASE WHEN presence = 'present' AND status = 'failed' AND pending_retry = 0 AND retry_not_before_ms IS NOT NULL THEN 1 ELSE 0 END) AS retrying
      FROM bindings
    `
    this.stmtCountsAll = this.db.prepare(countsSelect)
    this.stmtCountsBySource = this.db.prepare(`${countsSelect} WHERE source_id = ?`)

    this.stmtGetOverride = this.db.prepare('SELECT data_json FROM manual_overrides WHERE file_uid = ?')
    this.stmtListOverridesBySource = this.db.prepare(
      'SELECT file_uid, source_id, data_json FROM manual_overrides WHERE source_id = ?',
    )
    this.stmtListAllOverrides = this.db.prepare('SELECT file_uid, source_id, data_json FROM manual_overrides')
    this.stmtUpsertOverride = this.db.prepare(`
      INSERT INTO manual_overrides (file_uid, source_id, mode, media_key, locked_at_ms, data_json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(file_uid) DO UPDATE SET
        source_id = excluded.source_id,
        mode = excluded.mode,
        media_key = excluded.media_key,
        locked_at_ms = excluded.locked_at_ms,
        data_json = excluded.data_json
    `)
    this.stmtDeleteOverride = this.db.prepare('DELETE FROM manual_overrides WHERE file_uid = ?')

    this.stmtGetRecord = this.db.prepare('SELECT data_json FROM records WHERE media_key = ?')
    this.stmtFindRecordByDedupe = this.db.prepare(
      'SELECT data_json FROM records WHERE dedupe_query_key = ? LIMIT 1',
    )
    this.stmtUpsertRecord = this.db.prepare(`
      INSERT INTO records (
        media_key, media_type, title, dedupe_query_key, unreferenced_since_ms,
        scraped_at_ms, updated_at_ms, data_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(media_key) DO UPDATE SET
        media_type = excluded.media_type,
        title = excluded.title,
        dedupe_query_key = excluded.dedupe_query_key,
        unreferenced_since_ms = excluded.unreferenced_since_ms,
        scraped_at_ms = excluded.scraped_at_ms,
        updated_at_ms = excluded.updated_at_ms,
        data_json = excluded.data_json
    `)
    this.stmtDeleteRecord = this.db.prepare('DELETE FROM records WHERE media_key = ?')
    this.stmtListAllRecords = this.db.prepare('SELECT data_json FROM records')
    this.stmtListRecordsByDedupePrefix = this.db.prepare(
      'SELECT data_json FROM records WHERE dedupe_query_key >= ? AND dedupe_query_key < ?',
    )
    this.stmtListRecordsForGc = this.db.prepare('SELECT media_key, unreferenced_since_ms, data_json FROM records')

    this.stmtListExpiredMissingUids = this.db.prepare(`
      SELECT file_uid FROM bindings
      WHERE presence = 'missing'
        AND missing_at_ms IS NOT NULL
        AND (? - missing_at_ms) >= ?
    `)
    this.stmtListReferencedMediaKeys = this.db.prepare(`
      SELECT DISTINCT media_key FROM bindings WHERE media_key IS NOT NULL
      UNION
      SELECT DISTINCT media_key FROM manual_overrides WHERE media_key IS NOT NULL
    `)

    this.stmtGetCursor = this.db.prepare(
      'SELECT source_id, store_incarnation, last_seq, updated_at_ms FROM cursors WHERE source_id = ?',
    )
    this.stmtUpsertCursor = this.db.prepare(`
      INSERT INTO cursors (source_id, store_incarnation, last_seq, updated_at_ms)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(source_id) DO UPDATE SET
        store_incarnation = excluded.store_incarnation,
        last_seq = excluded.last_seq,
        updated_at_ms = excluded.updated_at_ms
    `)
    this.stmtDeleteCursor = this.db.prepare('DELETE FROM cursors WHERE source_id = ?')

    this.stmtGetSettings = this.db.prepare('SELECT data_json FROM settings WHERE key = ?')
    this.stmtUpsertSettings = this.db.prepare(`
      INSERT INTO settings (key, data_json)
      VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET data_json = excluded.data_json
    `)
  }

  async getBinding(fileUid: FileUid): Promise<MediaBinding | undefined> {
    const row = this.stmtGetBinding.get(fileUid) as SqliteJsonRow | undefined
    return row ? parseBinding(row.data_json) : undefined
  }

  async getBindings(fileUids: readonly FileUid[]): Promise<MediaBinding[]> {
    if (fileUids.length === 0)
      return []
    const result: MediaBinding[] = []
    for (const uid of fileUids) {
      const row = this.stmtGetBinding.get(uid) as SqliteJsonRow | undefined
      if (row)
        result.push(parseBinding(row.data_json))
    }
    return result
  }

  async upsertBindings(bindings: readonly MediaBinding[]): Promise<void> {
    if (bindings.length === 0)
      return
    this.runInTransaction(() => {
      for (const binding of bindings)
        this.writeBindingRow(binding)
    })
  }

  async deleteBindings(fileUids: readonly FileUid[]): Promise<void> {
    if (fileUids.length === 0)
      return
    this.runInTransaction(() => {
      for (const uid of fileUids)
        this.stmtDeleteBinding.run(uid)
    })
  }

  async listBindingUidsBySource(sourceId: SourceId): Promise<FileUid[]> {
    const rows = this.stmtListBindingUidsBySource.all(sourceId) as SqliteUidRow[]
    return rows.map(row => row.file_uid as FileUid)
  }

  async listBindingsBySource(sourceId: SourceId): Promise<MediaBinding[]> {
    const rows = this.stmtListBindingsBySource.all(sourceId) as SqliteJsonRow[]
    return rows.map(row => parseBinding(row.data_json))
  }

  async listBindingsByMediaKey(mediaKey: MediaKey): Promise<MediaBinding[]> {
    const rows = this.stmtListBindingsByMediaKey.all(mediaKey) as SqliteJsonRow[]
    return rows.map(row => parseBinding(row.data_json))
  }

  async listAllBindings(): Promise<MediaBinding[]> {
    const rows = this.stmtListAllBindings.all() as SqliteJsonRow[]
    return rows.map(row => parseBinding(row.data_json))
  }

  async listFailedBindingUids(): Promise<FileUid[]> {
    const rows = this.stmtListFailedBindingUids.all() as SqliteUidRow[]
    return rows.map(row => row.file_uid as FileUid)
  }

  async listPendingBindings(): Promise<MediaBinding[]> {
    const rows = this.stmtListPendingBindings.all() as SqliteJsonRow[]
    return rows.map(row => parseBinding(row.data_json))
  }

  async getOverride(fileUid: FileUid): Promise<ManualOverride | undefined> {
    const row = this.stmtGetOverride.get(fileUid) as SqliteJsonRow | undefined
    return row ? parseOverride(row.data_json) : undefined
  }

  async getOverrides(fileUids: readonly FileUid[]): Promise<Map<FileUid, ManualOverride>> {
    const result = new Map<FileUid, ManualOverride>()
    for (const uid of fileUids) {
      const row = this.stmtGetOverride.get(uid) as SqliteJsonRow | undefined
      if (row)
        result.set(uid, parseOverride(row.data_json))
    }
    return result
  }

  async listBindingSourceIds(): Promise<SourceId[]> {
    const rows = this.stmtListBindingSourceIds.all() as Array<{ source_id: string }>
    return rows.map(row => row.source_id as SourceId)
  }

  async listOverridesBySource(sourceId: SourceId): Promise<ManualOverrideRow[]> {
    const rows = this.stmtListOverridesBySource.all(sourceId) as SqliteOverrideRow[]
    return rows.map(row => ({
      fileUid: row.file_uid as FileUid,
      sourceId: row.source_id as SourceId,
      override: parseOverride(row.data_json),
    }))
  }

  async listAllOverrides(): Promise<ManualOverrideRow[]> {
    const rows = this.stmtListAllOverrides.all() as SqliteOverrideRow[]
    return rows.map(row => ({
      fileUid: row.file_uid as FileUid,
      sourceId: row.source_id as SourceId,
      override: parseOverride(row.data_json),
    }))
  }

  async upsertOverride(fileUid: FileUid, sourceId: SourceId, override: ManualOverride): Promise<void> {
    this.runInTransaction(() => {
      this.writeOverrideRow(fileUid, sourceId, override)
    })
  }

  async deleteOverride(fileUid: FileUid): Promise<void> {
    this.runInTransaction(() => {
      this.stmtDeleteOverride.run(fileUid)
    })
  }

  async migrateOverrideUid(previousUid: FileUid, nextUid: FileUid, sourceId: SourceId): Promise<boolean> {
    if (previousUid === nextUid)
      return false
    return this.runInTransaction(() => {
      const prevRow = this.stmtGetOverride.get(previousUid) as SqliteJsonRow | undefined
      if (!prevRow)
        return false
      const nextRow = this.stmtGetOverride.get(nextUid) as SqliteJsonRow | undefined
      if (!nextRow)
        this.writeOverrideRow(nextUid, sourceId, parseOverride(prevRow.data_json))
      this.stmtDeleteOverride.run(previousUid)
      return true
    })
  }

  async getRecord(mediaKey: MediaKey): Promise<MediaRecordRow | undefined> {
    const row = this.stmtGetRecord.get(mediaKey) as SqliteJsonRow | undefined
    return row ? parseRecord(row.data_json) : undefined
  }

  async findRecordByDedupeKey(dedupeQueryKey: string): Promise<MediaRecordRow | undefined> {
    if (!dedupeQueryKey)
      return undefined
    const row = this.stmtFindRecordByDedupe.get(dedupeQueryKey) as SqliteJsonRow | undefined
    return row ? parseRecord(row.data_json) : undefined
  }

  async upsertRecord(record: MediaRecordRow): Promise<void> {
    this.runInTransaction(() => {
      this.writeRecordRow(record)
    })
  }

  async commitMatch(record: MediaRecordRow, bindings: readonly MediaBinding[]): Promise<void> {
    this.runInTransaction(() => {
      const cleanRecord = cloneRecord(record)
      delete cleanRecord.unreferencedSinceMs
      this.writeRecordRow(cleanRecord)
      for (const binding of bindings)
        this.writeBindingRow(binding)
    })
  }

  async listAllRecords(): Promise<MediaRecordRow[]> {
    const rows = this.stmtListAllRecords.all() as SqliteJsonRow[]
    return rows.map(row => parseRecord(row.data_json))
  }

  async listRecordsByDedupeKeyPrefix(prefix: string): Promise<MediaRecordRow[]> {
    if (!prefix)
      return []
    const rows = this.stmtListRecordsByDedupePrefix.all(prefix, `${prefix}\uFFFF`) as SqliteJsonRow[]
    return rows.map(row => parseRecord(row.data_json))
  }

  async getCounts(sourceId?: SourceId): Promise<LibraryCounts> {
    const row = (
      sourceId !== undefined
        ? this.stmtCountsBySource.get(sourceId)
        : this.stmtCountsAll.get()
    ) as SqliteCountsRow | undefined
    return mapCountsRow(row)
  }

  async queryAudit(query: AuditQuery): Promise<AuditQueryResult> {
    const counts = await this.getCounts(query.sourceId)
    const conditions: string[] = []
    const params: SqliteParam[] = []

    if (query.sourceId !== undefined) {
      conditions.push('b.source_id = ?')
      params.push(query.sourceId)
    }
    if (query.presence && query.presence !== 'all') {
      conditions.push('b.presence = ?')
      params.push(query.presence)
    }
    if (query.status && query.status !== 'all') {
      conditions.push('b.status = ?')
      params.push(query.status)
    }
    if (query.queue) {
      const unmatched = '(b.status = \'unmatched\' AND COALESCE(json_extract(b.data_json, \'$.failureReason\'), \'\') <> \'已手动忽略\')'
      const automatic = '(b.pending_retry = 1 OR b.retry_not_before_ms IS NOT NULL)'
      conditions.push(query.queue === 'automatic'
        ? `(b.status = 'failed' AND ${automatic})`
        : `(${unmatched} OR (b.status = 'failed'${query.queue === 'manual' ? ` AND NOT ${automatic}` : ''}))`)
    }
    if (query.mediaType) {
      conditions.push('b.category = ?')
      params.push(query.mediaType)
    }
    if (query.contentChangedOnly) {
      conditions.push('b.content_changed_warning = 1')
    }

    const keyword = query.keyword?.trim().toLowerCase() ?? ''
    if (keyword) {
      const pattern = `%${escapeSqlLikePattern(keyword)}%`
      conditions.push('(b.search_text LIKE ? ESCAPE \'\\\' OR LOWER(COALESCE(r.title, \'\')) LIKE ? ESCAPE \'\\\' OR LOWER(COALESCE(b.matched_source, \'\')) LIKE ? ESCAPE \'\\\')')
      params.push(pattern, pattern, pattern)
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const fromClause = keyword
      ? 'FROM bindings b LEFT JOIN records r ON r.media_key = b.media_key'
      : 'FROM bindings b'

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS total ${fromClause} ${whereClause}`)
      .get(...params) as { total: number | bigint } | undefined
    const total = Number(totalRow?.total ?? 0)

    const offset = Math.max(0, Math.floor(query.offset || 0))
    const limit = Math.max(1, Math.floor(query.limit || 50))

    const rowsSql = `
      SELECT
        b.data_json AS binding_json,
        r.data_json AS record_json,
        o.mode AS override_mode
      FROM bindings b
      LEFT JOIN records r ON r.media_key = b.media_key
      LEFT JOIN manual_overrides o ON o.file_uid = b.file_uid
      ${whereClause}
      ORDER BY COALESCE(b.scraped_at_ms, 0) DESC, b.file_name ASC, b.file_uid ASC
      LIMIT ? OFFSET ?
    `
    const joinedRows = this.db.prepare(rowsSql).all(...params, limit, offset) as SqliteAuditJoinedRow[]
    const rows: AuditRow[] = joinedRows.map((row) => {
      const binding = parseBinding(row.binding_json)
      const record = row.record_json ? parseRecord(row.record_json) : undefined
      return {
        fileUid: binding.fileUid,
        sourceId: binding.sourceId,
        parentNativeId: binding.fileSnapshot.parentNativeId,
        fileName: binding.fileSnapshot.name,
        ...(binding.fileSnapshot.path !== undefined ? { path: binding.fileSnapshot.path } : {}),
        presence: binding.presence,
        parsedIdentity: binding.parsedIdentity,
        status: binding.status,
        ...(record?.title ? { matchedTitle: record.title } : {}),
        ...(record?.year !== undefined ? { matchedYear: record.year } : {}),
        ...(binding.matchedSource ? { matchedSource: binding.matchedSource } : {}),
        ...(record?.ids ? { ids: record.ids } : {}),
        ...(binding.elapsedMs !== undefined ? { elapsedMs: binding.elapsedMs } : {}),
        ...(binding.failureReason ? { failureReason: binding.failureReason } : {}),
        ...(binding.scrapedAtMs !== undefined ? { scrapedAtMs: binding.scrapedAtMs } : {}),
        ...(binding.mediaKey ? { mediaKey: binding.mediaKey } : {}),
        ...(binding.edition ? { edition: binding.edition } : {}),
        ...(binding.partIndex !== undefined ? { partIndex: binding.partIndex } : {}),
        ...(binding.contentChangedWarning ? { contentChangedWarning: true } : {}),
        ...(row.override_mode ? { overrideMode: row.override_mode as ManualOverride['mode'] } : {}),
        retryCount: binding.retryCount,
        ...(binding.waitingForSource && binding.sourceWaitAttempts ? { sourceWaitAttempts: binding.sourceWaitAttempts } : {}),
        ...(binding.waitingForSource ? { waitingForSource: true } : {}),
        ...(binding.retryNotBeforeMs !== undefined ? { retryNotBeforeMs: binding.retryNotBeforeMs } : {}),
        ...(binding.pendingRetry ? { pendingRetry: true } : {}),
      }
    })

    return { rows, total, counts }
  }

  async getRecentMatched(limit = 3, sourceId?: SourceId): Promise<RecentMatchedItem[]> {
    const safeLimit = Math.max(1, Math.floor(limit))
    const params: SqliteParam[] = []
    const sourceFilter = sourceId !== undefined ? 'AND b.source_id = ?' : ''
    if (sourceId !== undefined)
      params.push(sourceId)
    params.push(safeLimit)

    const rows = this.db.prepare(`
      WITH ranked AS (
        SELECT
          b.data_json AS binding_json,
          r.data_json AS record_json,
          COALESCE(b.scraped_at_ms, b.updated_at_ms) AS sort_ts,
          ROW_NUMBER() OVER (
            PARTITION BY b.media_key
            ORDER BY COALESCE(b.scraped_at_ms, b.updated_at_ms) DESC, b.file_uid ASC
          ) AS rn
        FROM bindings b
        INNER JOIN records r ON r.media_key = b.media_key
        WHERE b.presence = 'present' AND b.status = 'matched' AND b.media_key IS NOT NULL ${sourceFilter}
      )
      SELECT binding_json, record_json
      FROM ranked
      WHERE rn = 1
      ORDER BY sort_ts DESC
      LIMIT ?
    `).all(...params) as Array<{ binding_json: string, record_json: string }>

    return rows.map((row) => {
      const binding = parseBinding(row.binding_json)
      const record = parseRecord(row.record_json)
      return {
        fileUid: binding.fileUid,
        sourceId: binding.sourceId,
        mediaKey: record.mediaKey,
        title: record.title,
        mediaType: record.mediaType,
        ...(record.year !== undefined ? { year: record.year } : {}),
        ...(record.poster ? { poster: record.poster } : {}),
        scrapedAtMs: binding.scrapedAtMs ?? record.scrapedAtMs,
      }
    })
  }

  async gcMissingAndOrphans(
    nowMs: number,
    missingGraceMs: number,
    orphanGraceMs: number,
  ): Promise<GcResult> {
    return this.runInTransaction<GcResult>(() => {
      let purgedBindings = 0
      let purgedOverrides = 0
      let markedOrphans = 0
      let purgedRecords = 0

      const expiredRows = this.stmtListExpiredMissingUids.all(nowMs, missingGraceMs) as SqliteUidRow[]
      for (const row of expiredRows) {
        this.stmtDeleteBinding.run(row.file_uid)
        purgedBindings += 1
        const existingOverride = this.stmtGetOverride.get(row.file_uid) as SqliteJsonRow | undefined
        if (existingOverride) {
          this.stmtDeleteOverride.run(row.file_uid)
          purgedOverrides += 1
        }
      }

      const refRows = this.stmtListReferencedMediaKeys.all() as Array<{ media_key: string }>
      const referenced = new Set<string>(refRows.map(r => r.media_key))
      const allRecords = this.stmtListRecordsForGc.all() as SqliteRecordGcRow[]

      for (const row of allRecords) {
        if (referenced.has(row.media_key)) {
          if (row.unreferenced_since_ms !== null) {
            const parsed = parseRecord(row.data_json)
            delete parsed.unreferencedSinceMs
            this.writeRecordRow(parsed)
          }
          continue
        }

        if (row.unreferenced_since_ms === null) {
          const parsed = parseRecord(row.data_json)
          parsed.unreferencedSinceMs = nowMs
          this.writeRecordRow(parsed)
          markedOrphans += 1
        }
        else if ((nowMs - Number(row.unreferenced_since_ms)) >= orphanGraceMs) {
          this.stmtDeleteRecord.run(row.media_key)
          purgedRecords += 1
        }
      }

      return { purgedBindings, purgedOverrides, markedOrphans, purgedRecords }
    })
  }

  async getCursor(sourceId: SourceId): Promise<IndexCursorRow | undefined> {
    const row = this.stmtGetCursor.get(sourceId) as SqliteCursorRow | undefined
    if (!row)
      return undefined
    return {
      sourceId: row.source_id as SourceId,
      storeIncarnation: row.store_incarnation,
      lastSeq: Number(row.last_seq),
      ...(row.updated_at_ms !== null ? { updatedAtMs: Number(row.updated_at_ms) } : {}),
    }
  }

  async saveCursor(cursor: IndexCursorRow): Promise<void> {
    this.runInTransaction(() => {
      this.stmtUpsertCursor.run(
        cursor.sourceId,
        cursor.storeIncarnation,
        cursor.lastSeq,
        cursor.updatedAtMs ?? null,
      )
    })
  }

  async deleteCursor(sourceId: SourceId): Promise<void> {
    this.runInTransaction(() => {
      this.stmtDeleteCursor.run(sourceId)
    })
  }

  async getSettings(): Promise<MediaLibrarySettingsRow | undefined> {
    const row = this.stmtGetSettings.get('config') as SqliteJsonRow | undefined
    return row ? (JSON.parse(row.data_json) as MediaLibrarySettingsRow) : undefined
  }

  async saveSettings(settings: MediaLibrarySettingsRow): Promise<void> {
    this.runInTransaction(() => {
      this.stmtUpsertSettings.run('config', JSON.stringify(settings))
    })
  }

  async resetDerivedState(options: { keepManualOverrides: boolean }): Promise<void> {
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM bindings; DELETE FROM cursors;')

      if (!options.keepManualOverrides) {
        this.db.exec('DELETE FROM manual_overrides; DELETE FROM records;')
        return
      }

      this.db.exec(`
        DELETE FROM records
        WHERE media_key NOT IN (
          SELECT DISTINCT media_key FROM manual_overrides WHERE media_key IS NOT NULL
        );
      `)
      const keptRecords = this.stmtListRecordsForGc.all() as SqliteRecordGcRow[]
      for (const row of keptRecords) {
        if (row.unreferenced_since_ms !== null) {
          const parsed = parseRecord(row.data_json)
          delete parsed.unreferencedSinceMs
          this.writeRecordRow(parsed)
        }
      }
    })
  }

  close(): void {
    if (this.closed)
      return
    this.closed = true
    this.db.close?.()
  }

  private runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    }
    catch (error) {
      try {
        this.db.exec('ROLLBACK')
      }
      catch {
        // Ignore rollback failure when transaction is already aborted.
      }
      throw error
    }
  }

  private writeBindingRow(binding: MediaBinding): void {
    this.stmtUpsertBinding.run(
      binding.fileUid,
      binding.sourceId,
      binding.fileSnapshot.parentNativeId,
      binding.fileSnapshot.name,
      binding.fileSnapshot.path ?? null,
      binding.presence,
      binding.missingAtMs ?? null,
      binding.parsedIdentity.category,
      binding.status,
      binding.mediaKey ?? null,
      binding.dedupeQueryKey ?? null,
      binding.matchedSource ?? null,
      binding.contentChangedWarning ? 1 : 0,
      binding.pendingRetry ? 1 : 0,
      binding.retryCount,
      binding.retryNotBeforeMs ?? null,
      binding.scrapedAtMs ?? null,
      binding.updatedAtMs,
      buildSearchText(binding),
      JSON.stringify(binding),
    )
  }

  private writeOverrideRow(fileUid: FileUid, sourceId: SourceId, override: ManualOverride): void {
    this.stmtUpsertOverride.run(
      fileUid,
      sourceId,
      override.mode,
      override.mode === 'pinned_media' ? override.mediaKey : null,
      override.lockedAtMs,
      JSON.stringify(override),
    )
  }

  private writeRecordRow(record: MediaRecordRow): void {
    this.stmtUpsertRecord.run(
      record.mediaKey,
      record.mediaType,
      record.title,
      record.dedupeQueryKey ?? null,
      record.unreferencedSinceMs ?? null,
      record.scrapedAtMs,
      record.updatedAtMs,
      JSON.stringify(record),
    )
  }
}

export function createSqliteMediaLibraryStore(
  db: SqliteDatabaseLike,
  options?: SqliteMediaLibraryStoreOptions,
): SqliteMediaLibraryStore {
  return new SqliteMediaLibraryStore(db, options)
}
