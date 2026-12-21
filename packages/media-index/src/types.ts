import type { MovieSourceId, MovieSourceResult, NfoMovie, TmdbQuery } from '@115master/movie-source'

export const MEDIA_INDEX_SCHEMA_VERSION = 1
export const DEFAULT_RULES_REV = 'rules-v0.8'
export const VIDEO_LIST_PAGE_LIMIT = 1150
export const DIRECTORY_PAGE_LIMIT = 1150

/** 受控脱敏错误码集合（原始异常正文禁止落库）。 */
export type ErrorCode
  = | 'auth'
    | 'permission'
    | 'rateLimit'
    | 'challenge'
    | 'offline'
    | 'timeout'
    | 'quota'
    | 'invalidPage'
    | 'orderDrift'
    | 'identityConflict'
    | 'incompleteDir'
    | 'needsBody'
    | 'noIdentity'
    | 'notFound'
    | 'ambiguous'
    | 'sourceError'
    | 'staleInput'
    | 'unsupported'
    | 'storage'
    | 'gap'
    | 'budget'
    | 'revoked'
    | 'unknown'

export type RawValue = string | number

export type RunExecutionMode = 'background' | 'foreground'
export type RunMode = 'full' | 'delta' | 'targeted' | 'retry'
export type RunStrategy = 'filtered' | 'tree' | 'mixed'
export type RunState = 'queued' | 'running' | 'pausing' | 'paused' | 'blocked' | 'partial' | 'done' | 'stopped'
export type RunStage = 'discover' | 'reconcile' | 'folders' | 'enrich' | 'finalize'
export type RunCoverage = 'unknown' | 'listing' | 'listed' | 'verifying' | 'verified' | 'partial'
export type LocalMode = 'required' | 'skipped'
export type InputOrigin = 'initial' | 'offline' | 'change' | 'manual' | 'recovery' | 'demand'
export type RefreshStrength = 'reuse' | 'force'
export type LaneState = 'idle' | 'queued' | 'running' | 'waiting' | 'paused' | 'drained'
export type UnitPurpose = 'videoList' | 'siblings' | 'tree'
export type UnitState = 'queued' | 'reading' | 'sealed' | 'applying' | 'applied' | 'blocked' | 'abandoned'
export type StagingKind = 'video' | 'nfo' | 'image' | 'folder' | 'other' | 'uncertain'
export type FileKind = 'video' | 'nfo' | 'image' | 'uncertain'
export type FilePresence = 'active' | 'suspect' | 'hidden' | 'removed'
export type FileSource = 'filtered' | 'directory' | 'primaryRow'
export type VersionTrust = 'comparable' | 'weak' | 'conflict'
export type FolderStatus = 'unknown' | 'pending' | 'complete' | 'incomplete' | 'inaccessible' | 'skipped'
export type BindingStatus = 'pending' | 'matched' | 'unmatched' | 'ambiguous' | 'blocked' | 'failed'
export type ReadItemStatus = BindingStatus | 'absent' | 'stale' | 'unavailable'
export type JobKind = 'offlineScan' | 'landing' | 'verifyFile' | 'matchDir' | 'identify' | 'readNfo' | 'lookup' | 'compose'
export type JobState = 'queued' | 'running' | 'retry' | 'blocked' | 'done' | 'failed' | 'obsolete'
export type JobLane = 'index' | 'scrape'
export type InboxState = 'queued' | 'accepted' | 'resolving' | 'retry' | 'settled' | 'failed' | 'cancelled' | 'transferred'
export type InboxTargetType = 'file' | 'directory' | 'offlineTask' | 'offlineScan' | 'scope'
export type InboxSource = 'primaryRow' | 'search' | 'aps' | 'history' | 'offline' | 'host' | 'manual'
export type TaskEvidence = 'initial' | 'submission' | 'restart' | 'observed' | 'uncertain'
export type TaskDisplayStatus = 'finished' | 'failed' | 'forbidden' | 'other'
export type TaskLandingKind = 'manifest' | 'dedicated' | 'shared' | 'unknown'
export type TaskState = 'baseline' | 'tracking' | 'partialSave' | 'verifying' | 'settled' | 'failed' | 'gap'
export type TargetDelta = 'added' | 'updated' | 'unchanged' | 'suspect' | 'hidden' | 'removed' | 'pending'
export type TargetState
  = | 'observed'
    | 'queued'
    | 'running'
    | 'waiting'
    | 'matched'
    | 'unmatched'
    | 'ambiguous'
    | 'failed'
    | 'partial'
    | 'skipped'
    | 'superseded'
    | 'cancelled'
export type EdgeState = 'waiting' | 'hit' | 'notFound' | 'failed' | 'skipped' | 'obsolete'
export type DemandUrgency = 'visible' | 'prefetch'
export type DemandAckState = 'ready' | 'accepted' | 'promoted' | 'joined' | 'deferred' | 'blocked' | 'rejected' | 'ignored'
export type CycleEventType = 'cycle.completed' | 'cycle.stopped'
export type CycleOutcome = 'success' | 'noChanges' | 'partial' | 'stopped'
export type ChangeKind = 'files.changed' | 'progress' | 'policy' | 'reset'

/** 对象 1 · 文件版本投影 */
export interface Entry {
  name: string
  sizeBytes: string | null
  sha1: string | null
  createdRaw: string | null
  updatedRaw: string | null
  durationSec: number | null
  videoFlag: boolean | null
}

/** 对象 2 · 识别结果 */
export interface Identity {
  kind: 'code' | 'tmdb' | 'provider' | 'title'
  value: string
  strength: 'strong' | 'candidate' | 'conflict'
  ruleRev: string
  tmdbQuery?: TmdbQuery
}

/** 对象 7 · 图片引用（不存外部签名 URL 或二进制） */
export interface Art {
  kind: 'poster' | 'fanart' | 'still' | 'portrait'
  origin: string
  ref: string
  sort: number
  actor?: string
}

/** 对象 4 · 演职人员 */
export interface Person {
  name: string
  personId: string | null
  role: string | null
  portrait: Art | null
}

/** 对象 5 · 来源评分 */
export interface Rating {
  source: string
  value: number
  max: number
  votes: number | null
}

/** 对象 6 · 来源编号 */
export interface SourceId {
  namespace: string
  value: string
}

/** 对象 3 · 影片展示投影 */
export interface Movie {
  title: string | null
  originalTitle: string | null
  code: string | null
  year: number | null
  premiered: string | null
  runtimeMin: number | null
  plot: string | null
  actors: Person[]
  directors: string[]
  studios: string[]
  genres: string[]
  tags: string[]
  series: string | null
  showTitle: string | null
  season: number | null
  episode: number | null
  ratings: Rating[]
  ids: SourceId[]
}

/** 对象 8 · 本轮差异 */
export interface Delta {
  added: number
  updated: number
  unchanged: number
  suspect: number
  removed: number
  hidden: number
}

/** 对象 10 · 资料状态计数（仅统计 active 视频） */
export interface Counts {
  pending: number
  matched: number
  unmatched: number
  ambiguous: number
  blocked: number
  failed: number
}

/** 对象 12 · 字段归属 */
export interface Origin {
  field: string
  sourceKey: string
}

/** 对象 11 · 单文件只读结果 */
export interface ReadItem {
  fid: string
  fileRev: number | null
  status: ReadItemStatus
  movie: Movie | null
  art: Art[]
  provenance: Origin[]
  reason: ErrorCode | null
  checkedAt: number | null
  stale: boolean
}

/** 对象 13 · 订阅变化通知（不含片名、网址或原始行） */
export interface Change {
  changeSeq: number
  runId: string | null
  kind: ChangeKind
  fids: string[]
  refreshAll: boolean
  epoch: number
  policyRev: number
}

/** 对象 14 · 规范化持久输入 */
export interface InboxInput {
  eventId: string
  origin: InputOrigin
  intent: RunMode
  targetType: InboxTargetType
  targetId: string | null
  parentId: string | null
  observedAt: number
  requestId: string | null
  source: InboxSource
  generation: number | null
  obsSeq: number | null
  versionHint: string | null
}

/** 对象 15 · 本轮目标计数 */
export interface WorkCounts {
  accepted: number
  queued: number
  running: number
  waiting: number
  matched: number
  unmatched: number
  ambiguous: number
  failed: number
  partial: number
  skipped: number
  superseded: number
  cancelled: number
  processed: number
}

/** 对象 16 · 持久结束事件 */
export interface CycleEvent {
  eventId: string
  type: CycleEventType
  runId: string
  cycleSeq: number
  outcome: CycleOutcome
  throughSeq: number
  coverage: RunCoverage
  delta: Delta
  work: WorkCounts
  endedAt: number
}

/** 对象 18 · 单文件需求 */
export interface DemandItem {
  fid: string
  urgency: DemandUrgency
  rank: number
  parentId: string | null
  entry: Entry | null
  contextId: string
}

/** 对象 17 · 消费端需求快照 */
export interface DemandSnapshot {
  revision: number
  items: DemandItem[]
  sessionId: string
  viewRev: number
  fast: boolean
}

/** 对象 19 · 受理回执 */
export interface DemandAck {
  fid: string
  revision: number
  state: DemandAckState
  runId: string | null
  reason: ErrorCode | null
  epoch: number
  policyRev: number
  sessionId: string
  viewRev: number
  paused: boolean
  seq: number | null
  changeSeq: number
  contextId: string
}

/** 对象 20 · 用途授权（每个来源独立，默认 false） */
export interface Grant {
  provider: string
  browse: boolean
  batch: boolean
  persist: boolean
  image: boolean
  allowedFields: string[]
  order: number
}

/** 对象 21 · 领取凭据 */
export interface Claim {
  writerId: string
  epoch: number
  fence: number
  policyRev: number
  rulesRev: string
  claimSeq: number
  expectedKey: string
  attempt: number | null
  capturedSeq: number | null
  offset: number | null
  obsSeq: number | null
  expiresAt: number
}

/** 对象 22 · 轮次预算 */
export interface Budget {
  maxInputs: number
  windowMs: number
  maxFailures: number
  retryMs: number
  maxPages: number
  maxChildren: number
  maxReopens: number
  quietMs: number
}

/** 对象 23 · 落点成员证据 */
export interface Member {
  key: string
  fid: string | null
  version: string | null
  parentId: string | null
}

/** 对象 24 · NFO 解析依据 */
export interface NfoFacts {
  parserRev: string
  rootKind: 'movie' | 'episodedetails'
  javId: string | null
  codes: string[]
  season: number | null
  episode: number | null
  declarations: string[]
  complete: boolean
}

/** 对象 9 · 进度快照 */
export interface Status {
  runId: string
  state: RunState
  stage: RunStage
  coverage: RunCoverage
  reported: number | null
  discovered: number
  foldersTotal: number | null
  foldersDone: number
  statuses: Counts
  delta: Delta
  lastListAt: number | null
  lastVerifiedAt: number | null
  lastSidecarAt: number | null
  resumeAt: number | null
  blockCode: ErrorCode | null
  changeSeq: number
  indexState: LaneState
  scrapeState: LaneState
  work: WorkCounts
  waitingInputs: number
  userPaused: boolean
  listed: number
  targeted: number
  gaps: ErrorCode[]
  mode: RunMode
  refresh: RefreshStrength
  origin: InputOrigin
  startedAt: number
  endedAt: number | null
  outcome: CycleOutcome | null
  requestId: string | null
}

/** 对象 26 · 排队手动请求 */
export interface QueuedRequest {
  requestId: string
  mode: 'full' | 'delta' | 'retry'
  refresh: RefreshStrength
  seq: number
}

/** 对象 25 · 范围状态 */
export interface ScopeStatus {
  enabled: boolean
  userPaused: boolean
  pausing: boolean
  pauseSaveFailed?: boolean
  blockCode: ErrorCode | null
  active: Status | null
  foregroundPending: number
  latest: Status | null
  queued: QueuedRequest[]
  waitingInputs: number
  pauseAdded: number
  statuses: Counts
  suspect: number
  hidden: number
  removed: number
  uncertain: number
  lastVerifiedAt: number | null
}

/** 对象 27 · 一致快照 */
export interface Snapshot {
  epoch: number
  policyRev: number
  changeSeq: number
  status: ScopeStatus | null
  items: ReadItem[]
}

/** 对象 28 · 只读行引用 */
export interface ReadKey {
  fid: string
  contextId: string
  parentId: string | null
  entry: Entry | null
}

/** 对象 29 · 前台单文件交付 */
export interface DemandResult {
  sessionId: string
  viewRev: number
  revision: number
  contextId: string
  epoch: number
  policyRev: number
  changeSeq: number
  item: ReadItem
}

// ======================= 15 张持久化表记录 =======================

/** 表 1 · scopes */
export interface ScopeRecord {
  scopeId: string
  schemaVersion: number
  policyRev: number
  rulesRev: string
  activeRunId: string | null
  writerId: string | null
  fence: number
  leaseUntil: number | null
  lastListAt: number | null
  lastVerifiedAt: number | null
  lastSidecarAt: number | null
  changeSeq: number
  enabled: boolean
  userPaused: boolean
  inputSeq: number
  cycleSeq: number
  epoch: number
  pausing: boolean
  pauseSeq: number | null
  blockCode: ErrorCode | null
  obsSeq: number
  grants: Grant[]
  anchor: string[]
  baselineReady: boolean
  offlineGap: ErrorCode | null
  lookupSeq: number
}

/** 表 2 · runs */
export interface RunRecord {
  scopeId: string
  runId: string
  executionMode: RunExecutionMode
  mode: RunMode
  strategy: RunStrategy
  state: RunState
  stage: RunStage
  coverage: RunCoverage
  localMode: LocalMode
  policyRev: number
  rulesRev: string
  startedAt: number
  updatedAt: number
  endedAt: number | null
  blockCode: ErrorCode | null
  resumeAt: number | null
  delta: Delta
  origin: InputOrigin
  refresh: RefreshStrength
  throughSeq: number
  indexState: LaneState
  scrapeState: LaneState
  cycleSeq: number | null
  completion: CycleEvent | null
  sealedAt: number | null
  cutoffSeq: number | null
  budget: Budget
  work: WorkCounts
  gaps: ErrorCode[]
  pausedMs: number
  pauseStart: number | null
  pagesUsed: number
  childrenUsed: number
  requestId: string | null
}

/** 表 3 · units */
export interface UnitRecord {
  scopeId: string
  runId: string
  unitId: string
  cid: string
  purpose: UnitPurpose
  attempt: number
  state: UnitState
  queryKey: string
  orderKey: string | null
  total: number | null
  nextOffset: number
  uniqueRows: number
  pageCount: number
  applyCursor: string | null
  errorCode: ErrorCode | null
  checkedAt: number | null
  owners: number[]
  dirtySeq: number
  coveredSeq: number
  capturedSeq: number | null
  priorAttempt: number | null
  stable: boolean
  projectionKey: string | null
  claimSeq: number
  claim: Claim | null
  failures: number
  readyAt: number
  queuedAt: number
  deadline: number
  priority: number
  reopens: number
}

/** 表 4 · staging */
export interface StagingRecord {
  scopeId: string
  runId: string
  unitId: string
  attempt: number
  entityKey: string
  ordinal: number
  kind: StagingKind
  parentId: string
  entry: Entry | null
  obsSeq: number
  source: 'filtered' | 'directory'
  shape: string
}

/** 表 5 · files */
export interface FileRecord {
  scopeId: string
  fid: string
  parentId: string
  kind: FileKind
  entry: Entry
  fileRev: number
  presence: FilePresence
  seenRunId: string
  firstSeenAt: number
  checkedAt: number
  missingSince: number | null
  removedAt: number | null
  source: FileSource
  shape: string
  obsSeq: number
  versionTrust: VersionTrust
}

/** 表 6 · folders */
export interface FolderRecord {
  scopeId: string
  cid: string
  parentId: string | null
  name: string | null
  status: FolderStatus
  membersRev: number
  verifiedRunId: string | null
  checkedAt: number | null
  errorCode: ErrorCode | null
  obsSeq: number
  stable: boolean
  projectionKey: string | null
}

/** 表 7 · bindings */
export interface BindingRecord {
  scopeId: string
  fid: string
  parentId: string
  fileRev: number
  membersRev: number | null
  identity: Identity | null
  nfoId: string | null
  nfoRev: number | null
  artIds: string[]
  inputKey: string
  sourceKeys: string[]
  status: BindingStatus
  reason: ErrorCode | null
  checkedAt: number | null
  retryAt: number | null
  artRevs: number[]
  planRev: number
  provenance: Origin[]
  stale: boolean
}

/** 表 8 · sources */
export interface SourceRecord {
  scopeId: string
  sourceKey: string
  provider: string
  externalId: string | null
  lookupKey: string
  policyRev: number
  result: 'hit' | 'notFound'
  movie: Movie | null
  art: Art[]
  fetchedAt: number
  expiresAt: number | null
  generation: number
  facts: NfoFacts | null
  displayUntil: number | null
}

/** 表 9 · jobs */
export interface JobRecord {
  scopeId: string
  jobKey: string
  runId: string
  kind: JobKind
  targetId: string
  expectedKey: string
  provider: string | null
  state: JobState
  priority: number
  attempts: number
  queuedAt: number
  readyAt: number
  fence: number | null
  errorCode: ErrorCode | null
  updatedAt: number
  lane: JobLane
  refreshRunId: string | null
  dependsOn: string[]
  claimSeq: number
  claim: Claim | null
  owners: number[]
  generation: number
  deadline: number
  resultKey: string | null
  scanPage: number | null
  scanKeys: string[]
}

/** 表 10 · inbox */
export interface InboxRecord {
  scopeId: string
  seq: number
  input: InboxInput
  runId: string | null
  state: InboxState
  readyAt: number
  attempts: number
  errorCode: ErrorCode | null
  parentSeq: number | null
  successorSeq: number | null
  automatic: boolean
  requiredRefresh: RefreshStrength
}

/** 表 11 · tasks */
export interface TaskRecord {
  scopeId: string
  taskKey: string
  generation: number
  evidence: TaskEvidence
  addedRaw: RawValue | null
  updatedRaw: RawValue | null
  status: number | null
  failed: boolean
  move: number | null
  moveCount: number | null
  displayStatus: TaskDisplayStatus | null
  cid: string | null
  landingKind: TaskLandingKind
  state: TaskState
  completionSeq: number | null
  observation: number
  baseline: Member[] | null
  expected: Member[] | null
  expectedCount: number | null
  observed: Member[]
  confirmed: Member[]
  errorCode: ErrorCode | null
  readyAt: number | null
}

/** 表 12 · targets */
export interface TargetRecord {
  scopeId: string
  runId: string
  fid: string
  owners: number[]
  baselineRev: number | null
  baselinePresence: FilePresence | null
  currentRev: number | null
  delta: TargetDelta
  accepted: boolean
  state: TargetState
  planRev: number
  planClosed: boolean
  providers: string[]
  inputKey: string | null
  refresh: RefreshStrength
  successorSeq: number | null
  reason: ErrorCode | null
  targeted: boolean
  discovered: boolean
}

/** 表 13 · edges */
export interface EdgeRecord {
  scopeId: string
  runId: string
  fid: string
  planRev: number
  provider: string
  required: boolean
  jobKey: string | null
  generation: number
  state: EdgeState
  sourceKey: string | null
  reason: ErrorCode | null
}

/** 表 14 · resources */
export interface ResourceRecord {
  scopeId: string
  resourceId: string
  sent: number
  readyAt: number
  blockCode: ErrorCode | null
}

/** 表 15 · cursors */
export interface CursorRecord {
  scopeId: string
  consumerId: string
  cycleSeq: number
}

// ======================= 宿主注入端口与服务契约 =======================

export interface VerifiedRowContext {
  contextId: string
  scopeId: string
  fid: string
  parentId: string | null
  source: InboxSource
  authorized: boolean
  pickCode?: string
  entry?: Entry | null
  obsSeq?: number
  inActiveFilterScope?: boolean
}

export interface DriveListQuery {
  cid: string
  offset: number
  limit: number
  type?: 4
  cur: 0 | 1
  show_dir: 0 | 1
  natsort?: 1
  format?: 'json'
}

export interface OfflineTaskListQuery {
  page: number
  stat: 9 | 11 | 12
}

export interface DrivePort {
  listFiles: (query: DriveListQuery, signal: AbortSignal) => Promise<unknown>
  getFileInfo: (fid: string, signal: AbortSignal) => Promise<unknown>
  readNfoBytes: (
    nfo: { fid: string, parentId: string, name: string, sizeBytes: string | null, pickCode?: string },
    signal: AbortSignal,
  ) => Promise<{ bytes: Uint8Array, contentType?: string }>
  listOfflineTasks?: (query: OfflineTaskListQuery, signal: AbortSignal) => Promise<unknown>
}

export interface ProviderLookupRequest {
  provider: MovieSourceId
  query: {
    code?: string
    tmdb?: TmdbQuery
    durationSec?: number | null
  }
  strict: true
  refreshRunId: string | null
  lookupKey: string
  allowedFields: readonly string[]
  signal: AbortSignal
}

export interface ProviderLookupOutcome {
  result: 'hit' | 'notFound'
  externalId?: string | null
  sourceResult?: MovieSourceResult
  movie?: Movie
  art?: Art[]
  ttlMs?: number
  displayGraceMs?: number
}

export interface SourceLookupPort {
  lookup: (request: ProviderLookupRequest) => Promise<ProviderLookupOutcome>
  getConfigRev?: (provider: string) => string
}

export interface ClockPort {
  now: () => number
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeout: (handle: ReturnType<typeof setTimeout>) => void
}

export interface BroadcastPort {
  post: (scopeId: string, change: Change) => void
  subscribe: (scopeId: string, listener: (change: Change) => void) => () => void
}

export interface ScopeIdentityPort {
  getScopeId: () => string | null
  getEpoch: () => number
  isSessionValid: () => boolean
  verifyContext: (contextId: string, fid: string) => VerifiedRowContext | null
}

export interface DemandHandle {
  readonly sessionId: string
  replace: (snapshot: DemandSnapshot) => Promise<DemandAck[]>
  onResult: (callback: (result: DemandResult) => void) => () => void
  dispose: () => Promise<void>
}

export interface IngestResult {
  seq: number
  deduplicated: boolean
}

export interface MediaIndexService {
  readonly scopeId: string
  readonly writerId: string
  init: () => Promise<ScopeStatus>
  configure: (options: { enabled?: boolean, grants?: Grant[], rulesRev?: string }) => Promise<ScopeStatus>
  ingest: (input: InboxInput) => Promise<IngestResult>
  start: (mode: 'full' | 'delta' | 'retry', requestId: string, options?: { refresh?: RefreshStrength }) => Promise<ScopeStatus>
  cancelQueued: (requestId: string) => Promise<ScopeStatus>
  pause: () => Promise<ScopeStatus>
  resume: () => Promise<ScopeStatus>
  stop: (runId: string) => Promise<ScopeStatus>
  getStatus: () => Promise<Snapshot>
  getMany: (keys: readonly ReadKey[]) => Promise<Snapshot>
  openDemand: () => DemandHandle
  subscribe: (callback: (change: Change) => void) => () => void
  onCycle: (afterSeq: number, callback: (event: CycleEvent) => void | Promise<void>, consumerId?: string) => () => void
  clearLocal: () => Promise<ScopeStatus>
  notifyOfflineObservation: (payload: {
    taskKey: string
    evidence: TaskEvidence
    cid: string | null
    status: number | null
    move: number | null
    moveCount?: number | null
    displayStatus?: TaskDisplayStatus | null
    addedRaw?: RawValue | null
    updatedRaw?: RawValue | null
    landingKind?: TaskLandingKind
    expected?: Member[] | null
    expectedCount?: number | null
    baseline?: Member[] | null
    manifestFids?: string[]
  }) => Promise<void>
  invalidateSession: (reason?: ErrorCode) => Promise<void>
  step: () => Promise<boolean>
  drain: (maxSteps?: number) => Promise<number>
  dispose: () => void
}

export interface MediaIndexServiceOptions {
  scopeId: string
  writerId?: string
  store: import('./store/types.ts').MediaIndexStore
  drive: DrivePort
  sources: SourceLookupPort
  identity: ScopeIdentityPort
  clock?: ClockPort
  broadcast?: BroadcastPort
  budget?: Partial<Budget>
  autoPump?: boolean
  maxConcurrentIndex?: number
  maxConcurrentScrape?: number
  maxForegroundPending?: number
  leaseDurationMs?: number
  nfoTtlMs?: number
  parseXml?: (raw: string) => Document
  recentLogLimit?: number
}

export function createEmptyDelta(): Delta {
  return { added: 0, updated: 0, unchanged: 0, suspect: 0, removed: 0, hidden: 0 }
}

export function createEmptyCounts(): Counts {
  return { pending: 0, matched: 0, unmatched: 0, ambiguous: 0, blocked: 0, failed: 0 }
}

export function createEmptyWorkCounts(): WorkCounts {
  return {
    accepted: 0,
    queued: 0,
    running: 0,
    waiting: 0,
    matched: 0,
    unmatched: 0,
    ambiguous: 0,
    failed: 0,
    partial: 0,
    skipped: 0,
    superseded: 0,
    cancelled: 0,
    processed: 0,
  }
}

export function createDefaultBudget(overrides?: Partial<Budget>): Budget {
  return {
    maxInputs: overrides?.maxInputs ?? 64,
    windowMs: overrides?.windowMs ?? 0,
    maxFailures: overrides?.maxFailures ?? 3,
    retryMs: overrides?.retryMs ?? 15 * 60 * 1000,
    maxPages: overrides?.maxPages ?? 500,
    maxChildren: overrides?.maxChildren ?? 20_000,
    maxReopens: overrides?.maxReopens ?? 4,
    quietMs: overrides?.quietMs ?? 1_500,
  }
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

export function normalizeMovieProjectionInput(movie: NfoMovie): NfoMovie {
  return movie
}
