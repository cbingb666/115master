import type { MovieSourceId, TmdbQuery } from '@115master/movie-source'
import type {
  BindingRecord,
  Counts,
  Delta,
  FileRecord,
  FolderRecord,
  Grant,
  Identity,
  LocalMode,
  RunRecord,
  ScopeRecord,
  ScopeStatus,
  SourceRecord,
  Status,
  TargetDelta,
  TargetRecord,
  UnitRecord,
  WorkCounts,
} from './types.ts'
import {
  createEmptyCounts,
  createEmptyDelta,
  createEmptyWorkCounts,
} from './types.ts'

export function computeLibraryCounts(
  files: readonly FileRecord[],
  bindingsByFid: ReadonlyMap<string, BindingRecord>,
): {
  statuses: Counts
  suspect: number
  hidden: number
  removed: number
  uncertain: number
} {
  const statuses = createEmptyCounts()
  let suspect = 0
  let hidden = 0
  let removed = 0
  let uncertain = 0

  for (const file of files) {
    if (file.kind === 'uncertain') {
      if (file.presence === 'active')
        uncertain++
      else if (file.presence === 'suspect')
        suspect++
      else if (file.presence === 'hidden')
        hidden++
      else if (file.presence === 'removed')
        removed++
      continue
    }
    if (file.kind !== 'video')
      continue

    if (file.presence === 'suspect') {
      suspect++
      continue
    }
    if (file.presence === 'hidden') {
      hidden++
      continue
    }
    if (file.presence === 'removed') {
      removed++
      continue
    }

    /** active video */
    const binding = bindingsByFid.get(file.fid)
    if (!binding) {
      statuses.pending++
    }
    else {
      statuses[binding.status]++
    }
  }

  return { statuses, suspect, hidden, removed, uncertain }
}

/** 严格守恒的本轮目标计数：processed = 8 类终态之和，accepted = queued + running + waiting + processed。 */
export function computeWorkCounts(targets: readonly TargetRecord[]): WorkCounts {
  const counts = createEmptyWorkCounts()
  for (const target of targets) {
    if (!target.accepted)
      continue
    counts.accepted++
    switch (target.state) {
      case 'queued':
        counts.queued++
        break
      case 'running':
        counts.running++
        break
      case 'waiting':
        counts.waiting++
        break
      case 'matched':
        counts.matched++
        counts.processed++
        break
      case 'unmatched':
        counts.unmatched++
        counts.processed++
        break
      case 'ambiguous':
        counts.ambiguous++
        counts.processed++
        break
      case 'failed':
        counts.failed++
        counts.processed++
        break
      case 'partial':
        counts.partial++
        counts.processed++
        break
      case 'skipped':
        counts.skipped++
        counts.processed++
        break
      case 'superseded':
        counts.superseded++
        counts.processed++
        break
      case 'cancelled':
        counts.cancelled++
        counts.processed++
        break
      default:
        counts.queued++
        break
    }
  }
  return counts
}

/** 根据轮前基线与当前最新存在性/版本计算互斥 Delta，每 fid 只计一项。 */
export function computeTargetDelta(
  baselineRev: number | null,
  baselinePresence: FileRecord['presence'] | null,
  current: FileRecord | undefined,
): TargetDelta {
  if (!current)
    return 'pending'
  if (current.presence === 'removed')
    return 'removed'
  if (current.presence === 'hidden')
    return 'hidden'
  if (current.presence === 'suspect')
    return 'suspect'
  if (baselineRev === null)
    return 'added'
  if (baselinePresence !== 'active' || current.fileRev !== baselineRev)
    return 'updated'
  return 'unchanged'
}

export function computeRunDelta(targets: readonly TargetRecord[]): Delta {
  const delta = createEmptyDelta()
  for (const target of targets) {
    switch (target.delta) {
      case 'added':
        delta.added++
        break
      case 'updated':
        delta.updated++
        break
      case 'unchanged':
        delta.unchanged++
        break
      case 'suspect':
        delta.suspect++
        break
      case 'removed':
        delta.removed++
        break
      case 'hidden':
        delta.hidden++
        break
      default:
        break
    }
  }
  return delta
}

/** 构造无歧义的输入依赖键（区分未知 null、空串与 0）。 */
export function buildInputKey(params: {
  fid: string
  parentId: string
  fileRev: number
  rulesRev: string
  identity: Identity | null
  localMode: LocalMode
  membersRev: number | null
  nfoId: string | null
  nfoRev: number | null
  artIds: readonly string[]
  artRevs: readonly number[]
  policyRev: number
  providers: readonly string[]
}): string {
  return JSON.stringify([
    'ik2',
    params.fid,
    params.parentId,
    params.fileRev,
    params.rulesRev,
    params.identity ? [params.identity.kind, params.identity.value, params.identity.strength, params.identity.ruleRev] : null,
    params.localMode,
    params.membersRev,
    params.nfoId,
    params.nfoRev,
    params.artIds,
    params.artRevs,
    params.policyRev,
    params.providers,
  ])
}

/** 构造无歧义的共享在线来源查询键：含范围、策略、规则、来源配置、严格模式、完整查询、允许字段与刷新代次。 */
export function buildSharedLookupKey(params: {
  scopeId: string
  provider: MovieSourceId
  configRev: string
  rulesRev: string
  strict: true
  code?: string
  tmdb?: TmdbQuery
  durationSec: number | null
  allowedFields: readonly string[]
  refreshRunId: string | null
  generation: number
  weakFid?: string | null
}): string {
  const queryTuple = params.tmdb
    ? ('id' in params.tmdb
        ? ['tmdb-id', params.tmdb.id]
        : ['tmdb-title', params.tmdb.title, params.tmdb.englishTitle ?? null, params.tmdb.year ?? null])
    : ['code', params.code ?? null]

  return JSON.stringify([
    'lk2',
    params.scopeId,
    params.provider,
    params.configRev,
    params.rulesRev,
    params.strict,
    queryTuple,
    params.provider === 'StashDB' || params.provider === 'ThePornDB' ? params.durationSec : null,
    [...params.allowedFields].sort(),
    params.refreshRunId ? ['force', params.refreshRunId] : ['gen', params.generation],
    params.weakFid ?? null,
  ])
}

/** 获取同时允许批量查询与持久保存的有序外部来源列表。 */
export function getPersistableOnlineGrants(grants: readonly Grant[]): Grant[] {
  return grants
    .filter(g => g.provider !== 'drive' && g.provider !== 'local' && g.provider !== 'nfo' && g.batch && g.persist)
    .sort((a, b) => a.order - b.order)
}

export function getLocalGrant(grants: readonly Grant[]): Grant | undefined {
  return grants.find(g => g.provider === 'local' || g.provider === 'nfo')
}

export function getDriveGrant(grants: readonly Grant[]): Grant | undefined {
  return grants.find(g => g.provider === 'drive')
}

export function isLocalSidecarPermitted(grants: readonly Grant[]): boolean {
  const local = getLocalGrant(grants)
  return Boolean(local?.batch && local?.persist)
}

export function isDriveIndexPermitted(grants: readonly Grant[]): boolean {
  const drive = getDriveGrant(grants)
  return Boolean(drive?.batch && drive?.persist)
}

/** 校验现存 Binding 在当前授权、文件版本、规则和有效期内是否仍合规可复用。 */
export function isBindingReusable(params: {
  file: FileRecord
  binding: BindingRecord | undefined
  sourcesByKey: ReadonlyMap<string, SourceRecord>
  grants: readonly Grant[]
  now: number
  expectedInputKey?: string
}): boolean {
  const { file, binding, sourcesByKey, grants, now, expectedInputKey } = params
  if (!binding)
    return false
  if (file.presence !== 'active')
    return false
  if (binding.fileRev !== file.fileRev || binding.parentId !== file.parentId)
    return false
  if (binding.status === 'pending' || binding.status === 'failed' || binding.status === 'blocked')
    return false
  if (binding.stale)
    return false
  if (expectedInputKey && binding.inputKey !== expectedInputKey)
    return false

  const grantMap = new Map(grants.map(g => [g.provider, g]))
  for (const key of binding.sourceKeys) {
    const src = sourcesByKey.get(key)
    if (!src)
      return false
    const grant = src.provider === 'nfo' || src.provider === 'local'
      ? (grantMap.get('nfo') ?? grantMap.get('local'))
      : grantMap.get(src.provider)
    if (!grant || !grant.browse)
      return false
    if (src.expiresAt !== null && src.expiresAt <= now)
      return false
  }
  return true
}

export function buildStatusObject(params: {
  scope: ScopeRecord
  run: RunRecord
  units: readonly UnitRecord[]
  targets: readonly TargetRecord[]
  folders: readonly FolderRecord[]
  statuses: Counts
  waitingInputs: number
}): Status {
  const { scope, run, units, targets, statuses, waitingInputs } = params

  const videoUnit = units.find(u => u.unitId === 'videos')
  const reported = videoUnit ? videoUnit.total : null
  const listed = videoUnit && videoUnit.state !== 'abandoned' ? videoUnit.uniqueRows : 0

  let discovered = 0
  let targeted = 0
  for (const t of targets) {
    if (t.discovered)
      discovered++
    if (t.targeted)
      targeted++
  }

  const dirUnits = units.filter(u => u.purpose === 'siblings' || u.purpose === 'tree')
  const discoveryDone = !videoUnit || videoUnit.state === 'sealed' || videoUnit.state === 'applied'
  const foldersTotal = dirUnits.length > 0 && discoveryDone ? dirUnits.length : (dirUnits.length > 0 ? null : 0)
  const foldersDone = dirUnits.filter(u => u.state === 'applied' && u.coveredSeq >= u.dirtySeq).length

  return {
    runId: run.runId,
    state: run.state,
    stage: run.stage,
    coverage: run.coverage,
    reported,
    discovered,
    foldersTotal,
    foldersDone,
    statuses,
    delta: run.delta,
    lastListAt: scope.lastListAt,
    lastVerifiedAt: scope.lastVerifiedAt,
    lastSidecarAt: scope.lastSidecarAt,
    resumeAt: run.resumeAt,
    blockCode: run.blockCode ?? scope.blockCode,
    changeSeq: scope.changeSeq,
    indexState: run.indexState,
    scrapeState: run.scrapeState,
    work: run.work,
    waitingInputs,
    userPaused: scope.userPaused,
    listed,
    targeted,
    gaps: [...run.gaps],
    mode: run.mode,
    refresh: run.refresh,
    origin: run.origin,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    outcome: run.completion?.outcome ?? null,
    requestId: run.requestId,
  }
}

export type SidebarStatusTone = 'idle' | 'active' | 'paused' | 'warning' | 'error' | 'done'

export interface SidebarStatusView {
  priority: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9
  label: string
  tone: SidebarStatusTone
}

/** 04-panel.md §1 精确 9 级优先顺序映射（网盘容量正下方状态行唯一文案）。 */
export function deriveSidebarStatus(status: ScopeStatus, justFinished = false): SidebarStatusView {
  // 1. 未启用
  if (!status.enabled)
    return { priority: 1, label: '刮削未启用', tone: 'idle' }

  /** 2. 需重新登录、存储不足等必须处理的问题 */
  const blockCode = status.blockCode ?? status.active?.blockCode ?? null
  if (blockCode === 'auth' || blockCode === 'quota' || blockCode === 'storage' || blockCode === 'permission' || blockCode === 'challenge')
    return { priority: 2, label: '刮削需处理', tone: 'error' }

  // 3. 正在保存进度 / 用户已暂停
  if (status.pausing)
    return { priority: 3, label: '正在暂停后台', tone: 'paused' }
  if (status.userPaused)
    return { priority: 3, label: '后台刮削已暂停', tone: 'paused' }

  const active = status.active
  if (active) {
    // 4. 任一文件正在实际刮削，包括同时索引
    if (active.scrapeState === 'running' || active.work.running > 0)
      return { priority: 4, label: '正在刮削', tone: 'active' }

    // 5. 有可推进的索引、排队或配套依赖
    if (
      active.indexState === 'running'
      || active.indexState === 'queued'
      || active.scrapeState === 'queued'
      || active.work.queued > 0
    ) {
      return { priority: 5, label: '正在准备刮削', tone: 'active' }
    }

    // 6. 无可执行工作，只剩冷却或可重试等待
    if (active.indexState === 'waiting' || active.scrapeState === 'waiting' || active.work.waiting > 0)
      return { priority: 6, label: '刮削等待重试', tone: 'warning' }
  }

  if (status.waitingInputs > 0)
    return { priority: 5, label: '正在准备刮削', tone: 'active' }

  /** 7. 两边结束但仍有失败、缺口 */
  const latest = status.latest
  if (latest && (latest.outcome === 'partial' || latest.gaps.length > 0 || latest.work.failed > 0 || latest.work.partial > 0))
    return { priority: 7, label: '刮削部分完成', tone: 'warning' }

  // 8. 刚成功结束一轮
  if (justFinished && latest && (latest.outcome === 'success' || latest.outcome === 'noChanges'))
    return { priority: 8, label: '刮削完成', tone: 'done' }

  // 9. 常驻监听，无活跃任务
  return { priority: 9, label: '刮削待命', tone: 'idle' }
}
