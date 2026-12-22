import type {
  ChangeBatch,
  ChangeLogPruneResult,
  ContentHashAlgo,
  EntryKind,
  FileChangeEvent,
  FileChangeType,
  FileIndexBatchMutation,
  FileIndexBatchResult,
  FileIndexQuery,
  FileIndexQueryResult,
  FileIndexStore,
  FileUid,
  IndexedEntry,
  ScopeState,
  SourceId,
  StoreChangeLogPolicy,
} from './types.ts'
import {
  cloneChangeEvent,
  cloneEntry,
  DEFAULT_LIST_ALL_VIDEOS_LIMIT,
  generateIncarnation,
  normalizeNonNegativeOffset,
  normalizePositiveLimit,
  resolveChangeLogPolicy,
} from './utils.ts'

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

export interface SqliteFileIndexStoreOptions {
  changeLogPolicy?: StoreChangeLogPolicy
  now?: () => number
  /** 是否在初始化时设置 WAL 与 NORMAL 同步模式，默认 true。 */
  configurePragmas?: boolean
}

interface SqliteEntryRow {
  uid: string
  source_id: string
  native_id: string
  parent_native_id: string | null
  name: string
  path: string | null
  kind: string
  size_bytes: number | bigint
  modified_at_ms: number | bigint
  content_hash_algo: string | null
  content_hash_value: string | null
  ext_json: string | null
  scan_epoch: number | bigint
}

interface SqliteScopeRow {
  source_id: string
  scope_id: string
  root_native_id: string
  root_path: string | null
  label: string | null
  committed_epoch: number | bigint
  delta_cursor: string | null
  last_full_sync_at_ms: number | bigint | null
  last_delta_sync_at_ms: number | bigint | null
  updated_at_ms: number | bigint
}

interface SqliteChangeLogRow {
  source_id: string
  seq: number | bigint
  uid: string
  previous_uid: string | null
  kind: string
  entry_json: string | null
  previous_entry_json: string | null
  occurred_at_ms: number | bigint
}

interface SqliteMetaRow {
  value: string
}

interface SqliteSeqState {
  headSeq: number
  minAvailableSeq: number
}

const META_INCARNATION_KEY = 'storeIncarnation'

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entries (
  uid TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  native_id TEXT NOT NULL,
  parent_native_id TEXT,
  name TEXT NOT NULL,
  path TEXT,
  kind TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  modified_at_ms INTEGER NOT NULL,
  content_hash_algo TEXT,
  content_hash_value TEXT,
  ext_json TEXT,
  scan_epoch INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_entries_source ON entries (source_id);
CREATE INDEX IF NOT EXISTS idx_entries_source_parent ON entries (source_id, parent_native_id);
CREATE INDEX IF NOT EXISTS idx_entries_source_kind_uid ON entries (source_id, kind, uid);
CREATE INDEX IF NOT EXISTS idx_entries_source_native ON entries (source_id, native_id);

CREATE TABLE IF NOT EXISTS scopes (
  source_id TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  root_native_id TEXT NOT NULL,
  root_path TEXT,
  label TEXT,
  committed_epoch INTEGER NOT NULL,
  delta_cursor TEXT,
  last_full_sync_at_ms INTEGER,
  last_delta_sync_at_ms INTEGER,
  updated_at_ms INTEGER NOT NULL,
  PRIMARY KEY (source_id, scope_id)
);

CREATE INDEX IF NOT EXISTS idx_scopes_source ON scopes (source_id);

CREATE TABLE IF NOT EXISTS change_log (
  source_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  uid TEXT NOT NULL,
  previous_uid TEXT,
  kind TEXT NOT NULL,
  entry_json TEXT,
  previous_entry_json TEXT,
  occurred_at_ms INTEGER NOT NULL,
  PRIMARY KEY (source_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_change_log_source_occurred ON change_log (source_id, occurred_at_ms);
`

function makeSeqMetaKey(sourceId: SourceId): string {
  return `seq:${sourceId}`
}

function escapeSqlLikePattern(raw: string): string {
  return raw.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')
}

function mapEntryRow(row: SqliteEntryRow): IndexedEntry {
  const entry: IndexedEntry = {
    uid: row.uid as FileUid,
    sourceId: row.source_id as SourceId,
    nativeId: row.native_id,
    parentNativeId: row.parent_native_id,
    name: row.name,
    kind: row.kind as EntryKind,
    sizeBytes: Number(row.size_bytes),
    modifiedAtMs: Number(row.modified_at_ms),
    scanEpoch: Number(row.scan_epoch),
  }
  if (row.path !== null)
    entry.path = row.path
  if (row.content_hash_algo !== null && row.content_hash_value !== null) {
    entry.contentHash = {
      algo: row.content_hash_algo as ContentHashAlgo,
      value: row.content_hash_value,
    }
  }
  if (row.ext_json !== null)
    entry.ext = JSON.parse(row.ext_json) as Readonly<Record<string, unknown>>
  return entry
}

function mapScopeRow(row: SqliteScopeRow): ScopeState {
  const state: ScopeState = {
    scopeId: row.scope_id,
    sourceId: row.source_id as SourceId,
    rootNativeId: row.root_native_id,
    committedEpoch: Number(row.committed_epoch),
    updatedAtMs: Number(row.updated_at_ms),
  }
  if (row.root_path !== null)
    state.rootPath = row.root_path
  if (row.label !== null)
    state.label = row.label
  if (row.delta_cursor !== null)
    state.deltaCursor = row.delta_cursor
  if (row.last_full_sync_at_ms !== null)
    state.lastFullSyncAtMs = Number(row.last_full_sync_at_ms)
  if (row.last_delta_sync_at_ms !== null)
    state.lastDeltaSyncAtMs = Number(row.last_delta_sync_at_ms)
  return state
}

function mapChangeLogRow(row: SqliteChangeLogRow): FileChangeEvent {
  const event: FileChangeEvent = {
    seq: Number(row.seq),
    sourceId: row.source_id as SourceId,
    uid: row.uid as FileUid,
    kind: row.kind as FileChangeType,
    occurredAtMs: Number(row.occurred_at_ms),
  }
  if (row.previous_uid !== null)
    event.previousUid = row.previous_uid as FileUid
  if (row.entry_json !== null)
    event.entry = JSON.parse(row.entry_json) as IndexedEntry
  if (row.previous_entry_json !== null)
    event.previousEntry = JSON.parse(row.previous_entry_json) as IndexedEntry
  return event
}

export class SqliteFileIndexStore implements FileIndexStore {
  private readonly db: SqliteDatabaseLike
  private readonly policy: { maxEvents: number | undefined, maxAgeMs: number | undefined }
  private readonly now: () => number
  private readonly listeners = new Set<(sourceId: SourceId, headSeq: number) => void>()
  private storeIncarnation: string
  private closed = false

  private readonly stmtGetMeta: SqliteStatementLike
  private readonly stmtUpsertMeta: SqliteStatementLike
  private readonly stmtDeleteMeta: SqliteStatementLike
  private readonly stmtGetEntry: SqliteStatementLike
  private readonly stmtListEntriesBySource: SqliteStatementLike
  private readonly stmtListSiblingsNullParent: SqliteStatementLike
  private readonly stmtListSiblingsWithParent: SqliteStatementLike
  private readonly stmtListAllVideosFirst: SqliteStatementLike
  private readonly stmtListAllVideosAfter: SqliteStatementLike
  private readonly stmtUpsertEntry: SqliteStatementLike
  private readonly stmtDeleteEntry: SqliteStatementLike
  private readonly stmtGetScope: SqliteStatementLike
  private readonly stmtListScopes: SqliteStatementLike
  private readonly stmtUpsertScope: SqliteStatementLike
  private readonly stmtInsertChangeLog: SqliteStatementLike
  private readonly stmtReadChangesSince: SqliteStatementLike
  private readonly stmtDeleteChangeLogBelowSeq: SqliteStatementLike
  private readonly stmtGetFirstNonExpiredSeq: SqliteStatementLike
  private readonly stmtGetMinChangeLogSeq: SqliteStatementLike
  private readonly stmtDeleteEntriesBySource: SqliteStatementLike
  private readonly stmtDeleteScopesBySource: SqliteStatementLike
  private readonly stmtDeleteChangeLogBySource: SqliteStatementLike

  constructor(db: SqliteDatabaseLike, options?: SqliteFileIndexStoreOptions) {
    this.db = db
    this.policy = resolveChangeLogPolicy(options?.changeLogPolicy)
    this.now = options?.now ?? (() => Date.now())

    if (options?.configurePragmas !== false) {
      try {
        this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
      }
      catch {
        // Ignore environments or drivers that restrict PRAGMA execution.
      }
    }

    this.db.exec(SCHEMA_SQL)

    this.stmtGetMeta = this.db.prepare('SELECT value FROM meta WHERE key = ?')
    this.stmtUpsertMeta = this.db.prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    )
    this.stmtDeleteMeta = this.db.prepare('DELETE FROM meta WHERE key = ?')

    this.stmtGetEntry = this.db.prepare('SELECT * FROM entries WHERE uid = ?')
    this.stmtListEntriesBySource = this.db.prepare('SELECT * FROM entries WHERE source_id = ? ORDER BY uid ASC')
    this.stmtListSiblingsNullParent = this.db.prepare(
      'SELECT * FROM entries WHERE source_id = ? AND parent_native_id IS NULL ORDER BY uid ASC',
    )
    this.stmtListSiblingsWithParent = this.db.prepare(
      'SELECT * FROM entries WHERE source_id = ? AND parent_native_id = ? ORDER BY uid ASC',
    )
    this.stmtListAllVideosFirst = this.db.prepare(
      'SELECT * FROM entries WHERE source_id = ? AND kind = \'video\' ORDER BY uid ASC LIMIT ?',
    )
    this.stmtListAllVideosAfter = this.db.prepare(
      'SELECT * FROM entries WHERE source_id = ? AND kind = \'video\' AND uid > ? ORDER BY uid ASC LIMIT ?',
    )
    this.stmtUpsertEntry = this.db.prepare(`
      INSERT INTO entries (
        uid, source_id, native_id, parent_native_id, name, path, kind,
        size_bytes, modified_at_ms, content_hash_algo, content_hash_value, ext_json, scan_epoch
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(uid) DO UPDATE SET
        source_id = excluded.source_id,
        native_id = excluded.native_id,
        parent_native_id = excluded.parent_native_id,
        name = excluded.name,
        path = excluded.path,
        kind = excluded.kind,
        size_bytes = excluded.size_bytes,
        modified_at_ms = excluded.modified_at_ms,
        content_hash_algo = excluded.content_hash_algo,
        content_hash_value = excluded.content_hash_value,
        ext_json = excluded.ext_json,
        scan_epoch = excluded.scan_epoch
    `)
    this.stmtDeleteEntry = this.db.prepare('DELETE FROM entries WHERE uid = ?')

    this.stmtGetScope = this.db.prepare('SELECT * FROM scopes WHERE source_id = ? AND scope_id = ?')
    this.stmtListScopes = this.db.prepare('SELECT * FROM scopes WHERE source_id = ? ORDER BY scope_id ASC')
    this.stmtUpsertScope = this.db.prepare(`
      INSERT INTO scopes (
        source_id, scope_id, root_native_id, root_path, label,
        committed_epoch, delta_cursor, last_full_sync_at_ms, last_delta_sync_at_ms, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_id, scope_id) DO UPDATE SET
        root_native_id = excluded.root_native_id,
        root_path = excluded.root_path,
        label = excluded.label,
        committed_epoch = excluded.committed_epoch,
        delta_cursor = excluded.delta_cursor,
        last_full_sync_at_ms = excluded.last_full_sync_at_ms,
        last_delta_sync_at_ms = excluded.last_delta_sync_at_ms,
        updated_at_ms = excluded.updated_at_ms
    `)

    this.stmtInsertChangeLog = this.db.prepare(`
      INSERT INTO change_log (
        source_id, seq, uid, previous_uid, kind, entry_json, previous_entry_json, occurred_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    this.stmtReadChangesSince = this.db.prepare(
      'SELECT * FROM change_log WHERE source_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?',
    )
    this.stmtDeleteChangeLogBelowSeq = this.db.prepare(
      'DELETE FROM change_log WHERE source_id = ? AND seq < ?',
    )
    this.stmtGetFirstNonExpiredSeq = this.db.prepare(
      'SELECT MIN(seq) AS min_keep_seq FROM change_log WHERE source_id = ? AND occurred_at_ms >= ?',
    )
    this.stmtGetMinChangeLogSeq = this.db.prepare(
      'SELECT MIN(seq) AS min_seq FROM change_log WHERE source_id = ?',
    )

    this.stmtDeleteEntriesBySource = this.db.prepare('DELETE FROM entries WHERE source_id = ?')
    this.stmtDeleteScopesBySource = this.db.prepare('DELETE FROM scopes WHERE source_id = ?')
    this.stmtDeleteChangeLogBySource = this.db.prepare('DELETE FROM change_log WHERE source_id = ?')

    this.storeIncarnation = this.initOrLoadIncarnation()
  }

  async getStoreIncarnation(): Promise<string> {
    return this.storeIncarnation
  }

  async getEntry(uid: FileUid): Promise<IndexedEntry | undefined> {
    const row = this.stmtGetEntry.get(uid) as SqliteEntryRow | undefined
    return row ? mapEntryRow(row) : undefined
  }

  async getEntries(uids: readonly FileUid[]): Promise<IndexedEntry[]> {
    if (uids.length === 0)
      return []
    const result: IndexedEntry[] = []
    for (const uid of uids) {
      const row = this.stmtGetEntry.get(uid) as SqliteEntryRow | undefined
      if (row)
        result.push(mapEntryRow(row))
    }
    return result
  }

  async listEntriesBySource(sourceId: SourceId): Promise<IndexedEntry[]> {
    const rows = this.stmtListEntriesBySource.all(sourceId) as SqliteEntryRow[]
    return rows.map(mapEntryRow)
  }

  async listSiblings(
    target: Pick<IndexedEntry, 'sourceId' | 'parentNativeId'>,
    kinds?: readonly EntryKind[],
  ): Promise<IndexedEntry[]> {
    const rows = (
      target.parentNativeId === null
        ? this.stmtListSiblingsNullParent.all(target.sourceId)
        : this.stmtListSiblingsWithParent.all(target.sourceId, target.parentNativeId)
    ) as SqliteEntryRow[]

    const kindSet = kinds && kinds.length > 0 ? new Set(kinds) : undefined
    const result: IndexedEntry[] = []
    for (const row of rows) {
      if (kindSet && !kindSet.has(row.kind as EntryKind))
        continue
      result.push(mapEntryRow(row))
    }
    return result
  }

  async listAllVideos(
    sourceId: SourceId,
    cursor?: string,
    limit?: number,
  ): Promise<{ items: IndexedEntry[], nextCursor?: string }> {
    const pageLimit = normalizePositiveLimit(limit, DEFAULT_LIST_ALL_VIDEOS_LIMIT)
    const rows = (
      cursor !== undefined
        ? this.stmtListAllVideosAfter.all(sourceId, cursor, pageLimit + 1)
        : this.stmtListAllVideosFirst.all(sourceId, pageLimit + 1)
    ) as SqliteEntryRow[]

    const hasMore = rows.length > pageLimit
    const items = (hasMore ? rows.slice(0, pageLimit) : rows).map(mapEntryRow)
    const nextCursor = hasMore ? items[items.length - 1]?.uid : undefined
    return nextCursor !== undefined ? { items, nextCursor } : { items }
  }

  async queryEntries(query: FileIndexQuery): Promise<FileIndexQueryResult> {
    const conditions: string[] = ['source_id = ?']
    const params: SqliteParam[] = [query.sourceId]

    if (query.parentNativeId !== undefined) {
      if (query.parentNativeId === null) {
        conditions.push('parent_native_id IS NULL')
      }
      else {
        conditions.push('parent_native_id = ?')
        params.push(query.parentNativeId)
      }
    }

    if (query.kinds && query.kinds.length > 0) {
      const placeholders = query.kinds.map(() => '?').join(', ')
      conditions.push(`kind IN (${placeholders})`)
      for (const kind of query.kinds)
        params.push(kind)
    }

    const needle = query.nameContains?.trim().toLowerCase()
    if (needle) {
      conditions.push('LOWER(name) LIKE ? ESCAPE \'\\\'')
      params.push(`%${escapeSqlLikePattern(needle)}%`)
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`
    const countRow = this.db.prepare(`SELECT COUNT(*) AS total FROM entries ${whereClause}`).get(...params) as { total: number | bigint } | undefined
    const total = Number(countRow?.total ?? 0)

    const offset = normalizeNonNegativeOffset(query.offset)
    const dataParams = [...params]
    let pagingSql = ''
    if (query.limit !== undefined) {
      pagingSql = ' LIMIT ? OFFSET ?'
      dataParams.push(Math.max(0, Math.floor(query.limit)), offset)
    }
    else if (offset > 0) {
      pagingSql = ' LIMIT -1 OFFSET ?'
      dataParams.push(offset)
    }

    const rows = this.db.prepare(`SELECT * FROM entries ${whereClause} ORDER BY uid ASC${pagingSql}`).all(...dataParams) as SqliteEntryRow[]
    return {
      items: rows.map(mapEntryRow),
      total,
    }
  }

  async getScopeState(sourceId: SourceId, scopeId: string): Promise<ScopeState | undefined> {
    const row = this.stmtGetScope.get(sourceId, scopeId) as SqliteScopeRow | undefined
    return row ? mapScopeRow(row) : undefined
  }

  async listScopeStates(sourceId: SourceId): Promise<ScopeState[]> {
    const rows = this.stmtListScopes.all(sourceId) as SqliteScopeRow[]
    return rows.map(mapScopeRow)
  }

  async saveScopeState(state: ScopeState): Promise<void> {
    this.runInTransaction(() => {
      this.writeScopeStateRow(state)
    })
  }

  async applyBatch(mutation: FileIndexBatchMutation): Promise<FileIndexBatchResult> {
    const nowMs = mutation.nowMs ?? this.now()
    const result = this.runInTransaction<FileIndexBatchResult>(() => {
      if (mutation.deleteUids) {
        for (const uid of mutation.deleteUids)
          this.stmtDeleteEntry.run(uid)
      }

      if (mutation.upserts) {
        for (const entry of mutation.upserts) {
          this.stmtUpsertEntry.run(
            entry.uid,
            entry.sourceId,
            entry.nativeId,
            entry.parentNativeId,
            entry.name,
            entry.path ?? null,
            entry.kind,
            entry.sizeBytes,
            entry.modifiedAtMs,
            entry.contentHash?.algo ?? null,
            entry.contentHash?.value ?? null,
            entry.ext !== undefined ? JSON.stringify(entry.ext) : null,
            entry.scanEpoch,
          )
        }
      }

      if (mutation.scopeStates) {
        for (const state of mutation.scopeStates)
          this.writeScopeStateRow(state)
      }

      const seqState = this.readSeqState(mutation.sourceId)
      const emittedEvents: FileChangeEvent[] = []

      if (mutation.events && mutation.events.length > 0) {
        for (const raw of mutation.events) {
          seqState.headSeq += 1
          const event: FileChangeEvent = {
            ...raw,
            seq: seqState.headSeq,
            entry: raw.entry ? cloneEntry(raw.entry) : undefined,
            previousEntry: raw.previousEntry ? cloneEntry(raw.previousEntry) : undefined,
          }
          if (event.previousUid === undefined)
            delete event.previousUid
          if (event.entry === undefined)
            delete event.entry
          if (event.previousEntry === undefined)
            delete event.previousEntry

          this.stmtInsertChangeLog.run(
            event.sourceId,
            event.seq,
            event.uid,
            event.previousUid ?? null,
            event.kind,
            event.entry !== undefined ? JSON.stringify(event.entry) : null,
            event.previousEntry !== undefined ? JSON.stringify(event.previousEntry) : null,
            event.occurredAtMs,
          )
          emittedEvents.push(cloneChangeEvent(event))
        }
        if (seqState.minAvailableSeq === 0 && emittedEvents.length > 0)
          seqState.minAvailableSeq = emittedEvents[0]!.seq
      }

      this.pruneChangeLogLocked(
        mutation.sourceId,
        seqState,
        this.policy.maxEvents,
        this.policy.maxAgeMs,
        nowMs,
      )

      return {
        storeIncarnation: this.storeIncarnation,
        minAvailableSeq: seqState.minAvailableSeq,
        headSeq: seqState.headSeq,
        emittedEvents,
      }
    })

    if (result.emittedEvents.length > 0)
      this.notifyListeners(mutation.sourceId, result.headSeq)

    return result
  }

  async readChangesSince(sourceId: SourceId, afterSeq: number, limit: number): Promise<ChangeBatch> {
    const seqState = this.readSeqState(sourceId)
    if (seqState.headSeq === 0 || afterSeq >= seqState.headSeq) {
      return {
        storeIncarnation: this.storeIncarnation,
        minAvailableSeq: seqState.minAvailableSeq,
        headSeq: seqState.headSeq,
        events: [],
      }
    }
    const maxCount = normalizePositiveLimit(limit, DEFAULT_LIST_ALL_VIDEOS_LIMIT)
    const rows = this.stmtReadChangesSince.all(sourceId, afterSeq, maxCount) as SqliteChangeLogRow[]
    return {
      storeIncarnation: this.storeIncarnation,
      minAvailableSeq: seqState.minAvailableSeq,
      headSeq: seqState.headSeq,
      events: rows.map(mapChangeLogRow),
    }
  }

  async pruneChangeLog(
    sourceId: SourceId,
    options?: { maxEvents?: number, maxAgeMs?: number, nowMs?: number },
  ): Promise<ChangeLogPruneResult> {
    const maxEvents = options?.maxEvents !== undefined ? Math.max(0, Math.floor(options.maxEvents)) : this.policy.maxEvents
    const maxAgeMs = options?.maxAgeMs !== undefined ? Math.max(0, options.maxAgeMs) : this.policy.maxAgeMs
    const nowMs = options?.nowMs ?? this.now()

    return this.runInTransaction<ChangeLogPruneResult>(() => {
      const seqState = this.readSeqState(sourceId)
      const prunedCount = this.pruneChangeLogLocked(sourceId, seqState, maxEvents, maxAgeMs, nowMs)
      return {
        minAvailableSeq: seqState.minAvailableSeq,
        headSeq: seqState.headSeq,
        prunedCount,
      }
    })
  }

  onChanges(listener: (sourceId: SourceId, headSeq: number) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async clearSource(sourceId: SourceId): Promise<{ storeIncarnation: string }> {
    const nextIncarnation = generateIncarnation(this.storeIncarnation)
    this.runInTransaction(() => {
      this.stmtDeleteEntriesBySource.run(sourceId)
      this.stmtDeleteScopesBySource.run(sourceId)
      this.stmtDeleteChangeLogBySource.run(sourceId)
      this.stmtDeleteMeta.run(makeSeqMetaKey(sourceId))
      this.stmtUpsertMeta.run(META_INCARNATION_KEY, nextIncarnation)
    })
    this.storeIncarnation = nextIncarnation
    return { storeIncarnation: nextIncarnation }
  }

  async clearAll(): Promise<{ storeIncarnation: string }> {
    const nextIncarnation = generateIncarnation(this.storeIncarnation)
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM entries; DELETE FROM scopes; DELETE FROM change_log; DELETE FROM meta;')
      this.stmtUpsertMeta.run(META_INCARNATION_KEY, nextIncarnation)
    })
    this.storeIncarnation = nextIncarnation
    return { storeIncarnation: nextIncarnation }
  }

  close(): void {
    this.listeners.clear()
    if (this.closed)
      return
    this.closed = true
    this.db.close?.()
  }

  private initOrLoadIncarnation(): string {
    const existing = this.stmtGetMeta.get(META_INCARNATION_KEY) as SqliteMetaRow | undefined
    if (existing?.value)
      return existing.value
    const created = generateIncarnation()
    this.runInTransaction(() => {
      const checkAgain = this.stmtGetMeta.get(META_INCARNATION_KEY) as SqliteMetaRow | undefined
      if (!checkAgain?.value)
        this.stmtUpsertMeta.run(META_INCARNATION_KEY, created)
    })
    const finalRow = this.stmtGetMeta.get(META_INCARNATION_KEY) as SqliteMetaRow | undefined
    return finalRow?.value ?? created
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
        // Ignore rollback failure when the transaction is already aborted.
      }
      throw error
    }
  }

  private writeScopeStateRow(state: ScopeState): void {
    this.stmtUpsertScope.run(
      state.sourceId,
      state.scopeId,
      state.rootNativeId,
      state.rootPath ?? null,
      state.label ?? null,
      state.committedEpoch,
      state.deltaCursor ?? null,
      state.lastFullSyncAtMs ?? null,
      state.lastDeltaSyncAtMs ?? null,
      state.updatedAtMs,
    )
  }

  private readSeqState(sourceId: SourceId): SqliteSeqState {
    const row = this.stmtGetMeta.get(makeSeqMetaKey(sourceId)) as SqliteMetaRow | undefined
    if (!row?.value)
      return { headSeq: 0, minAvailableSeq: 0 }
    try {
      const parsed = JSON.parse(row.value) as Partial<SqliteSeqState>
      return {
        headSeq: typeof parsed.headSeq === 'number' ? parsed.headSeq : 0,
        minAvailableSeq: typeof parsed.minAvailableSeq === 'number' ? parsed.minAvailableSeq : 0,
      }
    }
    catch {
      return { headSeq: 0, minAvailableSeq: 0 }
    }
  }

  private writeSeqState(sourceId: SourceId, state: SqliteSeqState): void {
    this.stmtUpsertMeta.run(makeSeqMetaKey(sourceId), JSON.stringify(state))
  }

  private pruneChangeLogLocked(
    sourceId: SourceId,
    seqState: SqliteSeqState,
    maxEvents: number | undefined,
    maxAgeMs: number | undefined,
    nowMs: number,
  ): number {
    if (seqState.headSeq === 0) {
      this.writeSeqState(sourceId, seqState)
      return 0
    }

    const prevMin = seqState.minAvailableSeq
    let minKeepSeq = seqState.minAvailableSeq

    if (maxAgeMs !== undefined) {
      const cutoffMs = nowMs - maxAgeMs
      const keepRow = this.stmtGetFirstNonExpiredSeq.get(sourceId, cutoffMs) as { min_keep_seq: number | bigint | null } | undefined
      const ageFloorSeq = keepRow?.min_keep_seq !== null && keepRow?.min_keep_seq !== undefined
        ? Number(keepRow.min_keep_seq)
        : seqState.headSeq + 1
      if (ageFloorSeq > minKeepSeq)
        minKeepSeq = ageFloorSeq
    }

    if (maxEvents !== undefined) {
      const countFloorSeq = maxEvents === 0 ? seqState.headSeq + 1 : seqState.headSeq - maxEvents + 1
      if (countFloorSeq > minKeepSeq)
        minKeepSeq = countFloorSeq
    }

    if (minKeepSeq > seqState.minAvailableSeq) {
      this.stmtDeleteChangeLogBelowSeq.run(sourceId, minKeepSeq)
      const minRow = this.stmtGetMinChangeLogSeq.get(sourceId) as { min_seq: number | bigint | null } | undefined
      seqState.minAvailableSeq = minRow?.min_seq !== null && minRow?.min_seq !== undefined
        ? Number(minRow.min_seq)
        : seqState.headSeq + 1
    }

    this.writeSeqState(sourceId, seqState)
    if (prevMin === 0 || seqState.minAvailableSeq <= prevMin)
      return 0
    return seqState.minAvailableSeq - prevMin
  }

  private notifyListeners(sourceId: SourceId, headSeq: number): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(sourceId, headSeq)
      }
      catch {
        // Isolate subscriber errors from store mutations.
      }
    }
  }
}

export function createSqliteFileIndexStore(
  db: SqliteDatabaseLike,
  options?: SqliteFileIndexStoreOptions,
): SqliteFileIndexStore {
  return new SqliteFileIndexStore(db, options)
}
