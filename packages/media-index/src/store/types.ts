import type {
  BindingRecord,
  CursorRecord,
  EdgeRecord,
  FileRecord,
  FolderRecord,
  InboxRecord,
  JobRecord,
  ResourceRecord,
  RunRecord,
  ScopeRecord,
  SourceRecord,
  StagingRecord,
  TargetRecord,
  TaskRecord,
  UnitRecord,
} from '../types.ts'

export interface StoreTableMap {
  scopes: ScopeRecord
  runs: RunRecord
  units: UnitRecord
  staging: StagingRecord
  files: FileRecord
  folders: FolderRecord
  bindings: BindingRecord
  sources: SourceRecord
  jobs: JobRecord
  inbox: InboxRecord
  tasks: TaskRecord
  targets: TargetRecord
  edges: EdgeRecord
  resources: ResourceRecord
  cursors: CursorRecord
}

export type StoreTableName = keyof StoreTableMap

export const ALL_STORE_TABLES: readonly StoreTableName[] = [
  'scopes',
  'runs',
  'units',
  'staging',
  'files',
  'folders',
  'bindings',
  'sources',
  'jobs',
  'inbox',
  'tasks',
  'targets',
  'edges',
  'resources',
  'cursors',
] as const

export type KeyPart = string | number
export type CompositeKey = readonly KeyPart[]

export const TABLE_KEY_PATHS: Record<StoreTableName, readonly string[]> = {
  scopes: ['scopeId'],
  runs: ['scopeId', 'runId'],
  units: ['scopeId', 'runId', 'unitId'],
  staging: ['scopeId', 'runId', 'unitId', 'attempt', 'entityKey'],
  files: ['scopeId', 'fid'],
  folders: ['scopeId', 'cid'],
  bindings: ['scopeId', 'fid'],
  sources: ['scopeId', 'sourceKey'],
  jobs: ['scopeId', 'jobKey'],
  inbox: ['scopeId', 'seq'],
  tasks: ['scopeId', 'taskKey', 'generation'],
  targets: ['scopeId', 'runId', 'fid'],
  edges: ['scopeId', 'runId', 'fid', 'planRev', 'provider'],
  resources: ['scopeId', 'resourceId'],
  cursors: ['scopeId', 'consumerId'],
}

export interface TableIndexSpec {
  name: string
  keyPath: readonly string[]
  unique?: boolean
}

export const TABLE_INDEXES: Record<StoreTableName, readonly TableIndexSpec[]> = {
  scopes: [],
  runs: [
    { name: 'by_scope_started', keyPath: ['scopeId', 'startedAt'] },
    { name: 'by_scope_cycle', keyPath: ['scopeId', 'cycleSeq'], unique: true },
  ],
  units: [
    { name: 'by_scope_run_state', keyPath: ['scopeId', 'runId', 'state'] },
    { name: 'by_scope_run_cid', keyPath: ['scopeId', 'runId', 'cid'] },
  ],
  staging: [],
  files: [
    { name: 'by_scope_parent_kind', keyPath: ['scopeId', 'parentId', 'kind'] },
    { name: 'by_scope_kind_presence', keyPath: ['scopeId', 'kind', 'presence'] },
    { name: 'by_scope_seen', keyPath: ['scopeId', 'seenRunId'] },
  ],
  folders: [
    { name: 'by_scope_status', keyPath: ['scopeId', 'status'] },
  ],
  bindings: [
    { name: 'by_scope_status', keyPath: ['scopeId', 'status'] },
    { name: 'by_scope_parent', keyPath: ['scopeId', 'parentId'] },
    { name: 'by_scope_nfo', keyPath: ['scopeId', 'nfoId'] },
  ],
  sources: [
    { name: 'by_scope_provider', keyPath: ['scopeId', 'provider'] },
    { name: 'by_scope_expires', keyPath: ['scopeId', 'expiresAt'] },
  ],
  jobs: [
    { name: 'by_scope_state_ready', keyPath: ['scopeId', 'state', 'readyAt'] },
    { name: 'by_scope_run_state', keyPath: ['scopeId', 'runId', 'state'] },
  ],
  inbox: [
    { name: 'by_scope_state_ready', keyPath: ['scopeId', 'state', 'readyAt'] },
    { name: 'by_scope_run_state', keyPath: ['scopeId', 'runId', 'state'] },
    { name: 'by_scope_event', keyPath: ['scopeId', 'input.eventId'], unique: true },
  ],
  tasks: [
    { name: 'by_scope_state', keyPath: ['scopeId', 'state'] },
  ],
  targets: [
    { name: 'by_scope_run_state', keyPath: ['scopeId', 'runId', 'state'] },
  ],
  edges: [
    { name: 'by_scope_job', keyPath: ['scopeId', 'jobKey'] },
  ],
  resources: [],
  cursors: [],
}

export interface MediaIndexTx {
  get: <T extends StoreTableName>(table: T, key: CompositeKey) => Promise<StoreTableMap[T] | undefined>
  put: <T extends StoreTableName>(table: T, record: StoreTableMap[T]) => Promise<void>
  delete: <T extends StoreTableName>(table: T, key: CompositeKey) => Promise<void>
  listByScope: <T extends StoreTableName>(table: T, scopeId: string) => Promise<StoreTableMap[T][]>
  listByPrefix: <T extends StoreTableName>(table: T, prefix: CompositeKey) => Promise<StoreTableMap[T][]>
  deleteByPrefix: <T extends StoreTableName>(table: T, prefix: CompositeKey) => Promise<number>
}

export interface MediaIndexStore {
  transaction: <R>(
    tables: readonly StoreTableName[],
    mode: 'readonly' | 'readwrite',
    fn: (tx: MediaIndexTx) => Promise<R>,
  ) => Promise<R>
  clearScope: (scopeId: string) => Promise<void>
  close: () => void
}

export class MediaIndexStorageError extends Error {
  readonly code: 'quota' | 'storage'

  constructor(code: 'quota' | 'storage', message: string, cause?: unknown) {
    super(message, { cause })
    this.name = 'MediaIndexStorageError'
    this.code = code
  }
}

export function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object')
    return false
  const candidate = error as { name?: unknown, code?: unknown }
  return candidate.name === 'QuotaExceededError' || candidate.code === 22 || candidate.code === 1014 || candidate.code === 'quota'
}

export function extractRecordKey<T extends StoreTableName>(table: T, record: StoreTableMap[T]): KeyPart[] {
  const keyPath = TABLE_KEY_PATHS[table]
  const obj = record as unknown as Record<string, unknown>
  return keyPath.map((field) => {
    const value = obj[field]
    if (typeof value !== 'string' && typeof value !== 'number')
      throw new MediaIndexStorageError('storage', `Invalid primary key field ${table}.${field}`)
    return value
  })
}

export function compareKeyPart(a: KeyPart, b: KeyPart): number {
  if (typeof a === 'number' && typeof b === 'number')
    return a - b
  const sa = String(a)
  const sb = String(b)
  return sa < sb ? -1 : sa > sb ? 1 : 0
}

export function compareCompositeKeys(a: CompositeKey, b: CompositeKey): number {
  const len = Math.min(a.length, b.length)
  for (let i = 0; i < len; i++) {
    const cmp = compareKeyPart(a[i]!, b[i]!)
    if (cmp !== 0)
      return cmp
  }
  return a.length - b.length
}

export function matchesKeyPrefix(key: CompositeKey, prefix: CompositeKey): boolean {
  if (key.length < prefix.length)
    return false
  for (let i = 0; i < prefix.length; i++) {
    if (key[i] !== prefix[i])
      return false
  }
  return true
}

export function serializeCompositeKey(key: CompositeKey): string {
  return JSON.stringify(key)
}
