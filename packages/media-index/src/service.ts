import type { MovieSourceId, NfoDirectoryFile, TmdbQuery } from '@115master/movie-source'
import type { EffectivePriority, SchedulableWorkItem } from './scheduler.ts'
import type { MediaIndexTx } from './store/types.ts'
import type {
  Art,
  BindingRecord,
  Budget,
  Change,
  Claim,
  ClockPort,
  CycleEvent,
  CycleOutcome,
  DemandAck,
  DemandHandle,
  DemandItem,
  DemandResult,
  DemandSnapshot,
  EdgeRecord,
  Entry,
  ErrorCode,
  FileKind,
  FileRecord,
  FolderRecord,
  Grant,
  Identity,
  InboxInput,
  InboxRecord,
  IngestResult,
  JobRecord,
  MediaIndexService,
  MediaIndexServiceOptions,
  Member,
  NfoFacts,
  QueuedRequest,
  ReadItem,
  ReadItemStatus,
  ReadKey,
  RefreshStrength,
  ResourceRecord,
  RunMode,
  RunRecord,
  ScopeRecord,
  ScopeStatus,
  Snapshot,
  SourceRecord,
  StagingRecord,
  TargetRecord,
  TaskRecord,
  UnitRecord,
} from './types.ts'
import { identifyMedia, tmdbQuery } from '@115master/movie-code'
import {
  findStrictVideoNfo,
  identifyStrictMovieCode,
  matchStrictNfoArtwork,
  MAX_NFO_BYTES,
  parseStrictNfoFacts,
  STRICT_NFO_PARSER_REV,
  verifyStrictNfoFactsForVideo,
} from '@115master/movie-source'
import {
  buildDirectoryProjectionKey,
  buildEntryVersionSignature,
  hasEntryVersionChanged,
  mapErrorToCode,
  mergeEntryPreservingKnown,
  normalizeFileInfo,
  normalizeListPage,
  normalizeOfflinePage,
} from './fields.ts'
import {
  buildInputKey,
  buildSharedLookupKey,
  buildStatusObject,
  computeLibraryCounts,
  computeRunDelta,
  computeTargetDelta,
  computeWorkCounts,
  getPersistableOnlineGrants,
  isBindingReusable,
  isDriveIndexPermitted,
  isLocalSidecarPermitted,
} from './helpers.ts'
import {
  composeSourcesWithProvenance,
  projectNfoMovie,
  projectSourceArtwork,
  trimMovieByGrants,
} from './movie.ts'
import { rotateSessionOrder, selectNextWorkItem } from './scheduler.ts'
import { ALL_STORE_TABLES, isQuotaError, MediaIndexStorageError } from './store/types.ts'
import {
  createDefaultBudget,
  createEmptyDelta,
  createEmptyWorkCounts,
  DEFAULT_RULES_REV,
  DIRECTORY_PAGE_LIMIT,
  MEDIA_INDEX_SCHEMA_VERSION,
  VIDEO_LIST_PAGE_LIMIT,
} from './types.ts'

const DEFAULT_LEASE_MS = 30_000
const DEFAULT_CLAIM_TTL_MS = 60_000
const DEFAULT_SOURCE_TTL_MS = 7 * 24 * 60 * 60 * 1000
const DEFAULT_NEGATIVE_TTL_MS = 10 * 60 * 1000
const DEFAULT_DISPLAY_GRACE_MS = 24 * 60 * 60 * 1000
const DEFAULT_COOLDOWN_MS = 30_000
const DEFAULT_RETRY_BASE_MS = 2_000
const DEFAULT_MAX_FOREGROUND_PENDING = 32
const GLOBAL_RESOURCE_ID = 'global'
const DRIVE_RESOURCE_ID = 'drive115'

interface DemandSessionState {
  sessionId: string
  active: boolean
  viewRev: number
  lastRevision: number
  fast: boolean
  items: Map<string, DemandItem>
  deferred: Map<string, DemandItem>
  listeners: Set<(result: DemandResult) => void>
  deliveredKeys: Map<string, string>
}

interface CycleListenerEntry {
  consumerId: string
  afterSeq: number
  callback: (event: CycleEvent) => void | Promise<void>
}

interface InFlightRequest {
  physicalKey: string
  controller: AbortController
  backgroundRunId: string | null
  foregroundOwners: Set<string>
  promise: Promise<unknown>
}

function defaultClock(): ClockPort {
  return {
    now: () => Date.now(),
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: handle => globalThis.clearTimeout(handle),
  }
}

function makeId(prefix: string, seq: number, now: number): string {
  return `${prefix}-${now.toString(36)}-${seq.toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

function toNfoDirFile(file: FileRecord): NfoDirectoryFile & { fileRecord: FileRecord } {
  return {
    id: file.fid,
    parentId: file.parentId,
    name: file.entry.name,
    isVideo: file.kind === 'video' || file.kind === 'uncertain' || file.entry.videoFlag === true,
    size: file.entry.sizeBytes !== null ? Number(file.entry.sizeBytes) : undefined,
    sha: file.entry.sha1 ?? undefined,
    updatedAt: file.entry.updatedRaw ?? undefined,
    fileRecord: file,
  }
}

function isTerminalTargetState(state: TargetRecord['state']): boolean {
  return state === 'matched'
    || state === 'unmatched'
    || state === 'ambiguous'
    || state === 'failed'
    || state === 'partial'
    || state === 'skipped'
    || state === 'superseded'
    || state === 'cancelled'
}

function isTerminalJobState(state: JobRecord['state']): boolean {
  return state === 'done' || state === 'failed' || state === 'obsolete'
}

function isTerminalUnitState(state: UnitRecord['state']): boolean {
  return state === 'applied' || state === 'abandoned'
}

function isTerminalEdgeState(state: EdgeRecord['state']): boolean {
  return state === 'hit' || state === 'notFound' || state === 'failed' || state === 'skipped' || state === 'obsolete'
}

function buildAnchorTuple(taskKey: string, generation: number, status: number | null, move: number | null): string {
  return `${taskKey}:${generation}:${status ?? 'null'}:${move ?? 'null'}`
}

export function createMediaIndexService(options: MediaIndexServiceOptions): MediaIndexService {
  const {
    scopeId,
    store,
    drive,
    sources,
    identity,
    broadcast,
    parseXml,
  } = options

  const clock = options.clock ?? defaultClock()
  const writerId = options.writerId ?? makeId('writer', 1, clock.now())
  const baseBudget: Budget = createDefaultBudget(options.budget)
  const autoPump = options.autoPump ?? true
  const maxConcurrentIndex = Math.max(1, options.maxConcurrentIndex ?? 1)
  const maxConcurrentScrape = Math.max(1, options.maxConcurrentScrape ?? 2)
  const maxForegroundPending = Math.max(2, options.maxForegroundPending ?? DEFAULT_MAX_FOREGROUND_PENDING)
  const leaseDurationMs = options.leaseDurationMs ?? DEFAULT_LEASE_MS
  const nfoTtlMs = options.nfoTtlMs ?? null

  let disposed = false
  let localPauseActive = false
  let pauseSaveFailed = false
  let sessionCounter = 0
  let runCounter = 0
  let pumpScheduled = false
  let pumpTimer: ReturnType<typeof setTimeout> | null = null
  let activeIndexCount = 0
  let activeScrapeCount = 0
  let sessionTurnOrder: string[] = []
  let activeStepPromise: Promise<boolean> | null = null

  const changeListeners = new Set<(change: Change) => void>()
  const cycleListeners = new Set<CycleListenerEntry>()
  const demandSessions = new Map<string, DemandSessionState>()
  const inFlightRequests = new Map<string, InFlightRequest>()
  const pickCodeCache = new Map<string, string>()

  let unsubBroadcast: (() => void) | null = null
  if (broadcast) {
    unsubBroadcast = broadcast.subscribe(scopeId, (change) => {
      if (disposed)
        return
      void handleIncomingBroadcast(change)
    })
  }

  function createInitialScope(now: number): ScopeRecord {
    return {
      scopeId,
      schemaVersion: MEDIA_INDEX_SCHEMA_VERSION,
      policyRev: 1,
      rulesRev: DEFAULT_RULES_REV,
      activeRunId: null,
      writerId,
      fence: 1,
      leaseUntil: now + leaseDurationMs,
      lastListAt: null,
      lastVerifiedAt: null,
      lastSidecarAt: null,
      changeSeq: 0,
      enabled: false,
      userPaused: false,
      inputSeq: 0,
      cycleSeq: 0,
      epoch: identity.getEpoch(),
      pausing: false,
      pauseSeq: null,
      blockCode: null,
      obsSeq: 0,
      grants: [],
      anchor: [],
      baselineReady: false,
      offlineGap: null,
      lookupSeq: 0,
    }
  }

  function isSessionAuthorized(scope: ScopeRecord): boolean {
    return identity.isSessionValid()
      && identity.getScopeId() === scopeId
      && identity.getEpoch() === scope.epoch
  }

  async function ensureScopeAndLease(tx: MediaIndexTx, now: number): Promise<ScopeRecord> {
    let scope = await tx.get('scopes', [scopeId])
    if (!scope) {
      scope = createInitialScope(now)
      await tx.put('scopes', scope)
      return scope
    }

    const hostEpoch = identity.getEpoch()
    if (hostEpoch > scope.epoch) {
      scope.epoch = hostEpoch
      scope.fence++
    }

    const leaseExpired = scope.leaseUntil === null || scope.leaseUntil <= now
    if (scope.writerId !== writerId && leaseExpired) {
      // 租约到期接管：递增 fence，重排遗留 running 任务与未封存分页
      scope.writerId = writerId
      scope.fence++
      scope.leaseUntil = now + leaseDurationMs
      await recoverStaleRunningWork(tx, scope, now)
    }
    else if (scope.writerId === writerId) {
      scope.leaseUntil = now + leaseDurationMs
    }

    await tx.put('scopes', scope)
    return scope
  }

  async function recoverStaleRunningWork(tx: MediaIndexTx, scope: ScopeRecord, now: number): Promise<void> {
    const jobs = await tx.listByScope('jobs', scopeId)
    for (const job of jobs) {
      if (job.state === 'running') {
        job.state = 'queued'
        job.claim = null
        job.fence = null
        job.claimSeq++
        job.updatedAt = now
        await tx.put('jobs', job)
      }
    }
    const units = await tx.listByScope('units', scopeId)
    for (const unit of units) {
      if (unit.state === 'reading') {
        unit.state = 'queued'
        unit.claim = null
        unit.claimSeq++
        unit.attempt++
        unit.nextOffset = 0
        unit.uniqueRows = 0
        unit.pageCount = 0
        unit.orderKey = null
        await tx.put('units', unit)
      }
      else if (unit.state === 'applying') {
        unit.state = 'sealed'
        unit.claim = null
        unit.claimSeq++
        await tx.put('units', unit)
      }
    }
    await tx.put('scopes', scope)
  }

  function emitChange(change: Change, shouldBroadcast = true) {
    for (const listener of [...changeListeners]) {
      try {
        listener(change)
      }
      catch {}
    }
    if (shouldBroadcast && broadcast)
      broadcast.post(scopeId, change)
  }

  async function handleIncomingBroadcast(change: Change): Promise<void> {
    if (change.epoch < identity.getEpoch())
      return
    for (const listener of [...changeListeners]) {
      try {
        listener(change)
      }
      catch {}
    }
    if (change.kind === 'files.changed' || change.kind === 'policy' || change.kind === 'reset') {
      const targetFids = change.refreshAll
        ? [...new Set([...demandSessions.values()].flatMap(s => [...s.items.keys()]))]
        : change.fids
      if (targetFids.length > 0)
        await deliverForegroundFids(targetFids)
    }
  }

  function schedulePump(delayMs = 0) {
    if (disposed || !autoPump)
      return
    if (pumpScheduled && delayMs > 0)
      return
    if (pumpTimer !== null) {
      clock.clearTimeout(pumpTimer)
      pumpTimer = null
    }
    pumpScheduled = true
    pumpTimer = clock.setTimeout(() => {
      pumpScheduled = false
      pumpTimer = null
      void pumpLoop()
    }, Math.max(0, delayMs))
  }

  function isDisposed(): boolean {
    return disposed
  }

  async function runStep(): Promise<boolean> {
    if (activeStepPromise)
      return activeStepPromise
    const promise = stepInternal().finally(() => {
      if (activeStepPromise === promise)
        activeStepPromise = null
    })
    activeStepPromise = promise
    return promise
  }

  async function pumpLoop(): Promise<void> {
    if (isDisposed())
      return
    let progress = true
    while (progress && !isDisposed()) {
      progress = await runStep()
    }
  }

  async function computeScopeStatusInTx(tx: MediaIndexTx, scope: ScopeRecord): Promise<ScopeStatus> {
    const [runs, units, files, bindings, inbox, targets, folders] = await Promise.all([
      tx.listByScope('runs', scopeId),
      tx.listByScope('units', scopeId),
      tx.listByScope('files', scopeId),
      tx.listByScope('bindings', scopeId),
      tx.listByScope('inbox', scopeId),
      tx.listByScope('targets', scopeId),
      tx.listByScope('folders', scopeId),
    ])

    const bindingsByFid = new Map(bindings.map(b => [b.fid, b]))
    const lib = computeLibraryCounts(files, bindingsByFid)

    const waitingInbox = inbox.filter(item =>
      item.runId === null && (item.state === 'queued' || item.state === 'retry'),
    )
    const waitingInputs = waitingInbox.length
    const pauseAdded = scope.userPaused && scope.pauseSeq !== null
      ? waitingInbox.filter(item => item.seq > scope.pauseSeq! && item.input.origin !== 'demand').length
      : 0

    const queued: QueuedRequest[] = waitingInbox
      .filter(item => item.input.origin === 'manual' && item.input.requestId !== null
        && (item.input.intent === 'full' || item.input.intent === 'delta' || item.input.intent === 'retry'))
      .map(item => ({
        requestId: item.input.requestId!,
        mode: item.input.intent as 'full' | 'delta' | 'retry',
        refresh: item.requiredRefresh,
        seq: item.seq,
      }))

    const activeRun = scope.activeRunId
      ? runs.find(r => r.runId === scope.activeRunId && r.executionMode === 'background') ?? null
      : null

    const active = activeRun
      ? buildStatusObject({
          scope,
          run: activeRun,
          units: units.filter(u => u.runId === activeRun.runId),
          targets: targets.filter(t => t.runId === activeRun.runId),
          folders,
          statuses: lib.statuses,
          waitingInputs,
        })
      : null

    const terminalBgRuns = runs
      .filter(r => r.executionMode === 'background' && r.completion !== null)
      .sort((a, b) => (b.cycleSeq ?? 0) - (a.cycleSeq ?? 0))
    const latestRun = terminalBgRuns[0] ?? null
    const latest = latestRun
      ? buildStatusObject({
          scope,
          run: latestRun,
          units: units.filter(u => u.runId === latestRun.runId),
          targets: targets.filter(t => t.runId === latestRun.runId),
          folders,
          statuses: lib.statuses,
          waitingInputs,
        })
      : null

    /** 计算当前视图需求中已受理且尚未交付的目标数（跨会话按文件版本去重） */
    const activeDemandFids = new Set<string>()
    for (const session of demandSessions.values()) {
      if (!session.active)
        continue
      for (const fid of session.items.keys())
        activeDemandFids.add(fid)
    }
    const fgPendingKeys = new Set<string>()
    const fgRunIds = new Set(runs.filter(r => r.executionMode === 'foreground' && r.state === 'running').map(r => r.runId))
    for (const target of targets) {
      if (!activeDemandFids.has(target.fid))
        continue
      if (fgRunIds.has(target.runId) && !isTerminalTargetState(target.state)) {
        fgPendingKeys.add(`${target.fid}:${target.currentRev ?? 0}`)
      }
      else if (activeRun && target.runId === activeRun.runId && !scope.userPaused && !isTerminalTargetState(target.state)) {
        fgPendingKeys.add(`${target.fid}:${target.currentRev ?? 0}`)
      }
    }

    return {
      enabled: scope.enabled,
      userPaused: scope.userPaused || localPauseActive,
      pausing: scope.pausing,
      ...(pauseSaveFailed ? { pauseSaveFailed: true } : {}),
      blockCode: scope.blockCode,
      active,
      foregroundPending: fgPendingKeys.size,
      latest,
      queued,
      waitingInputs,
      pauseAdded,
      statuses: lib.statuses,
      suspect: lib.suspect,
      hidden: lib.hidden,
      removed: lib.removed,
      uncertain: lib.uncertain,
      lastVerifiedAt: scope.lastVerifiedAt,
    }
  }

  async function buildReadItemInTx(
    tx: MediaIndexTx,
    scope: ScopeRecord,
    key: ReadKey,
    now: number,
  ): Promise<ReadItem> {
    const emptyUnavailable = (reason: ErrorCode = 'permission'): ReadItem => ({
      fid: key.fid,
      fileRev: null,
      status: 'unavailable',
      movie: null,
      art: [],
      provenance: [],
      reason,
      checkedAt: null,
      stale: false,
    })

    if (!isSessionAuthorized(scope))
      return emptyUnavailable('auth')

    const verified = identity.verifyContext(key.contextId, key.fid)
    if (!verified || !verified.authorized || verified.scopeId !== scopeId)
      return emptyUnavailable('permission')

    const file = await tx.get('files', [scopeId, key.fid])
    if (!file) {
      return {
        fid: key.fid,
        fileRev: null,
        status: 'absent',
        movie: null,
        art: [],
        provenance: [],
        reason: null,
        checkedAt: null,
        stale: false,
      }
    }

    if (file.presence === 'hidden')
      return emptyUnavailable('permission')

    if (file.presence === 'removed') {
      return {
        fid: key.fid,
        fileRev: file.fileRev,
        status: 'absent',
        movie: null,
        art: [],
        provenance: [],
        reason: null,
        checkedAt: null,
        stale: false,
      }
    }

    if (file.presence === 'suspect') {
      return {
        fid: key.fid,
        fileRev: file.fileRev,
        status: 'unavailable',
        movie: null,
        art: [],
        provenance: [],
        reason: 'identityConflict',
        checkedAt: null,
        stale: false,
      }
    }

    // 核对版本与父目录：身份/版本不符时返回 stale 且不附带任何旧图和旧资料
    if (key.parentId !== null && key.parentId !== file.parentId) {
      return {
        fid: key.fid,
        fileRev: file.fileRev,
        status: 'stale',
        movie: null,
        art: [],
        provenance: [],
        reason: 'staleInput',
        checkedAt: null,
        stale: false,
      }
    }
    if (key.entry && hasEntryVersionChanged(file.entry, key.entry)) {
      return {
        fid: key.fid,
        fileRev: file.fileRev,
        status: 'stale',
        movie: null,
        art: [],
        provenance: [],
        reason: 'staleInput',
        checkedAt: null,
        stale: false,
      }
    }

    const binding = await tx.get('bindings', [scopeId, key.fid])
    if (!binding) {
      return {
        fid: key.fid,
        fileRev: file.fileRev,
        status: 'pending',
        movie: null,
        art: [],
        provenance: [],
        reason: null,
        checkedAt: null,
        stale: false,
      }
    }

    if (binding.fileRev !== file.fileRev || binding.parentId !== file.parentId) {
      return {
        fid: key.fid,
        fileRev: file.fileRev,
        status: 'pending',
        movie: null,
        art: [],
        provenance: [],
        reason: null,
        checkedAt: null,
        stale: false,
      }
    }

    const sourcesByKey = new Map<string, SourceRecord>()
    for (const sk of binding.sourceKeys) {
      const rec = await tx.get('sources', [scopeId, sk])
      if (!rec)
        continue
      if (binding.stale && rec.displayUntil !== null && rec.displayUntil < now)
        continue
      sourcesByKey.set(sk, rec)
    }

    /** 构造本地配图引用（验证 artIds/artRevs 对应最新文件版本，拒绝旧图） */
    const localArt: Art[] = []
    for (let i = 0; i < binding.artIds.length; i++) {
      const artFid = binding.artIds[i]!
      const expectedRev = binding.artRevs[i]
      const artFile = await tx.get('files', [scopeId, artFid])
      if (!artFile || artFile.presence !== 'active' || artFile.parentId !== file.parentId)
        continue
      if (expectedRev !== undefined && artFile.fileRev !== expectedRev)
        continue
      const lower = artFile.entry.name.toLowerCase()
      const kind: Art['kind'] = lower.includes('fanart') ? 'still' : 'poster'
      localArt.push({ kind, origin: 'local', ref: artFid, sort: i })
    }

    const trimmed = trimMovieByGrants(sourcesByKey, binding.sourceKeys, scope.grants, localArt)
    let status: ReadItemStatus = binding.status
    if (status === 'matched' && !trimmed.movie && trimmed.art.length === 0)
      status = 'unavailable'

    return {
      fid: key.fid,
      fileRev: file.fileRev,
      status,
      movie: trimmed.movie,
      art: trimmed.art,
      provenance: trimmed.provenance,
      reason: status === 'unavailable' ? 'revoked' : binding.reason,
      checkedAt: binding.checkedAt,
      stale: binding.stale,
    }
  }

  /**
   * 05-demand.md §2.2 核心：单文件提交后立即向所有当前匹配的前台需求订阅者交付 ReadItem，
   * 不等待整轮、其他文件、后台继续、下次轮询或图片下载。
   */
  async function deliverForegroundFids(fids: readonly string[]): Promise<void> {
    if (disposed || !fids.length)
      return
    const fidSet = new Set(fids)
    const activeEntries: Array<{ session: DemandSessionState, item: DemandItem }> = []
    for (const session of demandSessions.values()) {
      if (!session.active || session.listeners.size === 0)
        continue
      for (const fid of fidSet) {
        const item = session.items.get(fid)
        if (item)
          activeEntries.push({ session, item })
      }
    }
    if (!activeEntries.length)
      return

    const now = clock.now()
    const deliveries: Array<{ session: DemandSessionState, result: DemandResult }> = []

    await store.transaction(
      ['scopes', 'files', 'bindings', 'sources'],
      'readonly',
      async (tx) => {
        const scope = await tx.get('scopes', [scopeId])
        if (!scope)
          return
        for (const { session, item } of activeEntries) {
          if (!session.active)
            continue
          const readItem = await buildReadItemInTx(
            tx,
            scope,
            {
              fid: item.fid,
              contextId: item.contextId,
              parentId: item.parentId,
              entry: item.entry,
            },
            now,
          )
          const dedupSig = `${session.viewRev}:${item.contextId}:${readItem.fid}:${readItem.fileRev ?? 'null'}:${scope.changeSeq}:${readItem.status}`
          if (session.deliveredKeys.get(item.fid) === dedupSig)
            continue
          session.deliveredKeys.set(item.fid, dedupSig)
          deliveries.push({
            session,
            result: {
              sessionId: session.sessionId,
              viewRev: session.viewRev,
              revision: session.lastRevision,
              contextId: item.contextId,
              epoch: scope.epoch,
              policyRev: scope.policyRev,
              changeSeq: scope.changeSeq,
              item: readItem,
            },
          })
        }
      },
    )

    for (const { session, result } of deliveries) {
      if (!session.active)
        continue
      for (const cb of [...session.listeners]) {
        try {
          cb(result)
        }
        catch {}
      }
    }
  }

  /** 将已提交的后台 CycleEvent 按持久游标派发给所有 onCycle 监听者。 */
  async function dispatchCycleEvents(newEvent?: CycleEvent): Promise<void> {
    if (!cycleListeners.size)
      return

    for (const entry of [...cycleListeners]) {
      const eventsToDeliver = await store.transaction(['runs', 'cursors'], 'readonly', async (tx) => {
        const cursor = await tx.get('cursors', [scopeId, entry.consumerId])
        const floor = Math.max(entry.afterSeq, cursor?.cycleSeq ?? 0)
        const runs = await tx.listByScope('runs', scopeId)
        const events = runs
          .filter(r => r.executionMode === 'background' && r.completion !== null && r.cycleSeq !== null && r.cycleSeq > floor)
          .sort((a, b) => a.cycleSeq! - b.cycleSeq!)
          .map(r => r.completion!)
        if (newEvent && newEvent.cycleSeq > floor && !events.some(e => e.eventId === newEvent.eventId))
          events.push(newEvent)
        return events
      })

      for (const event of eventsToDeliver) {
        try {
          await entry.callback(event)
          await store.transaction(['cursors'], 'readwrite', async (tx) => {
            const current = await tx.get('cursors', [scopeId, entry.consumerId])
            if (!current || event.cycleSeq > current.cycleSeq) {
              await tx.put('cursors', {
                scopeId,
                consumerId: entry.consumerId,
                cycleSeq: event.cycleSeq,
              })
            }
          })
          entry.afterSeq = Math.max(entry.afterSeq, event.cycleSeq)
        }
        catch {
          // 回调失败不推进游标，下次可重放
          break
        }
      }
    }
  }

  // ======================= 前台需求集合优先级映射 =======================

  interface DemandPriorityOverlay {
    fidPriority: Map<string, { priority: 0 | 1, sessionId: string, rank: number }>
    dirPriority: Map<string, { priority: 0 | 1, sessionId: string, rank: number }>
    lookupPriority: Map<string, { priority: 0 | 1, sessionId: string, rank: number }>
    nfoPriority: Map<string, { priority: 0 | 1, sessionId: string, rank: number }>
  }

  function computeDemandOverlay(
    filesByFid: ReadonlyMap<string, FileRecord>,
    edges: readonly EdgeRecord[],
    jobs: readonly JobRecord[],
  ): DemandPriorityOverlay {
    const fidPriority = new Map<string, { priority: 0 | 1, sessionId: string, rank: number }>()
    const dirPriority = new Map<string, { priority: 0 | 1, sessionId: string, rank: number }>()
    const lookupPriority = new Map<string, { priority: 0 | 1, sessionId: string, rank: number }>()
    const nfoPriority = new Map<string, { priority: 0 | 1, sessionId: string, rank: number }>()

    function merge(
      map: Map<string, { priority: 0 | 1, sessionId: string, rank: number }>,
      key: string,
      candidate: { priority: 0 | 1, sessionId: string, rank: number },
    ) {
      const prev = map.get(key)
      if (!prev || candidate.priority < prev.priority || (candidate.priority === prev.priority && candidate.rank < prev.rank))
        map.set(key, candidate)
    }

    for (const session of demandSessions.values()) {
      if (!session.active)
        continue
      for (const item of session.items.values()) {
        const priority: 0 | 1 = item.urgency === 'visible' ? 0 : 1
        const info = { priority, sessionId: session.sessionId, rank: item.rank }
        merge(fidPriority, item.fid, info)
        const parentId = item.parentId ?? filesByFid.get(item.fid)?.parentId ?? null
        if (parentId !== null)
          merge(dirPriority, parentId, info)
      }
    }

    // 最小依赖继承：阻塞该 fid 的 lookup 与 readNfo 继承该 fid 的最高优先级，不波及兄弟视频
    for (const edge of edges) {
      if (edge.state !== 'waiting' || !edge.jobKey)
        continue
      const info = fidPriority.get(edge.fid)
      if (info)
        merge(lookupPriority, edge.jobKey, info)
    }
    for (const job of jobs) {
      if (isTerminalJobState(job.state))
        continue
      if (job.kind === 'readNfo') {
        const nfoFile = filesByFid.get(job.targetId)
        if (nfoFile) {
          const info = dirPriority.get(nfoFile.parentId)
          if (info)
            merge(nfoPriority, job.jobKey, info)
        }
      }
    }

    return { fidPriority, dirPriority, lookupPriority, nfoPriority }
  }

  // ======================= T0 · 建轮与封口 =======================

  async function maybeStartNextBackgroundRun(tx: MediaIndexTx, scope: ScopeRecord, now: number): Promise<RunRecord | null> {
    if (!scope.enabled || scope.userPaused || localPauseActive || scope.pausing || !isSessionAuthorized(scope))
      return null
    if (!isDriveIndexPermitted(scope.grants))
      return null
    if (scope.activeRunId)
      return null

    const inboxAll = await tx.listByScope('inbox', scopeId)
    const pending = inboxAll
      .filter(item => item.runId === null && (item.state === 'queued' || item.state === 'retry') && item.readyAt <= now && item.input.origin !== 'demand')
      .sort((a, b) => a.seq - b.seq)

    if (!pending.length)
      return null

    /** 手动全量优先启动；弱请求不能吞掉强请求 */
    const manualFull = pending.find(item => item.input.origin === 'manual' && item.input.intent === 'full')
    let batch: InboxRecord[]
    let mode: RunMode
    let refresh: RefreshStrength
    let origin = pending[0]!.input.origin
    let requestId: string | null = null

    if (manualFull) {
      /** 合并重复排队的手动全量，同批按先到顺序保留份额给自动输入 */
      const dupFulls = pending.filter(item => item.input.origin === 'manual' && item.input.intent === 'full')
      const autoShare = pending
        .filter(item => item.automatic)
        .slice(0, Math.max(0, baseBudget.maxInputs - dupFulls.length))
      batch = [...dupFulls, ...autoShare]
      mode = 'full'
      refresh = manualFull.requiredRefresh
      origin = 'manual'
      requestId = manualFull.input.requestId
    }
    else {
      batch = pending.slice(0, baseBudget.maxInputs)
      const hasFull = batch.some(i => i.input.intent === 'full')
      const hasDelta = batch.some(i => i.input.intent === 'delta')
      const hasRetry = batch.some(i => i.input.intent === 'retry')
      mode = hasFull ? 'full' : hasDelta ? 'delta' : hasRetry ? 'retry' : 'targeted'
      refresh = batch.some(i => i.requiredRefresh === 'force') ? 'force' : 'reuse'
      // 无基线增量转首次建立 full/reuse
      if (mode === 'delta' && scope.lastListAt === null && scope.lastVerifiedAt === null) {
        mode = 'full'
        refresh = 'reuse'
      }
      requestId = batch.find(i => i.input.requestId !== null)?.input.requestId ?? null
    }

    const runId = makeId('bg', ++runCounter, now)
    const localMode = isLocalSidecarPermitted(scope.grants) ? 'required' : 'skipped'
    const strategy = mode === 'full' ? 'filtered' : mode === 'delta' ? 'filtered' : 'mixed'
    const sealImmediately = baseBudget.windowMs === 0 || batch.length >= baseBudget.maxInputs || Boolean(manualFull)
    const throughSeq = Math.max(...batch.map(i => i.seq))

    const run: RunRecord = {
      scopeId,
      runId,
      executionMode: 'background',
      mode,
      strategy,
      state: 'running',
      stage: 'discover',
      coverage: mode === 'full' || mode === 'delta' ? 'listing' : 'unknown',
      localMode,
      policyRev: scope.policyRev,
      rulesRev: scope.rulesRev,
      startedAt: now,
      updatedAt: now,
      endedAt: null,
      blockCode: null,
      resumeAt: null,
      delta: createEmptyDelta(),
      origin,
      refresh,
      throughSeq,
      indexState: 'queued',
      scrapeState: 'idle',
      cycleSeq: null,
      completion: null,
      sealedAt: sealImmediately ? now : null,
      cutoffSeq: sealImmediately ? scope.inputSeq : null,
      budget: { ...baseBudget },
      work: createEmptyWorkCounts(),
      gaps: [],
      pausedMs: 0,
      pauseStart: null,
      pagesUsed: 0,
      childrenUsed: 0,
      requestId,
    }

    scope.activeRunId = runId
    scope.changeSeq++
    await tx.put('scopes', scope)
    await tx.put('runs', run)

    const ownerSeqs = batch.map(i => i.seq)
    for (const item of batch) {
      item.runId = runId
      item.state = 'accepted'
      await tx.put('inbox', item)
    }

    await createInitialProducersForRun(tx, scope, run, batch, ownerSeqs, now)
    return run
  }

  async function createInitialProducersForRun(
    tx: MediaIndexTx,
    scope: ScopeRecord,
    run: RunRecord,
    batch: readonly InboxRecord[],
    ownerSeqs: readonly number[],
    now: number,
  ): Promise<void> {
    const needsVideoList = run.mode === 'full' || run.mode === 'delta'
    if (needsVideoList) {
      const unit: UnitRecord = {
        scopeId,
        runId: run.runId,
        unitId: 'videos',
        cid: '0',
        purpose: 'videoList',
        attempt: 1,
        state: 'queued',
        queryKey: `videoList:aid=1:cid=0:type=4:cur=0:show_dir=0:natsort=1:limit=${VIDEO_LIST_PAGE_LIMIT}`,
        orderKey: null,
        total: null,
        nextOffset: 0,
        uniqueRows: 0,
        pageCount: 0,
        applyCursor: null,
        errorCode: null,
        checkedAt: null,
        owners: [...ownerSeqs],
        dirtySeq: 1,
        coveredSeq: 0,
        capturedSeq: null,
        priorAttempt: null,
        stable: false,
        projectionKey: null,
        claimSeq: 0,
        claim: null,
        failures: 0,
        readyAt: now,
        queuedAt: now,
        deadline: now + run.budget.retryMs,
        priority: 3,
        reopens: 0,
      }
      await tx.put('units', unit)
    }

    for (const item of batch) {
      const { input } = item
      if (input.targetType === 'offlineScan') {
        await enqueueJobIfAbsent(tx, {
          scopeId,
          jobKey: `${run.runId}:offlineScan:stat11`,
          runId: run.runId,
          kind: 'offlineScan',
          targetId: 'stat11',
          expectedKey: `offlineScan:${scope.anchor.join(',')}`,
          provider: null,
          state: 'queued',
          priority: 2,
          attempts: 0,
          queuedAt: now,
          readyAt: now,
          fence: null,
          errorCode: null,
          updatedAt: now,
          lane: 'index',
          refreshRunId: null,
          dependsOn: [],
          claimSeq: 0,
          claim: null,
          owners: [item.seq],
          generation: 0,
          deadline: now + run.budget.retryMs,
          resultKey: null,
          scanPage: 1,
          scanKeys: [],
        })
      }
      else if (input.targetType === 'offlineTask' && input.targetId) {
        const gen = input.generation ?? 1
        await enqueueJobIfAbsent(tx, {
          scopeId,
          jobKey: `${run.runId}:landing:${input.targetId}:${gen}`,
          runId: run.runId,
          kind: 'landing',
          targetId: `${input.targetId}:${gen}`,
          expectedKey: `landing:${input.targetId}:${gen}:${input.parentId ?? ''}`,
          provider: null,
          state: 'queued',
          priority: 2,
          attempts: 0,
          queuedAt: now,
          readyAt: now,
          fence: null,
          errorCode: null,
          updatedAt: now,
          lane: 'index',
          refreshRunId: null,
          dependsOn: [],
          claimSeq: 0,
          claim: null,
          owners: [item.seq],
          generation: gen,
          deadline: now + run.budget.retryMs,
          resultKey: null,
          scanPage: null,
          scanKeys: [],
        })
      }
      else if (input.targetType === 'directory' && input.targetId) {
        await ensureDirectoryUnit(tx, run, input.targetId, 'siblings', [item.seq], 2, now, true)
      }
      else if (input.targetType === 'file' && input.targetId) {
        const existingFile = await tx.get('files', [scopeId, input.targetId])
        if (existingFile && existingFile.presence === 'active') {
          await registerVideoTargetAndScrape(tx, scope, run, existingFile, [item.seq], true, now, item.requiredRefresh)
        }
        else {
          await enqueueJobIfAbsent(tx, {
            scopeId,
            jobKey: `${run.runId}:verifyFile:${input.targetId}`,
            runId: run.runId,
            kind: 'verifyFile',
            targetId: input.targetId,
            expectedKey: `verifyFile:${input.targetId}:${input.parentId ?? ''}`,
            provider: null,
            state: 'queued',
            priority: 2,
            attempts: 0,
            queuedAt: now,
            readyAt: now,
            fence: null,
            errorCode: null,
            updatedAt: now,
            lane: 'index',
            refreshRunId: item.requiredRefresh === 'force' ? run.runId : null,
            dependsOn: [],
            claimSeq: 0,
            claim: null,
            owners: [item.seq],
            generation: 0,
            deadline: now + run.budget.retryMs,
            resultKey: null,
            scanPage: null,
            scanKeys: [],
          })
        }
      }
      else if (input.intent === 'retry') {
        /** 仅重试仍有效的失败/阻塞绑定视频 */
        const [files, bindings] = await Promise.all([
          tx.listByScope('files', scopeId),
          tx.listByScope('bindings', scopeId),
        ])
        const filesByFid = new Map(files.map(f => [f.fid, f]))
        for (const binding of bindings) {
          if (binding.status !== 'failed' && binding.status !== 'blocked')
            continue
          const file = filesByFid.get(binding.fid)
          if (!file || file.presence !== 'active' || file.kind !== 'video')
            continue
          await registerVideoTargetAndScrape(tx, scope, run, file, [item.seq], true, now, item.requiredRefresh)
        }
      }
    }
  }

  async function enqueueJobIfAbsent(tx: MediaIndexTx, job: JobRecord): Promise<JobRecord> {
    const existing = await tx.get('jobs', [scopeId, job.jobKey])
    if (existing && !isTerminalJobState(existing.state)) {
      const mergedOwners = [...new Set([...existing.owners, ...job.owners])]
      existing.owners = mergedOwners
      existing.priority = Math.min(existing.priority, job.priority)
      await tx.put('jobs', existing)
      return existing
    }
    await tx.put('jobs', job)
    return job
  }

  async function ensureDirectoryUnit(
    tx: MediaIndexTx,
    run: RunRecord,
    cid: string,
    purpose: 'siblings' | 'tree',
    owners: readonly number[],
    priority: 2 | 3,
    now: number,
    bumpDirtyOnExisting: boolean,
  ): Promise<UnitRecord> {
    const unitId = `dir/${cid}`
    const existing = await tx.get('units', [scopeId, run.runId, unitId])
    if (existing) {
      const mergedOwners = [...new Set([...existing.owners, ...owners])]
      existing.owners = mergedOwners
      existing.priority = Math.min(existing.priority, priority)
      if (purpose === 'tree' && existing.purpose === 'siblings')
        existing.purpose = 'tree'
      if (bumpDirtyOnExisting) {
        existing.dirtySeq++
        existing.stable = false
        if (existing.state === 'applied') {
          existing.state = 'queued'
          existing.attempt++
          existing.nextOffset = 0
          existing.uniqueRows = 0
          existing.pageCount = 0
          existing.orderKey = null
        }
      }
      await tx.put('units', existing)
      return existing
    }

    const unit: UnitRecord = {
      scopeId,
      runId: run.runId,
      unitId,
      cid,
      purpose,
      attempt: 1,
      state: 'queued',
      queryKey: `dir:aid=1:cid=${cid}:cur=1:show_dir=1:limit=${DIRECTORY_PAGE_LIMIT}`,
      orderKey: null,
      total: null,
      nextOffset: 0,
      uniqueRows: 0,
      pageCount: 0,
      applyCursor: null,
      errorCode: null,
      checkedAt: null,
      owners: [...owners],
      dirtySeq: 1,
      coveredSeq: 0,
      capturedSeq: null,
      priorAttempt: null,
      stable: false,
      projectionKey: null,
      claimSeq: 0,
      claim: null,
      failures: 0,
      readyAt: now,
      queuedAt: now,
      deadline: now + run.budget.retryMs,
      priority,
      reopens: 0,
    }
    await tx.put('units', unit)
    return unit
  }

  /**
   * 登记轮内视频目标（先冻结 baselineRev/baselinePresence），
   * 如无需重刮则直接复用；需要实际处理时才标记 accepted=true 并入队刮削。
   */
  async function registerVideoTargetAndScrape(
    tx: MediaIndexTx,
    scope: ScopeRecord,
    run: RunRecord,
    file: FileRecord,
    owners: readonly number[],
    targeted: boolean,
    now: number,
    requestedRefresh: RefreshStrength = run.refresh,
    baselineOverride?: { rev: number | null, presence: FileRecord['presence'] | null },
  ): Promise<TargetRecord> {
    let target = await tx.get('targets', [scopeId, run.runId, file.fid])
    const refresh: RefreshStrength = (target?.refresh === 'force' || requestedRefresh === 'force') ? 'force' : 'reuse'

    if (!target) {
      const bRev = baselineOverride ? baselineOverride.rev : file.fileRev
      const bPres = baselineOverride ? baselineOverride.presence : file.presence
      target = {
        scopeId,
        runId: run.runId,
        fid: file.fid,
        owners: [...owners],
        baselineRev: bRev,
        baselinePresence: bPres,
        currentRev: file.fileRev,
        delta: computeTargetDelta(bRev, bPres, file),
        accepted: false,
        state: 'observed',
        planRev: 0,
        planClosed: false,
        providers: [],
        inputKey: null,
        refresh,
        successorSeq: null,
        reason: null,
        targeted,
        discovered: true,
      }
    }
    else {
      target.owners = [...new Set([...target.owners, ...owners])]
      target.currentRev = file.fileRev
      target.delta = computeTargetDelta(target.baselineRev, target.baselinePresence, file)
      target.refresh = refresh
      if (targeted)
        target.targeted = true
      target.discovered = true
    }

    /** 检查已有绑定是否仍合规可复用（强刷不可被普通命中吞掉） */
    const existingBinding = await tx.get('bindings', [scopeId, file.fid])
    const sourcesByKey = new Map<string, SourceRecord>()
    if (existingBinding) {
      for (const sk of existingBinding.sourceKeys) {
        const src = await tx.get('sources', [scopeId, sk])
        if (src)
          sourcesByKey.set(sk, src)
      }
    }

    const folder = isLocalSidecarPermitted(scope.grants)
      ? await tx.get('folders', [scopeId, file.parentId])
      : undefined
    const membersUpToDate = !folder || (existingBinding?.membersRev === folder.membersRev)

    const canReuse = refresh !== 'force' && membersUpToDate && isBindingReusable({
      file,
      binding: existingBinding,
      sourcesByKey,
      grants: scope.grants,
      now,
    })

    if (canReuse && !target.accepted) {
      await tx.put('targets', target)
      return target
    }

    // 需要实际处理：递增 planRev、撤旧状态、入队 identify
    target.accepted = true
    target.planRev++
    target.planClosed = false
    target.state = 'queued'
    target.reason = null
    await tx.put('targets', target)

    const refreshRunId = refresh === 'force' ? run.runId : null
    await enqueueJobIfAbsent(tx, {
      scopeId,
      jobKey: `${run.runId}:identify:${file.fid}:p${target.planRev}`,
      runId: run.runId,
      kind: 'identify',
      targetId: file.fid,
      expectedKey: `identify:${file.fid}:${file.fileRev}:${scope.rulesRev}:${target.planRev}`,
      provider: null,
      state: 'queued',
      priority: targeted ? 2 : 3,
      attempts: 0,
      queuedAt: now,
      readyAt: now,
      fence: null,
      errorCode: null,
      updatedAt: now,
      lane: 'scrape',
      refreshRunId,
      dependsOn: [],
      claimSeq: 0,
      claim: null,
      owners: [...target.owners],
      generation: 0,
      deadline: now + run.budget.retryMs,
      resultKey: null,
      scanPage: null,
      scanKeys: [],
    })

    return target
  }

  async function refreshRunAggregates(tx: MediaIndexTx, run: RunRecord, now: number): Promise<void> {
    const [units, jobs, targets] = await Promise.all([
      tx.listByPrefix('units', [scopeId, run.runId]),
      tx.listByScope('jobs', scopeId).then(all => all.filter(j => j.runId === run.runId)),
      tx.listByPrefix('targets', [scopeId, run.runId]),
    ])

    run.delta = computeRunDelta(targets)
    run.work = computeWorkCounts(targets)
    run.updatedAt = now

    const indexUnits = units.filter(u => !isTerminalUnitState(u.state))
    const indexJobs = jobs.filter(j => j.lane === 'index' && !isTerminalJobState(j.state))
    const scrapeJobs = jobs.filter(j => j.lane === 'scrape' && !isTerminalJobState(j.state))

    if (run.state === 'paused' || run.state === 'pausing') {
      run.indexState = 'paused'
      run.scrapeState = 'paused'
    }
    else {
      const idxRunning = indexUnits.some(u => u.state === 'reading' || u.state === 'applying') || indexJobs.some(j => j.state === 'running')
      const idxQueued = indexUnits.some(u => u.state === 'queued' || u.state === 'sealed') || indexJobs.some(j => j.state === 'queued')
      const idxWaiting = indexUnits.some(u => u.state === 'blocked') || indexJobs.some(j => j.state === 'retry' || j.state === 'blocked')
      run.indexState = idxRunning ? 'running' : idxQueued ? 'queued' : idxWaiting ? 'waiting' : 'drained'

      const scrRunning = scrapeJobs.some(j => j.state === 'running') || run.work.running > 0
      const scrQueued = scrapeJobs.some(j => j.state === 'queued') || run.work.queued > 0
      const scrWaiting = scrapeJobs.some(j => j.state === 'retry' || j.state === 'blocked') || run.work.waiting > 0
      run.scrapeState = scrRunning ? 'running' : scrQueued ? 'queued' : scrWaiting ? 'waiting' : 'drained'

      const videoUnit = units.find(u => u.unitId === 'videos')
      if (videoUnit && !isTerminalUnitState(videoUnit.state))
        run.stage = 'discover'
      else if (units.some(u => u.purpose !== 'videoList' && !isTerminalUnitState(u.state)))
        run.stage = 'folders'
      else if (scrapeJobs.length > 0)
        run.stage = 'enrich'
      else
        run.stage = 'finalize'
    }

    await tx.put('runs', run)
  }

  // ======================= T5 · 轮次结算 =======================

  async function tryFinalizeRunInTx(
    tx: MediaIndexTx,
    scope: ScopeRecord,
    run: RunRecord,
    now: number,
  ): Promise<CycleEvent | null> {
    if (run.state === 'done' || run.state === 'partial' || run.state === 'stopped')
      return null

    // 后台轮须检查封口、活动指针与未暂停；前台轮启动即封口且不要求后台未暂停
    if (run.executionMode === 'background') {
      if (scope.activeRunId !== run.runId)
        return null
      if (scope.userPaused || scope.pausing || localPauseActive)
        return null
      if (run.sealedAt === null) {
        if (now - run.startedAt >= run.budget.windowMs) {
          run.sealedAt = now
          run.cutoffSeq = scope.inputSeq
          await tx.put('runs', run)
        }
        else {
          return null
        }
      }
    }

    const [units, jobs, targets, edges, inbox] = await Promise.all([
      tx.listByPrefix('units', [scopeId, run.runId]),
      tx.listByScope('jobs', scopeId).then(all => all.filter(j => j.runId === run.runId)),
      tx.listByPrefix('targets', [scopeId, run.runId]),
      tx.listByPrefix('edges', [scopeId, run.runId]),
      tx.listByScope('inbox', scopeId).then(all => all.filter(i => i.runId === run.runId)),
    ])

    const hasPendingUnit = units.some(u => !isTerminalUnitState(u.state))
    const hasPendingJob = jobs.some(j => !isTerminalJobState(j.state))
    const hasPendingTarget = targets.some(t => t.accepted && !isTerminalTargetState(t.state))
    const hasWaitingEdge = edges.some(e => e.state === 'waiting')
    const hasUnsettledInbox = inbox.some(i => i.state === 'resolving' || i.state === 'retry')

    if (hasPendingUnit || hasPendingJob || hasPendingTarget || hasWaitingEdge || hasUnsettledInbox)
      return null

    await refreshRunAggregates(tx, run, now)

    for (const item of inbox) {
      if (item.state === 'accepted') {
        item.state = 'settled'
        await tx.put('inbox', item)
      }
    }

    if (run.executionMode === 'foreground') {
      // 前台批次自身结算：不产生后台 cycle.completed，不改变 activeRunId 与后台最新摘要
      run.state = run.gaps.length > 0 || run.work.failed > 0 || run.work.partial > 0 ? 'partial' : 'done'
      run.indexState = 'drained'
      run.scrapeState = 'drained'
      run.endedAt = now
      await tx.put('runs', run)
      return null
    }

    /** 后台轮 T5 原子提交终态与唯一 cycleSeq */
    const hasGaps = run.gaps.length > 0
      || run.work.failed > 0
      || run.work.partial > 0
      || run.work.skipped > 0
      || run.delta.suspect > 0
    const outcome: CycleOutcome = hasGaps
      ? 'partial'
      : (run.delta.added === 0 && run.delta.updated === 0 && run.delta.removed === 0 && run.work.accepted === 0)
          ? 'noChanges'
          : 'success'

    scope.cycleSeq++
    const event: CycleEvent = {
      eventId: `${scopeId}:${run.runId}:cycle.completed`,
      type: 'cycle.completed',
      runId: run.runId,
      cycleSeq: scope.cycleSeq,
      outcome,
      throughSeq: run.throughSeq,
      coverage: run.coverage,
      delta: { ...run.delta },
      work: { ...run.work },
      endedAt: now,
    }

    run.cycleSeq = scope.cycleSeq
    run.completion = event
    run.state = outcome === 'partial' ? 'partial' : 'done'
    run.indexState = 'drained'
    run.scrapeState = 'drained'
    run.endedAt = now
    await tx.put('runs', run)

    /** 仅在契约满足时推进全盘时间戳（定向轮不推进全盘时间） */
    const videoUnit = units.find(u => u.unitId === 'videos')
    if (videoUnit && videoUnit.state === 'applied' && (run.mode === 'full' || run.mode === 'delta')) {
      scope.lastListAt = now
      const dirUnits = units.filter(u => u.purpose === 'siblings' || u.purpose === 'tree')
      if (run.localMode === 'required' && dirUnits.every(u => u.state === 'applied' && u.errorCode === null))
        scope.lastSidecarAt = now
      if (run.coverage === 'verified' && !hasGaps)
        scope.lastVerifiedAt = now
    }

    scope.activeRunId = null
    scope.changeSeq++
    await tx.put('scopes', scope)

    // 尝试自动启动下一排队的后台轮
    await maybeStartNextBackgroundRun(tx, scope, now)
    return event
  }

  // ======================= 辅助：资源准入记录 =======================

  async function recordResourceDispatch(
    tx: MediaIndexTx,
    resourceIds: readonly string[],
    now: number,
  ): Promise<void> {
    const ids = [...new Set([GLOBAL_RESOURCE_ID, ...resourceIds])]
    for (const resourceId of ids) {
      const existing = await tx.get('resources', [scopeId, resourceId])
      const next: ResourceRecord = existing
        ? { ...existing, sent: existing.sent + 1 }
        : { scopeId, resourceId, sent: 1, readyAt: now, blockCode: null }
      await tx.put('resources', next)
    }
  }

  async function recordResourceCooldown(
    tx: MediaIndexTx,
    resourceId: string,
    readyAt: number,
    blockCode: ErrorCode,
  ): Promise<void> {
    const existing = await tx.get('resources', [scopeId, resourceId])
    const nextReady = Math.max(existing?.readyAt ?? 0, readyAt)
    const next: ResourceRecord = existing
      ? { ...existing, readyAt: nextReady, blockCode }
      : { scopeId, resourceId, sent: 0, readyAt: nextReady, blockCode }
    await tx.put('resources', next)
  }

  function isClaimValid(scope: ScopeRecord, run: RunRecord | undefined, claim: Claim, recordClaimSeq: number): boolean {
    if (!run)
      return false
    if (!isSessionAuthorized(scope))
      return false
    if (scope.writerId !== claim.writerId)
      return false
    if (scope.epoch !== claim.epoch || scope.fence !== claim.fence)
      return false
    if (scope.policyRev !== claim.policyRev || scope.rulesRev !== claim.rulesRev)
      return false
    if (recordClaimSeq !== claim.claimSeq)
      return false
    if (run.executionMode === 'background') {
      if (scope.activeRunId !== run.runId)
        return false
      if (scope.userPaused || scope.pausing || localPauseActive)
        return false
    }
    return true
  }

  // ======================= 索引管线执行器 =======================

  async function executeUnit(unitKey: { runId: string, unitId: string }): Promise<void> {
    const now = clock.now()
    /** 1. 事务领取 */
    const claimed = await store.transaction(
      ['scopes', 'runs', 'units', 'jobs', 'targets', 'resources'],
      'readwrite',
      async (tx) => {
        const scope = await ensureScopeAndLease(tx, now)
        const run = await tx.get('runs', [scopeId, unitKey.runId])
        const unit = await tx.get('units', [scopeId, unitKey.runId, unitKey.unitId])
        if (!run || !unit || !isSessionAuthorized(scope))
          return null
        if (run.executionMode === 'background' && (scope.activeRunId !== run.runId || scope.userPaused || scope.pausing || localPauseActive))
          return null

        if (unit.state === 'sealed') {
          // 本地应用 T3，不发网络请求
          unit.claimSeq++
          unit.state = 'applying'
          unit.claim = {
            writerId,
            epoch: scope.epoch,
            fence: scope.fence,
            policyRev: scope.policyRev,
            rulesRev: scope.rulesRev,
            claimSeq: unit.claimSeq,
            expectedKey: `${unit.unitId}:a${unit.attempt}:d${unit.dirtySeq}`,
            attempt: unit.attempt,
            capturedSeq: unit.capturedSeq,
            offset: unit.nextOffset,
            obsSeq: scope.obsSeq,
            expiresAt: now + DEFAULT_CLAIM_TTL_MS,
          }
          await tx.put('units', unit)
          return { mode: 'apply' as const, scope, run, unit, claim: unit.claim }
        }

        if (unit.state !== 'queued')
          return null

        if (run.pagesUsed >= run.budget.maxPages) {
          unit.state = 'abandoned'
          unit.errorCode = 'budget'
          if (!run.gaps.includes('budget'))
            run.gaps.push('budget')
          await tx.put('units', unit)
          await tx.put('runs', run)
          return null
        }

        scope.obsSeq++
        unit.claimSeq++
        if (unit.nextOffset === 0)
          unit.capturedSeq = unit.dirtySeq
        unit.state = 'reading'
        unit.queuedAt = now
        const claim: Claim = {
          writerId,
          epoch: scope.epoch,
          fence: scope.fence,
          policyRev: scope.policyRev,
          rulesRev: scope.rulesRev,
          claimSeq: unit.claimSeq,
          expectedKey: `${unit.unitId}:a${unit.attempt}:o${unit.nextOffset}:c${unit.capturedSeq ?? unit.dirtySeq}`,
          attempt: unit.attempt,
          capturedSeq: unit.capturedSeq,
          offset: unit.nextOffset,
          obsSeq: scope.obsSeq,
          expiresAt: now + DEFAULT_CLAIM_TTL_MS,
        }
        unit.claim = claim
        await recordResourceDispatch(tx, [DRIVE_RESOURCE_ID], now)
        await tx.put('scopes', scope)
        await tx.put('units', unit)
        await refreshRunAggregates(tx, run, now)
        return { mode: 'read' as const, scope, run, unit, claim }
      },
    )

    if (!claimed)
      return

    if (claimed.mode === 'apply') {
      await applySealedUnit(claimed.run.runId, claimed.unit.unitId, claimed.claim)
      return
    }

    const { unit, claim, run } = claimed
    const physicalKey = `unit:${unit.purpose}:${unit.cid}:${unit.nextOffset}`
    const controller = new AbortController()
    const inFlight: InFlightRequest = {
      physicalKey,
      controller,
      backgroundRunId: run.executionMode === 'background' ? run.runId : null,
      foregroundOwners: new Set(run.executionMode === 'foreground' ? [run.runId] : []),
      promise: Promise.resolve(),
    }
    // 检查当前是否有前台需求也依赖该目录
    if (unit.purpose !== 'videoList') {
      for (const session of demandSessions.values()) {
        if (!session.active)
          continue
        for (const item of session.items.values()) {
          if (item.parentId === unit.cid)
            inFlight.foregroundOwners.add(`session:${session.sessionId}`)
        }
      }
    }

    const query = unit.purpose === 'videoList'
      ? {
          cid: '0',
          offset: unit.nextOffset,
          limit: VIDEO_LIST_PAGE_LIMIT,
          type: 4 as const,
          cur: 0 as const,
          show_dir: 0 as const,
          natsort: 1 as const,
          format: 'json' as const,
        }
      : {
          cid: unit.cid,
          offset: unit.nextOffset,
          limit: DIRECTORY_PAGE_LIMIT,
          cur: 1 as const,
          show_dir: 1 as const,
        }

    const reqPromise = drive.listFiles(query, controller.signal)
    inFlight.promise = reqPromise
    inFlightRequests.set(physicalKey, inFlight)

    let rawPage: unknown
    let fetchError: unknown
    try {
      rawPage = await reqPromise
    }
    catch (err) {
      fetchError = err
    }
    finally {
      if (inFlightRequests.get(physicalKey) === inFlight)
        inFlightRequests.delete(physicalKey)
    }

    const commitNow = clock.now()
    if (controller.signal.aborted) {
      // 主动取消不消耗失败预算
      return
    }

    if (fetchError !== undefined) {
      await handleUnitError(run.runId, unit.unitId, claim, fetchError, commitNow)
      return
    }

    const parsed = normalizeListPage(rawPage, unit.nextOffset)
    if (!parsed.ok) {
      await handleUnitPageAnomaly(run.runId, unit.unitId, claim, parsed.errorCode, commitNow)
      return
    }

    /** T1 小批原子提交（同时检查共享在途是否已转交给前台） */
    const changedFids: string[] = []
    let finalizedEvent: CycleEvent | null = null
    let emittedChange: Change | null = null

    await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await tx.get('scopes', [scopeId])
      const currentRun = await tx.get('runs', [scopeId, run.runId])
      const currentUnit = await tx.get('units', [scopeId, run.runId, unit.unitId])
      if (!scope || !currentRun || !currentUnit)
        return

      /** 若后台在途已暂停且有活跃前台接管该目录响应，则仅提交目录事实给前台，绝不推进后台进度 */
      const handedToForeground = currentRun.executionMode === 'background'
        && (scope.userPaused || scope.pausing || localPauseActive)
        && inFlight.backgroundClaimNullified === true
        && inFlight.foregroundOwners.size > 0

      if (!handedToForeground && !isClaimValid(scope, currentRun, claim, currentUnit.claimSeq))
        return

      if (handedToForeground) {
        // 前台接管兼容目录响应：仅对当前仍由前台需要的同目录视频补录文件事实
        for (const row of parsed.page.rows) {
          if (row.fc === 1 && row.entry && (row.kind === 'video' || row.kind === 'nfo' || row.kind === 'image' || row.kind === 'uncertain')) {
            if (row.pickCode)
              pickCodeCache.set(row.id, row.pickCode)
            await upsertFileRowInTx(tx, scope, currentRun.runId, row, 'directory', claim.obsSeq ?? scope.obsSeq, commitNow)
            changedFids.push(row.id)
          }
        }
        return
      }

      if (currentUnit.state !== 'reading' || currentUnit.attempt !== claim.attempt || currentUnit.nextOffset !== claim.offset)
        return

      const page = parsed.page
      /** 检查 count / orderKey 漂移与提前空页 */
      const countDrift = currentUnit.total !== null && currentUnit.total !== page.count
      const orderDrift = currentUnit.orderKey !== null && currentUnit.orderKey !== page.orderKey
      const prematureEmpty = page.rawLength === 0 && page.offset < page.count
      if (countDrift || orderDrift || prematureEmpty) {
        const reason: ErrorCode = orderDrift ? 'orderDrift' : 'invalidPage'
        await reopenUnitAttemptInTx(tx, currentRun, currentUnit, reason, commitNow)
        return
      }

      if (currentUnit.total === null)
        currentUnit.total = page.count
      if (currentUnit.orderKey === null)
        currentUnit.orderKey = page.orderKey

      const sourceTag = currentUnit.purpose === 'videoList' ? 'filtered' : 'directory'
      let duplicateInAttempt = false

      for (let i = 0; i < page.rows.length; i++) {
        const row = page.rows[i]!
        const stagingKey = [scopeId, currentRun.runId, currentUnit.unitId, currentUnit.attempt, row.entityKey] as const
        const existingStaging = await tx.get('staging', stagingKey)
        if (existingStaging) {
          duplicateInAttempt = true
          break
        }
        const stagingRec: StagingRecord = {
          scopeId,
          runId: currentRun.runId,
          unitId: currentUnit.unitId,
          attempt: currentUnit.attempt,
          entityKey: row.entityKey,
          ordinal: page.offset + i,
          kind: row.kind,
          parentId: row.parentId,
          entry: row.entry,
          obsSeq: claim.obsSeq ?? scope.obsSeq,
          source: sourceTag,
          shape: row.shape,
        }
        await tx.put('staging', stagingRec)
        currentUnit.uniqueRows++

        if (row.fc === 1 && row.pickCode)
          pickCodeCache.set(row.id, row.pickCode)

        // T1 实时正向写入视频并立即唤醒刮削（无需等第 2 页！）
        if (row.fc === 1 && row.entry && (row.kind === 'video' || row.kind === 'nfo' || row.kind === 'image' || row.kind === 'uncertain')) {
          const priorFile = await tx.get('files', [scopeId, row.id])
          const baselineSnapshot = {
            rev: priorFile ? priorFile.fileRev : null,
            presence: priorFile ? priorFile.presence : null,
          }
          const updatedFile = await upsertFileRowInTx(
            tx,
            scope,
            currentRun.runId,
            row,
            sourceTag,
            claim.obsSeq ?? scope.obsSeq,
            commitNow,
          )
          if (updatedFile) {
            changedFids.push(updatedFile.fid)
            if (updatedFile.kind === 'video') {
              await registerVideoTargetAndScrape(
                tx,
                scope,
                currentRun,
                updatedFile,
                currentUnit.owners,
                false,
                commitNow,
                currentRun.refresh,
                baselineSnapshot,
              )
              // 若需本地配套且来自全盘筛选页，为该视频父目录排入 siblings 目录单元
              if (currentUnit.purpose === 'videoList' && currentRun.localMode === 'required') {
                await ensureDirectoryUnit(tx, currentRun, updatedFile.parentId, 'siblings', currentUnit.owners, 3, commitNow, false)
              }
            }
          }
        }
      }

      if (duplicateInAttempt) {
        await reopenUnitAttemptInTx(tx, currentRun, currentUnit, 'invalidPage', commitNow)
        return
      }

      // 严格按回显 offset + 原始 data.length 推进（禁止用 limit 步进）
      currentUnit.nextOffset = page.offset + page.rawLength
      currentUnit.pageCount++
      currentRun.pagesUsed++
      currentUnit.claim = null
      currentUnit.errorCode = null

      if (currentUnit.nextOffset >= currentUnit.total) {
        // 核对累计唯一数与总数
        if (currentUnit.uniqueRows !== currentUnit.total) {
          await reopenUnitAttemptInTx(tx, currentRun, currentUnit, 'invalidPage', commitNow)
          return
        }
        /** T2 封存 */
        const stagingRows = await tx.listByPrefix('staging', [scopeId, currentRun.runId, currentUnit.unitId, currentUnit.attempt])
        const nextProjection = buildDirectoryProjectionKey(stagingRows)

        /** 目录单元需要静止窗口二次复读以确认稳定（避免等量替换漏第二视频或误用通用 movie.nfo） */
        const needsStabilityCheck = currentUnit.purpose !== 'videoList'
          && currentUnit.priorAttempt === null
          && currentRun.budget.quietMs > 0
          && !currentUnit.stable

        if (needsStabilityCheck) {
          currentUnit.priorAttempt = currentUnit.attempt
          currentUnit.projectionKey = nextProjection
          currentUnit.attempt++
          currentUnit.nextOffset = 0
          currentUnit.uniqueRows = 0
          currentUnit.pageCount = 0
          currentUnit.orderKey = null
          currentUnit.state = 'queued'
          currentUnit.readyAt = commitNow + currentRun.budget.quietMs
          await tx.put('units', currentUnit)
        }
        else if (currentUnit.purpose !== 'videoList' && currentUnit.priorAttempt !== null) {
          /** 比较两次独立遍的排序成员投影；若期间变脏或集合不等则以本遍为新候选再复核 */
          const dirtyChanged = currentUnit.dirtySeq > (currentUnit.capturedSeq ?? 0)
          if (!dirtyChanged && currentUnit.projectionKey === nextProjection) {
            currentUnit.stable = true
            currentUnit.state = 'sealed'
            currentUnit.checkedAt = commitNow
            await tx.put('units', currentUnit)
          }
          else if (currentUnit.reopens < currentRun.budget.maxReopens) {
            currentUnit.reopens++
            currentUnit.priorAttempt = currentUnit.attempt
            currentUnit.projectionKey = nextProjection
            currentUnit.attempt++
            currentUnit.nextOffset = 0
            currentUnit.uniqueRows = 0
            currentUnit.pageCount = 0
            currentUnit.orderKey = null
            currentUnit.stable = false
            currentUnit.state = 'queued'
            currentUnit.readyAt = commitNow + currentRun.budget.quietMs
            await tx.put('units', currentUnit)
          }
          else {
            currentUnit.stable = false
            currentUnit.state = 'sealed'
            currentUnit.errorCode = 'incompleteDir'
            if (!currentRun.gaps.includes('incompleteDir'))
              currentRun.gaps.push('incompleteDir')
            await tx.put('units', currentUnit)
          }
        }
        else {
          currentUnit.projectionKey = nextProjection
          currentUnit.stable = currentUnit.purpose !== 'videoList'
          currentUnit.state = 'sealed'
          currentUnit.checkedAt = commitNow
          await tx.put('units', currentUnit)
        }
      }
      else {
        currentUnit.state = 'queued'
        await tx.put('units', currentUnit)
      }

      scope.changeSeq++
      await tx.put('scopes', scope)
      await refreshRunAggregates(tx, currentRun, commitNow)
      finalizedEvent = await tryFinalizeRunInTx(tx, scope, currentRun, commitNow)
      emittedChange = {
        changeSeq: scope.changeSeq,
        runId: currentRun.runId,
        kind: changedFids.length > 0 ? 'files.changed' : 'progress',
        fids: [...new Set(changedFids)],
        refreshAll: false,
        epoch: scope.epoch,
        policyRev: scope.policyRev,
      }
    })

    if (emittedChange)
      emitChange(emittedChange)
    if (changedFids.length > 0)
      await deliverForegroundFids(changedFids)
    if (finalizedEvent)
      await dispatchCycleEvents(finalizedEvent)
  }

  async function upsertFileRowInTx(
    tx: MediaIndexTx,
    _scope: ScopeRecord,
    runId: string,
    row: {
      id: string
      parentId: string
      kind: StagingRecord['kind']
      entry: Entry | null
      shape: string
      versionTrust: FileRecord['versionTrust']
    },
    source: FileRecord['source'],
    obsSeq: number,
    now: number,
  ): Promise<FileRecord | null> {
    if (!row.entry || row.kind === 'folder' || row.kind === 'other')
      return null

    const existing = await tx.get('files', [scopeId, row.id])
    // 观察水位保护：旧页不得覆盖更新的已确认移动/修改
    if (existing && obsSeq < existing.obsSeq)
      return existing

    const fileKind = row.kind as FileKind
    if (!existing) {
      const created: FileRecord = {
        scopeId,
        fid: row.id,
        parentId: row.parentId,
        kind: fileKind,
        entry: { ...row.entry },
        fileRev: 1,
        presence: 'active',
        seenRunId: runId,
        firstSeenAt: now,
        checkedAt: now,
        missingSince: null,
        removedAt: null,
        source,
        shape: row.shape,
        obsSeq,
        versionTrust: row.versionTrust,
      }
      await tx.put('files', created)
      return created
    }

    const moved = existing.parentId !== row.parentId
    const kindChanged = existing.kind !== fileKind
    const entryChanged = hasEntryVersionChanged(existing.entry, row.entry)
    const mergedEntry = mergeEntryPreservingKnown(existing.entry, row.entry)

    if (moved) {
      /** 移动后旧位置本地绑定立即失效 */
      const binding = await tx.get('bindings', [scopeId, row.id])
      if (binding) {
        binding.nfoId = null
        binding.nfoRev = null
        binding.artIds = []
        binding.artRevs = []
        binding.membersRev = null
        binding.status = 'pending'
        await tx.put('bindings', binding)
      }
      // 旧父目录与新父目录标记变脏
      for (const dirCid of [existing.parentId, row.parentId]) {
        const folder = await tx.get('folders', [scopeId, dirCid])
        if (folder) {
          folder.status = 'pending'
          folder.stable = false
          folder.obsSeq = Math.max(folder.obsSeq, obsSeq)
          await tx.put('folders', folder)
        }
      }
    }

    const nextRev = (moved || kindChanged || entryChanged) ? existing.fileRev + 1 : existing.fileRev
    const updated: FileRecord = {
      ...existing,
      parentId: row.parentId,
      kind: fileKind,
      entry: mergedEntry,
      fileRev: nextRev,
      presence: 'active',
      seenRunId: runId,
      checkedAt: now,
      missingSince: null,
      removedAt: null,
      source,
      shape: row.shape,
      obsSeq: Math.max(existing.obsSeq, obsSeq),
      versionTrust: row.versionTrust,
    }
    await tx.put('files', updated)
    return updated
  }

  async function reopenUnitAttemptInTx(
    tx: MediaIndexTx,
    run: RunRecord,
    unit: UnitRecord,
    reason: ErrorCode,
    now: number,
  ): Promise<void> {
    unit.claim = null
    unit.errorCode = reason
    if (unit.reopens < run.budget.maxReopens && run.pagesUsed < run.budget.maxPages) {
      unit.reopens++
      unit.attempt++
      unit.nextOffset = 0
      unit.uniqueRows = 0
      unit.pageCount = 0
      unit.total = null
      unit.orderKey = null
      unit.priorAttempt = null
      unit.stable = false
      unit.state = 'queued'
      unit.readyAt = now + DEFAULT_RETRY_BASE_MS
      await tx.put('units', unit)
    }
    else {
      unit.state = 'abandoned'
      if (!run.gaps.includes(reason))
        run.gaps.push(reason)
      if (unit.purpose === 'videoList')
        run.coverage = 'partial'
      await tx.put('units', unit)
      await tx.put('runs', run)
    }
  }

  async function handleUnitPageAnomaly(
    runId: string,
    unitId: string,
    claim: Claim,
    code: ErrorCode,
    now: number,
  ): Promise<void> {
    let finalizedEvent: CycleEvent | null = null
    await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await tx.get('scopes', [scopeId])
      const run = await tx.get('runs', [scopeId, runId])
      const unit = await tx.get('units', [scopeId, runId, unitId])
      if (!scope || !run || !unit || !isClaimValid(scope, run, claim, unit.claimSeq))
        return
      await reopenUnitAttemptInTx(tx, run, unit, code, now)
      await refreshRunAggregates(tx, run, now)
      finalizedEvent = await tryFinalizeRunInTx(tx, scope, run, now)
    })
    if (finalizedEvent)
      await dispatchCycleEvents(finalizedEvent)
  }

  async function handleUnitError(
    runId: string,
    unitId: string,
    claim: Claim,
    error: unknown,
    now: number,
  ): Promise<void> {
    const mapped = mapErrorToCode(error)
    let finalizedEvent: CycleEvent | null = null
    let emittedChange: Change | null = null
    await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await tx.get('scopes', [scopeId])
      const run = await tx.get('runs', [scopeId, runId])
      const unit = await tx.get('units', [scopeId, runId, unitId])
      if (!scope || !run || !unit || !isClaimValid(scope, run, claim, unit.claimSeq))
        return

      unit.claim = null
      unit.errorCode = mapped.code

      if (mapped.code === 'auth' || mapped.code === 'quota' || mapped.code === 'storage') {
        scope.blockCode = mapped.code
        run.blockCode = mapped.code
        run.state = 'blocked'
        unit.state = 'blocked'
        await tx.put('scopes', scope)
        await tx.put('units', unit)
        await tx.put('runs', run)
      }
      else if (mapped.code === 'rateLimit' || mapped.code === 'challenge') {
        const waitMs = mapped.retryAfterMs ?? DEFAULT_COOLDOWN_MS
        const readyAt = now + waitMs
        await recordResourceCooldown(tx, DRIVE_RESOURCE_ID, readyAt, mapped.code)
        unit.failures++
        if (unit.failures <= run.budget.maxFailures && readyAt <= unit.deadline) {
          unit.state = 'queued'
          unit.readyAt = readyAt
          run.resumeAt = readyAt
        }
        else {
          unit.state = 'abandoned'
          if (!run.gaps.includes(mapped.code))
            run.gaps.push(mapped.code)
        }
        await tx.put('units', unit)
        await tx.put('runs', run)
      }
      else {
        unit.failures++
        const backoff = DEFAULT_RETRY_BASE_MS * (2 ** Math.min(unit.failures, 5))
        if (unit.failures <= run.budget.maxFailures && now + backoff <= unit.deadline) {
          unit.state = 'queued'
          unit.readyAt = now + backoff
        }
        else {
          unit.state = 'abandoned'
          if (!run.gaps.includes(mapped.code))
            run.gaps.push(mapped.code)
        }
        await tx.put('units', unit)
        await tx.put('runs', run)
      }

      scope.changeSeq++
      await tx.put('scopes', scope)
      await refreshRunAggregates(tx, run, now)
      finalizedEvent = await tryFinalizeRunInTx(tx, scope, run, now)
      emittedChange = {
        changeSeq: scope.changeSeq,
        runId: run.runId,
        kind: 'progress',
        fids: [],
        refreshAll: false,
        epoch: scope.epoch,
        policyRev: scope.policyRev,
      }
    })
    if (emittedChange)
      emitChange(emittedChange)
    if (finalizedEvent)
      await dispatchCycleEvents(finalizedEvent)
  }

  /** T3 本地有序合并已封存单元（更新 folders.membersRev、唤醒 matchDir、标记本轮未见视频 suspect 并核实）。 */
  async function applySealedUnit(runId: string, unitId: string, claim: Claim): Promise<void> {
    const now = clock.now()
    const changedFids: string[] = []
    let finalizedEvent: CycleEvent | null = null
    let emittedChange: Change | null = null

    await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await tx.get('scopes', [scopeId])
      const run = await tx.get('runs', [scopeId, runId])
      const unit = await tx.get('units', [scopeId, runId, unitId])
      if (!scope || !run || !unit || !isClaimValid(scope, run, claim, unit.claimSeq))
        return
      if (unit.state !== 'applying')
        return

      const stagingRows = await tx.listByPrefix('staging', [scopeId, runId, unitId, unit.attempt])
      const seenEntityKeys = new Set(stagingRows.map(s => s.entityKey))

      if (unit.purpose === 'videoList') {
        run.coverage = run.gaps.length > 0 ? 'partial' : 'listed'
        /** 核对本轮未见的历史 active 视频 -> 标 suspect 并创建 verifyFile 独立复核（绝不直接删除） */
        const allFiles = await tx.listByScope('files', scopeId)
        for (const file of allFiles) {
          if (file.kind !== 'video' || file.presence !== 'active')
            continue
          if (!seenEntityKeys.has(`f/${file.fid}`) && file.seenRunId !== run.runId) {
            file.presence = 'suspect'
            file.missingSince = file.missingSince ?? now
            await tx.put('files', file)
            changedFids.push(file.fid)

            const existingTarget = await tx.get('targets', [scopeId, run.runId, file.fid])
            if (!existingTarget) {
              await tx.put('targets', {
                scopeId,
                runId: run.runId,
                fid: file.fid,
                owners: [...unit.owners],
                baselineRev: file.fileRev,
                baselinePresence: 'active',
                currentRev: file.fileRev,
                delta: 'suspect',
                accepted: false,
                state: 'observed',
                planRev: 0,
                planClosed: true,
                providers: [],
                inputKey: null,
                refresh: 'reuse',
                successorSeq: null,
                reason: null,
                targeted: false,
                discovered: false,
              })
            }

            await enqueueJobIfAbsent(tx, {
              scopeId,
              jobKey: `${run.runId}:verifyFile:${file.fid}`,
              runId: run.runId,
              kind: 'verifyFile',
              targetId: file.fid,
              expectedKey: `verifyMissing:${file.fid}:${file.fileRev}`,
              provider: null,
              state: 'queued',
              priority: 3,
              attempts: 0,
              queuedAt: now,
              readyAt: now,
              fence: null,
              errorCode: null,
              updatedAt: now,
              lane: 'index',
              refreshRunId: null,
              dependsOn: [],
              claimSeq: 0,
              claim: null,
              owners: [...unit.owners],
              generation: 0,
              deadline: now + run.budget.retryMs,
              resultKey: null,
              scanPage: null,
              scanKeys: [],
            })
          }
        }
      }
      else {
        /** 目录单元（siblings / tree）：更新 folders 与成员投影 */
        const existingFolder = await tx.get('folders', [scopeId, unit.cid])
        const nextProjection = unit.projectionKey ?? buildDirectoryProjectionKey(stagingRows)
        const membersChanged = !existingFolder || existingFolder.projectionKey !== nextProjection
        const nextMembersRev = membersChanged ? (existingFolder?.membersRev ?? 0) + 1 : existingFolder.membersRev

        const folder: FolderRecord = {
          scopeId,
          cid: unit.cid,
          parentId: existingFolder?.parentId ?? null,
          name: existingFolder?.name ?? null,
          status: unit.errorCode === 'incompleteDir' ? 'incomplete' : 'complete',
          membersRev: nextMembersRev,
          verifiedRunId: unit.errorCode ? existingFolder?.verifiedRunId ?? null : run.runId,
          checkedAt: unit.errorCode ? existingFolder?.checkedAt ?? null : now,
          errorCode: unit.errorCode,
          obsSeq: Math.max(existingFolder?.obsSeq ?? 0, claim.obsSeq ?? scope.obsSeq),
          stable: unit.stable && !unit.errorCode,
          projectionKey: nextProjection,
        }
        await tx.put('folders', folder)

        /** 若该目录中移除了旧 NFO/图片（不在本完整遍中），将旧文件标 suspect（不直接删） */
        const dirFiles = (await tx.listByScope('files', scopeId)).filter(f => f.parentId === unit.cid)
        for (const f of dirFiles) {
          if (f.presence === 'active' && !seenEntityKeys.has(`f/${f.fid}`) && f.seenRunId !== run.runId) {
            if (f.kind === 'nfo' || f.kind === 'image') {
              f.presence = 'removed'
              f.removedAt = now
              await tx.put('files', f)
            }
          }
        }

        // 若 purpose === 'tree'，为所有发现的子目录入队（按 cid 去重防环）
        if (unit.purpose === 'tree') {
          for (const row of stagingRows) {
            if (row.kind === 'folder') {
              const childCid = row.entityKey.slice(2)
              if (childCid !== unit.cid && childCid !== '0')
                await ensureDirectoryUnit(tx, run, childCid, 'tree', unit.owners, 3, now, false)
            }
          }
        }

        // 若目录成员变化（例如仅新增海报/NFO 或出现第二视频），唤醒同目录视频重新配对
        if (membersChanged) {
          const videosInDir = (await tx.listByScope('files', scopeId))
            .filter(f => f.parentId === unit.cid && f.kind === 'video' && f.presence === 'active')
          for (const video of videosInDir) {
            const binding = await tx.get('bindings', [scopeId, video.fid])
            if (binding && binding.membersRev !== nextMembersRev) {
              /** 仅有后台或已归属本轮的目标时唤醒，前台不得派生兄弟视频刮削（01 §2.4） */
              const existingTarget = await tx.get('targets', [scopeId, run.runId, video.fid])
              if (run.executionMode === 'background' || existingTarget) {
                await registerVideoTargetAndScrape(tx, scope, run, video, unit.owners, run.executionMode === 'foreground', now, run.refresh)
                changedFids.push(video.fid)
              }
            }
          }
        }

        /** 解除所有依赖本目录单元的挂起 job */
        const allJobs = await tx.listByScope('jobs', scopeId)
        const depKey = `unit:${run.runId}:${unit.unitId}`
        for (const job of allJobs) {
          if (job.dependsOn.includes(depKey)) {
            job.dependsOn = job.dependsOn.filter(d => d !== depKey)
            if (job.state === 'blocked' && job.dependsOn.length === 0)
              job.state = 'queued'
            await tx.put('jobs', job)
          }
        }
      }

      // 推进 coveredSeq；若期间独立变脏（dirtySeq > coveredSeq），重开新 attempt 而不自触发循环
      unit.coveredSeq = Math.max(unit.coveredSeq, unit.capturedSeq ?? unit.dirtySeq)
      unit.claim = null
      unit.applyCursor = stagingRows.length ? stagingRows[stagingRows.length - 1]!.entityKey : null

      if (unit.dirtySeq > unit.coveredSeq && unit.reopens < run.budget.maxReopens) {
        unit.reopens++
        unit.attempt++
        unit.nextOffset = 0
        unit.uniqueRows = 0
        unit.pageCount = 0
        unit.orderKey = null
        unit.priorAttempt = null
        unit.stable = false
        unit.state = 'queued'
        await tx.put('units', unit)
      }
      else {
        unit.state = 'applied'
        await tx.put('units', unit)
        // 清理已应用且不再需要的旧暂存
        await tx.deleteByPrefix('staging', [scopeId, runId, unitId])
      }

      scope.changeSeq++
      await tx.put('scopes', scope)
      await refreshRunAggregates(tx, run, now)
      finalizedEvent = await tryFinalizeRunInTx(tx, scope, run, now)
      emittedChange = {
        changeSeq: scope.changeSeq,
        runId: run.runId,
        kind: changedFids.length > 0 ? 'files.changed' : 'progress',
        fids: [...new Set(changedFids)],
        refreshAll: false,
        epoch: scope.epoch,
        policyRev: scope.policyRev,
      }
    })

    if (emittedChange)
      emitChange(emittedChange)
    if (changedFids.length > 0)
      await deliverForegroundFids(changedFids)
    if (finalizedEvent)
      await dispatchCycleEvents(finalizedEvent)
  }

  // ======================= 刮削与辅助任务执行器 =======================

  async function executeJob(jobKey: string): Promise<void> {
    const now = clock.now()
    const claimed = await store.transaction(
      ['scopes', 'runs', 'units', 'jobs', 'targets', 'resources'],
      'readwrite',
      async (tx) => {
        const scope = await ensureScopeAndLease(tx, now)
        const job = await tx.get('jobs', [scopeId, jobKey])
        if (!job || (job.state !== 'queued' && job.state !== 'retry'))
          return null
        if (job.dependsOn.length > 0)
          return null
        const run = await tx.get('runs', [scopeId, job.runId])
        if (!run || !isSessionAuthorized(scope))
          return null
        if (run.executionMode === 'background' && (scope.activeRunId !== run.runId || scope.userPaused || scope.pausing || localPauseActive))
          return null

        job.claimSeq++
        job.state = 'running'
        job.queuedAt = now
        job.fence = scope.fence
        job.updatedAt = now
        const claim: Claim = {
          writerId,
          epoch: scope.epoch,
          fence: scope.fence,
          policyRev: scope.policyRev,
          rulesRev: scope.rulesRev,
          claimSeq: job.claimSeq,
          expectedKey: job.expectedKey,
          attempt: null,
          capturedSeq: null,
          offset: null,
          obsSeq: scope.obsSeq,
          expiresAt: now + DEFAULT_CLAIM_TTL_MS,
        }
        job.claim = claim

        const resourceIds = jobResourceIds(job)
        if (resourceIds.length > 0)
          await recordResourceDispatch(tx, resourceIds, now)

        await tx.put('scopes', scope)
        await tx.put('jobs', job)

        // 更新对应 target 为 running（若有）
        if (job.kind === 'identify' || job.kind === 'matchDir' || job.kind === 'compose') {
          const target = await tx.get('targets', [scopeId, job.runId, job.targetId])
          if (target && target.accepted && !isTerminalTargetState(target.state)) {
            target.state = 'running'
            await tx.put('targets', target)
          }
        }
        await refreshRunAggregates(tx, run, now)
        return { scope, run, job, claim }
      },
    )

    if (!claimed)
      return

    const { job, claim, run } = claimed
    switch (job.kind) {
      case 'offlineScan':
        await runOfflineScanJob(run, job, claim)
        break
      case 'landing':
        await runLandingJob(run, job, claim)
        break
      case 'verifyFile':
        await runVerifyFileJob(run, job, claim)
        break
      case 'identify':
        await runIdentifyJob(run, job, claim)
        break
      case 'matchDir':
        await runMatchDirJob(run, job, claim)
        break
      case 'readNfo':
        await runReadNfoJob(run, job, claim)
        break
      case 'lookup':
        await runLookupJob(run, job, claim)
        break
      case 'compose':
        await runComposeJob(run, job, claim)
        break
    }
  }

  function jobResourceIds(job: JobRecord): string[] {
    switch (job.kind) {
      case 'offlineScan':
      case 'landing':
      case 'verifyFile':
      case 'readNfo':
        return [DRIVE_RESOURCE_ID]
      case 'lookup':
        return job.provider ? [`provider:${job.provider}`] : []
      default:
        return []
    }
  }

  /** 离线任务完成发现：stat=11 从第 1 页逐页重叠扫描到连续 anchor，原子交接新锚点、tasks 和完成输入。 */
  async function runOfflineScanJob(run: RunRecord, job: JobRecord, claim: Claim): Promise<void> {
    if (!drive.listOfflineTasks) {
      await markJobTerminal(run.runId, job.jobKey, claim, 'done', null)
      return
    }
    const pageNum = job.scanPage ?? 1
    const controller = new AbortController()
    const physicalKey = `offlineScan:${run.runId}:${pageNum}`
    const inFlight: InFlightRequest = {
      physicalKey,
      controller,
      backgroundRunId: run.executionMode === 'background' ? run.runId : null,
      foregroundOwners: new Set(),
      promise: Promise.resolve(),
    }
    const promise = drive.listOfflineTasks({ page: pageNum, stat: 11 }, controller.signal)
    inFlight.promise = promise
    inFlightRequests.set(physicalKey, inFlight)

    let raw: unknown
    let err: unknown
    try {
      raw = await promise
    }
    catch (cause) {
      err = cause
    }
    finally {
      if (inFlightRequests.get(physicalKey) === inFlight)
        inFlightRequests.delete(physicalKey)
    }

    if (controller.signal.aborted)
      return
    const now = clock.now()
    if (err !== undefined) {
      await handleJobError(run.runId, job.jobKey, claim, err, now)
      return
    }

    const parsed = normalizeOfflinePage(raw, pageNum)
    if (!parsed.ok) {
      // 页异常保留旧锚点，记 gap，不推进锚点
      await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
        const scope = await tx.get('scopes', [scopeId])
        const currentRun = await tx.get('runs', [scopeId, run.runId])
        const currentJob = await tx.get('jobs', [scopeId, job.jobKey])
        if (!scope || !currentRun || !currentJob || !isClaimValid(scope, currentRun, claim, currentJob.claimSeq))
          return
        scope.offlineGap = parsed.errorCode
        if (!currentRun.gaps.includes('gap'))
          currentRun.gaps.push('gap')
        currentJob.state = 'failed'
        currentJob.claim = null
        currentJob.errorCode = parsed.errorCode
        await tx.put('scopes', scope)
        await tx.put('jobs', currentJob)
        await refreshRunAggregates(tx, currentRun, now)
      })
      return
    }

    let finalizedEvent: CycleEvent | null = null
    await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await tx.get('scopes', [scopeId])
      const currentRun = await tx.get('runs', [scopeId, run.runId])
      const currentJob = await tx.get('jobs', [scopeId, job.jobKey])
      if (!scope || !currentRun || !currentJob || !isClaimValid(scope, currentRun, claim, currentJob.claimSeq))
        return

      const page = parsed.page
      const existingTasks = await tx.listByScope('tasks', scopeId)
      const tasksByKey = new Map<string, TaskRecord[]>()
      for (const t of existingTasks) {
        const list = tasksByKey.get(t.taskKey) ?? []
        list.push(t)
        tasksByKey.set(t.taskKey, list)
      }

      const newTuples: string[] = []
      let hitAnchor = false

      for (const item of page.tasks) {
        const instances = (tasksByKey.get(item.taskKey) ?? []).sort((a, b) => b.generation - a.generation)
        let latest: TaskRecord | undefined = instances[0]
        let generation = latest ? latest.generation : 1
        // 仅明确新提交或 add_time 改变才增代，last_update / 重报不增代
        if (latest && item.addedRaw !== null && latest.addedRaw !== null && String(item.addedRaw) !== String(latest.addedRaw)) {
          generation = latest.generation + 1
          latest = undefined
        }

        const tuple = buildAnchorTuple(item.taskKey, generation, item.status, item.move)
        newTuples.push(tuple)

        // 连续锚点核验：需要与旧锚点前缀连续匹配，不能见单个旧任务即停
        if (scope.baselineReady && scope.anchor.length > 0) {
          const allSeen = [...currentJob.scanKeys, ...newTuples]
          const anchorLen = Math.min(scope.anchor.length, allSeen.length)
          if (anchorLen > 0) {
            const tail = allSeen.slice(allSeen.length - anchorLen)
            const expectedPrefix = scope.anchor.slice(0, anchorLen)
            if (tail.every((val, idx) => val === expectedPrefix[idx])) {
              hitAnchor = true
              break
            }
          }
        }

        if (!scope.baselineReady) {
          /** 首启建历史基线：不把历史已完成计新增；部分转存（move=2）继续跟踪 */
          const state: TaskRecord['state'] = item.category === 'completed'
            ? 'baseline'
            : (item.status === 2 && item.move === 2)
                ? 'partialSave'
                : item.category === 'failed'
                  ? 'failed'
                  : 'tracking'
          await tx.put('tasks', {
            scopeId,
            taskKey: item.taskKey,
            generation,
            evidence: 'initial',
            addedRaw: item.addedRaw,
            updatedRaw: item.updatedRaw,
            status: item.status,
            failed: item.category === 'failed',
            move: item.move,
            moveCount: item.moveCount,
            displayStatus: item.displayStatus,
            cid: item.cid,
            landingKind: item.cid ? 'shared' : 'unknown',
            state,
            completionSeq: null,
            observation: 1,
            baseline: null,
            expected: null,
            expectedCount: null,
            observed: [],
            confirmed: [],
            errorCode: null,
            readyAt: null,
          })
          continue
        }

        /** 正常运行：核对完成候选（仅 status=2 && move=1 && 无冲突） */
        const record: TaskRecord = latest
          ? {
              ...latest,
              updatedRaw: item.updatedRaw ?? latest.updatedRaw,
              status: item.status,
              failed: item.category === 'failed',
              move: item.move,
              moveCount: item.moveCount ?? latest.moveCount,
              displayStatus: item.displayStatus,
              cid: item.cid ?? latest.cid,
            }
          : {
              scopeId,
              taskKey: item.taskKey,
              generation,
              evidence: 'observed',
              addedRaw: item.addedRaw,
              updatedRaw: item.updatedRaw,
              status: item.status,
              failed: item.category === 'failed',
              move: item.move,
              moveCount: item.moveCount,
              displayStatus: item.displayStatus,
              cid: item.cid,
              landingKind: item.cid ? 'shared' : 'unknown',
              state: 'tracking',
              completionSeq: null,
              observation: 0,
              baseline: null,
              expected: null,
              expectedCount: null,
              observed: [],
              confirmed: [],
              errorCode: null,
              readyAt: null,
            }

        if (item.category === 'completed' && record.state !== 'baseline' && record.state !== 'settled' && record.completionSeq === null) {
          const completionEventId = `${scopeId}:offline:${item.taskKey}:${generation}:complete`
          const dup = (await tx.listByScope('inbox', scopeId)).find(i => i.input.eventId === completionEventId)
          if (!dup) {
            scope.inputSeq++
            const seq = scope.inputSeq
            const inboxItem: InboxRecord = {
              scopeId,
              seq,
              input: {
                eventId: completionEventId,
                origin: 'offline',
                intent: 'targeted',
                targetType: 'offlineTask',
                targetId: item.taskKey,
                parentId: record.cid,
                observedAt: now,
                requestId: null,
                source: 'offline',
                generation,
                obsSeq: scope.obsSeq,
                versionHint: null,
              },
              runId: currentRun.runId,
              state: 'accepted',
              readyAt: now,
              attempts: 0,
              errorCode: null,
              parentSeq: currentJob.owners[0] ?? null,
              successorSeq: null,
              automatic: true,
              requiredRefresh: 'reuse',
            }
            await tx.put('inbox', inboxItem)
            record.completionSeq = seq
            record.state = 'verifying'
            await enqueueJobIfAbsent(tx, {
              scopeId,
              jobKey: `${currentRun.runId}:landing:${item.taskKey}:${generation}`,
              runId: currentRun.runId,
              kind: 'landing',
              targetId: `${item.taskKey}:${generation}`,
              expectedKey: `landing:${item.taskKey}:${generation}:${record.cid ?? ''}`,
              provider: null,
              state: 'queued',
              priority: 2,
              attempts: 0,
              queuedAt: now,
              readyAt: now,
              fence: null,
              errorCode: null,
              updatedAt: now,
              lane: 'index',
              refreshRunId: null,
              dependsOn: [],
              claimSeq: 0,
              claim: null,
              owners: [seq],
              generation,
              deadline: now + currentRun.budget.retryMs,
              resultKey: null,
              scanPage: null,
              scanKeys: [],
            })
          }
        }
        else if (item.status === 2 && item.move === 2) {
          record.state = 'partialSave'
        }
        else if (item.category === 'failed') {
          record.state = 'failed'
        }
        await tx.put('tasks', record)
      }

      const combinedKeys = [...currentJob.scanKeys, ...newTuples]
      const hasMorePages = page.pageCount !== null
        ? page.page < page.pageCount
        : page.tasks.length > 0 && page.page < 10

      if (!hitAnchor && hasMorePages && page.page < currentRun.budget.maxPages) {
        currentJob.scanPage = page.page + 1
        currentJob.scanKeys = combinedKeys
        currentJob.state = 'queued'
        currentJob.claim = null
        await tx.put('jobs', currentJob)
      }
      else {
        /** 原子交接新锚点（断锚时保留旧锚点并记 gap） */
        const brokenAnchor = scope.baselineReady && scope.anchor.length > 0 && !hitAnchor
        if (brokenAnchor) {
          scope.offlineGap = 'gap'
          if (!currentRun.gaps.includes('gap'))
            currentRun.gaps.push('gap')
        }
        else {
          scope.baselineReady = true
          scope.anchor = combinedKeys.slice(0, 8)
          scope.offlineGap = null
        }
        currentJob.state = 'done'
        currentJob.claim = null
        await tx.put('scopes', scope)
        await tx.put('jobs', currentJob)
      }

      await refreshRunAggregates(tx, currentRun, now)
      finalizedEvent = await tryFinalizeRunInTx(tx, scope, currentRun, now)
    })

    if (finalizedEvent)
      await dispatchCycleEvents(finalizedEvent)
  }

  /** 离线任务落点核实（manifest / dedicated / shared / unknown，不早结、共享目录按差集发现）。 */
  async function runLandingJob(run: RunRecord, job: JobRecord, claim: Claim): Promise<void> {
    const [taskKey, genStr] = job.targetId.split(':')
    const generation = Number(genStr) || job.generation || 1
    const task = await store.transaction(['tasks'], 'readonly', tx => tx.get('tasks', [scopeId, taskKey!, generation]))
    if (!task || !task.cid) {
      await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
        const scope = await tx.get('scopes', [scopeId])
        const currentRun = await tx.get('runs', [scopeId, run.runId])
        const currentJob = await tx.get('jobs', [scopeId, job.jobKey])
        if (!scope || !currentRun || !currentJob || !isClaimValid(scope, currentRun, claim, currentJob.claimSeq))
          return
        if (task) {
          task.state = 'gap'
          task.errorCode = 'gap'
          await tx.put('tasks', task)
        }
        currentJob.state = 'failed'
        currentJob.claim = null
        currentJob.errorCode = 'gap'
        if (!currentRun.gaps.includes('gap'))
          currentRun.gaps.push('gap')
        await tx.put('jobs', currentJob)
        await refreshRunAggregates(tx, currentRun, clock.now())
      })
      return
    }

    const controller = new AbortController()
    let rawPage: unknown
    let fetchError: unknown
    try {
      rawPage = await drive.listFiles({
        cid: task.cid,
        offset: 0,
        limit: DIRECTORY_PAGE_LIMIT,
        cur: 1,
        show_dir: 1,
      }, controller.signal)
    }
    catch (cause) {
      fetchError = cause
    }

    const now = clock.now()
    if (fetchError !== undefined) {
      await handleJobError(run.runId, job.jobKey, claim, fetchError, now)
      return
    }

    const parsed = normalizeListPage(rawPage, 0)
    if (!parsed.ok) {
      await handleJobError(run.runId, job.jobKey, claim, { code: parsed.errorCode }, now)
      return
    }

    const changedFids: string[] = []
    let finalizedEvent: CycleEvent | null = null

    await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await tx.get('scopes', [scopeId])
      const currentRun = await tx.get('runs', [scopeId, run.runId])
      const currentJob = await tx.get('jobs', [scopeId, job.jobKey])
      const currentTask = await tx.get('tasks', [scopeId, taskKey!, generation])
      if (!scope || !currentRun || !currentJob || !currentTask || !isClaimValid(scope, currentRun, claim, currentJob.claimSeq))
        return

      currentTask.observation++
      const baselineKeys = new Set((currentTask.baseline ?? []).map(m => m.key))
      const confirmedByKey = new Map(currentTask.confirmed.map(m => [m.key, m]))
      const observedByKey = new Map(currentTask.observed.map(m => [m.key, m]))

      for (const row of parsed.page.rows) {
        if (row.fc !== 1 || !row.entry)
          continue
        if (row.pickCode)
          pickCodeCache.set(row.id, row.pickCode)
        const version = buildEntryVersionSignature(row.parentId, row.entry)
        const member: Member = { key: row.id, fid: row.id, version, parentId: row.parentId }
        observedByKey.set(member.key, member)

        const isNewSinceBaseline = currentTask.baseline !== null && !baselineKeys.has(row.id)
        const isExpected = currentTask.expected !== null && currentTask.expected.some(e => e.key === row.id || e.fid === row.id)

        if (isExpected || (currentTask.landingKind === 'dedicated' && currentTask.expected !== null) || isNewSinceBaseline) {
          confirmedByKey.set(member.key, member)
        }

        // 所有真实发现的视频立即做正向索引并去重（共享目录旧片仅普通索引，不计入任务归属）
        if (row.kind === 'video' || row.kind === 'nfo' || row.kind === 'image' || row.kind === 'uncertain') {
          const priorFile = await tx.get('files', [scopeId, row.id])
          const baselineSnapshot = { rev: priorFile?.fileRev ?? null, presence: priorFile?.presence ?? null }
          const upserted = await upsertFileRowInTx(tx, scope, currentRun.runId, row, 'directory', scope.obsSeq, now)
          if (upserted) {
            changedFids.push(upserted.fid)
            if (upserted.kind === 'video') {
              await registerVideoTargetAndScrape(
                tx,
                scope,
                currentRun,
                upserted,
                currentJob.owners,
                true,
                now,
                'reuse',
                baselineSnapshot,
              )
            }
          }
        }
      }

      currentTask.observed = [...observedByKey.values()]
      currentTask.confirmed = [...confirmedByKey.values()]

      // 落点结算严格判定：必须完整转存（status=2, move=1）且期望集合逐一核实才 settled；
      /** 共享目录无可靠期望清单绝不早结（非空、首个新增、连续不变均不能结算） */
      const completeSave = currentTask.status === 2 && currentTask.move === 1 && !currentTask.failed
      const hasVerifiableExpected = currentTask.expected !== null && currentTask.expected.length > 0
      const allExpectedConfirmed = hasVerifiableExpected
        && currentTask.expected!.every(exp => confirmedByKey.has(exp.key) || (exp.fid !== null && confirmedByKey.has(exp.fid)))

      if (completeSave && allExpectedConfirmed) {
        currentTask.state = 'settled'
        currentTask.errorCode = null
        currentJob.state = 'done'
        currentJob.claim = null
      }
      else if (currentJob.attempts + 1 < currentRun.budget.maxFailures && now + DEFAULT_RETRY_BASE_MS <= currentJob.deadline) {
        currentJob.attempts++
        currentJob.state = 'retry'
        currentJob.claim = null
        currentJob.readyAt = now + DEFAULT_RETRY_BASE_MS * currentJob.attempts
        currentTask.readyAt = currentJob.readyAt
      }
      else {
        // 预算耗尽保留缺口并停止空转
        currentTask.state = 'gap'
        currentTask.errorCode = 'gap'
        currentJob.state = 'failed'
        currentJob.claim = null
        currentJob.errorCode = 'gap'
        if (!currentRun.gaps.includes('gap'))
          currentRun.gaps.push('gap')
      }

      await tx.put('tasks', currentTask)
      await tx.put('jobs', currentJob)
      await refreshRunAggregates(tx, currentRun, now)
      finalizedEvent = await tryFinalizeRunInTx(tx, scope, currentRun, now)
    })

    if (changedFids.length > 0)
      await deliverForegroundFids(changedFids)
    if (finalizedEvent)
      await dispatchCycleEvents(finalizedEvent)
  }

  /** 文件定位/缺失复核：getFileInfo + 按父目录拉真实行独立确认；不凭缺省或错误文案判删除。 */
  async function runVerifyFileJob(run: RunRecord, job: JobRecord, claim: Claim): Promise<void> {
    const fid = job.targetId
    const controller = new AbortController()
    let rawInfo: unknown
    let err: unknown
    try {
      rawInfo = await drive.getFileInfo(fid, controller.signal)
    }
    catch (cause) {
      err = cause
    }

    const now = clock.now()
    if (err !== undefined) {
      await handleJobError(run.runId, job.jobKey, claim, err, now)
      return
    }

    const parsed = normalizeFileInfo(rawInfo, fid, 1)
    if (!parsed.ok) {
      await handleJobError(run.runId, job.jobKey, claim, { code: parsed.errorCode }, now)
      return
    }

    const info = parsed.info
    const candidateParent = info.parentId ?? info.pathParentId

    /** 若候选父目录存在且非越界/非显式移出，进一步核对父目录真实行 */
    let matchedRow: ReturnType<typeof normalizeListPage> | null = null
    if (!info.privateOrShared && !info.conflict && info.availabilityState !== 1 && info.availabilityState !== 2 && candidateParent !== null) {
      try {
        const rawDir = await drive.listFiles({
          cid: candidateParent,
          offset: 0,
          limit: DIRECTORY_PAGE_LIMIT,
          cur: 1,
          show_dir: 1,
        }, controller.signal)
        matchedRow = normalizeListPage(rawDir, 0)
      }
      catch {}
    }

    const changedFids: string[] = []
    let finalizedEvent: CycleEvent | null = null

    await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await tx.get('scopes', [scopeId])
      const currentRun = await tx.get('runs', [scopeId, run.runId])
      const currentJob = await tx.get('jobs', [scopeId, job.jobKey])
      if (!scope || !currentRun || !currentJob || !isClaimValid(scope, currentRun, claim, currentJob.claimSeq))
        return

      const existing = await tx.get('files', [scopeId, fid])
      if (info.privateOrShared) {
        if (existing) {
          existing.presence = 'hidden'
          await tx.put('files', existing)
          changedFids.push(fid)
        }
        const target = await tx.get('targets', [scopeId, run.runId, fid])
        if (target) {
          target.delta = 'hidden'
          if (target.accepted)
            target.state = 'skipped'
          target.reason = 'permission'
          await tx.put('targets', target)
        }
        currentJob.state = 'done'
        currentJob.claim = null
        await tx.put('jobs', currentJob)
      }
      else if (
        info.explicitAvailability
        && (info.availabilityState === 1 || info.availabilityState === 2)
        && info.fileId === fid
        && info.fileCategory === 1
        && !info.conflict
      ) {
        // 明确移出条件全部满足（显式相同 ID + 类别 + 显式移出状态 + 无冲突）才标 removed
        if (existing) {
          existing.presence = 'removed'
          existing.removedAt = now
          await tx.put('files', existing)
          changedFids.push(fid)
        }
        const target = await tx.get('targets', [scopeId, run.runId, fid])
        if (target) {
          target.delta = 'removed'
          if (target.accepted)
            target.state = 'skipped'
          await tx.put('targets', target)
        }
        currentJob.state = 'done'
        currentJob.claim = null
        await tx.put('jobs', currentJob)
      }
      else if (matchedRow?.ok) {
        const real = matchedRow.page.rows.find(r => r.fc === 1 && r.id === fid)
        if (real && real.entry) {
          if (real.pickCode)
            pickCodeCache.set(real.id, real.pickCode)
          const baselineSnap = { rev: existing?.fileRev ?? null, presence: existing?.presence ?? null }
          const upserted = await upsertFileRowInTx(tx, scope, currentRun.runId, real, 'directory', scope.obsSeq, now)
          if (upserted) {
            changedFids.push(upserted.fid)
            if (upserted.kind === 'video') {
              await registerVideoTargetAndScrape(
                tx,
                scope,
                currentRun,
                upserted,
                currentJob.owners,
                true,
                now,
                currentJob.refreshRunId ? 'force' : 'reuse',
                baselineSnap,
              )
            }
          }
          currentJob.state = 'done'
          currentJob.claim = null
          await tx.put('jobs', currentJob)
        }
        else {
          // 信息不完整/未独立确认移出 -> 保持 suspect，不误删
          if (existing) {
            existing.presence = 'suspect'
            await tx.put('files', existing)
            changedFids.push(fid)
          }
          currentJob.state = 'done'
          currentJob.claim = null
          await tx.put('jobs', currentJob)
        }
      }
      else {
        // 缺 file_id / 缺显式 availability_state / 冲突 -> 保持 suspect，绝不误删
        if (existing) {
          existing.presence = 'suspect'
          await tx.put('files', existing)
          changedFids.push(fid)
        }
        currentJob.state = 'done'
        currentJob.claim = null
        await tx.put('jobs', currentJob)
      }

      scope.changeSeq++
      await tx.put('scopes', scope)
      await refreshRunAggregates(tx, currentRun, now)
      finalizedEvent = await tryFinalizeRunInTx(tx, scope, currentRun, now)
    })

    if (changedFids.length > 0)
      await deliverForegroundFids(changedFids)
    if (finalizedEvent)
      await dispatchCycleEvents(finalizedEvent)
  }

  /** 识别阶段：调用共享 @115master/movie-code 识别编号 / TMDB，并推进至 matchDir。 */
  async function runIdentifyJob(run: RunRecord, job: JobRecord, claim: Claim): Promise<void> {
    const fid = job.targetId
    const now = clock.now()
    const file = await store.transaction(['files'], 'readonly', tx => tx.get('files', [scopeId, fid]))
    if (!file || file.presence !== 'active' || file.kind !== 'video') {
      await markJobTerminal(run.runId, job.jobKey, claim, 'done', null)
      return
    }

    /** 事务外执行识别 */
    let identityResult: Identity | null = null
    let strictConflict = false
    let strictCode: string | undefined
    try {
      strictCode = identifyStrictMovieCode(file.entry.name)
    }
    catch {
      strictConflict = true
    }

    const mediaId = identifyMedia({ filename: file.entry.name })
    const tmdb = tmdbQuery(file.entry.name)

    if (strictConflict) {
      identityResult = {
        kind: 'code',
        value: mediaId.code ?? file.entry.name,
        strength: 'conflict',
        ruleRev: run.rulesRev,
      }
    }
    else if (strictCode) {
      identityResult = {
        kind: 'code',
        value: strictCode,
        strength: 'strong',
        ruleRev: run.rulesRev,
        ...(tmdb ? { tmdbQuery: tmdb } : {}),
      }
    }
    else if (tmdb) {
      const val = 'id' in tmdb ? `tmdb:id:${tmdb.id}` : `tmdb:title:${tmdb.title}:${tmdb.year ?? ''}`
      identityResult = {
        kind: 'tmdb',
        value: val,
        strength: 'id' in tmdb ? 'strong' : 'candidate',
        ruleRev: run.rulesRev,
        tmdbQuery: tmdb,
      }
    }

    let finalizedEvent: CycleEvent | null = null
    await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await tx.get('scopes', [scopeId])
      const currentRun = await tx.get('runs', [scopeId, run.runId])
      const currentJob = await tx.get('jobs', [scopeId, job.jobKey])
      const currentFile = await tx.get('files', [scopeId, fid])
      const target = await tx.get('targets', [scopeId, run.runId, fid])
      if (!scope || !currentRun || !currentJob || !currentFile || !target || !isClaimValid(scope, currentRun, claim, currentJob.claimSeq))
        return

      /** 将识别结果暂存到 binding（不覆盖已有合法展示资料，仅更新 pending 或新建） */
      const existingBinding = await tx.get('bindings', [scopeId, fid])
      if (!existingBinding) {
        await tx.put('bindings', {
          scopeId,
          fid,
          parentId: currentFile.parentId,
          fileRev: currentFile.fileRev,
          membersRev: null,
          identity: identityResult,
          nfoId: null,
          nfoRev: null,
          artIds: [],
          artRevs: [],
          inputKey: '',
          sourceKeys: [],
          status: 'pending',
          reason: null,
          checkedAt: null,
          retryAt: null,
          planRev: target.planRev,
          provenance: [],
          stale: false,
        })
      }
      else {
        existingBinding.identity = identityResult
        await tx.put('bindings', existingBinding)
      }

      currentJob.state = 'done'
      currentJob.claim = null
      await tx.put('jobs', currentJob)

      /** 检查是否需要等待父目录读取完成（仅本地配套授权时） */
      const dependsOn: string[] = []
      if (isLocalSidecarPermitted(scope.grants)) {
        const folder = await tx.get('folders', [scopeId, currentFile.parentId])
        if (!folder || folder.status !== 'complete' || currentRun.refresh === 'force') {
          const dirUnit = await ensureDirectoryUnit(
            tx,
            currentRun,
            currentFile.parentId,
            'siblings',
            target.owners,
            currentJob.priority as 2 | 3,
            now,
            currentRun.refresh === 'force',
          )
          if (!isTerminalUnitState(dirUnit.state))
            dependsOn.push(`unit:${currentRun.runId}:${dirUnit.unitId}`)
        }
      }

      await enqueueJobIfAbsent(tx, {
        scopeId,
        jobKey: `${currentRun.runId}:matchDir:${fid}:p${target.planRev}`,
        runId: currentRun.runId,
        kind: 'matchDir',
        targetId: fid,
        expectedKey: `matchDir:${fid}:${currentFile.fileRev}:${target.planRev}`,
        provider: null,
        state: dependsOn.length > 0 ? 'blocked' : 'queued',
        priority: currentJob.priority,
        attempts: 0,
        queuedAt: now,
        readyAt: now,
        fence: null,
        errorCode: null,
        updatedAt: now,
        lane: 'scrape',
        refreshRunId: currentJob.refreshRunId,
        dependsOn,
        claimSeq: 0,
        claim: null,
        owners: [...target.owners],
        generation: 0,
        deadline: now + currentRun.budget.retryMs,
        resultKey: null,
        scanPage: null,
        scanKeys: [],
      })

      if (dependsOn.length > 0) {
        target.state = 'waiting'
        await tx.put('targets', target)
      }

      await refreshRunAggregates(tx, currentRun, now)
      finalizedEvent = await tryFinalizeRunInTx(tx, scope, currentRun, now)
    })

    if (finalizedEvent)
      await dispatchCycleEvents(finalizedEvent)
  }

  /** 目录严格配对与来源规划：先查本地严格 NFO/配图，再规划有序授权外部源，绝不盲写覆盖。 */
  async function runMatchDirJob(run: RunRecord, job: JobRecord, claim: Claim): Promise<void> {
    const fid = job.targetId
    const now = clock.now()

    const prep = await store.transaction(
      ['scopes', 'files', 'folders', 'bindings', 'targets', 'sources'],
      'readonly',
      async (tx) => {
        const scope = await tx.get('scopes', [scopeId])
        const file = await tx.get('files', [scopeId, fid])
        const target = await tx.get('targets', [scopeId, run.runId, fid])
        if (!scope || !file || !target)
          return null
        const folder = await tx.get('folders', [scopeId, file.parentId])
        const binding = await tx.get('bindings', [scopeId, fid])
        const siblings = (await tx.listByScope('files', scopeId))
          .filter(f => f.parentId === file.parentId && f.presence === 'active')
        const allSources = await tx.listByScope('sources', scopeId)
        return { scope, file, target, folder, binding, siblings, allSources }
      },
    )

    if (!prep || prep.file.presence !== 'active') {
      await markJobTerminal(run.runId, job.jobKey, claim, 'done', null)
      return
    }

    const { scope, file, target, folder, binding, siblings, allSources } = prep
    const localPermitted = isLocalSidecarPermitted(scope.grants)
    const onlineGrants = getPersistableOnlineGrants(scope.grants)
    const providerOrder = [
      ...(localPermitted ? ['nfo'] : []),
      ...onlineGrants.map(g => g.provider),
    ]

    let matchedNfo: FileRecord | null = null
    let matchedArtFiles: FileRecord[] = []
    let localAmbiguous = false
    let localIncomplete = false

    if (localPermitted) {
      if (!folder || folder.status !== 'complete') {
        localIncomplete = true
      }
      else {
        const dirFiles = siblings.map(toNfoDirFile)
        const currentDirFile = dirFiles.find(d => d.id === file.fid)
        if (!currentDirFile) {
          localIncomplete = true
        }
        else {
          try {
            const strict = findStrictVideoNfo(currentDirFile, dirFiles)
            const nfoFile = strict.nfo?.fileRecord ?? null
            // 若命中通用 movie.nfo，还须满足目录已稳定（stable === true）
            if (nfoFile && nfoFile.entry.name.toLowerCase() === 'movie.nfo' && !folder.stable) {
              localIncomplete = true
            }
            else {
              matchedNfo = nfoFile
            }
            const artMatch = matchStrictNfoArtwork(currentDirFile, undefined, dirFiles, strict.videos, strict.byName)
            const artSet = new Map<string, FileRecord>()
            if (artMatch.poster)
              artSet.set(artMatch.poster.id, artMatch.poster.fileRecord)
            for (const s of artMatch.stills)
              artSet.set(s.id, s.fileRecord)
            matchedArtFiles = [...artSet.values()]
          }
          catch {
            localAmbiguous = true
          }
        }
      }
    }

    /** 尝试查找可复用的不可变 NFO 事实快照（非强刷且内容版本/解析规则吻合且 facts.complete） */
    let reusableNfoSource: SourceRecord | null = null
    let nfoPerVideoAmbiguous = false
    if (matchedNfo && target.refresh !== 'force') {
      const contentKey = `nfo:${matchedNfo.fid}:${matchedNfo.fileRev}:${matchedNfo.entry.sha1 ?? 'nosha'}:${STRICT_NFO_PARSER_REV}`
      const candidate = allSources
        .filter(s => s.provider === 'nfo' && s.lookupKey === contentKey && s.facts?.complete)
        .sort((a, b) => b.generation - a.generation)[0]
      if (candidate && candidate.facts) {
        try {
          verifyStrictNfoFactsForVideo({ ...candidate.facts, javId: candidate.facts.javId ?? undefined }, file.entry.name)
          reusableNfoSource = candidate
        }
        catch {
          nfoPerVideoAmbiguous = true
        }
      }
    }

    /** 若复用已有 NFO 事实，则按其 declarations 重跑严格配图（支持仅新增声明海报时更新配图与 changeSeq） */
    if (localPermitted && folder?.status === 'complete' && reusableNfoSource?.facts && !localAmbiguous && !localIncomplete) {
      const dirFiles = siblings.map(toNfoDirFile)
      const currentDirFile = dirFiles.find(d => d.id === file.fid)
      if (currentDirFile) {
        try {
          const strict = findStrictVideoNfo(currentDirFile, dirFiles)
          const declaredMovie = {
            kind: reusableNfoSource.facts.rootKind,
            artwork: reusableNfoSource.facts.declarations.map(name => ({
              role: (name.toLowerCase().includes('fanart') ? 'fanart' : 'poster') as 'poster' | 'fanart',
              name,
            })),
          }
          const artMatch = matchStrictNfoArtwork(currentDirFile, declaredMovie, dirFiles, strict.videos, strict.byName)
          const artSet = new Map<string, FileRecord>()
          if (artMatch.poster)
            artSet.set(artMatch.poster.id, artMatch.poster.fileRecord)
          for (const s of artMatch.stills)
            artSet.set(s.id, s.fileRecord)
          matchedArtFiles = [...artSet.values()]
        }
        catch {}
      }
    }

    const inputKey = buildInputKey({
      fid: file.fid,
      parentId: file.parentId,
      fileRev: file.fileRev,
      rulesRev: scope.rulesRev,
      identity: binding?.identity ?? null,
      localMode: localPermitted ? 'required' : 'skipped',
      membersRev: localPermitted ? (folder?.membersRev ?? null) : null,
      nfoId: matchedNfo?.fid ?? null,
      nfoRev: matchedNfo?.fileRev ?? null,
      artIds: matchedArtFiles.map(a => a.fid),
      artRevs: matchedArtFiles.map(a => a.fileRev),
      policyRev: scope.policyRev,
      providers: providerOrder,
    })

    let finalizedEvent: CycleEvent | null = null
    await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const curScope = await tx.get('scopes', [scopeId])
      const curRun = await tx.get('runs', [scopeId, run.runId])
      const curJob = await tx.get('jobs', [scopeId, job.jobKey])
      const curTarget = await tx.get('targets', [scopeId, run.runId, fid])
      const curFile = await tx.get('files', [scopeId, fid])
      if (!curScope || !curRun || !curJob || !curTarget || !curFile || !isClaimValid(curScope, curRun, claim, curJob.claimSeq))
        return

      curTarget.inputKey = inputKey
      curTarget.providers = providerOrder

      /** 登记本地 NFO 边 */
      let needReadNfo = false
      let nfoEdgeState: EdgeRecord['state'] = 'skipped'
      let nfoSourceKey: string | null = null
      let nfoReason: ErrorCode | null = null
      let nfoJobKey: string | null = null

      if (!localPermitted) {
        nfoEdgeState = 'skipped'
        nfoReason = 'permission'
      }
      else if (localAmbiguous || nfoPerVideoAmbiguous) {
        nfoEdgeState = 'failed'
        nfoReason = 'ambiguous'
      }
      else if (localIncomplete) {
        nfoEdgeState = 'failed'
        nfoReason = 'incompleteDir'
      }
      else if (matchedNfo) {
        if (reusableNfoSource) {
          nfoEdgeState = 'hit'
          nfoSourceKey = reusableNfoSource.sourceKey
        }
        else {
          needReadNfo = true
          nfoEdgeState = 'waiting'
          const genTag = curTarget.refresh === 'force' ? `f-${curRun.runId}` : `r-${matchedNfo.fileRev}`
          nfoJobKey = `${curRun.runId}:readNfo:${matchedNfo.fid}:${genTag}`
        }
      }
      else {
        nfoEdgeState = 'notFound'
      }

      if (localPermitted) {
        await tx.put('edges', {
          scopeId,
          runId: curRun.runId,
          fid,
          planRev: curTarget.planRev,
          provider: 'nfo',
          required: needReadNfo || nfoEdgeState === 'hit' || nfoEdgeState === 'failed',
          jobKey: nfoJobKey,
          generation: reusableNfoSource?.generation ?? 0,
          state: nfoEdgeState,
          sourceKey: nfoSourceKey,
          reason: nfoReason,
        })
      }

      if (needReadNfo && matchedNfo && nfoJobKey) {
        await enqueueJobIfAbsent(tx, {
          scopeId,
          jobKey: nfoJobKey,
          runId: curRun.runId,
          kind: 'readNfo',
          targetId: matchedNfo.fid,
          expectedKey: `readNfo:${matchedNfo.fid}:${matchedNfo.fileRev}:${STRICT_NFO_PARSER_REV}`,
          provider: 'nfo',
          state: 'queued',
          priority: curJob.priority,
          attempts: 0,
          queuedAt: now,
          readyAt: now,
          fence: null,
          errorCode: null,
          updatedAt: now,
          lane: 'scrape',
          refreshRunId: curTarget.refresh === 'force' ? curRun.runId : null,
          dependsOn: [],
          claimSeq: 0,
          claim: null,
          owners: [...curTarget.owners],
          generation: 0,
          deadline: now + curRun.budget.retryMs,
          resultKey: null,
          scanPage: null,
          scanKeys: [],
        })
      }

      // 若本地 NFO 失败（needsBody/ambiguous/incompleteDir），严禁因此扩大外发；
      // 若正在等 readNfo，等 readNfo 完成后再由 planOnlineEdges 决定是否需外发；
      /** 否则立即规划在线边并关闭计划！ */
      const curBinding = await tx.get('bindings', [scopeId, fid])
      if (curBinding) {
        curBinding.nfoId = matchedNfo?.fid ?? null
        curBinding.nfoRev = matchedNfo?.fileRev ?? null
        curBinding.artIds = matchedArtFiles.map(a => a.fid)
        curBinding.artRevs = matchedArtFiles.map(a => a.fileRev)
        curBinding.membersRev = localPermitted ? (folder?.membersRev ?? null) : null
        await tx.put('bindings', curBinding)
      }

      if (!needReadNfo) {
        await planOnlineEdgesInTx(tx, curScope, curRun, curFile, curTarget, curBinding?.identity ?? null, nfoEdgeState, matchedArtFiles.length > 0, curJob.priority as 2 | 3, now)
      }
      else {
        curTarget.state = 'waiting'
        await tx.put('targets', curTarget)
      }

      curJob.state = 'done'
      curJob.claim = null
      await tx.put('jobs', curJob)
      await refreshRunAggregates(tx, curRun, now)
      finalizedEvent = await tryFinalizeRunInTx(tx, curScope, curRun, now)
    })

    if (finalizedEvent)
      await dispatchCycleEvents(finalizedEvent)
  }

  /** 为目标规划授权外部源边并关闭计划（强刷全验所有适用源，普通按需有序补齐）。 */
  async function planOnlineEdgesInTx(
    tx: MediaIndexTx,
    scope: ScopeRecord,
    run: RunRecord,
    file: FileRecord,
    target: TargetRecord,
    identityObj: Identity | null,
    localNfoState: EdgeRecord['state'],
    hasLocalArt: boolean,
    priority: 2 | 3,
    now: number,
  ): Promise<void> {
    const onlineGrants = getPersistableOnlineGrants(scope.grants)
    const isForce = target.refresh === 'force'

    /** 严格遵守：冲突身份、本地歧义/不完整、或非强刷且本地已有完整资料与配图时不外发 */
    const blockOutbound = identityObj?.strength === 'conflict'
      || localNfoState === 'failed'
      || (!isForce && localNfoState === 'hit' && hasLocalArt)

    const allSources = await tx.listByScope('sources', scopeId)
    let waitingCount = 0

    for (const grant of onlineGrants) {
      const providerId = grant.provider as MovieSourceId
      const query = buildAuthorizedProviderQuery(providerId, identityObj, file, grant)

      if (blockOutbound || !query) {
        await tx.put('edges', {
          scopeId,
          runId: run.runId,
          fid: file.fid,
          planRev: target.planRev,
          provider: grant.provider,
          required: false,
          jobKey: null,
          generation: 0,
          state: 'skipped',
          sourceKey: null,
          reason: !query ? 'noIdentity' : (localNfoState === 'failed' ? 'needsBody' : null),
        })
        continue
      }

      const configRev = sources.getConfigRev?.(grant.provider) ?? 'cfg-1'
      const weakFid = identityObj?.strength === 'strong' ? null : file.fid
      const refreshRunId = isForce ? run.runId : null

      /** 检查是否已有未过期且合规的不可变快照（非强刷） */
      const baseLookupKey = buildSharedLookupKey({
        scopeId,
        provider: providerId,
        configRev,
        rulesRev: scope.rulesRev,
        strict: true,
        code: query.code,
        tmdb: query.tmdb,
        durationSec: query.durationSec,
        allowedFields: grant.allowedFields,
        refreshRunId: null,
        generation: 0,
        weakFid,
      })

      let reusableSource: SourceRecord | null = null
      if (isForce) {
        const forceTag = `:f:${run.runId}`
        const sameRunHit = allSources
          .filter(s => s.provider === grant.provider
            && s.lookupKey === baseLookupKey
            && s.sourceKey.endsWith(forceTag))
          .sort((a, b) => b.generation - a.generation)[0]
        if (sameRunHit)
          reusableSource = sameRunHit
      }
      else {
        const hit = allSources
          .filter(s => s.provider === grant.provider
            && s.lookupKey === baseLookupKey
            && (s.expiresAt === null || s.expiresAt > now))
          .sort((a, b) => b.generation - a.generation)[0]
        if (hit)
          reusableSource = hit
      }

      if (reusableSource) {
        await tx.put('edges', {
          scopeId,
          runId: run.runId,
          fid: file.fid,
          planRev: target.planRev,
          provider: grant.provider,
          required: true,
          jobKey: null,
          generation: reusableSource.generation,
          state: reusableSource.result === 'hit' ? 'hit' : 'notFound',
          sourceKey: reusableSource.sourceKey,
          reason: reusableSource.result === 'notFound' ? 'notFound' : null,
        })
        // 普通模式首站命中后跳过后续非必需源
        if (!isForce && reusableSource.result === 'hit') {
          const remainingIndex = onlineGrants.indexOf(grant) + 1
          for (let j = remainingIndex; j < onlineGrants.length; j++) {
            await tx.put('edges', {
              scopeId,
              runId: run.runId,
              fid: file.fid,
              planRev: target.planRev,
              provider: onlineGrants[j]!.provider,
              required: false,
              jobKey: null,
              generation: 0,
              state: 'skipped',
              sourceKey: null,
              reason: null,
            })
          }
          break
        }
        continue
      }

      // 分配共享查询 job（同轮同强键去重，普通 TTL 过期递增 lookupSeq 新代次）
      scope.lookupSeq++
      const generation = scope.lookupSeq
      const effectiveLookupKey = buildSharedLookupKey({
        scopeId,
        provider: providerId,
        configRev,
        rulesRev: scope.rulesRev,
        strict: true,
        code: query.code,
        tmdb: query.tmdb,
        durationSec: query.durationSec,
        allowedFields: grant.allowedFields,
        refreshRunId,
        generation: isForce ? 0 : generation,
        weakFid,
      })

      /** 查找同范围内是否已有进行中的相容共享 lookup job（跨视频/跨轮复用同一查询！） */
      const allJobs = await tx.listByScope('jobs', scopeId)
      const sharedJob = allJobs.find(j =>
        j.kind === 'lookup'
        && j.provider === grant.provider
        && !isTerminalJobState(j.state)
        && j.expectedKey === (isForce ? `force:${run.runId}:${baseLookupKey}` : `reuse:${baseLookupKey}`),
      )

      let jobKey: string
      let edgeGen: number
      if (sharedJob) {
        jobKey = sharedJob.jobKey
        edgeGen = sharedJob.generation
        sharedJob.owners = [...new Set([...sharedJob.owners, ...target.owners])]
        sharedJob.priority = Math.min(sharedJob.priority, priority)
        await tx.put('jobs', sharedJob)
      }
      else {
        jobKey = isForce
          ? `${run.runId}:lookup:${grant.provider}:${effectiveLookupKey}`
          : `${run.runId}:lookup:${grant.provider}:g${generation}:${baseLookupKey}`
        edgeGen = generation
        await enqueueJobIfAbsent(tx, {
          scopeId,
          jobKey,
          runId: run.runId,
          kind: 'lookup',
          targetId: baseLookupKey,
          expectedKey: isForce ? `force:${run.runId}:${baseLookupKey}` : `reuse:${baseLookupKey}`,
          provider: grant.provider,
          state: 'queued',
          priority,
          attempts: 0,
          queuedAt: now,
          readyAt: now,
          fence: null,
          errorCode: null,
          updatedAt: now,
          lane: 'scrape',
          refreshRunId,
          dependsOn: [],
          claimSeq: 0,
          claim: null,
          owners: [...target.owners],
          generation,
          deadline: now + run.budget.retryMs,
          resultKey: null,
          scanPage: null,
          scanKeys: [],
        })
      }

      await tx.put('edges', {
        scopeId,
        runId: run.runId,
        fid: file.fid,
        planRev: target.planRev,
        provider: grant.provider,
        required: true,
        jobKey,
        generation: edgeGen,
        state: 'waiting',
        sourceKey: null,
        reason: null,
      })
      waitingCount++
    }

    target.planClosed = true
    if (waitingCount === 0) {
      await enqueueComposeJobInTx(tx, run, target, file, priority, now)
    }
    else {
      target.state = 'waiting'
      await tx.put('targets', target)
    }
    await tx.put('scopes', scope)
  }

  function buildAuthorizedProviderQuery(
    provider: MovieSourceId,
    identityObj: Identity | null,
    file: FileRecord,
    grant: Grant,
  ): { code?: string, tmdb?: TmdbQuery, durationSec: number | null } | null {
    if (!identityObj || identityObj.strength === 'conflict')
      return null
    const allowed = new Set(grant.allowedFields)

    if (provider === 'TMDB') {
      const q = identityObj.tmdbQuery
      if (!q)
        return null
      if ('id' in q)
        return allowed.has('tmdbId') || allowed.has('id') ? { tmdb: q, durationSec: null } : null
      if (!allowed.has('title'))
        return null
      return {
        tmdb: {
          title: q.title,
          ...(allowed.has('englishTitle') && q.englishTitle ? { englishTitle: q.englishTitle } : {}),
          ...(allowed.has('year') && q.year ? { year: q.year } : {}),
        },
        durationSec: null,
      }
    }

    if (identityObj.kind !== 'code' || !allowed.has('code'))
      return null

    const durationSec = (provider === 'StashDB' || provider === 'ThePornDB') && allowed.has('duration')
      ? file.entry.durationSec
      : null
    return { code: identityObj.value, durationSec }
  }

  async function enqueueComposeJobInTx(
    tx: MediaIndexTx,
    run: RunRecord,
    target: TargetRecord,
    file: FileRecord,
    priority: 2 | 3,
    now: number,
  ): Promise<void> {
    target.state = 'queued'
    await tx.put('targets', target)
    await enqueueJobIfAbsent(tx, {
      scopeId,
      jobKey: `${run.runId}:compose:${target.fid}:p${target.planRev}`,
      runId: run.runId,
      kind: 'compose',
      targetId: target.fid,
      expectedKey: `compose:${target.fid}:${file.fileRev}:${target.planRev}:${target.inputKey ?? ''}`,
      provider: null,
      state: 'queued',
      priority,
      attempts: 0,
      queuedAt: now,
      readyAt: now,
      fence: null,
      errorCode: null,
      updatedAt: now,
      lane: 'scrape',
      refreshRunId: target.refresh === 'force' ? run.runId : null,
      dependsOn: [],
      claimSeq: 0,
      claim: null,
      owners: [...target.owners],
      generation: 0,
      deadline: now + run.budget.retryMs,
      resultKey: null,
      scanPage: null,
      scanKeys: [],
    })
  }

  /** 读取并严格解析本地 NFO 正文（强制 2 MiB 上限与 pickCode 检查，事实与逐视频验证分离）。 */
  async function runReadNfoJob(run: RunRecord, job: JobRecord, claim: Claim): Promise<void> {
    const nfoFid = job.targetId
    const now = clock.now()
    const nfoFile = await store.transaction(['files'], 'readonly', tx => tx.get('files', [scopeId, nfoFid]))
    if (!nfoFile || nfoFile.presence !== 'active') {
      await settleNfoEdges(run.runId, job, claim, 'failed', null, 'needsBody', now)
      return
    }

    if (nfoFile.entry.sizeBytes !== null && Number(nfoFile.entry.sizeBytes) > MAX_NFO_BYTES) {
      await settleNfoEdges(run.runId, job, claim, 'failed', null, 'needsBody', now)
      return
    }

    const pickCode = pickCodeCache.get(nfoFile.fid)
    const controller = new AbortController()
    let bytes: Uint8Array
    try {
      const res = await drive.readNfoBytes({
        fid: nfoFile.fid,
        parentId: nfoFile.parentId,
        name: nfoFile.entry.name,
        sizeBytes: nfoFile.entry.sizeBytes,
        pickCode,
      }, controller.signal)
      if (res.bytes.byteLength > MAX_NFO_BYTES) {
        await settleNfoEdges(run.runId, job, claim, 'failed', null, 'needsBody', clock.now())
        return
      }
      bytes = res.bytes
    }
    catch (err) {
      const mapped = mapErrorToCode(err)
      if (mapped.code === 'rateLimit' || mapped.code === 'challenge' || mapped.code === 'offline' || mapped.code === 'timeout') {
        await handleJobError(run.runId, job.jobKey, claim, err, clock.now())
      }
      else {
        await settleNfoEdges(run.runId, job, claim, 'failed', null, 'needsBody', clock.now())
      }
      return
    }

    let facts: ReturnType<typeof parseStrictNfoFacts>
    try {
      facts = parseStrictNfoFacts(bytes, parseXml)
    }
    catch {
      await settleNfoEdges(run.runId, job, claim, 'failed', null, 'ambiguous', clock.now())
      return
    }

    const commitNow = clock.now()
    const nfoFacts: NfoFacts = {
      parserRev: facts.parserRev,
      rootKind: facts.rootKind,
      javId: facts.javId ?? null,
      codes: facts.codes,
      season: facts.season,
      episode: facts.episode,
      declarations: facts.declarations,
      complete: facts.complete,
    }
    const projectedMovie = projectNfoMovie(facts.movie)

    await settleNfoEdges(run.runId, job, claim, 'hit', {
      nfoFile,
      facts: nfoFacts,
      movie: projectedMovie,
    }, null, commitNow)
  }

  async function settleNfoEdges(
    runId: string,
    job: JobRecord,
    claim: Claim,
    outcome: 'hit' | 'failed',
    payload: { nfoFile: FileRecord, facts: NfoFacts, movie: ReturnType<typeof projectNfoMovie> } | null,
    errorCode: ErrorCode | null,
    now: number,
  ): Promise<void> {
    let finalizedEvent: CycleEvent | null = null
    await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await tx.get('scopes', [scopeId])
      const currentRun = await tx.get('runs', [scopeId, runId])
      const currentJob = await tx.get('jobs', [scopeId, job.jobKey])
      if (!scope || !currentRun || !currentJob || !isClaimValid(scope, currentRun, claim, currentJob.claimSeq))
        return

      let sourceRecord: SourceRecord | null = null
      if (outcome === 'hit' && payload) {
        scope.lookupSeq++
        const gen = scope.lookupSeq
        const contentKey = `nfo:${payload.nfoFile.fid}:${payload.nfoFile.fileRev}:${payload.nfoFile.entry.sha1 ?? 'nosha'}:${STRICT_NFO_PARSER_REV}`
        const sourceKey = `nfo:${payload.nfoFile.fid}:g${gen}${currentJob.refreshRunId ? `:f:${currentJob.refreshRunId}` : ''}`
        sourceRecord = {
          scopeId,
          sourceKey,
          provider: 'nfo',
          externalId: payload.nfoFile.fid,
          lookupKey: contentKey,
          policyRev: scope.policyRev,
          result: 'hit',
          movie: payload.movie,
          art: [],
          fetchedAt: now,
          expiresAt: nfoTtlMs ? now + nfoTtlMs : null,
          generation: gen,
          facts: payload.facts,
          displayUntil: null,
        }
        await tx.put('sources', sourceRecord)
      }

      const allEdges = (await tx.listByScope('edges', scopeId)).filter(e => e.jobKey === job.jobKey && e.state === 'waiting')
      for (const edge of allEdges) {
        const videoFile = await tx.get('files', [scopeId, edge.fid])
        const target = await tx.get('targets', [scopeId, edge.runId, edge.fid])
        const binding = await tx.get('bindings', [scopeId, edge.fid])
        if (!videoFile || !target || target.planRev !== edge.planRev) {
          edge.state = 'obsolete'
          await tx.put('edges', edge)
          continue
        }

        if (sourceRecord && sourceRecord.facts) {
          /** 逐视频独立重放严格校验（绝不跨视频复用通过结论！） */
          let videoPassed = true
          try {
            verifyStrictNfoFactsForVideo({ ...sourceRecord.facts, javId: sourceRecord.facts.javId ?? undefined }, videoFile.entry.name)
          }
          catch {
            videoPassed = false
          }

          if (videoPassed) {
            edge.state = 'hit'
            edge.sourceKey = sourceRecord.sourceKey
            edge.generation = sourceRecord.generation
            edge.reason = null
            /** 结合 NFO 声明重新匹配同目录海报/剧照（支持新增声明海报可见） */
            const siblings = (await tx.listByScope('files', scopeId))
              .filter(f => f.parentId === videoFile.parentId && f.presence === 'active')
            const dirFiles = siblings.map(toNfoDirFile)
            const curDirVideo = dirFiles.find(d => d.id === videoFile.fid)
            if (curDirVideo && binding) {
              try {
                const strict = findStrictVideoNfo(curDirVideo, dirFiles)
                const declaredNfoMovie = {
                  kind: sourceRecord.facts.rootKind,
                  artwork: sourceRecord.facts.declarations.map(name => ({
                    role: (name.toLowerCase().includes('fanart') ? 'fanart' : 'poster') as 'poster' | 'fanart',
                    name,
                  })),
                }
                const artMatched = matchStrictNfoArtwork(curDirVideo, declaredNfoMovie, dirFiles, strict.videos, strict.byName)
                const artList: FileRecord[] = []
                if (artMatched.poster)
                  artList.push(artMatched.poster.fileRecord)
                for (const s of artMatched.stills)
                  artList.push(s.fileRecord)
                binding.artIds = artList.map(a => a.fid)
                binding.artRevs = artList.map(a => a.fileRev)
                await tx.put('bindings', binding)
              }
              catch {}
            }
          }
          else {
            edge.state = 'failed'
            edge.reason = 'ambiguous'
          }
        }
        else {
          edge.state = 'failed'
          edge.reason = errorCode ?? 'needsBody'
        }
        await tx.put('edges', edge)

        const edgeRun = await tx.get('runs', [scopeId, edge.runId])
        if (edgeRun) {
          await planOnlineEdgesInTx(
            tx,
            scope,
            edgeRun,
            videoFile,
            target,
            binding?.identity ?? null,
            edge.state,
            Boolean(binding && binding.artIds.length > 0),
            currentJob.priority as 2 | 3,
            now,
          )
        }
      }

      currentJob.state = 'done'
      currentJob.claim = null
      currentJob.resultKey = sourceRecord?.sourceKey ?? null
      await tx.put('jobs', currentJob)
      await tx.put('scopes', scope)
      await refreshRunAggregates(tx, currentRun, now)
      finalizedEvent = await tryFinalizeRunInTx(tx, scope, currentRun, now)
    })

    if (finalizedEvent)
      await dispatchCycleEvents(finalizedEvent)
  }

  /** 分来源在线查询：按共享查询键执行一次，不可变追加 SourceRecord，原子唤醒所有匹配等待边。 */
  async function runLookupJob(run: RunRecord, job: JobRecord, claim: Claim): Promise<void> {
    if (!job.provider) {
      await markJobTerminal(run.runId, job.jobKey, claim, 'done', null)
      return
    }
    const providerId = job.provider as MovieSourceId

    /** 读取当前授权与首个有效等待者的规范化查询参数 */
    const prep = await store.transaction(['scopes', 'edges', 'files', 'bindings', 'runs'], 'readonly', async (tx) => {
      const scope = await tx.get('scopes', [scopeId])
      if (!scope)
        return null
      const grant = scope.grants.find(g => g.provider === providerId && g.batch && g.persist)
      if (!grant)
        return { revoked: true as const }
      const edges = (await tx.listByScope('edges', scopeId)).filter(e => e.jobKey === job.jobKey && e.state === 'waiting')
      if (!edges.length)
        return { noWaiters: true as const }

      const fgRunIds = new Set((await tx.listByScope('runs', scopeId)).filter(r => r.executionMode === 'foreground').map(r => r.runId))
      const foregroundWaiterIds = new Set<string>()
      for (const e of edges) {
        if (fgRunIds.has(e.runId))
          foregroundWaiterIds.add(`run:${e.runId}`)
        for (const s of demandSessions.values()) {
          if (s.active && s.items.has(e.fid))
            foregroundWaiterIds.add(`session:${s.sessionId}:${e.fid}`)
        }
      }

      for (const edge of edges) {
        const file = await tx.get('files', [scopeId, edge.fid])
        const binding = await tx.get('bindings', [scopeId, edge.fid])
        if (!file || file.presence !== 'active')
          continue
        const query = buildAuthorizedProviderQuery(providerId, binding?.identity ?? null, file, grant)
        if (query)
          return { revoked: false as const, grant, query, foregroundWaiterIds }
      }
      return { noWaiters: true as const }
    })

    if (!prep || ('noWaiters' in prep && prep.noWaiters)) {
      await markJobTerminal(run.runId, job.jobKey, claim, 'done', null)
      return
    }
    if ('revoked' in prep && prep.revoked) {
      await settleLookupFailure(run.runId, job, claim, 'revoked', null, clock.now())
      return
    }

    const physicalKey = `lookup:${providerId}:${job.expectedKey}`
    let inFlight = inFlightRequests.get(physicalKey)
    let isOwner = false

    if (inFlight) {
      for (const owner of prep.foregroundWaiterIds)
        inFlight.foregroundOwners.add(owner)
    }
    else {
      isOwner = true
      const controller = new AbortController()
      const promise = sources.lookup({
        provider: providerId,
        query: prep.query,
        strict: true,
        refreshRunId: job.refreshRunId,
        lookupKey: job.targetId,
        allowedFields: prep.grant.allowedFields,
        signal: controller.signal,
      })
      inFlight = {
        physicalKey,
        controller,
        backgroundRunId: run.executionMode === 'background' ? run.runId : null,
        foregroundOwners: new Set(prep.foregroundWaiterIds),
        promise,
      }
      inFlightRequests.set(physicalKey, inFlight)
    }

    let outcome: Awaited<ReturnType<typeof sources.lookup>> | undefined
    let lookupErr: unknown
    try {
      outcome = await (inFlight.promise as ReturnType<typeof sources.lookup>)
    }
    catch (err) {
      lookupErr = err
    }
    finally {
      if (isOwner && inFlightRequests.get(physicalKey) === inFlight)
        inFlightRequests.delete(physicalKey)
    }

    if (inFlight.controller.signal.aborted)
      return

    const now = clock.now()
    if (lookupErr !== undefined) {
      const mapped = mapErrorToCode(lookupErr)
      if (mapped.code === 'notFound') {
        outcome = { result: 'notFound', ttlMs: DEFAULT_NEGATIVE_TTL_MS }
      }
      else {
        await settleLookupFailure(run.runId, job, claim, mapped.code, mapped.retryAfterMs ?? null, now)
        return
      }
    }

    if (!outcome)
      return

    const finalizedEvents: CycleEvent[] = []
    await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await tx.get('scopes', [scopeId])
      const currentRun = await tx.get('runs', [scopeId, run.runId])
      const currentJob = await tx.get('jobs', [scopeId, job.jobKey])
      if (!scope || !currentRun || !currentJob)
        return

      /** 检查是否因暂停而由前台接管共享在途请求 */
      const activeFgSessions = inFlight.foregroundOwners.size > 0
      const handedToForeground = currentRun.executionMode === 'background'
        && (scope.userPaused || scope.pausing || localPauseActive)
        && activeFgSessions

      if (!handedToForeground && !isClaimValid(scope, currentRun, claim, currentJob.claimSeq))
        return

      // 写入不可变 SourceRecord（hit 与有期限 notFound 分开；失败永不写负缓存）
      scope.lookupSeq++
      const gen = Math.max(currentJob.generation, scope.lookupSeq)
      const sourceKey = `${providerId}:g${gen}${currentJob.refreshRunId ? `:f:${currentJob.refreshRunId}` : ''}`
      const movie = outcome.result === 'hit'
        ? (outcome.movie ?? (outcome.sourceResult ? projectNfoMovie(outcome.sourceResult.movie) : null))
        : null
      const art = outcome.result === 'hit'
        ? (outcome.art ?? (outcome.sourceResult ? projectSourceArtwork(providerId, outcome.sourceResult) : []))
        : []
      const ttlMs = outcome.result === 'hit'
        ? (outcome.ttlMs ?? DEFAULT_SOURCE_TTL_MS)
        : (outcome.ttlMs ?? DEFAULT_NEGATIVE_TTL_MS)

      const sourceRec: SourceRecord = {
        scopeId,
        sourceKey,
        provider: providerId,
        externalId: outcome.externalId ?? null,
        lookupKey: currentJob.targetId,
        policyRev: scope.policyRev,
        result: outcome.result,
        movie,
        art,
        fetchedAt: now,
        expiresAt: now + ttlMs,
        generation: gen,
        facts: null,
        displayUntil: outcome.result === 'hit' ? now + ttlMs + (outcome.displayGraceMs ?? DEFAULT_DISPLAY_GRACE_MS) : null,
      }
      await tx.put('sources', sourceRec)

      /** 验收所有等待该共享 lookup 的边（若已暂停仅验收活跃前台批次的边，绝不让旧后台回调修改后台进度！） */
      const waitingEdges = (await tx.listByScope('edges', scopeId))
        .filter(e => e.state === 'waiting' && (e.jobKey === currentJob.jobKey || (handedToForeground && e.provider === providerId)))

      const touchedRunIds = new Set<string>()
      for (const edge of waitingEdges) {
        const edgeRun = await tx.get('runs', [scopeId, edge.runId])
        if (!edgeRun)
          continue
        if (handedToForeground && edgeRun.executionMode === 'background') {
          // 后台暂停期间，旧后台边保持等待，不提交后台进度
          continue
        }
        if (edge.jobKey !== currentJob.jobKey)
          continue

        const target = await tx.get('targets', [scopeId, edge.runId, edge.fid])
        const file = await tx.get('files', [scopeId, edge.fid])
        if (!target || !file || target.planRev !== edge.planRev || file.presence !== 'active') {
          edge.state = 'obsolete'
          await tx.put('edges', edge)
          continue
        }

        edge.state = outcome.result === 'hit' ? 'hit' : 'notFound'
        edge.sourceKey = sourceRec.sourceKey
        edge.generation = sourceRec.generation
        edge.reason = outcome.result === 'notFound' ? 'notFound' : null
        await tx.put('edges', edge)
        touchedRunIds.add(edgeRun.runId)

        /** 普通模式命中后，跳过同目标尚未启动的后续非必需来源 */
        const allTargetEdges = await tx.listByPrefix('edges', [scopeId, edge.runId, edge.fid, edge.planRev])
        if (outcome.result === 'hit' && target.refresh !== 'force') {
          for (const siblingEdge of allTargetEdges) {
            if (siblingEdge.state === 'waiting' && siblingEdge.provider !== edge.provider) {
              siblingEdge.state = 'skipped'
              siblingEdge.required = false
              await tx.put('edges', siblingEdge)
            }
          }
        }

        const refreshedEdges = await tx.listByPrefix('edges', [scopeId, edge.runId, edge.fid, edge.planRev])
        const allRequiredSettled = target.planClosed && refreshedEdges.every(e => !e.required || isTerminalEdgeState(e.state))
        if (allRequiredSettled)
          await enqueueComposeJobInTx(tx, edgeRun, target, file, currentJob.priority as 2 | 3, now)
      }

      if (!handedToForeground) {
        currentJob.state = 'done'
        currentJob.claim = null
        currentJob.resultKey = sourceRec.sourceKey
        await tx.put('jobs', currentJob)
        touchedRunIds.add(currentRun.runId)
      }

      await tx.put('scopes', scope)
      for (const rId of touchedRunIds) {
        const r = await tx.get('runs', [scopeId, rId])
        if (r) {
          await refreshRunAggregates(tx, r, now)
          const ev = await tryFinalizeRunInTx(tx, scope, r, now)
          if (ev)
            finalizedEvents.push(ev)
        }
      }
    })

    for (const ev of finalizedEvents)
      await dispatchCycleEvents(ev)
  }

  async function settleLookupFailure(
    runId: string,
    job: JobRecord,
    claim: Claim,
    code: ErrorCode,
    retryAfterMs: number | null,
    now: number,
  ): Promise<void> {
    const finalizedEvents: CycleEvent[] = []
    await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await tx.get('scopes', [scopeId])
      const currentRun = await tx.get('runs', [scopeId, runId])
      const currentJob = await tx.get('jobs', [scopeId, job.jobKey])
      if (!scope || !currentRun || !currentJob || !isClaimValid(scope, currentRun, claim, currentJob.claimSeq))
        return

      // 冷却只隔离当前来源资源，不阻塞其他独立来源
      if ((code === 'rateLimit' || code === 'challenge') && currentJob.provider) {
        const readyAt = now + (retryAfterMs ?? DEFAULT_COOLDOWN_MS)
        await recordResourceCooldown(tx, `provider:${currentJob.provider}`, readyAt, code)
        currentJob.attempts++
        if (currentJob.attempts < currentRun.budget.maxFailures && readyAt <= currentJob.deadline) {
          currentJob.state = 'retry'
          currentJob.claim = null
          currentJob.readyAt = readyAt
          currentJob.errorCode = code
          currentRun.resumeAt = readyAt
          await tx.put('jobs', currentJob)
          await refreshRunAggregates(tx, currentRun, now)
          return
        }
      }
      else if (code === 'offline' || code === 'timeout') {
        currentJob.attempts++
        const backoff = DEFAULT_RETRY_BASE_MS * (2 ** Math.min(currentJob.attempts, 4))
        if (currentJob.attempts < currentRun.budget.maxFailures && now + backoff <= currentJob.deadline) {
          currentJob.state = 'retry'
          currentJob.claim = null
          currentJob.readyAt = now + backoff
          currentJob.errorCode = code
          await tx.put('jobs', currentJob)
          await refreshRunAggregates(tx, currentRun, now)
          return
        }
      }

      // 不可重试或重试耗尽：失败写入边并检查 compose（严禁写负缓存 SourceRecord！）
      currentJob.state = 'failed'
      currentJob.claim = null
      currentJob.errorCode = code
      await tx.put('jobs', currentJob)

      const waitingEdges = (await tx.listByScope('edges', scopeId))
        .filter(e => e.jobKey === currentJob.jobKey && e.state === 'waiting')
      const touchedRuns = new Set<string>([currentRun.runId])

      for (const edge of waitingEdges) {
        edge.state = code === 'revoked' ? 'skipped' : 'failed'
        edge.reason = code
        await tx.put('edges', edge)
        const target = await tx.get('targets', [scopeId, edge.runId, edge.fid])
        const file = await tx.get('files', [scopeId, edge.fid])
        const edgeRun = await tx.get('runs', [scopeId, edge.runId])
        if (target && file && edgeRun && target.planRev === edge.planRev) {
          touchedRuns.add(edgeRun.runId)
          const allEdges = await tx.listByPrefix('edges', [scopeId, edge.runId, edge.fid, edge.planRev])
          const allSettled = target.planClosed && allEdges.every(e => !e.required || isTerminalEdgeState(e.state))
          if (allSettled)
            await enqueueComposeJobInTx(tx, edgeRun, target, file, currentJob.priority as 2 | 3, now)
        }
      }

      for (const rId of touchedRuns) {
        const r = await tx.get('runs', [scopeId, rId])
        if (r) {
          await refreshRunAggregates(tx, r, now)
          const ev = await tryFinalizeRunInTx(tx, scope, r, now)
          if (ev)
            finalizedEvents.push(ev)
        }
      }
    })

    for (const ev of finalizedEvents)
      await dispatchCycleEvents(ev)
  }

  /**
   * 唯一合成提交事务（T4 compose）：
   * 复核当前文件版本、inputKey 与全部边结果 -> 写入 BindingRecord（含 provenance）
   * -> 更新 TargetRecord 与 WorkCounts -> 递增 changeSeq -> 立即向订阅的前台视图交付单文件 ReadItem！
   */
  async function runComposeJob(run: RunRecord, job: JobRecord, claim: Claim): Promise<void> {
    const fid = job.targetId
    const now = clock.now()
    let deliveredFid: string | null = null
    let finalizedEvent: CycleEvent | null = null
    let emittedChange: Change | null = null

    await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await tx.get('scopes', [scopeId])
      const currentRun = await tx.get('runs', [scopeId, run.runId])
      const currentJob = await tx.get('jobs', [scopeId, job.jobKey])
      const target = await tx.get('targets', [scopeId, run.runId, fid])
      const file = await tx.get('files', [scopeId, fid])
      if (!scope || !currentRun || !currentJob || !target || !file || !isClaimValid(scope, currentRun, claim, currentJob.claimSeq))
        return

      if (file.presence !== 'active') {
        target.state = 'skipped'
        target.reason = file.presence === 'hidden' ? 'permission' : 'staleInput'
        currentJob.state = 'done'
        currentJob.claim = null
        await tx.put('targets', target)
        await tx.put('jobs', currentJob)
        await refreshRunAggregates(tx, currentRun, now)
        finalizedEvent = await tryFinalizeRunInTx(tx, scope, currentRun, now)
        return
      }

      const edges = await tx.listByPrefix('edges', [scopeId, run.runId, fid, target.planRev])
      const existingBinding = await tx.get('bindings', [scopeId, fid])
      const orderedHits: SourceRecord[] = []
      const grantMap = new Map(scope.grants.map(g => [g.provider, g]))

      let anyRequiredFailed = false
      let anyAmbiguous = false
      let anyBlocked = false
      let failureReason: ErrorCode | null = null

      const sortedEdges = [...edges].sort((a, b) => {
        if (a.provider === 'nfo')
          return -1
        if (b.provider === 'nfo')
          return 1
        return (grantMap.get(a.provider)?.order ?? 999) - (grantMap.get(b.provider)?.order ?? 999)
      })

      for (const edge of sortedEdges) {
        if (edge.state === 'hit' && edge.sourceKey) {
          const src = await tx.get('sources', [scopeId, edge.sourceKey])
          if (src)
            orderedHits.push(src)
        }
        else if (edge.state === 'failed') {
          if (edge.reason === 'ambiguous') {
            anyAmbiguous = true
            failureReason ??= 'ambiguous'
          }
          else if (edge.reason === 'incompleteDir' || edge.reason === 'permission' || edge.reason === 'rateLimit' || edge.reason === 'challenge') {
            anyBlocked = true
            anyRequiredFailed = true
            failureReason ??= edge.reason
          }
          else {
            anyRequiredFailed = true
            failureReason ??= edge.reason ?? 'sourceError'
          }
        }
      }

      const composed = composeSourcesWithProvenance(orderedHits)
      const hasUsableData = composed.movie !== null || (existingBinding?.artIds.length ?? 0) > 0 || composed.art.length > 0

      /** 若本次强刷/刷新全部失败，核查旧资料是否仍在合法展示期限内，标旧回退（不延长 checkedAt） */
      let fallbackToStale = false
      if (!hasUsableData && anyRequiredFailed && existingBinding && existingBinding.status === 'matched' && existingBinding.fileRev === file.fileRev) {
        let validPrior = existingBinding.sourceKeys.length > 0
        for (const sk of existingBinding.sourceKeys) {
          const prevSrc = await tx.get('sources', [scopeId, sk])
          const grant = prevSrc ? grantMap.get(prevSrc.provider) : undefined
          if (!prevSrc || !grant?.browse || (prevSrc.displayUntil !== null && prevSrc.displayUntil < now)) {
            validPrior = false
            break
          }
        }
        if (validPrior)
          fallbackToStale = true
      }

      let bindingStatus: BindingRecord['status']
      let targetState: TargetRecord['state']
      let finalReason: ErrorCode | null = null

      if (fallbackToStale && existingBinding) {
        existingBinding.stale = true
        existingBinding.reason = failureReason
        await tx.put('bindings', existingBinding)
        bindingStatus = 'matched'
        targetState = 'failed'
        finalReason = failureReason
      }
      else {
        if (anyAmbiguous) {
          bindingStatus = 'ambiguous'
          targetState = 'ambiguous'
          finalReason = 'ambiguous'
        }
        else if (hasUsableData) {
          bindingStatus = 'matched'
          targetState = anyRequiredFailed ? 'partial' : 'matched'
          finalReason = anyRequiredFailed ? failureReason : null
        }
        else if (existingBinding?.identity?.strength === 'conflict') {
          bindingStatus = 'ambiguous'
          targetState = 'ambiguous'
          finalReason = 'ambiguous'
        }
        else if (anyRequiredFailed) {
          bindingStatus = anyBlocked ? 'blocked' : 'failed'
          targetState = 'failed'
          finalReason = failureReason
        }
        else {
          bindingStatus = 'unmatched'
          targetState = 'unmatched'
          finalReason = existingBinding?.identity ? 'notFound' : 'noIdentity'
        }

        const nextBinding: BindingRecord = {
          scopeId,
          fid,
          parentId: file.parentId,
          fileRev: file.fileRev,
          membersRev: existingBinding?.membersRev ?? null,
          identity: existingBinding?.identity ?? null,
          nfoId: existingBinding?.nfoId ?? null,
          nfoRev: existingBinding?.nfoRev ?? null,
          artIds: existingBinding?.artIds ?? [],
          artRevs: existingBinding?.artRevs ?? [],
          inputKey: target.inputKey ?? '',
          sourceKeys: composed.sourceKeys,
          status: bindingStatus,
          reason: finalReason,
          checkedAt: bindingStatus === 'failed' || bindingStatus === 'blocked' ? existingBinding?.checkedAt ?? null : now,
          retryAt: bindingStatus === 'failed' || bindingStatus === 'blocked' ? now + DEFAULT_COOLDOWN_MS : null,
          planRev: target.planRev,
          provenance: composed.provenance,
          stale: false,
        }
        await tx.put('bindings', nextBinding)
      }

      target.state = targetState
      target.reason = finalReason
      await tx.put('targets', target)

      currentJob.state = 'done'
      currentJob.claim = null
      await tx.put('jobs', currentJob)

      scope.changeSeq++
      await tx.put('scopes', scope)
      await refreshRunAggregates(tx, currentRun, now)
      finalizedEvent = await tryFinalizeRunInTx(tx, scope, currentRun, now)

      deliveredFid = fid
      emittedChange = {
        changeSeq: scope.changeSeq,
        runId: currentRun.runId,
        kind: 'files.changed',
        fids: [fid],
        refreshAll: false,
        epoch: scope.epoch,
        policyRev: scope.policyRev,
      }
    })

    if (emittedChange)
      emitChange(emittedChange)
    // 05 §2.2：单文件提交成功后立即向对应订阅者交付，不等待整轮、其他文件或图片！
    if (deliveredFid)
      await deliverForegroundFids([deliveredFid])
    if (finalizedEvent)
      await dispatchCycleEvents(finalizedEvent)
  }

  async function markJobTerminal(
    runId: string,
    jobKey: string,
    claim: Claim,
    state: 'done' | 'failed' | 'obsolete',
    errorCode: ErrorCode | null,
  ): Promise<void> {
    const now = clock.now()
    let finalizedEvent: CycleEvent | null = null
    await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await tx.get('scopes', [scopeId])
      const run = await tx.get('runs', [scopeId, runId])
      const job = await tx.get('jobs', [scopeId, jobKey])
      if (!scope || !run || !job || !isClaimValid(scope, run, claim, job.claimSeq))
        return
      job.state = state
      job.claim = null
      job.errorCode = errorCode
      await tx.put('jobs', job)
      await refreshRunAggregates(tx, run, now)
      finalizedEvent = await tryFinalizeRunInTx(tx, scope, run, now)
    })
    if (finalizedEvent)
      await dispatchCycleEvents(finalizedEvent)
  }

  async function handleJobError(
    runId: string,
    jobKey: string,
    claim: Claim,
    error: unknown,
    now: number,
  ): Promise<void> {
    const mapped = mapErrorToCode(error)
    let finalizedEvent: CycleEvent | null = null
    await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await tx.get('scopes', [scopeId])
      const run = await tx.get('runs', [scopeId, runId])
      const job = await tx.get('jobs', [scopeId, jobKey])
      if (!scope || !run || !job || !isClaimValid(scope, run, claim, job.claimSeq))
        return

      job.claim = null
      job.errorCode = mapped.code
      if (mapped.code === 'auth' || mapped.code === 'quota' || mapped.code === 'storage') {
        scope.blockCode = mapped.code
        run.blockCode = mapped.code
        run.state = 'blocked'
        job.state = 'blocked'
        await tx.put('scopes', scope)
        await tx.put('jobs', job)
        await tx.put('runs', run)
      }
      else if (mapped.code === 'rateLimit' || mapped.code === 'challenge') {
        const readyAt = now + (mapped.retryAfterMs ?? DEFAULT_COOLDOWN_MS)
        await recordResourceCooldown(tx, DRIVE_RESOURCE_ID, readyAt, mapped.code)
        job.attempts++
        if (job.attempts < run.budget.maxFailures && readyAt <= job.deadline) {
          job.state = 'retry'
          job.readyAt = readyAt
          run.resumeAt = readyAt
        }
        else {
          job.state = 'failed'
          if (!run.gaps.includes(mapped.code))
            run.gaps.push(mapped.code)
        }
        await tx.put('jobs', job)
        await tx.put('runs', run)
      }
      else {
        job.attempts++
        const backoff = DEFAULT_RETRY_BASE_MS * (2 ** Math.min(job.attempts, 4))
        if (job.attempts < run.budget.maxFailures && now + backoff <= job.deadline) {
          job.state = 'retry'
          job.readyAt = now + backoff
        }
        else {
          job.state = 'failed'
          if (!run.gaps.includes(mapped.code))
            run.gaps.push(mapped.code)
        }
        await tx.put('jobs', job)
        await tx.put('runs', run)
      }

      await refreshRunAggregates(tx, run, now)
      finalizedEvent = await tryFinalizeRunInTx(tx, scope, run, now)
    })
    if (finalizedEvent)
      await dispatchCycleEvents(finalizedEvent)
  }

  // ======================= 单步统一调度（step） =======================

  async function stepInternal(): Promise<boolean> {
    if (disposed)
      return false

    const now = clock.now()

    /** 若空闲且有排队后台输入，先尝试拉起下一后台轮 */
    const bootChange = await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await ensureScopeAndLease(tx, now)
      if (!scope.enabled || !isSessionAuthorized(scope))
        return null
      const started = await maybeStartNextBackgroundRun(tx, scope, now)
      if (!started)
        return null
      return {
        changeSeq: scope.changeSeq,
        runId: started.runId,
        kind: 'progress' as const,
        fids: [] as string[],
        refreshAll: false,
        epoch: scope.epoch,
        policyRev: scope.policyRev,
      }
    })
    if (bootChange)
      emitChange(bootChange)

    /** 收集所有可运行候选（units + jobs），按统一调度器选一项执行 */
    const snapshot = await store.transaction(
      ['scopes', 'runs', 'units', 'jobs', 'files', 'edges', 'resources'],
      'readonly',
      async (tx) => {
        const scope = await tx.get('scopes', [scopeId])
        if (!scope || !scope.enabled || !isSessionAuthorized(scope))
          return null
        const [runs, units, jobs, files, edges, resources] = await Promise.all([
          tx.listByScope('runs', scopeId),
          tx.listByScope('units', scopeId),
          tx.listByScope('jobs', scopeId),
          tx.listByScope('files', scopeId),
          tx.listByScope('edges', scopeId),
          tx.listByScope('resources', scopeId),
        ])
        return { scope, runs, units, jobs, files, edges, resources }
      },
    )

    if (!snapshot)
      return false

    const { scope, runs, units, jobs, files, edges, resources } = snapshot
    const runsById = new Map(runs.map(r => [r.runId, r]))
    const filesByFid = new Map(files.map(f => [f.fid, f]))
    const resMap = new Map(resources.map(r => [r.resourceId, r]))
    const overlay = computeDemandOverlay(filesByFid, edges, jobs)
    const backgroundPaused = scope.userPaused || scope.pausing || localPauseActive

    const candidates: Array<SchedulableWorkItem & { workType: 'unit' | 'job', runId: string, refId: string }> = []

    if (activeIndexCount < maxConcurrentIndex) {
      for (const unit of units) {
        if (unit.state !== 'queued' && unit.state !== 'sealed')
          continue
        const run = runsById.get(unit.runId)
        if (!run || (run.executionMode === 'background' && run.runId !== scope.activeRunId))
          continue
        const isFgRun = run.executionMode === 'foreground'
        const dirOverlay = unit.purpose !== 'videoList' ? overlay.dirPriority.get(unit.cid) : undefined
        const effectivePriority: EffectivePriority = dirOverlay
          ? dirOverlay.priority
          : (unit.priority === 2 ? 2 : 3)
        /** 纯后台 unit 即使目录偶发被浏览，后台暂停时只放行 foreground 批次的 unit，绝不推进后台分页/覆盖！ */
        const foregroundEligible = isFgRun
        candidates.push({
          id: `unit:${unit.runId}:${unit.unitId}`,
          lane: 'index',
          basePriority: unit.priority === 2 ? 2 : 3,
          effectivePriority,
          foregroundEligible,
          sessionId: dirOverlay?.sessionId ?? null,
          rank: dirOverlay?.rank ?? 0,
          queuedAt: unit.queuedAt,
          readyAt: unit.state === 'sealed' ? 0 : unit.readyAt,
          resourceIds: unit.state === 'sealed' ? [] : [DRIVE_RESOURCE_ID],
          workType: 'unit',
          runId: unit.runId,
          refId: unit.unitId,
        })
      }
    }

    for (const job of jobs) {
      if (job.state !== 'queued' && job.state !== 'retry')
        continue
      if (job.dependsOn.length > 0)
        continue
      if (job.lane === 'index' && activeIndexCount >= maxConcurrentIndex)
        continue
      if (job.lane === 'scrape' && activeScrapeCount >= maxConcurrentScrape)
        continue
      const run = runsById.get(job.runId)
      if (!run || (run.executionMode === 'background' && run.runId !== scope.activeRunId))
        continue

      const isFgRun = run.executionMode === 'foreground'
      let demandInfo: { priority: 0 | 1, sessionId: string, rank: number } | undefined
      if (job.kind === 'identify' || job.kind === 'matchDir' || job.kind === 'compose' || job.kind === 'verifyFile')
        demandInfo = overlay.fidPriority.get(job.targetId)
      else if (job.kind === 'lookup')
        demandInfo = overlay.lookupPriority.get(job.jobKey)
      else if (job.kind === 'readNfo')
        demandInfo = overlay.nfoPriority.get(job.jobKey)

      const effectivePriority: EffectivePriority = demandInfo
        ? demandInfo.priority
        : (job.priority === 2 ? 2 : 3)
      /** 暂停时仅允许 foreground 批次的任务执行（纯后台派发严格为 0） */
      const foregroundEligible = isFgRun
      candidates.push({
        id: `job:${job.jobKey}`,
        lane: job.lane,
        basePriority: job.priority === 2 ? 2 : 3,
        effectivePriority,
        foregroundEligible,
        sessionId: demandInfo?.sessionId ?? null,
        rank: demandInfo?.rank ?? 0,
        queuedAt: job.queuedAt,
        readyAt: job.readyAt,
        resourceIds: jobResourceIds(job),
        workType: 'job',
        runId: job.runId,
        refId: job.jobKey,
      })
    }

    const totalDispatches = resMap.get(GLOBAL_RESOURCE_ID)?.sent ?? 0
    const decision = selectNextWorkItem({
      now,
      backgroundPaused,
      candidates,
      resources: resMap,
      totalDispatches,
      sessionTurnOrder,
    })

    if (!decision.selected) {
      if (decision.nextReadyAt !== null && decision.nextReadyAt > now && autoPump)
        schedulePump(Math.max(10, decision.nextReadyAt - now))
      /** 检查是否已有未结算但已排空的轮次（如封口时间到期） */
      const finalized = await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
        const curScope = await tx.get('scopes', [scopeId])
        if (!curScope || !curScope.activeRunId)
          return null
        const activeRun = await tx.get('runs', [scopeId, curScope.activeRunId])
        if (!activeRun)
          return null
        return tryFinalizeRunInTx(tx, curScope, activeRun, now)
      })
      if (finalized) {
        await dispatchCycleEvents(finalized)
        return true
      }
      return false
    }

    const picked = candidates.find(c => c.id === decision.selected!.id)!
    sessionTurnOrder = rotateSessionOrder(sessionTurnOrder, picked.sessionId)

    if (picked.workType === 'unit') {
      activeIndexCount++
      try {
        await executeUnit({ runId: picked.runId, unitId: picked.refId })
      }
      finally {
        activeIndexCount--
      }
    }
    else {
      if (picked.lane === 'index')
        activeIndexCount++
      else
        activeScrapeCount++
      try {
        await executeJob(picked.refId)
      }
      finally {
        if (picked.lane === 'index')
          activeIndexCount--
        else
          activeScrapeCount--
      }
    }

    // 释放容量后，自动重提延迟的稳定前台需求
    await retryDeferredDemands()
    return true
  }

  async function retryDeferredDemands(): Promise<void> {
    for (const session of demandSessions.values()) {
      if (!session.active || session.deferred.size === 0 || session.fast)
        continue
      const items = [...session.items.values()]
      if (!items.length)
        continue
      const nextRev = session.lastRevision + 1
      await processDemandReplace(session, {
        sessionId: session.sessionId,
        viewRev: session.viewRev,
        revision: nextRev,
        fast: false,
        items,
      })
    }
  }

  // ======================= 前台需求受理（openDemand） =======================

  async function processDemandReplace(
    session: DemandSessionState,
    snapshot: DemandSnapshot,
  ): Promise<DemandAck[]> {
    const now = clock.now()
    if (!session.active || snapshot.sessionId !== session.sessionId || snapshot.revision <= session.lastRevision) {
      const readScope = await store.transaction(['scopes'], 'readonly', tx => tx.get('scopes', [scopeId]))
      const epoch = readScope?.epoch ?? identity.getEpoch()
      const policyRev = readScope?.policyRev ?? 1
      const changeSeq = readScope?.changeSeq ?? 0
      const paused = Boolean(readScope?.userPaused || localPauseActive)
      return snapshot.items.map(item => ({
        fid: item.fid,
        revision: snapshot.revision,
        state: 'ignored',
        runId: null,
        reason: null,
        epoch,
        policyRev,
        sessionId: session.sessionId,
        viewRev: snapshot.viewRev,
        paused,
        seq: null,
        changeSeq,
        contextId: item.contextId,
      }))
    }

    /** 同一快照内去重 fid，保留更紧急等级（visible > prefetch） */
    const dedupMap = new Map<string, DemandItem>()
    for (const item of snapshot.items) {
      const prev = dedupMap.get(item.fid)
      if (!prev || (prev.urgency === 'prefetch' && item.urgency === 'visible') || (prev.urgency === item.urgency && item.rank < prev.rank))
        dedupMap.set(item.fid, item)
    }

    const viewChanged = snapshot.viewRev !== session.viewRev
    session.viewRev = snapshot.viewRev
    session.lastRevision = snapshot.revision
    session.fast = snapshot.fast
    session.items = dedupMap
    session.deferred.clear()
    if (viewChanged)
      session.deliveredKeys.clear()

    // 若清空了本会话需求，释放本会话对在途请求的占用；若后台已暂停且无其他前台等待者，中止孤儿请求
    if (dedupMap.size === 0) {
      for (const req of inFlightRequests.values()) {
        for (const owner of [...req.foregroundOwners]) {
          if (owner.startsWith(`session:${session.sessionId}`))
            req.foregroundOwners.delete(owner)
        }
        if (localPauseActive && req.foregroundOwners.size === 0 && req.backgroundRunId === null)
          req.controller.abort()
      }
      return []
    }

    const readyToDeliver: string[] = []
    let needPump = false
    let emittedChange: Change | null = null

    const acks = await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
      const scope = await ensureScopeAndLease(tx, now)
      const paused = scope.userPaused || localPauseActive
      const results: DemandAck[] = []

      if (!isSessionAuthorized(scope)) {
        for (const item of dedupMap.values()) {
          results.push({
            fid: item.fid,
            revision: snapshot.revision,
            state: 'rejected',
            runId: null,
            reason: 'auth',
            epoch: scope.epoch,
            policyRev: scope.policyRev,
            sessionId: session.sessionId,
            viewRev: snapshot.viewRev,
            paused,
            seq: null,
            changeSeq: scope.changeSeq,
            contextId: item.contextId,
          })
        }
        return results
      }

      if (!scope.enabled) {
        for (const item of dedupMap.values()) {
          results.push({
            fid: item.fid,
            revision: snapshot.revision,
            state: 'blocked',
            runId: null,
            reason: 'permission',
            epoch: scope.epoch,
            policyRev: scope.policyRev,
            sessionId: session.sessionId,
            viewRev: snapshot.viewRev,
            paused,
            seq: null,
            changeSeq: scope.changeSeq,
            contextId: item.contextId,
          })
        }
        return results
      }

      const [runs, units, targets, bindings, allSources] = await Promise.all([
        tx.listByScope('runs', scopeId),
        tx.listByScope('units', scopeId),
        tx.listByScope('targets', scopeId),
        tx.listByScope('bindings', scopeId),
        tx.listByScope('sources', scopeId),
      ])

      const sourcesByKey = new Map(allSources.map(s => [s.sourceKey, s]))
      const bindingsByFid = new Map(bindings.map(b => [b.fid, b]))

      /** 计算当前已占用的前台待办容量（暂停中的后台积压不占此容量） */
      const activeFgRuns = runs.filter(r => r.executionMode === 'foreground' && r.state === 'running')
      const activeFgRunIds = new Set(activeFgRuns.map(r => r.runId))
      let currentFgPending = targets.filter(t => activeFgRunIds.has(t.runId) && !isTerminalTargetState(t.state)).length

      const activeBgRun = (!paused && scope.activeRunId)
        ? runs.find(r => r.runId === scope.activeRunId && r.executionMode === 'background') ?? null
        : null
      const bgVideoUnit = activeBgRun
        ? units.find(u => u.runId === activeBgRun.runId && u.unitId === 'videos') ?? null
        : null
      const bgInDiscovery = Boolean(
        activeBgRun
        && activeBgRun.state === 'running'
        && bgVideoUnit
        && !isTerminalUnitState(bgVideoUnit.state),
      )

      /** 先处理 visible，再处理 prefetch，确保可见项优先获取容量 */
      const orderedItems = [...dedupMap.values()].sort((a, b) => {
        if (a.urgency !== b.urgency)
          return a.urgency === 'visible' ? -1 : 1
        return a.rank - b.rank
      })

      let fgBatchRun: RunRecord | null = null
      async function ensureForegroundRun(): Promise<RunRecord> {
        if (fgBatchRun)
          return fgBatchRun
        const fgRunId = makeId('fg', ++runCounter, now)
        const localMode = isLocalSidecarPermitted(scope.grants) ? 'required' : 'skipped'
        fgBatchRun = {
          scopeId,
          runId: fgRunId,
          executionMode: 'foreground',
          mode: 'targeted',
          strategy: 'mixed',
          state: 'running',
          stage: 'enrich',
          coverage: 'unknown',
          localMode,
          policyRev: scope.policyRev,
          rulesRev: scope.rulesRev,
          startedAt: now,
          updatedAt: now,
          endedAt: null,
          blockCode: null,
          resumeAt: null,
          delta: createEmptyDelta(),
          origin: 'demand',
          refresh: 'reuse',
          throughSeq: scope.inputSeq,
          indexState: 'idle',
          scrapeState: 'queued',
          cycleSeq: null,
          completion: null,
          sealedAt: now,
          cutoffSeq: scope.inputSeq,
          budget: { ...baseBudget },
          work: createEmptyWorkCounts(),
          gaps: [],
          pausedMs: 0,
          pauseStart: null,
          pagesUsed: 0,
          childrenUsed: 0,
          requestId: null,
        }
        await tx.put('runs', fgBatchRun)
        return fgBatchRun
      }

      const ackByFid = new Map<string, DemandAck>()

      for (const item of orderedItems) {
        const verified = identity.verifyContext(item.contextId, item.fid)
        if (!verified || !verified.authorized || verified.scopeId !== scopeId) {
          ackByFid.set(item.fid, {
            fid: item.fid,
            revision: snapshot.revision,
            state: 'rejected',
            runId: null,
            reason: 'permission',
            epoch: scope.epoch,
            policyRev: scope.policyRev,
            sessionId: session.sessionId,
            viewRev: snapshot.viewRev,
            paused,
            seq: null,
            changeSeq: scope.changeSeq,
            contextId: item.contextId,
          })
          continue
        }

        if (verified.pickCode)
          pickCodeCache.set(item.fid, verified.pickCode)

        const existingFile = await tx.get('files', [scopeId, item.fid])
        if (existingFile?.presence === 'hidden') {
          ackByFid.set(item.fid, {
            fid: item.fid,
            revision: snapshot.revision,
            state: 'rejected',
            runId: null,
            reason: 'permission',
            epoch: scope.epoch,
            policyRev: scope.policyRev,
            sessionId: session.sessionId,
            viewRev: snapshot.viewRev,
            paused,
            seq: null,
            changeSeq: scope.changeSeq,
            contextId: item.contextId,
          })
          continue
        }

        const effectiveEntry = item.entry ?? verified.entry ?? null
        const effectiveParent = item.parentId ?? verified.parentId ?? existingFile?.parentId ?? null

        /** 1. 已入库且同版本且绑定合规有效 -> 直接命中 ready 并立即交付 */
        const entryMatches = !effectiveEntry || !existingFile
          || (!hasEntryVersionChanged(existingFile.entry, effectiveEntry) && (effectiveParent === null || existingFile.parentId === effectiveParent))

        if (existingFile && entryMatches && isBindingReusable({
          file: existingFile,
          binding: bindingsByFid.get(item.fid),
          sourcesByKey,
          grants: scope.grants,
          now,
        })) {
          readyToDeliver.push(item.fid)
          ackByFid.set(item.fid, {
            fid: item.fid,
            revision: snapshot.revision,
            state: 'ready',
            runId: null,
            reason: null,
            epoch: scope.epoch,
            policyRev: scope.policyRev,
            sessionId: session.sessionId,
            viewRev: snapshot.viewRev,
            paused,
            seq: null,
            changeSeq: scope.changeSeq,
            contextId: item.contextId,
          })
          continue
        }

        // 2. 快滑 fast=true 时，推测性 P1 预读不写持久化，等待窗口稳定再提交
        if (snapshot.fast && item.urgency === 'prefetch') {
          session.deferred.set(item.fid, item)
          ackByFid.set(item.fid, {
            fid: item.fid,
            revision: snapshot.revision,
            state: 'deferred',
            runId: null,
            reason: null,
            epoch: scope.epoch,
            policyRev: scope.policyRev,
            sessionId: session.sessionId,
            viewRev: snapshot.viewRev,
            paused,
            seq: null,
            changeSeq: scope.changeSeq,
            contextId: item.contextId,
          })
          continue
        }

        /** 3. 复用仍在运行的兼容目标（前台批次或未暂停的后台轮） */
        const existingFgTarget = targets.find(t =>
          activeFgRunIds.has(t.runId) && t.fid === item.fid && !isTerminalTargetState(t.state),
        )
        if (existingFgTarget) {
          needPump = true
          ackByFid.set(item.fid, {
            fid: item.fid,
            revision: snapshot.revision,
            state: item.urgency === 'visible' ? 'promoted' : 'joined',
            runId: existingFgTarget.runId,
            reason: null,
            epoch: scope.epoch,
            policyRev: scope.policyRev,
            sessionId: session.sessionId,
            viewRev: snapshot.viewRev,
            paused,
            seq: existingFgTarget.owners[0] ?? null,
            changeSeq: scope.changeSeq,
            contextId: item.contextId,
          })
          continue
        }

        const existingBgTarget = activeBgRun
          ? targets.find(t => t.runId === activeBgRun.runId && t.fid === item.fid && !isTerminalTargetState(t.state))
          : undefined
        if (existingBgTarget && activeBgRun) {
          needPump = true
          ackByFid.set(item.fid, {
            fid: item.fid,
            revision: snapshot.revision,
            state: 'promoted',
            runId: activeBgRun.runId,
            reason: null,
            epoch: scope.epoch,
            policyRev: scope.policyRev,
            sessionId: session.sessionId,
            viewRev: snapshot.viewRev,
            paused,
            seq: existingBgTarget.owners[0] ?? null,
            changeSeq: scope.changeSeq,
            contextId: item.contextId,
          })
          continue
        }

        /** 4. 检查前台受理容量（为 P0 可见项保留独立额度，P1 不能挤满 P0） */
        const prefetchCap = Math.max(1, Math.floor(maxForegroundPending * 0.6))
        const overCapacity = item.urgency === 'prefetch'
          ? currentFgPending >= prefetchCap
          : currentFgPending >= maxForegroundPending
        if (overCapacity) {
          session.deferred.set(item.fid, item)
          ackByFid.set(item.fid, {
            fid: item.fid,
            revision: snapshot.revision,
            state: 'deferred',
            runId: null,
            reason: 'budget',
            epoch: scope.epoch,
            policyRev: scope.policyRev,
            sessionId: session.sessionId,
            viewRev: snapshot.viewRev,
            paused,
            seq: null,
            changeSeq: scope.changeSeq,
            contextId: item.contextId,
          })
          continue
        }

        /** 5. 01 §2.3 提前发现：后台全量/增量未暂停且仍在发现阶段、匹配真实筛选范围且有剩余派生预算 */
        const canEarlyDiscover = Boolean(
          bgInDiscovery
          && activeBgRun
          && verified.source === 'primaryRow'
          && verified.inActiveFilterScope === true
          && effectiveEntry !== null
          && effectiveParent !== null
          && activeBgRun.childrenUsed < activeBgRun.budget.maxChildren,
        )

        if (canEarlyDiscover && activeBgRun && effectiveEntry && effectiveParent !== null) {
          const parentSeq = bgVideoUnit?.owners[0] ?? null
          scope.inputSeq++
          const seq = scope.inputSeq
          const inboxRec: InboxRecord = {
            scopeId,
            seq,
            input: {
              eventId: `early:${activeBgRun.runId}:${item.fid}:${seq}`,
              origin: 'demand',
              intent: 'targeted',
              targetType: 'file',
              targetId: item.fid,
              parentId: effectiveParent,
              observedAt: now,
              requestId: null,
              source: 'primaryRow',
              generation: null,
              obsSeq: verified.obsSeq ?? scope.obsSeq,
              versionHint: null,
            },
            runId: activeBgRun.runId,
            state: 'accepted',
            readyAt: now,
            attempts: 0,
            errorCode: null,
            parentSeq,
            successorSeq: null,
            automatic: false,
            requiredRefresh: 'reuse',
          }
          await tx.put('inbox', inboxRec)
          activeBgRun.childrenUsed++

          const baselineSnap = { rev: existingFile?.fileRev ?? null, presence: existingFile?.presence ?? null }
          const upserted = await upsertFileRowInTx(
            tx,
            scope,
            activeBgRun.runId,
            {
              id: item.fid,
              parentId: effectiveParent,
              kind: 'video',
              entry: effectiveEntry,
              shape: 'primaryRow',
              versionTrust: 'comparable',
            },
            'primaryRow',
            verified.obsSeq ?? ++scope.obsSeq,
            now,
          )
          if (upserted) {
            await registerVideoTargetAndScrape(
              tx,
              scope,
              activeBgRun,
              upserted,
              [seq],
              true,
              now,
              activeBgRun.refresh,
              baselineSnap,
            )
          }
          await refreshRunAggregates(tx, activeBgRun, now)
          scope.changeSeq++
          await tx.put('scopes', scope)
          currentFgPending++
          needPump = true
          ackByFid.set(item.fid, {
            fid: item.fid,
            revision: snapshot.revision,
            state: 'accepted',
            runId: activeBgRun.runId,
            reason: null,
            epoch: scope.epoch,
            policyRev: scope.policyRev,
            sessionId: session.sessionId,
            viewRev: snapshot.viewRev,
            paused,
            seq,
            changeSeq: scope.changeSeq,
            contextId: item.contextId,
          })
          continue
        }

        /** 6. 01 §2.4 独立前台定向批次（后台暂停、封口、无活动轮或独立来源均适用） */
        const fgRun = await ensureForegroundRun()
        scope.inputSeq++
        const seq = scope.inputSeq
        const inboxRec: InboxRecord = {
          scopeId,
          seq,
          input: {
            eventId: `demand:${fgRun.runId}:${item.fid}:${seq}`,
            origin: 'demand',
            intent: 'targeted',
            targetType: 'file',
            targetId: item.fid,
            parentId: effectiveParent,
            observedAt: now,
            requestId: null,
            source: verified.source,
            generation: null,
            obsSeq: verified.obsSeq ?? scope.obsSeq,
            versionHint: null,
          },
          runId: fgRun.runId,
          state: 'accepted',
          readyAt: now,
          attempts: 0,
          errorCode: null,
          parentSeq: null,
          successorSeq: null,
          automatic: false,
          requiredRefresh: 'reuse',
        }
        await tx.put('inbox', inboxRec)

        if (effectiveEntry && effectiveParent !== null && verified.source === 'primaryRow') {
          const baselineSnap = { rev: existingFile?.fileRev ?? null, presence: existingFile?.presence ?? null }
          const upserted = await upsertFileRowInTx(
            tx,
            scope,
            fgRun.runId,
            {
              id: item.fid,
              parentId: effectiveParent,
              kind: 'video',
              entry: effectiveEntry,
              shape: 'primaryRow',
              versionTrust: 'comparable',
            },
            'primaryRow',
            verified.obsSeq ?? ++scope.obsSeq,
            now,
          )
          if (upserted) {
            await registerVideoTargetAndScrape(tx, scope, fgRun, upserted, [seq], true, now, 'reuse', baselineSnap)
          }
        }
        else {
          // 仅 fid 或非主行上下文 -> verifyFile 独立核实后补索引
          await enqueueJobIfAbsent(tx, {
            scopeId,
            jobKey: `${fgRun.runId}:verifyFile:${item.fid}`,
            runId: fgRun.runId,
            kind: 'verifyFile',
            targetId: item.fid,
            expectedKey: `verifyFile:${item.fid}:${effectiveParent ?? ''}`,
            provider: null,
            state: 'queued',
            priority: 2,
            attempts: 0,
            queuedAt: now,
            readyAt: now,
            fence: null,
            errorCode: null,
            updatedAt: now,
            lane: 'index',
            refreshRunId: null,
            dependsOn: [],
            claimSeq: 0,
            claim: null,
            owners: [seq],
            generation: 0,
            deadline: now + fgRun.budget.retryMs,
            resultKey: null,
            scanPage: null,
            scanKeys: [],
          })
        }

        await refreshRunAggregates(tx, fgRun, now)
        scope.changeSeq++
        await tx.put('scopes', scope)
        currentFgPending++
        needPump = true
        emittedChange = {
          changeSeq: scope.changeSeq,
          runId: fgRun.runId,
          kind: 'progress',
          fids: [],
          refreshAll: false,
          epoch: scope.epoch,
          policyRev: scope.policyRev,
        }
        ackByFid.set(item.fid, {
          fid: item.fid,
          revision: snapshot.revision,
          state: 'accepted',
          runId: fgRun.runId,
          reason: null,
          epoch: scope.epoch,
          policyRev: scope.policyRev,
          sessionId: session.sessionId,
          viewRev: snapshot.viewRev,
          paused,
          seq,
          changeSeq: scope.changeSeq,
          contextId: item.contextId,
        })
      }

      for (const item of dedupMap.values()) {
        const ack = ackByFid.get(item.fid)
        if (ack)
          results.push(ack)
      }
      return results
    })

    if (emittedChange)
      emitChange(emittedChange)
    if (readyToDeliver.length > 0)
      await deliverForegroundFids(readyToDeliver)
    if (needPump)
      schedulePump(0)

    return acks
  }

  // ======================= 公共服务方法 =======================

  const service: MediaIndexService = {
    scopeId,
    writerId,

    async init(): Promise<ScopeStatus> {
      const now = clock.now()
      const status = await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
        const scope = await ensureScopeAndLease(tx, now)
        localPauseActive = scope.userPaused
        return computeScopeStatusInTx(tx, scope)
      })
      if (status.enabled && !status.userPaused)
        schedulePump(0)
      return status
    },

    async configure(opts): Promise<ScopeStatus> {
      const now = clock.now()
      let emittedChange: Change | null = null
      const status = await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
        const scope = await ensureScopeAndLease(tx, now)
        let policyChanged = false

        if (opts.enabled !== undefined && opts.enabled !== scope.enabled) {
          scope.enabled = opts.enabled
          policyChanged = true
        }
        if (opts.rulesRev !== undefined && opts.rulesRev !== scope.rulesRev) {
          scope.rulesRev = opts.rulesRev
          policyChanged = true
        }
        if (opts.grants !== undefined) {
          const prevGrants = new Map(scope.grants.map(g => [g.provider, g]))
          const nextGrants = new Map(opts.grants.map(g => [g.provider, g]))

          /** 撤权清除受限来源数据、等待边与衍生快照 */
          const revokedProviders: string[] = []
          for (const [provider, prev] of prevGrants) {
            const next = nextGrants.get(provider)
            if (!next || (prev.browse && !next.browse) || (prev.persist && !next.persist) || (prev.batch && !next.batch))
              revokedProviders.push(provider)
          }

          if (revokedProviders.length > 0) {
            scope.fence++
            const revokedSet = new Set(revokedProviders)
            /** 清除受限来源的 sources 与等待边 */
            const allSources = await tx.listByScope('sources', scopeId)
            const removedSourceKeys = new Set<string>()
            for (const src of allSources) {
              if (revokedSet.has(src.provider)) {
                const nextGrant = nextGrants.get(src.provider)
                if (!nextGrant || !nextGrant.persist || !nextGrant.browse) {
                  await tx.delete('sources', [scopeId, src.sourceKey])
                  removedSourceKeys.add(src.sourceKey)
                }
              }
            }
            const allEdges = await tx.listByScope('edges', scopeId)
            for (const edge of allEdges) {
              if (revokedSet.has(edge.provider) && edge.state === 'waiting') {
                edge.state = 'obsolete'
                edge.reason = 'revoked'
                await tx.put('edges', edge)
              }
            }
            const allJobs = await tx.listByScope('jobs', scopeId)
            for (const job of allJobs) {
              if (job.provider && revokedSet.has(job.provider) && !isTerminalJobState(job.state)) {
                job.state = 'obsolete'
                job.claim = null
                job.errorCode = 'revoked'
                await tx.put('jobs', job)
              }
            }
            if (removedSourceKeys.size > 0) {
              const allBindings = await tx.listByScope('bindings', scopeId)
              for (const binding of allBindings) {
                if (binding.sourceKeys.some(sk => removedSourceKeys.has(sk))) {
                  binding.sourceKeys = binding.sourceKeys.filter(sk => !removedSourceKeys.has(sk))
                  binding.provenance = binding.provenance.filter(p => !removedSourceKeys.has(p.sourceKey))
                  if (binding.sourceKeys.length === 0 && binding.status === 'matched') {
                    binding.status = 'blocked'
                    binding.reason = 'revoked'
                  }
                  await tx.put('bindings', binding)
                }
              }
            }
          }

          scope.grants = opts.grants.map(g => ({ ...g, allowedFields: [...g.allowedFields] }))
          policyChanged = true
        }

        if (policyChanged) {
          scope.policyRev++
          scope.changeSeq++
          await tx.put('scopes', scope)
          emittedChange = {
            changeSeq: scope.changeSeq,
            runId: scope.activeRunId,
            kind: 'policy',
            fids: [],
            refreshAll: true,
            epoch: scope.epoch,
            policyRev: scope.policyRev,
          }
        }
        return computeScopeStatusInTx(tx, scope)
      })

      if (emittedChange) {
        emitChange(emittedChange)
        /** 权限变化立即刷新所有活跃前台视图（撤权立即遮蔽） */
        const allDemandFids = [...new Set([...demandSessions.values()].flatMap(s => [...s.items.keys()]))]
        if (allDemandFids.length > 0)
          await deliverForegroundFids(allDemandFids)
      }
      if (status.enabled && !status.userPaused)
        schedulePump(0)
      return status
    },

    async ingest(input: InboxInput): Promise<IngestResult> {
      const now = clock.now()
      let emittedChange: Change | null = null
      const result = await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
        const scope = await ensureScopeAndLease(tx, now)
        const existing = (await tx.listByScope('inbox', scopeId)).find(i => i.input.eventId === input.eventId)
        if (existing)
          return { seq: existing.seq, deduplicated: true }

        scope.inputSeq++
        const seq = scope.inputSeq
        const automatic = input.origin !== 'manual' && input.origin !== 'demand'
        const requiredRefresh: RefreshStrength = input.intent === 'full' && input.origin === 'manual' ? 'force' : 'reuse'

        const record: InboxRecord = {
          scopeId,
          seq,
          input: { ...input },
          runId: null,
          state: 'queued',
          readyAt: now,
          attempts: 0,
          errorCode: null,
          parentSeq: null,
          successorSeq: null,
          automatic,
          requiredRefresh,
        }
        await tx.put('inbox', record)

        // 若手动全量排队且当前存在未封口的后台活动轮，立即封口当前轮
        if (input.origin === 'manual' && input.intent === 'full' && scope.activeRunId) {
          const active = await tx.get('runs', [scopeId, scope.activeRunId])
          if (active && active.sealedAt === null) {
            active.sealedAt = now
            active.cutoffSeq = seq - 1
            await tx.put('runs', active)
          }
        }

        scope.changeSeq++
        await tx.put('scopes', scope)
        emittedChange = {
          changeSeq: scope.changeSeq,
          runId: scope.activeRunId,
          kind: 'progress',
          fids: [],
          refreshAll: false,
          epoch: scope.epoch,
          policyRev: scope.policyRev,
        }
        return { seq, deduplicated: false }
      })

      if (emittedChange)
        emitChange(emittedChange)
      if (!localPauseActive)
        schedulePump(0)
      return result
    },

    async start(mode, requestId, opts): Promise<ScopeStatus> {
      const now = clock.now()
      const refresh: RefreshStrength = opts?.refresh ?? (mode === 'full' ? 'force' : 'reuse')
      let emittedChange: Change | null = null

      const status = await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
        const scope = await ensureScopeAndLease(tx, now)
        const existing = (await tx.listByScope('inbox', scopeId)).find(i => i.input.requestId === requestId)
        if (!existing) {
          scope.inputSeq++
          const seq = scope.inputSeq
          const record: InboxRecord = {
            scopeId,
            seq,
            input: {
              eventId: `manual:${requestId}`,
              origin: 'manual',
              intent: mode,
              targetType: 'scope',
              targetId: null,
              parentId: null,
              observedAt: now,
              requestId,
              source: 'manual',
              generation: null,
              obsSeq: scope.obsSeq,
              versionHint: null,
            },
            runId: null,
            state: 'queued',
            readyAt: now,
            attempts: 0,
            errorCode: null,
            parentSeq: null,
            successorSeq: null,
            automatic: false,
            requiredRefresh: refresh,
          }
          await tx.put('inbox', record)

          // 若正在跑未封口轮且排队全量，立即封口当前轮
          if (mode === 'full' && scope.activeRunId) {
            const active = await tx.get('runs', [scopeId, scope.activeRunId])
            if (active && active.sealedAt === null) {
              active.sealedAt = now
              active.cutoffSeq = seq - 1
              await tx.put('runs', active)
            }
          }
          scope.changeSeq++
          await tx.put('scopes', scope)
        }

        if (!scope.userPaused && !localPauseActive && scope.enabled)
          await maybeStartNextBackgroundRun(tx, scope, now)

        emittedChange = {
          changeSeq: scope.changeSeq,
          runId: scope.activeRunId,
          kind: 'progress',
          fids: [],
          refreshAll: false,
          epoch: scope.epoch,
          policyRev: scope.policyRev,
        }
        return computeScopeStatusInTx(tx, scope)
      })

      if (emittedChange)
        emitChange(emittedChange)
      if (!status.userPaused && status.enabled)
        schedulePump(0)
      return status
    },

    async cancelQueued(requestId: string): Promise<ScopeStatus> {
      const now = clock.now()
      let emittedChange: Change | null = null
      const status = await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
        const scope = await ensureScopeAndLease(tx, now)
        const inbox = await tx.listByScope('inbox', scopeId)
        for (const item of inbox) {
          if (item.input.requestId === requestId && item.runId === null && (item.state === 'queued' || item.state === 'retry')) {
            item.state = 'cancelled'
            await tx.put('inbox', item)
            scope.changeSeq++
            await tx.put('scopes', scope)
          }
        }
        emittedChange = {
          changeSeq: scope.changeSeq,
          runId: scope.activeRunId,
          kind: 'progress',
          fids: [],
          refreshAll: false,
          epoch: scope.epoch,
          policyRev: scope.policyRev,
        }
        return computeScopeStatusInTx(tx, scope)
      })
      if (emittedChange)
        emitChange(emittedChange)
      return status
    },

    async pause(): Promise<ScopeStatus> {
      const now = clock.now()
      // 收到暂停即同步停止新的后台派发（即使持久化失败也保持本会话后台停派）
      localPauseActive = true

      // 隔离在途请求：纯后台请求中止，与活跃前台共享的请求移交所有权而不中断同一物理请求
      for (const req of inFlightRequests.values()) {
        if (req.backgroundRunId !== null) {
          req.backgroundRunId = null
          req.backgroundClaimNullified = true
          if (req.foregroundOwners.size === 0)
            req.controller.abort()
        }
      }

      let emittedChange: Change | null = null
      try {
        const status = await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
          const scope = await ensureScopeAndLease(tx, now)
          if (!scope.userPaused) {
            scope.userPaused = true
            scope.pausing = false
            scope.pauseSeq = scope.inputSeq
          }
          else {
            scope.pausing = false
          }

          if (scope.activeRunId) {
            const active = await tx.get('runs', [scopeId, scope.activeRunId])
            if (active && active.executionMode === 'background' && active.state !== 'done' && active.state !== 'partial' && active.state !== 'stopped') {
              active.state = 'paused'
              active.indexState = 'paused'
              active.scrapeState = 'paused'
              active.pauseStart = active.pauseStart ?? now
              active.updatedAt = now
              await tx.put('runs', active)

              /** 撤销该后台轮所有纯后台领取并递增 claimSeq，隔离迟到回调提交 */
              const [units, jobs] = await Promise.all([
                tx.listByPrefix('units', [scopeId, active.runId]),
                tx.listByScope('jobs', scopeId).then(all => all.filter(j => j.runId === active.runId)),
              ])
              for (const unit of units) {
                if (unit.state === 'reading' || unit.state === 'applying') {
                  unit.claimSeq++
                  unit.claim = null
                  unit.state = unit.state === 'applying' ? 'sealed' : 'queued'
                  await tx.put('units', unit)
                }
              }
              for (const job of jobs) {
                if (job.state === 'running') {
                  job.claimSeq++
                  job.claim = null
                  job.state = 'queued'
                  await tx.put('jobs', job)
                }
              }
            }
          }

          scope.changeSeq++
          await tx.put('scopes', scope)
          pauseSaveFailed = false
          emittedChange = {
            changeSeq: scope.changeSeq,
            runId: scope.activeRunId,
            kind: 'progress',
            fids: [],
            refreshAll: false,
            epoch: scope.epoch,
            policyRev: scope.policyRev,
          }
          return computeScopeStatusInTx(tx, scope)
        })
        if (emittedChange)
          emitChange(emittedChange)
        return status
      }
      catch (err) {
        if (err instanceof MediaIndexStorageError || isQuotaError(err)) {
          pauseSaveFailed = true
          /** 保持本次会话后台停派并返回最新只读状态 + pauseSaveFailed 提示 */
          const fallback = await store.transaction(ALL_STORE_TABLES, 'readonly', async (tx) => {
            const scope = await tx.get('scopes', [scopeId]) ?? createInitialScope(now)
            return computeScopeStatusInTx(tx, scope)
          })
          return { ...fallback, userPaused: true, pauseSaveFailed: true }
        }
        throw err
      }
    },

    async resume(): Promise<ScopeStatus> {
      const now = clock.now()
      let emittedChange: Change | null = null
      let finalizedEvent: CycleEvent | null = null

      const status = await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
        const scope = await ensureScopeAndLease(tx, now)
        localPauseActive = false
        pauseSaveFailed = false
        scope.userPaused = false
        scope.pausing = false
        scope.pauseSeq = null

        if (scope.activeRunId) {
          const active = await tx.get('runs', [scopeId, scope.activeRunId])
          if (active && active.state === 'paused') {
            const deltaPaused = active.pauseStart !== null ? Math.max(0, now - active.pauseStart) : 0
            active.pausedMs += deltaPaused
            active.pauseStart = null
            active.state = 'running'
            active.updatedAt = now
            // 顺延本轮各项重试截止时间（暂停冻结主动处理时间，服务端冷却仍按绝对时刻生效）
            if (deltaPaused > 0) {
              const [units, jobs] = await Promise.all([
                tx.listByPrefix('units', [scopeId, active.runId]),
                tx.listByScope('jobs', scopeId).then(all => all.filter(j => j.runId === active.runId)),
              ])
              for (const unit of units) {
                unit.deadline += deltaPaused
                await tx.put('units', unit)
              }
              for (const job of jobs) {
                job.deadline += deltaPaused
                await tx.put('jobs', job)
              }
            }

            // 恢复复用：先核对暂停期间前台已提交的合规结果；普通命中不可抵消待执行的 force 强刷！
            if (active.refresh !== 'force') {
              const [targets, bindings, allSources, jobs] = await Promise.all([
                tx.listByPrefix('targets', [scopeId, active.runId]),
                tx.listByScope('bindings', scopeId),
                tx.listByScope('sources', scopeId),
                tx.listByScope('jobs', scopeId).then(all => all.filter(j => j.runId === active.runId)),
              ])
              const bindingsByFid = new Map(bindings.map(b => [b.fid, b]))
              const sourcesByKey = new Map(allSources.map(s => [s.sourceKey, s]))
              for (const target of targets) {
                if (!target.accepted || isTerminalTargetState(target.state) || target.refresh === 'force')
                  continue
                const file = await tx.get('files', [scopeId, target.fid])
                if (!file)
                  continue
                const binding = bindingsByFid.get(target.fid)
                if (isBindingReusable({ file, binding, sourcesByKey, grants: scope.grants, now })) {
                  target.state = binding!.status === 'matched' ? 'matched' : binding!.status === 'unmatched' ? 'unmatched' : 'ambiguous'
                  await tx.put('targets', target)
                  for (const j of jobs) {
                    if (j.targetId === target.fid && !isTerminalJobState(j.state)) {
                      j.state = 'obsolete'
                      j.claim = null
                      await tx.put('jobs', j)
                    }
                  }
                }
              }
            }

            await refreshRunAggregates(tx, active, now)
            finalizedEvent = await tryFinalizeRunInTx(tx, scope, active, now)
          }
        }
        else if (scope.enabled) {
          await maybeStartNextBackgroundRun(tx, scope, now)
        }

        scope.changeSeq++
        await tx.put('scopes', scope)
        emittedChange = {
          changeSeq: scope.changeSeq,
          runId: scope.activeRunId,
          kind: 'progress',
          fids: [],
          refreshAll: false,
          epoch: scope.epoch,
          policyRev: scope.policyRev,
        }
        return computeScopeStatusInTx(tx, scope)
      })

      if (emittedChange)
        emitChange(emittedChange)
      if (finalizedEvent)
        await dispatchCycleEvents(finalizedEvent)
      if (status.enabled && !status.userPaused)
        schedulePump(0)
      return status
    },

    async stop(runId: string): Promise<ScopeStatus> {
      const now = clock.now()
      let stoppedEvent: CycleEvent | null = null
      let emittedChange: Change | null = null

      // 中止属于该后台轮的纯后台在途请求
      for (const req of inFlightRequests.values()) {
        if (req.backgroundRunId === runId) {
          req.backgroundRunId = null
          if (req.foregroundOwners.size === 0)
            req.controller.abort()
        }
      }

      const status = await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
        const scope = await ensureScopeAndLease(tx, now)
        if (scope.activeRunId !== runId)
          return computeScopeStatusInTx(tx, scope)

        const run = await tx.get('runs', [scopeId, runId])
        if (!run || run.executionMode !== 'background')
          return computeScopeStatusInTx(tx, scope)

        scope.fence++

        const [units, jobs, targets, edges, inbox] = await Promise.all([
          tx.listByPrefix('units', [scopeId, runId]),
          tx.listByScope('jobs', scopeId).then(all => all.filter(j => j.runId === runId)),
          tx.listByPrefix('targets', [scopeId, runId]),
          tx.listByPrefix('edges', [scopeId, runId]),
          tx.listByScope('inbox', scopeId).then(all => all.filter(i => i.runId === runId)),
        ])

        for (const unit of units) {
          if (!isTerminalUnitState(unit.state)) {
            unit.state = 'abandoned'
            unit.claim = null
            unit.claimSeq++
            await tx.put('units', unit)
          }
        }
        for (const job of jobs) {
          if (!isTerminalJobState(job.state)) {
            job.state = 'obsolete'
            job.claim = null
            job.claimSeq++
            await tx.put('jobs', job)
          }
        }
        for (const edge of edges) {
          if (edge.state === 'waiting') {
            edge.state = 'obsolete'
            await tx.put('edges', edge)
          }
        }

        /** 保留尚未结算的自动责任：以独立移交键派生新输入，不复用原离线完成 eventId */
        const automaticInbox = inbox.filter(i => i.automatic && i.state !== 'settled' && i.state !== 'cancelled')
        const handoffSeqByOldSeq = new Map<number, number>()
        for (const autoItem of automaticInbox) {
          scope.inputSeq++
          const newSeq = scope.inputSeq
          handoffSeqByOldSeq.set(autoItem.seq, newSeq)
          await tx.put('inbox', {
            scopeId,
            seq: newSeq,
            input: {
              ...autoItem.input,
              eventId: `handoff:${runId}:${autoItem.seq}`,
              origin: 'recovery',
              observedAt: now,
            },
            runId: null,
            state: 'queued',
            readyAt: now,
            attempts: 0,
            errorCode: null,
            parentSeq: null,
            successorSeq: null,
            automatic: true,
            requiredRefresh: autoItem.requiredRefresh,
          })
          autoItem.state = 'transferred'
          autoItem.successorSeq = newSeq
          await tx.put('inbox', autoItem)
        }
        for (const manualItem of inbox.filter(i => !i.automatic && i.state !== 'settled')) {
          manualItem.state = 'cancelled'
          await tx.put('inbox', manualItem)
        }

        for (const target of targets) {
          if (target.accepted && !isTerminalTargetState(target.state)) {
            const autoOwner = target.owners.find(seq => handoffSeqByOldSeq.has(seq))
            if (autoOwner !== undefined) {
              target.state = 'superseded'
              target.successorSeq = handoffSeqByOldSeq.get(autoOwner) ?? null
            }
            else {
              target.state = 'cancelled'
            }
            await tx.put('targets', target)
          }
        }

        await refreshRunAggregates(tx, run, now)

        scope.cycleSeq++
        const event: CycleEvent = {
          eventId: `${scopeId}:${runId}:cycle.stopped`,
          type: 'cycle.stopped',
          runId,
          cycleSeq: scope.cycleSeq,
          outcome: 'stopped',
          throughSeq: run.throughSeq,
          coverage: run.coverage,
          delta: { ...run.delta },
          work: { ...run.work },
          endedAt: now,
        }
        run.cycleSeq = scope.cycleSeq
        run.completion = event
        run.state = 'stopped'
        run.indexState = 'drained'
        run.scrapeState = 'drained'
        run.endedAt = now
        await tx.put('runs', run)

        scope.activeRunId = null
        scope.changeSeq++
        await tx.put('scopes', scope)
        stoppedEvent = event

        emittedChange = {
          changeSeq: scope.changeSeq,
          runId,
          kind: 'progress',
          fids: [],
          refreshAll: false,
          epoch: scope.epoch,
          policyRev: scope.policyRev,
        }
        return computeScopeStatusInTx(tx, scope)
      })

      if (emittedChange)
        emitChange(emittedChange)
      if (stoppedEvent)
        await dispatchCycleEvents(stoppedEvent)
      return status
    },

    async getStatus(): Promise<Snapshot> {
      const now = clock.now()
      return store.transaction(ALL_STORE_TABLES, 'readonly', async (tx) => {
        const scope = await tx.get('scopes', [scopeId]) ?? createInitialScope(now)
        const status = await computeScopeStatusInTx(tx, scope)
        return {
          epoch: scope.epoch,
          policyRev: scope.policyRev,
          changeSeq: scope.changeSeq,
          status,
          items: [],
        }
      })
    },

    async getMany(keys: readonly ReadKey[]): Promise<Snapshot> {
      const now = clock.now()
      return store.transaction(
        ['scopes', 'files', 'bindings', 'sources'],
        'readonly',
        async (tx) => {
          const scope = await tx.get('scopes', [scopeId]) ?? createInitialScope(now)
          const items: ReadItem[] = []
          for (const key of keys)
            items.push(await buildReadItemInTx(tx, scope, key, now))
          return {
            epoch: scope.epoch,
            policyRev: scope.policyRev,
            changeSeq: scope.changeSeq,
            status: null,
            items,
          }
        },
      )
    },

    openDemand(): DemandHandle {
      const sessionId = makeId('demand', ++sessionCounter, clock.now())
      const session: DemandSessionState = {
        sessionId,
        active: true,
        viewRev: 0,
        lastRevision: -1,
        fast: false,
        items: new Map(),
        deferred: new Map(),
        listeners: new Set(),
        deliveredKeys: new Map(),
      }
      demandSessions.set(sessionId, session)
      sessionTurnOrder.push(sessionId)

      return {
        sessionId,
        replace: snapshot => processDemandReplace(session, snapshot),
        onResult(callback) {
          session.listeners.add(callback)
          return () => {
            session.listeners.delete(callback)
          }
        },
        async dispose() {
          if (!session.active)
            return
          session.active = false
          session.items.clear()
          session.deferred.clear()
          session.listeners.clear()
          session.deliveredKeys.clear()
          demandSessions.delete(sessionId)
          sessionTurnOrder = sessionTurnOrder.filter(id => id !== sessionId)
          // 清理本会话对共享在途请求的引用
          for (const req of inFlightRequests.values()) {
            for (const owner of [...req.foregroundOwners]) {
              if (owner.startsWith(`session:${sessionId}`))
                req.foregroundOwners.delete(owner)
            }
            if (localPauseActive && req.foregroundOwners.size === 0 && req.backgroundRunId === null)
              req.controller.abort()
          }
        },
      }
    },

    subscribe(callback) {
      changeListeners.add(callback)
      return () => {
        changeListeners.delete(callback)
      }
    },

    onCycle(afterSeq, callback, consumerId = `consumer-${cycleListeners.size + 1}`) {
      const entry: CycleListenerEntry = { consumerId, afterSeq, callback }
      cycleListeners.add(entry)
      // 立即按持久游标重放未消费事件
      void dispatchCycleEvents()
      return () => {
        cycleListeners.delete(entry)
      }
    },

    async clearLocal(): Promise<ScopeStatus> {
      const now = clock.now()
      // 同步关闭所有在途请求与内存缓存
      for (const req of inFlightRequests.values())
        req.controller.abort()
      inFlightRequests.clear()
      pickCodeCache.clear()
      localPauseActive = false
      pauseSaveFailed = false

      const prior = await store.transaction(['scopes'], 'readonly', tx => tx.get('scopes', [scopeId]))
      await store.clearScope(scopeId)

      const fresh = createInitialScope(now)
      fresh.epoch = Math.max(identity.getEpoch(), (prior?.epoch ?? 0) + 1)
      fresh.fence = (prior?.fence ?? 0) + 1
      fresh.policyRev = (prior?.policyRev ?? 0) + 1
      fresh.changeSeq = (prior?.changeSeq ?? 0) + 1
      fresh.grants = prior?.grants ?? []
      fresh.enabled = prior?.enabled ?? false

      const status = await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
        await tx.put('scopes', fresh)
        return computeScopeStatusInTx(tx, fresh)
      })

      emitChange({
        changeSeq: fresh.changeSeq,
        runId: null,
        kind: 'reset',
        fids: [],
        refreshAll: true,
        epoch: fresh.epoch,
        policyRev: fresh.policyRev,
      })
      return status
    },

    async notifyOfflineObservation(payload): Promise<void> {
      const now = clock.now()
      let needPump = false
      let emittedChange: Change | null = null

      await store.transaction(ALL_STORE_TABLES, 'readwrite', async (tx) => {
        const scope = await ensureScopeAndLease(tx, now)
        const existing = (await tx.listByPrefix('tasks', [scopeId, payload.taskKey]))
          .sort((a, b) => b.generation - a.generation)
        const latest = existing[0]
        let generation = latest ? latest.generation : 1
        if (latest && (payload.evidence === 'submission' || payload.evidence === 'restart'))
          generation = latest.generation + 1

        const baseRec: TaskRecord = (latest && latest.generation === generation)
          ? {
              ...latest,
              status: payload.status,
              failed: payload.status === -1 || (payload.status === 2 && payload.move === -1) || payload.displayStatus === 'failed' || payload.displayStatus === 'forbidden',
              move: payload.move,
              moveCount: payload.moveCount ?? latest.moveCount,
              displayStatus: payload.displayStatus ?? latest.displayStatus,
              cid: payload.cid ?? latest.cid,
              addedRaw: payload.addedRaw ?? latest.addedRaw,
              updatedRaw: payload.updatedRaw ?? latest.updatedRaw,
              landingKind: payload.landingKind ?? latest.landingKind,
              expected: payload.expected !== undefined ? payload.expected : latest.expected,
              expectedCount: payload.expectedCount !== undefined ? payload.expectedCount : latest.expectedCount,
              baseline: payload.baseline !== undefined ? payload.baseline : latest.baseline,
            }
          : {
              scopeId,
              taskKey: payload.taskKey,
              generation,
              evidence: payload.evidence,
              addedRaw: payload.addedRaw ?? null,
              updatedRaw: payload.updatedRaw ?? null,
              status: payload.status,
              failed: payload.status === -1 || (payload.status === 2 && payload.move === -1) || payload.displayStatus === 'failed' || payload.displayStatus === 'forbidden',
              move: payload.move,
              moveCount: payload.moveCount ?? null,
              displayStatus: payload.displayStatus ?? null,
              cid: payload.cid,
              landingKind: payload.landingKind ?? (payload.cid ? 'shared' : 'unknown'),
              state: 'tracking',
              completionSeq: null,
              observation: 0,
              baseline: payload.baseline ?? null,
              expected: payload.expected ?? null,
              expectedCount: payload.expectedCount ?? null,
              observed: [],
              confirmed: [],
              errorCode: null,
              readyAt: null,
            }

        const isCompletedCandidate = baseRec.status === 2 && baseRec.move === 1 && !baseRec.failed
          && (!baseRec.displayStatus || baseRec.displayStatus === 'finished')

        if (isCompletedCandidate && baseRec.completionSeq === null) {
          const eventId = `${scopeId}:offline:${payload.taskKey}:${generation}:complete`
          const dup = (await tx.listByScope('inbox', scopeId)).find(i => i.input.eventId === eventId)
          if (!dup) {
            scope.inputSeq++
            const seq = scope.inputSeq
            await tx.put('inbox', {
              scopeId,
              seq,
              input: {
                eventId,
                origin: 'offline',
                intent: 'targeted',
                targetType: 'offlineTask',
                targetId: payload.taskKey,
                parentId: baseRec.cid,
                observedAt: now,
                requestId: null,
                source: 'offline',
                generation,
                obsSeq: scope.obsSeq,
                versionHint: null,
              },
              runId: null,
              state: 'queued',
              readyAt: now,
              attempts: 0,
              errorCode: null,
              parentSeq: null,
              successorSeq: null,
              automatic: true,
              requiredRefresh: 'reuse',
            })
            baseRec.completionSeq = seq
            baseRec.state = 'verifying'
            scope.changeSeq++
            needPump = !scope.userPaused && !localPauseActive
            emittedChange = {
              changeSeq: scope.changeSeq,
              runId: scope.activeRunId,
              kind: 'progress',
              fids: [],
              refreshAll: false,
              epoch: scope.epoch,
              policyRev: scope.policyRev,
            }
          }
        }
        else if (baseRec.status === 2 && baseRec.move === 2) {
          baseRec.state = 'partialSave'
        }
        else if (baseRec.failed) {
          baseRec.state = 'failed'
        }

        await tx.put('tasks', baseRec)
        await tx.put('scopes', scope)
      })

      if (emittedChange)
        emitChange(emittedChange)
      if (needPump)
        schedulePump(0)
    },

    async invalidateSession(reason: ErrorCode = 'auth'): Promise<void> {
      for (const req of inFlightRequests.values())
        req.controller.abort()
      inFlightRequests.clear()
      pickCodeCache.clear()

      let emittedChange: Change | null = null
      await store.transaction(['scopes'], 'readwrite', async (tx) => {
        const scope = await tx.get('scopes', [scopeId])
        if (!scope)
          return
        scope.epoch = Math.max(scope.epoch + 1, identity.getEpoch())
        scope.fence++
        scope.blockCode = reason
        scope.changeSeq++
        await tx.put('scopes', scope)
        emittedChange = {
          changeSeq: scope.changeSeq,
          runId: null,
          kind: 'reset',
          fids: [],
          refreshAll: true,
          epoch: scope.epoch,
          policyRev: scope.policyRev,
        }
      })

      if (emittedChange)
        emitChange(emittedChange)
      const allDemandFids = [...new Set([...demandSessions.values()].flatMap(s => [...s.items.keys()]))]
      if (allDemandFids.length > 0)
        await deliverForegroundFids(allDemandFids)
    },

    step: runStep,

    async drain(maxSteps = 500): Promise<number> {
      let count = 0
      while (count < maxSteps && !isDisposed()) {
        const progressed = await runStep()
        if (!progressed)
          break
        count++
      }
      return count
    },

    dispose(): void {
      disposed = true
      if (pumpTimer !== null) {
        clock.clearTimeout(pumpTimer)
        pumpTimer = null
      }
      unsubBroadcast?.()
      unsubBroadcast = null
      for (const req of inFlightRequests.values())
        req.controller.abort()
      inFlightRequests.clear()
      for (const session of demandSessions.values()) {
        session.active = false
        session.listeners.clear()
      }
      demandSessions.clear()
      changeListeners.clear()
      cycleListeners.clear()
      pickCodeCache.clear()
    },
  }

  return service
}

// 扩展 InFlightRequest 内部标记类型（避免 any）
declare module './service.ts' {}
interface InFlightRequest {
  backgroundClaimNullified?: boolean
}
