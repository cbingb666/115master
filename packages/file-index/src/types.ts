export type SourceProviderKind = '115' | 'local' | 'webdav' | 'aliyun' | 'smb' | (string & {})

export type SourceId = string & { readonly __brand: 'SourceId' }

export type FileUid = string & { readonly __brand: 'FileUid' }

export type EntryKind = 'directory' | 'video' | 'nfo' | 'subtitle' | 'image' | 'other'

export type ContentHashAlgo = 'sha1' | 'md5' | 'etag' | 'quickxor' | 'oshash'

export interface ContentHash {
  algo: ContentHashAlgo
  value: string
}

export interface IndexedEntry {
  uid: FileUid
  sourceId: SourceId
  nativeId: string
  parentNativeId: string | null
  name: string
  path?: string
  kind: EntryKind
  sizeBytes: number
  modifiedAtMs: number
  contentHash?: ContentHash
  ext?: Readonly<Record<string, unknown>>
  scanEpoch: number
}

export interface FileSourceCapabilities {
  incrementalDelta: boolean
  recursiveListing: boolean
  stableNativeId: boolean
}

export type SourceEntryInput = Omit<IndexedEntry, 'uid' | 'sourceId' | 'scanEpoch'>

export interface FileSourceListRequest {
  rootNativeId: string
  recursive: boolean
  cursor?: string
  pageSize?: number
  kinds?: readonly EntryKind[]
  signal: AbortSignal
}

export interface FileSourceListPage {
  items: SourceEntryInput[]
  nextCursor?: string
  totalHint?: number
}

export interface FileSourceDeltaEvent {
  type: 'upsert' | 'delete'
  nativeId: string
  entry?: SourceEntryInput
}

export interface FileSourceDeltaRequest {
  cursor?: string
  scopeId: string
  rootNativeId: string
  signal: AbortSignal
}

export interface FileSourceDeltaPage {
  events: FileSourceDeltaEvent[]
  nextCursor: string
  hasMore: boolean
  resetRequired?: boolean
}

export interface FileSourcePort {
  readonly sourceId: SourceId
  readonly provider: SourceProviderKind
  readonly capabilities: Readonly<FileSourceCapabilities>
  listEntries: (req: FileSourceListRequest) => Promise<FileSourceListPage>
  listDelta?: (req: FileSourceDeltaRequest) => Promise<FileSourceDeltaPage>
  getAncestorNames?: (nativeId: string, signal: AbortSignal) => Promise<readonly string[]>
}

export interface SyncScope {
  id: string
  sourceId: SourceId
  rootNativeId: string
  rootPath?: string
  label?: string
  recursive?: boolean
  kinds?: readonly EntryKind[]
}

export interface ScopeState {
  scopeId: string
  sourceId: SourceId
  rootNativeId: string
  rootPath?: string
  label?: string
  committedEpoch: number
  deltaCursor?: string
  lastFullSyncAtMs?: number
  lastDeltaSyncAtMs?: number
  updatedAtMs: number
}

export type FileChangeType = 'added' | 'updated' | 'renamed' | 'moved' | 'replaced' | 'deleted'

export interface FileChangeEvent {
  seq: number
  sourceId: SourceId
  uid: FileUid
  previousUid?: FileUid
  kind: FileChangeType
  entry?: IndexedEntry
  previousEntry?: IndexedEntry
  occurredAtMs: number
}

export type NewFileChangeEvent = Omit<FileChangeEvent, 'seq'>

export interface ChangeBatch {
  storeIncarnation: string
  minAvailableSeq: number
  headSeq: number
  events: FileChangeEvent[]
}

export interface FileIndexQuery {
  sourceId: SourceId
  parentNativeId?: string | null
  kinds?: readonly EntryKind[]
  nameContains?: string
  offset?: number
  limit?: number
}

export interface FileIndexQueryResult {
  items: IndexedEntry[]
  total: number
}

export interface StoreChangeLogPolicy {
  /** 每个来源最多保留的变更日志条数；超限时按最旧 seq 裁剪。 */
  maxEvents?: number
  /** 变更日志最大保留时长（毫秒）；超龄记录将在写入或手动裁剪时移除。 */
  maxAgeMs?: number
}

export interface FileIndexBatchMutation {
  sourceId: SourceId
  upserts?: readonly IndexedEntry[]
  deleteUids?: readonly FileUid[]
  events?: readonly NewFileChangeEvent[]
  scopeStates?: readonly ScopeState[]
  nowMs?: number
}

export interface FileIndexBatchResult {
  storeIncarnation: string
  minAvailableSeq: number
  headSeq: number
  emittedEvents: FileChangeEvent[]
}

export interface ChangeLogPruneResult {
  minAvailableSeq: number
  headSeq: number
  prunedCount: number
}

export interface FileIndexReader {
  getEntry: (uid: FileUid) => Promise<IndexedEntry | undefined>
  listSiblings: (
    target: Pick<IndexedEntry, 'sourceId' | 'parentNativeId'>,
    kinds?: readonly EntryKind[],
  ) => Promise<IndexedEntry[]>
  listAllVideos: (sourceId: SourceId, cursor?: string, limit?: number) => Promise<{
    items: IndexedEntry[]
    nextCursor?: string
  }>
  readChangesSince: (sourceId: SourceId, afterSeq: number, limit: number) => Promise<ChangeBatch>
  onChanges: (listener: (sourceId: SourceId, headSeq: number) => void) => () => void
}

export interface FileIndexStore extends FileIndexReader {
  getStoreIncarnation: () => Promise<string>
  getEntries: (uids: readonly FileUid[]) => Promise<IndexedEntry[]>
  listEntriesBySource: (sourceId: SourceId) => Promise<IndexedEntry[]>
  queryEntries: (query: FileIndexQuery) => Promise<FileIndexQueryResult>
  getScopeState: (sourceId: SourceId, scopeId: string) => Promise<ScopeState | undefined>
  listScopeStates: (sourceId: SourceId) => Promise<ScopeState[]>
  saveScopeState: (state: ScopeState) => Promise<void>
  applyBatch: (mutation: FileIndexBatchMutation) => Promise<FileIndexBatchResult>
  pruneChangeLog: (
    sourceId: SourceId,
    options?: { maxEvents?: number, maxAgeMs?: number, nowMs?: number },
  ) => Promise<ChangeLogPruneResult>
  clearSource: (sourceId: SourceId) => Promise<{ storeIncarnation: string }>
  clearAll: () => Promise<{ storeIncarnation: string }>
  close: () => Promise<void> | void
}

export interface LeaderGuardPort {
  acquireLeader: (
    lockKey: string,
    signal: AbortSignal,
    onGranted: (leaderSignal: AbortSignal) => Promise<void> | void,
  ) => () => void
}

export interface MassDeleteGuardOptions {
  enabled?: boolean
  minEntries?: number
  maxDeleteRatio?: number
}

export interface SyncPageFetchedInfo {
  scopeId: string
  pageIndex: number
  pageCount: number
  fetchedTotal: number
  /** 本次同步累计已拉取的视频条目数（不含 nfo 等侧车文件），供扫描期发现数展示 */
  fetchedVideoTotal: number
  totalHint?: number
}

export interface SyncOptions {
  signal?: AbortSignal
  pageSize?: number
  forcePrune?: boolean
  onPageFetched?: (info: SyncPageFetchedInfo) => void
}

export interface SyncSummary {
  mode: 'full' | 'delta' | 'delta_fallback_full'
  sourceId: SourceId
  scopeIds: string[]
  committedEpoch: number
  scannedCount: number
  added: number
  updated: number
  renamed: number
  moved: number
  replaced: number
  deleted: number
  headSeq: number
  storeIncarnation: string
  deltaCursor?: string
}

export class MassDeleteGuardError extends Error {
  readonly code = 'MASS_DELETE_GUARD'
  readonly sourceId: SourceId
  readonly existingCount: number
  readonly staleCount: number
  readonly ratio: number
  readonly threshold: number
  readonly minEntries: number

  constructor(params: {
    sourceId: SourceId
    existingCount: number
    staleCount: number
    ratio: number
    threshold: number
    minEntries: number
  }) {
    const pct = (params.ratio * 100).toFixed(1)
    const thresholdPct = (params.threshold * 100).toFixed(1)
    super(
      `Mass delete guard triggered for source "${params.sourceId}": ${params.staleCount}/${params.existingCount} entries (${pct}%) exceed threshold (${thresholdPct}%). Pass forcePrune: true to confirm deletion.`,
    )
    this.name = 'MassDeleteGuardError'
    this.sourceId = params.sourceId
    this.existingCount = params.existingCount
    this.staleCount = params.staleCount
    this.ratio = params.ratio
    this.threshold = params.threshold
    this.minEntries = params.minEntries
  }
}

const FILE_UID_DELIMITER = '::'

const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'mkv',
  'avi',
  'mov',
  'wmv',
  'flv',
  'webm',
  'm4v',
  'ts',
  'm2ts',
  'mts',
  'vob',
  'iso',
  'rmvb',
  'rm',
  'mpg',
  'mpeg',
  '3gp',
  'ogv',
  'asf',
  'f4v',
  'divx',
  'mxf',
  'strm',
])

const NFO_EXTENSIONS = new Set(['nfo'])

const SUBTITLE_EXTENSIONS = new Set([
  'srt',
  'ass',
  'ssa',
  'vtt',
  'sub',
  'idx',
  'sup',
  'smi',
  'lrc',
  'dfxp',
  'ttml',
])

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'bmp',
  'avif',
  'tiff',
  'tif',
  'heic',
  'heif',
  'svg',
])

export function createSourceId(providerOrId: SourceProviderKind, instanceKey?: string): SourceId {
  const raw = instanceKey === undefined
    ? providerOrId.trim()
    : `${providerOrId.trim()}:${instanceKey.trim()}`
  if (!raw)
    throw new Error('SourceId must not be empty.')
  if (instanceKey !== undefined && (!providerOrId.trim() || !instanceKey.trim()))
    throw new Error('Both provider and instanceKey must be non-empty when creating a SourceId.')
  if (raw.includes(FILE_UID_DELIMITER))
    throw new Error(`SourceId "${raw}" must not contain "${FILE_UID_DELIMITER}".`)
  return raw as SourceId
}

export function createFileUid(sourceId: SourceId, nativeId: string): FileUid {
  if (!sourceId || sourceId.includes(FILE_UID_DELIMITER))
    throw new Error(`Invalid SourceId "${String(sourceId)}" for FileUid.`)
  if (!nativeId)
    throw new Error('nativeId must not be empty when creating a FileUid.')
  return `${sourceId}${FILE_UID_DELIMITER}${nativeId}` as FileUid
}

export function parseFileUid(uid: FileUid | string): { sourceId: SourceId, nativeId: string } {
  const idx = uid.indexOf(FILE_UID_DELIMITER)
  if (idx <= 0 || idx + FILE_UID_DELIMITER.length >= uid.length)
    throw new Error(`Invalid FileUid "${uid}": expected "<sourceId>::<nativeId>".`)
  const sourceId = uid.slice(0, idx) as SourceId
  const nativeId = uid.slice(idx + FILE_UID_DELIMITER.length)
  return { sourceId, nativeId }
}

export function classifyEntryKind(name: string, options?: { isDirectory?: boolean }): EntryKind {
  if (options?.isDirectory)
    return 'directory'
  const trimmed = name.trim()
  if (!trimmed)
    return 'other'
  const lastSlash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  const baseName = lastSlash >= 0 ? trimmed.slice(lastSlash + 1) : trimmed
  const dotIdx = baseName.lastIndexOf('.')
  if (dotIdx <= 0 || dotIdx === baseName.length - 1)
    return 'other'
  const ext = baseName.slice(dotIdx + 1).toLowerCase()
  if (VIDEO_EXTENSIONS.has(ext))
    return 'video'
  if (NFO_EXTENSIONS.has(ext))
    return 'nfo'
  if (SUBTITLE_EXTENSIONS.has(ext))
    return 'subtitle'
  if (IMAGE_EXTENSIONS.has(ext))
    return 'image'
  return 'other'
}
