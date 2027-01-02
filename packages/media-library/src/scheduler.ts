import type { FileIndexReader, FileUid, IndexedEntry, SourceId } from '@115master/file-index'
import type { MediaCategory, MediaIdentity } from '@115master/movie-code'
import type {
  MovieSourceId,
  ScrapableMediaCategory,
  ScrapeInput,
  ScrapeOutcome,
  ScrapePolicy,
  ScrapePriority,
  ScraperEngine,
  SourceHealthSnapshot,
} from '@115master/movie-source'
import type {
  FileCapabilitiesPort,
  ForegroundLookupResult,
  LibraryClockPort,
  ManualOverride,
  MediaBinding,
  MediaKey,
  MediaLibraryStore,
  MediaRecordRow,
} from './types.ts'
import { EPISODE_PATTERN, identifyMedia } from '@115master/movie-code'
import {
  fileStem,
  getEffectiveCategorySources,
  getMemberFlowPolicy,
  getMovieSourceMeta,
  MAX_NFO_BYTES,
} from '@115master/movie-source'
import { buildDedupeQueryKey, buildMediaRecordFromResult } from './recordBuilder.ts'
import {
  createMediaKey,
  DEFAULT_FILE_BACKOFF_SCHEDULE_MS,
  DEFAULT_MAX_AUTO_RETRIES,
} from './types.ts'
import {
  canScheduleAutoRetry,
  cloneBinding,
  createAbortError,
  extractPathParentNames,
  identifyLibraryFile,
  isAutoRetryScheduled,
  isSameContentHash,
} from './utils.ts'

export const DEFAULT_BACKGROUND_TICK_DELAY_MS = 50
export const DEFAULT_MAX_BACKGROUND_CONCURRENCY = 24
export const DEFAULT_FOREGROUND_TIMEOUT_MS = 5000
const MIN_COOLDOWN_SLEEP_MS = 1000
const DEFAULT_COOLDOWN_SLEEP_MS = 60_000
const QUEUE_TIMEOUT_BACKOFF_MIN_MS = 15_000
const QUEUE_TIMEOUT_BACKOFF_MAX_MS = 60_000
const QUEUE_TIMEOUT_JITTER_RATIO = 0.2

interface BackgroundQueueItem {
  fileUid: FileUid
  priority: Extract<ScrapePriority, 2 | 3>
  enqueuedAt: number
  notBeforeMs?: number
  allowLibreDmmLookup?: boolean
}

interface ActiveBackgroundTask {
  item: BackgroundQueueItem
  controller: AbortController
  category?: ScrapableMediaCategory
  primarySource?: MovieSourceId
  dedupeKey?: string
}

interface SharedDedupeRun {
  policyVersion: number
  controller: AbortController
  subscribers: Set<AbortSignal>
  promise: Promise<{
    outcome: ScrapeOutcome
    record?: MediaRecordRow
    startedAtMs: number
  }>
}

export interface MediaScrapeSchedulerOptions {
  indexReader: FileIndexReader
  store: MediaLibraryStore
  scraper: ScraperEngine
  clock: LibraryClockPort
  getPolicy: () => ScrapePolicy
  capabilitiesFor?: (sourceId: SourceId) => FileCapabilitiesPort | undefined
  resolveParentDirNames?: (
    sourceId: SourceId,
    parentNativeId: string,
    signal: AbortSignal,
  ) => Promise<readonly string[] | undefined>
  isBackgroundAllowed: () => boolean
  onProgressChanged?: () => void
  onRecordUpdated?: (event: { fileUid: FileUid, mediaKey?: MediaKey }) => void
  backgroundTickDelayMs?: number
  maxBackgroundConcurrency?: number
  foregroundTimeoutMs?: number
  fileBackoffScheduleMs?: readonly number[]
  getRetryLimit?: () => number
  canResumeSource?: () => boolean
  maxAutoRetries?: number
  random?: () => number
}

export interface MediaScrapeScheduler {
  enqueueBackground: (
    fileUids: readonly FileUid[],
    priority: Extract<ScrapePriority, 2 | 3>,
    options?: {
      notBeforeMs?: number
      categories?: ReadonlyMap<FileUid, MediaCategory>
      dedupeKeys?: ReadonlyMap<FileUid, string>
      libreDmmLookups?: ReadonlySet<FileUid>
    },
  ) => void
  removeFromBackground: (fileUids: readonly FileUid[]) => void
  loadPendingFromStore: () => Promise<number>
  pauseBackground: () => void
  resumeBackground: () => void
  kickBackground: () => void
  onPolicyUpdated: (policy: ScrapePolicy, affectedCategories: readonly ScrapableMediaCategory[]) => Promise<number>
  retryItems: (fileUids: readonly FileUid[], priority?: Extract<ScrapePriority, 2 | 3>) => Promise<number>
  retryAllFailed: () => Promise<number>
  requestForeground: (
    binding: MediaBinding,
    priority: Extract<ScrapePriority, 0 | 1>,
    options?: { parentDirNames?: readonly string[], signal?: AbortSignal },
  ) => Promise<ForegroundLookupResult>
  /** 等待当前在途前台刮削全部结束（不会自动取消；供清空影库前配合 clearQueues 使用） */
  waitForForeground: () => Promise<void>
  clearQueues: () => void
  dispose: () => void
}

function isScrapableCategory(category: string): category is ScrapableMediaCategory {
  return category === 'movie' || category === 'tv_episode' || category === 'anime' || category === 'jav_code'
}

function shouldInjectOshash(
  category: string,
  policy: ScrapePolicy,
  capabilities: FileCapabilitiesPort | undefined,
): boolean {
  if (!capabilities?.oshash || !isScrapableCategory(category))
    return false
  const enabledSet = policy.categoryEnabled ?? new Set(policy.enabledSources)
  const effectiveSources = getEffectiveCategorySources(category, policy.categoryOrders, enabledSet)
  return effectiveSources.some(id => getMovieSourceMeta(id).capabilities.includes('oshash'))
}

export async function findMatchingSidecarNfo(
  indexReader: FileIndexReader,
  target: Pick<MediaBinding, 'fileUid' | 'sourceId'> & { fileName: string, parentNativeId: string | null },
): Promise<IndexedEntry | undefined> {
  const nfos = await indexReader.listSiblings(
    { sourceId: target.sourceId, parentNativeId: target.parentNativeId },
    ['nfo'],
  )
  if (!nfos.length)
    return undefined
  const targetStem = fileStem(target.fileName)
  const exact = nfos.find(item => fileStem(item.name) === targetStem)
  if (exact)
    return exact
  const movieNfo = nfos.find(item => item.name.toLowerCase() === 'movie.nfo')
  if (!movieNfo)
    return undefined
  const videos = await indexReader.listSiblings(
    { sourceId: target.sourceId, parentNativeId: target.parentNativeId },
    ['video'],
  )
  if (videos.length === 1 && videos[0]?.uid === target.fileUid)
    return movieNfo
  return undefined
}

function isValidRecordYear(year: number | undefined): year is number {
  return typeof year === 'number' && Number.isInteger(year) && year >= 1000 && year <= 9999
}

function needsParentDirContext(identity: MediaIdentity['parsed'], fileName?: string): boolean {
  if (identity.category === 'unknown') {
    if (identity.title)
      return false
    return identity.season !== undefined
      || (identity.episode !== undefined && Boolean(fileName && EPISODE_PATTERN.test(fileName)))
  }
  if (identity.category !== 'movie' && identity.category !== 'tv_episode' && identity.category !== 'anime')
    return false
  if (!identity.title)
    return true
  if (identity.year === undefined)
    return true
  const episodic = identity.category === 'tv_episode'
    || (identity.category === 'anime' && identity.episode !== undefined)
  return episodic && identity.season === undefined
}

function buildScrapeIdentity(
  binding: MediaBinding,
  override: ManualOverride | undefined,
  parentDirNames?: readonly string[],
): MediaIdentity {
  const effectiveParents = parentDirNames?.length
    ? parentDirNames
    : extractPathParentNames(binding.fileSnapshot.path)

  if (override?.mode === 'custom_query') {
    const syntheticName = override.customTitle?.trim()
      ? `${override.customTitle.trim()}${override.customYear ? `.${override.customYear}` : ''}.mkv`
      : binding.fileSnapshot.name
    const base = identifyMedia({
      filename: syntheticName,
      parentDirName: effectiveParents?.[0],
      parentDirNames: effectiveParents,
    })
    const extIds = override.externalIds
    const mergedExplicitIds = {
      ...base.parsed.explicitIds,
      ...(extIds?.douban ? { douban: extIds.douban } : {}),
      ...(extIds?.imdb ? { imdb: extIds.imdb } : {}),
      ...(extIds?.tmdb ? { tmdb: extIds.tmdb } : {}),
    }
    const hasExplicitIds = Object.keys(mergedExplicitIds).length > 0
    const nextCategory = extIds?.javCode
      ? 'jav_code'
      : base.parsed.category === 'unknown' && (override.customTitle || hasExplicitIds)
        ? 'movie'
        : base.parsed.category
    const nextTmdbId = extIds?.tmdb ? Number.parseInt(extIds.tmdb, 10) : Number.NaN
    return {
      ...base,
      ...(extIds?.javCode ? { code: extIds.javCode.toUpperCase() } : {}),
      ...(Number.isInteger(nextTmdbId) && nextTmdbId > 0
        ? {
            tmdb: {
              id: nextTmdbId,
              mediaType: nextCategory === 'tv_episode' ? 'tv' : 'movie',
            },
            tmdbIds: [...new Set([...base.tmdbIds, String(nextTmdbId)])],
          }
        : {}),
      parsed: {
        ...base.parsed,
        category: nextCategory,
        ...(override.customTitle?.trim() ? { title: override.customTitle.trim() } : {}),
        ...(override.customYear !== undefined ? { year: override.customYear } : {}),
        ...(extIds?.javCode ? { javCode: extIds.javCode.toUpperCase() } : {}),
        ...(hasExplicitIds ? { explicitIds: mergedExplicitIds } : {}),
      },
    }
  }

  return identifyLibraryFile({
    filename: binding.fileSnapshot.name,
    parentDirName: effectiveParents?.[0],
    parentDirNames: effectiveParents,
    duration: binding.derived?.stream?.info.durationSec,
  })
}

export function createMediaScrapeScheduler(options: MediaScrapeSchedulerOptions): MediaScrapeScheduler {
  const {
    indexReader,
    store,
    scraper,
    clock,
    getPolicy,
    capabilitiesFor,
    resolveParentDirNames,
    isBackgroundAllowed,
    onProgressChanged,
    onRecordUpdated,
  } = options

  const backgroundTickDelayMs = options.backgroundTickDelayMs ?? DEFAULT_BACKGROUND_TICK_DELAY_MS
  const maxBackgroundConcurrency = Math.max(1, Math.floor(options.maxBackgroundConcurrency ?? DEFAULT_MAX_BACKGROUND_CONCURRENCY))
  const foregroundTimeoutMs = options.foregroundTimeoutMs ?? DEFAULT_FOREGROUND_TIMEOUT_MS
  const fileBackoffScheduleMs = options.fileBackoffScheduleMs?.length
    ? options.fileBackoffScheduleMs
    : DEFAULT_FILE_BACKOFF_SCHEDULE_MS
  const retryLimit = () => options.getRetryLimit?.() ?? options.maxAutoRetries ?? DEFAULT_MAX_AUTO_RETRIES
  const random = options.random ?? (() => Math.random())

  const bgQueue = new Map<FileUid, BackgroundQueueItem>()
  const categoryByUid = new Map<FileUid, MediaCategory>()
  const dedupeKeyByUid = new Map<FileUid, string>()
  const categoryCooldownUntil = new Map<ScrapableMediaCategory, number>()
  const activeBgTasks = new Map<FileUid, ActiveBackgroundTask>()
  const activeFgSources = new Map<MovieSourceId, number>()
  const inFlightByDedupeKey = new Map<string, SharedDedupeRun>()
  const inFlightByUid = new Map<FileUid, Promise<ForegroundLookupResult>>()
  const foregroundControllers = new Map<FileUid, AbortController>()
  const FOREGROUND_CANCELLED = Symbol('media-library-foreground-cancelled')
  let foregroundGeneration = 0
  let queueClearGeneration = 0
  const resolvedParentNamesByDir = new Map<string, readonly string[]>()
  const parentDirInFlight = new Map<string, {
    controller: AbortController
    subscribers: Set<AbortSignal>
    promise: Promise<readonly string[] | undefined>
  }>()
  const failedWaitKeyByUid = new Map<FileUid, string>()
  const failedUidsByBucket = new Map<string, Set<FileUid>>()

  function addFailedWait(uid: FileUid, key: string): void {
    failedWaitKeyByUid.set(uid, key)
    const bucket = dedupeCompatibilityBucket(key)
    if (!bucket)
      return
    let set = failedUidsByBucket.get(bucket)
    if (!set) {
      set = new Set<FileUid>()
      failedUidsByBucket.set(bucket, set)
    }
    set.add(uid)
  }

  function removeFailedWait(uid: FileUid): void {
    const key = failedWaitKeyByUid.get(uid)
    if (key === undefined)
      return
    failedWaitKeyByUid.delete(uid)
    const bucket = dedupeCompatibilityBucket(key)
    if (!bucket)
      return
    const set = failedUidsByBucket.get(bucket)
    if (!set)
      return
    set.delete(uid)
    if (set.size === 0)
      failedUidsByBucket.delete(bucket)
  }

  function recordCompatibleWithIdentity(
    record: MediaRecordRow,
    identity: MediaIdentity['parsed'],
  ): boolean {
    const recordKey = record.dedupeQueryKey
    if (!recordKey)
      return false
    const directKey = buildDedupeQueryKey(identity)
    if (directKey && directKey === recordKey)
      return true
    if (identity.year === undefined && isValidRecordYear(record.year)) {
      const yearKey = buildDedupeQueryKey({ ...identity, year: record.year })
      if (yearKey && yearKey === recordKey)
        return true
    }
    if (identity.year !== undefined) {
      const withoutYearKey = buildDedupeQueryKey({ ...identity, year: undefined })
      if (withoutYearKey && withoutYearKey === recordKey)
        return true
    }
    return false
  }

  function dedupeCompatibilityBucket(key: string | undefined): string | undefined {
    if (!key)
      return undefined
    if (!key.startsWith('movie:') && !key.startsWith('tv:') && !key.startsWith('anime:'))
      return key
    let rest = key
    let seasonSuffix = ''
    const seasonMatch = /:s\d+$/.exec(rest)
    if (seasonMatch) {
      seasonSuffix = seasonMatch[0]
      rest = rest.slice(0, -seasonSuffix.length)
    }
    const lastColon = rest.lastIndexOf(':')
    if (lastColon >= 0) {
      const yearPart = rest.slice(lastColon + 1)
      if (yearPart === '' || /^\d{4}$/.test(yearPart))
        rest = rest.slice(0, lastColon)
    }
    return `${rest}${seasonSuffix}`
  }

  function buildDedupeLookupPrefix(identity: MediaIdentity['parsed']): string | undefined {
    if (identity.year !== undefined)
      return undefined
    if (identity.explicitIds?.douban || identity.explicitIds?.imdb || identity.explicitIds?.tmdb)
      return undefined
    if (identity.category === 'jav_code')
      return undefined
    const key = buildDedupeQueryKey({ ...identity, year: undefined })
    if (!key || key.startsWith('id:') || key.startsWith('jav:'))
      return undefined
    return key.replace(/:s\d+$/, '')
  }

  function resolveParentDirNamesShared(
    sourceId: SourceId,
    parentNativeId: string,
    signal: AbortSignal,
  ): Promise<readonly string[] | undefined> {
    if (!resolveParentDirNames)
      return Promise.resolve(undefined)
    const cacheKey = `${sourceId}\0${parentNativeId}`
    const cached = resolvedParentNamesByDir.get(cacheKey)
    if (cached?.length)
      return Promise.resolve(cached)
    let shared = parentDirInFlight.get(cacheKey)
    if (!shared) {
      const controller = new AbortController()
      let entry: {
        controller: AbortController
        subscribers: Set<AbortSignal>
        promise: Promise<readonly string[] | undefined>
      } | undefined
      const promise = (async (): Promise<readonly string[] | undefined> => {
        try {
          for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
              const names = await resolveParentDirNames(sourceId, parentNativeId, controller.signal)
              if (names?.length) {
                resolvedParentNamesByDir.set(cacheKey, names)
                return names
              }
            }
            catch {
              // 单次失败不缓存，交给下一次重试或后续调用重新解析
            }
            if (controller.signal.aborted)
              return undefined
          }
          return undefined
        }
        finally {
          if (entry && parentDirInFlight.get(cacheKey) === entry)
            parentDirInFlight.delete(cacheKey)
        }
      })()
      entry = { controller, subscribers: new Set<AbortSignal>(), promise }
      void promise.catch(() => {})
      parentDirInFlight.set(cacheKey, entry)
      shared = entry
    }
    const active = shared
    if (signal.aborted)
      return Promise.reject(createAbortError(signal.reason))
    active.subscribers.add(signal)
    return new Promise<readonly string[] | undefined>((resolve, reject) => {
      const cleanup = () => {
        signal.removeEventListener('abort', onAbort)
        active.subscribers.delete(signal)
      }
      function onAbort() {
        cleanup()
        if (active.subscribers.size === 0)
          active.controller.abort(signal.reason)
        reject(createAbortError(signal.reason))
      }
      signal.addEventListener('abort', onAbort, { once: true })
      active.promise.then(
        (names) => {
          cleanup()
          if (signal.aborted) {
            reject(createAbortError(signal.reason))
            return
          }
          resolve(names)
        },
        (error) => {
          cleanup()
          reject(error)
        },
      )
    })
  }

  let disposed = false
  let bgTimer: ReturnType<typeof setTimeout> | undefined
  let fgActiveCount = 0

  function clearBgTimer() {
    if (bgTimer !== undefined) {
      clock.clearTimeout(bgTimer)
      bgTimer = undefined
    }
  }

  function getEffectiveBgConcurrency(): number {
    if (fgActiveCount === 0)
      return maxBackgroundConcurrency
    if (fgActiveCount <= 2)
      return Math.max(1, Math.min(2, maxBackgroundConcurrency - 1))
    return 1
  }

  function getHealthMap(): Map<MovieSourceId, SourceHealthSnapshot> {
    const map = new Map<MovieSourceId, SourceHealthSnapshot>()
    for (const snapshot of scraper.getSourceHealth())
      map.set(snapshot.id, snapshot)
    return map
  }

  function resolveCategorySchedulingState(
    category: ScrapableMediaCategory,
    policy: ScrapePolicy,
    healthMap: ReadonlyMap<MovieSourceId, SourceHealthSnapshot>,
    now: number,
  ): { status: 'cooldown', until: number, sourceId?: MovieSourceId } | { status: 'busy' } | { status: 'ready', primarySource?: MovieSourceId } {
    const enabledSet = policy.categoryEnabled ?? new Set<MovieSourceId>(policy.enabledSources)
    const effectiveSources = getEffectiveCategorySources(category, policy.categoryOrders, enabledSet)

    if (effectiveSources.length > 0) {
      let allReportedOpen = true
      let earliestCooldownUntil = Number.POSITIVE_INFINITY
      let earliestCooldownSourceId: MovieSourceId | undefined
      for (const sourceId of effectiveSources) {
        const health = healthMap.get(sourceId)
        if (!health || health.state !== 'open' || health.cooldownUntil === undefined || health.cooldownUntil <= now) {
          allReportedOpen = false
          break
        }
        if (health.cooldownUntil < earliestCooldownUntil) {
          earliestCooldownUntil = health.cooldownUntil
          earliestCooldownSourceId = sourceId
        }
      }
      if (allReportedOpen && Number.isFinite(earliestCooldownUntil)) {
        return {
          status: 'cooldown',
          until: earliestCooldownUntil,
          ...(earliestCooldownSourceId ? { sourceId: earliestCooldownSourceId } : {}),
        }
      }
    }

    const manualCooldown = categoryCooldownUntil.get(category)
    if (manualCooldown !== undefined) {
      if (manualCooldown > now)
        return { status: 'cooldown', until: manualCooldown }
      categoryCooldownUntil.delete(category)
    }

    const primarySource = effectiveSources.find((sourceId) => {
      const health = healthMap.get(sourceId)
      return !health || health.state !== 'open' || (health.cooldownUntil !== undefined && health.cooldownUntil <= now)
    }) ?? effectiveSources[0]

    return { status: 'ready', primarySource }
  }

  function nextBackgroundItem(
    policy: ScrapePolicy,
    healthMap: ReadonlyMap<MovieSourceId, SourceHealthSnapshot>,
  ): {
    item?: BackgroundQueueItem
    category?: ScrapableMediaCategory
    primarySource?: MovieSourceId
    nextWakeDelayMs?: number
    cooldown?: { category: ScrapableMediaCategory, until: number, sourceId?: MovieSourceId }
  } {
    const now = clock.now()
    const enabledSet = policy.categoryEnabled ?? new Set<MovieSourceId>(policy.enabledSources)
    const admissions = new Map<ScrapableMediaCategory, { scope: MovieSourceId | ScrapableMediaCategory, cap: number } | undefined>()
    const admissionFor = (category: ScrapableMediaCategory) => {
      if (!admissions.has(category)) {
        const members = getEffectiveCategorySources(category, policy.categoryOrders, enabledSet)
        const primary = members[0]
        const flow = primary && getMemberFlowPolicy(primary)
        const shapeOverflow = members.length === 1 && Boolean(flow && flow.queueOverflow)
        const admission = primary && flow && (shapeOverflow || !flow.queueOverflow)
          ? {
              scope: shapeOverflow ? primary : category,
              cap: Math.max(1, flow.concurrency.max - (flow.concurrency.foregroundReserve ?? 0)),
            }
          : undefined
        admissions.set(category, admission)
      }
      return admissions.get(category)
    }
    const queueDedupeCounts = new Map<string, number>()
    for (const queued of bgQueue.values()) {
      const queuedKey = dedupeKeyByUid.get(queued.fileUid)
      if (queuedKey)
        queueDedupeCounts.set(queuedKey, (queueDedupeCounts.get(queuedKey) ?? 0) + 1)
    }
    const activeDedupeKeys = new Set<string>()
    const activeByScope = new Map<MovieSourceId | ScrapableMediaCategory, number>()
    for (const task of activeBgTasks.values()) {
      if (task.dedupeKey) {
        activeDedupeKeys.add(task.dedupeKey)
        queueDedupeCounts.set(task.dedupeKey, (queueDedupeCounts.get(task.dedupeKey) ?? 0) + 1)
      }
      const taskCategory = task.category ?? categoryByUid.get(task.item.fileUid)
      const admission = taskCategory && isScrapableCategory(taskCategory) ? admissionFor(taskCategory) : undefined
      if (admission)
        activeByScope.set(admission.scope, (activeByScope.get(admission.scope) ?? 0) + 1)
    }
    const categoryStates = new Map<ScrapableMediaCategory, ReturnType<typeof resolveCategorySchedulingState>>()
    const categoryStateFor = (category: ScrapableMediaCategory): ReturnType<typeof resolveCategorySchedulingState> => {
      const cached = categoryStates.get(category)
      if (cached)
        return cached
      const state = resolveCategorySchedulingState(category, policy, healthMap, now)
      categoryStates.set(category, state)
      return state
    }
    let best: { item: BackgroundQueueItem, category?: ScrapableMediaCategory, primarySource?: MovieSourceId } | undefined
    let earliestFuture = Number.POSITIVE_INFINITY
    let earliestCooldown: { category: ScrapableMediaCategory, until: number, sourceId?: MovieSourceId } | undefined

    for (const item of bgQueue.values()) {
      if (activeBgTasks.has(item.fileUid))
        continue
      const itemDedupeKey = dedupeKeyByUid.get(item.fileUid)
      if (itemDedupeKey && activeDedupeKeys.has(itemDedupeKey))
        continue
      if (item.notBeforeMs !== undefined && item.notBeforeMs > now) {
        if (item.notBeforeMs < earliestFuture)
          earliestFuture = item.notBeforeMs
        continue
      }

      const rawCategory = categoryByUid.get(item.fileUid)
      const category = rawCategory && isScrapableCategory(rawCategory) ? rawCategory : undefined
      let primarySource: MovieSourceId | undefined
      if (category) {
        const admission = admissionFor(category)
        if (admission && (activeByScope.get(admission.scope) ?? 0) >= admission.cap)
          continue
        const state = categoryStateFor(category)
        if (state.status === 'cooldown') {
          if (state.until < earliestFuture)
            earliestFuture = state.until
          if (!earliestCooldown || state.until < earliestCooldown.until) {
            earliestCooldown = {
              category,
              until: state.until,
              ...(state.sourceId ? { sourceId: state.sourceId } : {}),
            }
          }
          continue
        }
        if (state.status === 'busy')
          continue
        primarySource = state.primarySource
      }

      if (!best) {
        best = { item, category, primarySource }
        continue
      }
      const rankDiff = item.priority - best.item.priority
      if (rankDiff < 0) {
        best = { item, category, primarySource }
      }
      else if (rankDiff === 0) {
        let prefer = item.enqueuedAt < best.item.enqueuedAt
        if (category === 'jav_code' && best.category === 'jav_code') {
          const itemGroup = itemDedupeKey ? (queueDedupeCounts.get(itemDedupeKey) ?? 1) : 1
          const bestKey = dedupeKeyByUid.get(best.item.fileUid)
          const bestGroup = bestKey ? (queueDedupeCounts.get(bestKey) ?? 1) : 1
          if (itemGroup !== bestGroup)
            prefer = itemGroup > bestGroup
        }
        if (prefer)
          best = { item, category, primarySource }
      }
    }

    if (best) {
      bgQueue.delete(best.item.fileUid)
      return {
        ...best,
        ...(earliestCooldown ? { cooldown: earliestCooldown } : {}),
      }
    }
    if (Number.isFinite(earliestFuture)) {
      return {
        nextWakeDelayMs: Math.max(10, earliestFuture - now),
        ...(earliestCooldown ? { cooldown: earliestCooldown } : {}),
      }
    }
    return {}
  }

  function formatHealthCooldownReason(sourceId?: MovieSourceId): string {
    const sourceName = sourceId ? getMovieSourceMeta(sourceId).name : ''
    return sourceName ? `${sourceName}冷却中，稍后重试` : '来源冷却中，稍后重试'
  }

  function computeQueueTimeoutBackoffMs(retryCount: number): number {
    const step = Math.max(0, Math.min(retryCount - 1, 2))
    const base = Math.min(QUEUE_TIMEOUT_BACKOFF_MAX_MS, QUEUE_TIMEOUT_BACKOFF_MIN_MS * (2 ** step))
    const jitter = Math.round(base * QUEUE_TIMEOUT_JITTER_RATIO * Math.min(1, Math.max(0, random())))
    return Math.min(QUEUE_TIMEOUT_BACKOFF_MAX_MS, Math.max(QUEUE_TIMEOUT_BACKOFF_MIN_MS, base + jitter))
  }

  async function resolveWritableBinding(
    startedBinding: MediaBinding,
    initialOverrideLockedAtMs?: number,
  ): Promise<{ latest: MediaBinding, stale: boolean, override?: ManualOverride }> {
    const [latest, override] = await Promise.all([
      store.getBinding(startedBinding.fileUid),
      store.getOverride(startedBinding.fileUid),
    ])

    if (override?.mode === 'pinned_media' || override?.mode === 'ignored')
      return { latest: latest ?? startedBinding, stale: true, override }

    if (override?.mode === 'custom_query' && override.lockedAtMs !== initialOverrideLockedAtMs)
      return { latest: latest ?? startedBinding, stale: true, override }

    if (!latest || latest.presence !== 'present')
      return { latest: latest ?? startedBinding, stale: true, override }

    const snapChanged = latest.fileSnapshot.sizeBytes !== startedBinding.fileSnapshot.sizeBytes
      || latest.fileSnapshot.modifiedAtMs !== startedBinding.fileSnapshot.modifiedAtMs
      || !isSameContentHash(latest.fileSnapshot.contentHash, startedBinding.fileSnapshot.contentHash)
    if (snapChanged)
      return { latest, stale: true, override }

    return { latest, stale: false, override }
  }

  async function healWaitingBindingsForRecord(record: MediaRecordRow, excludeUid?: FileUid): Promise<void> {
    if (!record.dedupeQueryKey || failedWaitKeyByUid.size === 0)
      return
    const bucket = dedupeCompatibilityBucket(record.dedupeQueryKey)
    if (!bucket)
      return
    const bucketUids = failedUidsByBucket.get(bucket)
    if (!bucketUids || bucketUids.size === 0)
      return
    const candidateUids = [...bucketUids].filter(uid => uid !== excludeUid)
    if (!candidateUids.length)
      return
    const loaded = await store.getBindings(candidateUids)
    const loadedByUid = new Map(loaded.map(binding => [binding.fileUid, binding]))
    let overrides: Map<FileUid, ManualOverride | undefined>
    if (store.getOverrides) {
      overrides = await store.getOverrides(candidateUids)
    }
    else {
      const fallback = new Map<FileUid, ManualOverride | undefined>()
      const values = await Promise.all(candidateUids.map(uid => store.getOverride(uid)))
      candidateUids.forEach((uid, index) => fallback.set(uid, values[index]))
      overrides = fallback
    }
    let healed = 0
    for (const uid of candidateUids) {
      const current = loadedByUid.get(uid)
      if (!current || current.presence !== 'present')
        continue
      if (current.status === 'matched' || current.status === 'unmatched')
        continue
      if (!recordCompatibleWithIdentity(record, current.parsedIdentity))
        continue
      const override = overrides.get(uid)
      if (override?.mode === 'pinned_media' || override?.mode === 'ignored' || override?.mode === 'custom_query')
        continue
      const now = clock.now()
      const arrivedAt = bgQueue.get(uid)?.enqueuedAt ?? activeBgTasks.get(uid)?.item.enqueuedAt ?? current.scrapedAtMs ?? now
      const settled = await settleBindingWithRecord(
        current,
        record,
        record.sources[0] || 'LocalCache',
        Math.max(0, now - arrivedAt),
        getPolicy().version,
        false,
        undefined,
        false,
        true,
      )
      if (!settled.stale) {
        removeFailedWait(uid)
        bgQueue.delete(uid)
        healed += 1
      }
    }
    if (healed > 0)
      onProgressChanged?.()
  }

  async function settleBindingWithRecord(
    binding: MediaBinding,
    record: MediaRecordRow,
    matchedSource: string,
    elapsedMs: number,
    policyVersion: number,
    commitRecord: boolean,
    initialOverrideLockedAtMs?: number,
    healSiblings = true,
    suppressProgress = false,
    scrapeStartedAtMs?: number,
  ): Promise<{ binding: MediaBinding, stale: boolean, override?: ManualOverride, savedRecord?: MediaRecordRow }> {
    const guard = await resolveWritableBinding(binding, initialOverrideLockedAtMs)
    if (guard.stale)
      return { binding: guard.latest, stale: true, override: guard.override }

    const now = clock.now()
    const mergedDerived = guard.latest.derived ?? binding.derived
    const parsedIdentity = structuredClone(binding.parsedIdentity)
    const filledYear = parsedIdentity.year === undefined && isValidRecordYear(record.year)
    if (filledYear)
      parsedIdentity.year = record.year
    const dedupeQueryKey = filledYear
      ? (buildDedupeQueryKey(parsedIdentity) ?? binding.dedupeQueryKey ?? record.dedupeQueryKey)
      : (binding.dedupeQueryKey ?? record.dedupeQueryKey ?? buildDedupeQueryKey(parsedIdentity))
    const updated: MediaBinding = {
      ...cloneBinding(guard.latest),
      parsedIdentity,
      season: binding.season,
      episode: binding.episode,
      ...(mergedDerived !== undefined ? { derived: mergedDerived } : {}),
      mediaKey: record.mediaKey,
      dedupeQueryKey,
      status: 'matched',
      matchCandidates: undefined,
      matchedSource,
      elapsedMs,
      failureReason: undefined,
      pendingRetry: false,
      retryCount: 0,
      waitingForSource: undefined,
      retryNotBeforeMs: undefined,
      scrapedAtMs: now,
      updatedAtMs: now,
      policyVersion,
    }
    if (dedupeQueryKey)
      dedupeKeyByUid.set(updated.fileUid, dedupeQueryKey)
    let savedRecord: MediaRecordRow | void
    if (commitRecord || record.unreferencedSinceMs !== undefined) {
      savedRecord = await store.commitMatch(record, [updated], scrapeStartedAtMs)
    }
    else {
      await store.upsertBindings([updated])
      savedRecord = undefined
    }
    removeFailedWait(updated.fileUid)
    onRecordUpdated?.({ fileUid: updated.fileUid, mediaKey: record.mediaKey })
    if (!suppressProgress)
      onProgressChanged?.()
    if (healSiblings)
      await healWaitingBindingsForRecord(savedRecord ?? record, updated.fileUid)
    return { binding: updated, stale: false, override: guard.override, ...(savedRecord ? { savedRecord } : {}) }
  }

  async function settleBindingUnmatched(
    binding: MediaBinding,
    failureReason: string | undefined,
    elapsedMs: number,
    policyVersion: number,
    initialOverrideLockedAtMs?: number,
    matchCandidates?: MediaRecordRow[],
  ): Promise<{ binding: MediaBinding, stale: boolean }> {
    const guard = await resolveWritableBinding(binding, initialOverrideLockedAtMs)
    if (guard.stale)
      return { binding: guard.latest, stale: true }

    const now = clock.now()
    const mergedDerived = guard.latest.derived ?? binding.derived
    const resolvedDedupeKey = binding.parsedIdentity.category === 'unknown'
      ? undefined
      : binding.dedupeQueryKey ?? buildDedupeQueryKey(binding.parsedIdentity) ?? guard.latest.dedupeQueryKey
    const updated: MediaBinding = {
      ...cloneBinding(guard.latest),
      parsedIdentity: structuredClone(binding.parsedIdentity),
      ...(mergedDerived !== undefined ? { derived: mergedDerived } : {}),
      dedupeQueryKey: resolvedDedupeKey,
      season: binding.season,
      episode: binding.episode,
      mediaKey: undefined,
      matchedSource: undefined,
      status: 'unmatched',
      matchCandidates,
      elapsedMs,
      failureReason,
      pendingRetry: false,
      retryCount: 0,
      waitingForSource: undefined,
      retryNotBeforeMs: undefined,
      scrapedAtMs: now,
      updatedAtMs: now,
      policyVersion,
    }
    await store.upsertBindings([updated])
    if (resolvedDedupeKey)
      dedupeKeyByUid.set(updated.fileUid, resolvedDedupeKey)
    else
      dedupeKeyByUid.delete(updated.fileUid)
    removeFailedWait(updated.fileUid)
    onRecordUpdated?.({ fileUid: updated.fileUid })
    onProgressChanged?.()
    return { binding: updated, stale: false }
  }

  async function settleBindingFailedWithBackoff(
    binding: MediaBinding,
    matchedSource: string | undefined,
    failureReason: string,
    elapsedMs: number,
    policyVersion: number,
    initialOverrideLockedAtMs?: number,
    backoffOptions?: { isQueueTimeout?: boolean },
  ): Promise<{ binding: MediaBinding, nextRetryAtMs?: number, stale: boolean }> {
    const guard = await resolveWritableBinding(binding, initialOverrideLockedAtMs)
    if (guard.stale)
      return { binding: guard.latest, stale: true }

    const now = clock.now()
    const nextRetryCount = guard.latest.retryCount + 1
    const backoffDelay = backoffOptions?.isQueueTimeout
      ? computeQueueTimeoutBackoffMs(nextRetryCount)
      : (fileBackoffScheduleMs[Math.min(nextRetryCount - 1, fileBackoffScheduleMs.length - 1)] ?? 300_000)
    const nextRetryAtMs = canScheduleAutoRetry(nextRetryCount, retryLimit()) ? now + backoffDelay : undefined
    const mergedDerived = guard.latest.derived ?? binding.derived

    const resolvedDedupeKey = binding.dedupeQueryKey
      ?? buildDedupeQueryKey(binding.parsedIdentity)
      ?? guard.latest.dedupeQueryKey
    const updated: MediaBinding = {
      ...cloneBinding(guard.latest),
      parsedIdentity: structuredClone(binding.parsedIdentity),
      season: binding.season,
      episode: binding.episode,
      ...(mergedDerived !== undefined ? { derived: mergedDerived } : {}),
      ...(resolvedDedupeKey ? { dedupeQueryKey: resolvedDedupeKey } : {}),
      status: 'failed',
      matchCandidates: undefined,
      matchedSource,
      elapsedMs,
      failureReason,
      pendingRetry: false,
      waitingForSource: undefined,
      retryCount: nextRetryCount,
      ...(nextRetryAtMs !== undefined ? { retryNotBeforeMs: nextRetryAtMs } : { retryNotBeforeMs: undefined }),
      scrapedAtMs: now,
      updatedAtMs: now,
      policyVersion,
    }
    await store.upsertBindings([updated])
    if (resolvedDedupeKey) {
      dedupeKeyByUid.set(updated.fileUid, resolvedDedupeKey)
      addFailedWait(updated.fileUid, resolvedDedupeKey)
    }
    onRecordUpdated?.({ fileUid: updated.fileUid })
    onProgressChanged?.()
    return { binding: updated, nextRetryAtMs, stale: false }
  }

  async function settleBindingCooldown(
    binding: MediaBinding,
    failureReason: string,
    retryAtMs: number,
    elapsedMs: number | undefined,
    policyVersion: number,
    matchedSource?: string,
    initialOverrideLockedAtMs?: number,
    attempted = false,
  ): Promise<{ binding: MediaBinding, stale: boolean }> {
    const guard = await resolveWritableBinding(binding, initialOverrideLockedAtMs)
    if (guard.stale)
      return { binding: guard.latest, stale: true }

    const latest = guard.latest
    if (latest.presence !== 'present' || latest.status === 'matched' || latest.status === 'unmatched')
      return { binding: latest, stale: true }

    const now = clock.now()
    const mergedDerived = latest.derived ?? binding.derived
    const resolvedDedupeKey = binding.dedupeQueryKey
      ?? buildDedupeQueryKey(binding.parsedIdentity)
      ?? latest.dedupeQueryKey
    const updated: MediaBinding = {
      ...cloneBinding(latest),
      parsedIdentity: structuredClone(binding.parsedIdentity),
      season: binding.season,
      episode: binding.episode,
      ...(mergedDerived !== undefined ? { derived: mergedDerived } : {}),
      ...(resolvedDedupeKey ? { dedupeQueryKey: resolvedDedupeKey } : {}),
      status: 'failed',
      matchCandidates: undefined,
      matchedSource,
      failureReason,
      pendingRetry: false,
      waitingForSource: true,
      // 只有实际执行的查询才占用续配次数，其他文件传播过来的冷却不计入。
      sourceWaitAttempts: (latest.waitingForSource && !latest.pendingRetry ? latest.sourceWaitAttempts ?? 0 : 0) + Number(attempted),
      retryCount: latest.retryCount ?? 0,
      retryNotBeforeMs: retryAtMs,
      scrapedAtMs: now,
      updatedAtMs: now,
      policyVersion,
    }
    if (elapsedMs !== undefined)
      updated.elapsedMs = elapsedMs
    else
      delete updated.elapsedMs
    await store.upsertBindings([updated])
    if (resolvedDedupeKey) {
      dedupeKeyByUid.set(updated.fileUid, resolvedDedupeKey)
      addFailedWait(updated.fileUid, resolvedDedupeKey)
    }
    onRecordUpdated?.({ fileUid: updated.fileUid })
    onProgressChanged?.()
    return { binding: updated, stale: false }
  }

  async function propagateCategoryCooldown(
    category: ScrapableMediaCategory,
    retryAtMs: number,
    failureReason: string,
    sourceId?: MovieSourceId,
    excludeUid?: FileUid,
  ): Promise<void> {
    if (disposed)
      return
    const targets: FileUid[] = []
    for (const [uid, item] of bgQueue) {
      if (uid === excludeUid || activeBgTasks.has(uid))
        continue
      if (categoryByUid.get(uid) !== category)
        continue
      if (item.notBeforeMs !== retryAtMs)
        bgQueue.set(uid, { ...item, notBeforeMs: retryAtMs })
      targets.push(uid)
    }
    if (!targets.length)
      return

    const policyVersion = getPolicy().version
    const loaded = await store.getBindings(targets)
    if (disposed || !loaded.length)
      return
    const loadedByUid = new Map(loaded.map(binding => [binding.fileUid, binding]))
    let overrides: Map<FileUid, ManualOverride>
    if (store.getOverrides) {
      overrides = await store.getOverrides(targets)
    }
    else {
      const fallback = new Map<FileUid, ManualOverride>()
      const values = await Promise.all(targets.map(uid => store.getOverride(uid)))
      targets.forEach((uid, index) => {
        const override = values[index]
        if (override)
          fallback.set(uid, override)
      })
      overrides = fallback
    }
    if (disposed)
      return
    const now = clock.now()
    const updatedList: MediaBinding[] = []
    const resolvedKeys = new Map<FileUid, string>()
    for (const uid of targets) {
      const current = loadedByUid.get(uid)
      if (!current || current.presence !== 'present')
        continue
      if (current.parsedIdentity.category !== category)
        continue
      if (current.status === 'matched' || current.status === 'unmatched')
        continue
      if (
        current.status === 'failed'
        && !current.pendingRetry
        && current.retryNotBeforeMs === retryAtMs
        && current.failureReason === failureReason
      ) {
        continue
      }
      if (overrides.get(uid))
        continue
      const resolvedDedupeKey = current.dedupeQueryKey
        ?? buildDedupeQueryKey(current.parsedIdentity)
      const updated: MediaBinding = {
        ...cloneBinding(current),
        ...(resolvedDedupeKey ? { dedupeQueryKey: resolvedDedupeKey } : {}),
        status: 'failed',
        failureReason,
        pendingRetry: false,
        waitingForSource: true,
        matchedSource: sourceId,
        retryCount: current.retryCount ?? 0,
        retryNotBeforeMs: retryAtMs,
        scrapedAtMs: now,
        updatedAtMs: now,
        policyVersion,
      }
      delete updated.elapsedMs
      updatedList.push(updated)
      if (resolvedDedupeKey)
        resolvedKeys.set(uid, resolvedDedupeKey)
    }
    if (!updatedList.length)
      return
    await store.upsertBindings(updatedList)
    for (const updated of updatedList) {
      const resolvedKey = resolvedKeys.get(updated.fileUid)
      if (resolvedKey) {
        dedupeKeyByUid.set(updated.fileUid, resolvedKey)
        addFailedWait(updated.fileUid, resolvedKey)
      }
      onRecordUpdated?.({ fileUid: updated.fileUid })
    }
    onProgressChanged?.()
  }

  function awaitSharedRun(
    shared: SharedDedupeRun,
    callerSignal: AbortSignal,
  ): SharedDedupeRun['promise'] {
    if (callerSignal.aborted)
      return Promise.reject(createAbortError(callerSignal.reason))

    shared.subscribers.add(callerSignal)
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        callerSignal.removeEventListener('abort', onAbort)
        shared.subscribers.delete(callerSignal)
      }
      function onAbort() {
        cleanup()
        if (shared.subscribers.size === 0)
          shared.controller.abort(callerSignal.reason)
        reject(createAbortError(callerSignal.reason))
      }
      callerSignal.addEventListener('abort', onAbort, { once: true })
      shared.promise.then(
        (result) => {
          cleanup()
          if (callerSignal.aborted) {
            reject(createAbortError(callerSignal.reason))
            return
          }
          resolve(result)
        },
        (error) => {
          cleanup()
          reject(error)
        },
      )
    })
  }

  async function executeScrapeForBinding(
    initialBinding: MediaBinding,
    priority: ScrapePriority,
    signal: AbortSignal,
    parentDirNames?: readonly string[],
    startedAt = clock.now(),
    libreDmmCacheOnly = false,
  ): Promise<ForegroundLookupResult & { cooldownSleepMs?: number, nextRetryAtMs?: number, pendingTitleIdentity?: boolean }> {
    const policy = getPolicy()
    const binding = cloneBinding(initialBinding)

    const override = await store.getOverride(binding.fileUid)
    const initialOverrideLockedAtMs = override?.lockedAtMs
    if (override?.mode === 'pinned_media') {
      const pinnedRecord = await store.getRecord(override.mediaKey)
      if (binding.status !== 'matched' || binding.mediaKey !== override.mediaKey || binding.pendingRetry) {
        const updated: MediaBinding = {
          ...binding,
          status: 'matched',
          mediaKey: override.mediaKey,
          matchedSource: binding.matchedSource || 'Manual',
          pendingRetry: false,
          retryCount: 0,
          retryNotBeforeMs: undefined,
          updatedAtMs: clock.now(),
        }
        await store.upsertBindings([updated])
        onProgressChanged?.()
        return {
          hit: 'local',
          binding: updated,
          ...(pinnedRecord ? { record: pinnedRecord } : {}),
          elapsedMs: Math.max(0, clock.now() - startedAt),
        }
      }
      return {
        hit: 'local',
        binding,
        ...(pinnedRecord ? { record: pinnedRecord } : {}),
        elapsedMs: Math.max(0, clock.now() - startedAt),
      }
    }

    if (override?.mode === 'ignored') {
      if (binding.status === 'unmatched' && !binding.pendingRetry)
        return { hit: 'unmatched', binding, elapsedMs: 0, failureReason: '已手动忽略' }
      const now = clock.now()
      const updated: MediaBinding = {
        ...cloneBinding(binding),
        mediaKey: undefined,
        matchedSource: undefined,
        status: 'unmatched',
        elapsedMs: 0,
        failureReason: '已手动忽略',
        pendingRetry: false,
        retryCount: 0,
        retryNotBeforeMs: undefined,
        scrapedAtMs: now,
        updatedAtMs: now,
        policyVersion: policy.version,
      }
      await store.upsertBindings([updated])
      onProgressChanged?.()
      return { hit: 'unmatched', binding: updated, elapsedMs: 0, failureReason: '已手动忽略' }
    }

    let resolvedParents = parentDirNames?.length
      ? parentDirNames
      : extractPathParentNames(binding.fileSnapshot.path)
    if (
      resolveParentDirNames
      && binding.fileSnapshot.parentNativeId
      && needsParentDirContext(binding.parsedIdentity, binding.fileSnapshot.name)
    ) {
      const fetched = await resolveParentDirNamesShared(binding.sourceId, binding.fileSnapshot.parentNativeId, signal)
      signal.throwIfAborted()
      if (fetched?.length)
        resolvedParents = fetched
    }

    const identity = buildScrapeIdentity(binding, override, resolvedParents)
    binding.parsedIdentity = identity.parsed
    binding.season = identity.parsed.season
    binding.episode = identity.parsed.episode

    const capabilities = capabilitiesFor?.(binding.sourceId)

    const matchingNfo = policy.nfoEnabled && capabilities?.sidecar
      ? await findMatchingSidecarNfo(indexReader, {
          fileUid: binding.fileUid,
          sourceId: binding.sourceId,
          fileName: binding.fileSnapshot.name,
          parentNativeId: binding.fileSnapshot.parentNativeId,
        })
      : undefined
    signal.throwIfAborted()

    const injectOshash = shouldInjectOshash(identity.parsed.category, policy, capabilities)

    if (
      identity.parsed.category === 'unknown'
      && !identity.tmdb
      && !matchingNfo
      && !injectOshash
      && override?.mode !== 'custom_query'
    ) {
      const elapsedMs = Math.max(0, clock.now() - startedAt)
      const reason = identity.codeAmbiguous ? '文件名同时包含番号和季集标记，请更正匹配。' : '未识别出影片名称或番号'
      const settled = await settleBindingUnmatched(binding, reason, elapsedMs, policy.version, initialOverrideLockedAtMs)
      return { hit: 'unmatched', binding: settled.binding, elapsedMs, failureReason: settled.binding.failureReason }
    }

    const dedupeKey = override?.mode === 'custom_query'
      ? undefined
      : (buildDedupeQueryKey(identity.parsed) ?? (identity.codeAmbiguous ? undefined : binding.dedupeQueryKey))
    if (dedupeKey) {
      binding.dedupeQueryKey = dedupeKey
      dedupeKeyByUid.set(binding.fileUid, dedupeKey)
    }

    const bypassLocalRecordCache = Boolean(matchingNfo)
      || override?.mode === 'custom_query'
      || Boolean(binding.pendingRetry)

    if (dedupeKey && !bypassLocalRecordCache) {
      let existingRecord = await store.findRecordByDedupeKey(dedupeKey)
      if (!existingRecord && identity.parsed.year !== undefined) {
        const withoutYearKey = buildDedupeQueryKey({ ...identity.parsed, year: undefined })
        if (withoutYearKey && withoutYearKey !== dedupeKey) {
          const candidate = await store.findRecordByDedupeKey(withoutYearKey)
          if (candidate && (candidate.year === undefined || candidate.year === identity.parsed.year))
            existingRecord = candidate
        }
      }
      if (!existingRecord && identity.parsed.year === undefined) {
        const prefix = buildDedupeLookupPrefix(identity.parsed)
        if (prefix) {
          const candidates = store.listRecordsByDedupeKeyPrefix
            ? await store.listRecordsByDedupeKeyPrefix(prefix)
            : await store.listAllRecords()
          const compatible = candidates.filter(candidate => isValidRecordYear(candidate.year)
            && recordCompatibleWithIdentity(candidate, identity.parsed))
          if (compatible.length === 1)
            existingRecord = compatible[0]
        }
      }
      if (existingRecord) {
        const settled = await settleBindingWithRecord(
          binding,
          existingRecord,
          existingRecord.sources[0] || 'LocalCache',
          Math.max(0, clock.now() - startedAt),
          policy.version,
          false,
          initialOverrideLockedAtMs,
        )
        if (settled.stale) {
          const pinnedRecord = settled.override?.mode === 'pinned_media'
            ? await store.getRecord(settled.override.mediaKey)
            : undefined
          return {
            hit: 'local',
            binding: settled.binding,
            ...(pinnedRecord ? { record: pinnedRecord } : {}),
            elapsedMs: Math.max(0, clock.now() - startedAt),
          }
        }
        return {
          hit: 'local',
          binding: settled.binding,
          record: existingRecord,
          elapsedMs: Math.max(0, clock.now() - startedAt),
        }
      }
    }

    const canDedupeInFlight = Boolean(dedupeKey) && !matchingNfo && !injectOshash && override?.mode !== 'custom_query'
    const buildInput = (): ScrapeInput => {
      const input: ScrapeInput = {
        identity,
        fileName: binding.fileSnapshot.name,
        sizeBytes: binding.fileSnapshot.sizeBytes,
        ...(resolvedParents?.length ? { parentDirNames: resolvedParents } : {}),
        ...(binding.derived?.stream?.info.durationSec !== undefined
          ? { durationSec: binding.derived.stream.info.durationSec }
          : {}),
      }

      if (matchingNfo && capabilities?.sidecar) {
        const sidecarCap = capabilities.sidecar
        input.loadLocalNfo = async (nfoSignal, helpers) => {
          const bytes = await sidecarCap.readBytes(matchingNfo, MAX_NFO_BYTES, nfoSignal)
          if (!bytes)
            return null
          const doc = await helpers.decodeNfoDocument(bytes)
          return doc.movie ?? null
        }
      }

      if (injectOshash && capabilities?.oshash) {
        const oshashCap = capabilities.oshash
        input.computeOshash = async (hashSignal) => {
          const cached = binding.derived?.oshash
          if (
            cached
            && cached.sizeBytes === binding.fileSnapshot.sizeBytes
            && cached.modifiedAtMs === binding.fileSnapshot.modifiedAtMs
          ) {
            return cached.value
          }
          const entry = await indexReader.getEntry(binding.fileUid)
          if (!entry)
            return null
          if (
            entry.sizeBytes !== binding.fileSnapshot.sizeBytes
            || entry.modifiedAtMs !== binding.fileSnapshot.modifiedAtMs
          ) {
            return null
          }
          const hash = await oshashCap.computeOshash(entry, hashSignal)
          if (hash) {
            const oshashCache = {
              value: hash,
              sizeBytes: entry.sizeBytes,
              modifiedAtMs: entry.modifiedAtMs,
            }
            binding.derived = {
              ...binding.derived,
              oshash: oshashCache,
            }
            const latest = await store.getBinding(binding.fileUid)
            if (
              latest
              && latest.presence === 'present'
              && latest.fileSnapshot.sizeBytes === entry.sizeBytes
              && latest.fileSnapshot.modifiedAtMs === entry.modifiedAtMs
              && isSameContentHash(latest.fileSnapshot.contentHash, entry.contentHash)
            ) {
              const mergedLatest: MediaBinding = {
                ...cloneBinding(latest),
                derived: {
                  ...latest.derived,
                  oshash: oshashCache,
                },
                updatedAtMs: clock.now(),
              }
              await store.upsertBindings([mergedLatest])
            }
          }
          return hash
        }
      }

      return input
    }

    const recordForOutcome = async (outcome: ScrapeOutcome): Promise<MediaRecordRow | undefined> => {
      if (outcome.status !== 'matched')
        return undefined
      const now = clock.now()
      const record = buildMediaRecordFromResult(binding, outcome.result, now)
      const existingRecord = await store.getRecord(record.mediaKey)
      return existingRecord ? buildMediaRecordFromResult(binding, outcome.result, now, existingRecord) : record
    }

    const executeOnline = async (runSignal: AbortSignal) => {
      const input = buildInput()
      if (binding.mediaKey && binding.parsedIdentity.category === 'jav_code')
        input.libreDmmWork = (await store.getRecord(binding.mediaKey))?.libreDmm
      const outcome = await scraper.scrapeOne({
        input,
        policy,
        priority,
        signal: runSignal,
        deferTitleIdentity: true,
        libreDmmCacheOnly,
      })
      return { outcome, record: await recordForOutcome(outcome), startedAtMs: startedAt }
    }

    let runResult: Awaited<SharedDedupeRun['promise']>
    if (canDedupeInFlight && dedupeKey) {
      const requestKey = libreDmmCacheOnly ? `cache-only:${dedupeKey}` : dedupeKey
      let sharedEntry = inFlightByDedupeKey.get(requestKey)
      if (!sharedEntry || sharedEntry.policyVersion !== policy.version || sharedEntry.controller.signal.aborted) {
        const controller = new AbortController()
        const entry: SharedDedupeRun = {
          policyVersion: policy.version,
          controller,
          subscribers: new Set<AbortSignal>(),
          promise: executeOnline(controller.signal).finally(() => {
            if (inFlightByDedupeKey.get(requestKey) === entry)
              inFlightByDedupeKey.delete(requestKey)
          }),
        }
        void entry.promise.catch(() => {})
        inFlightByDedupeKey.set(requestKey, entry)
        sharedEntry = entry
      }
      runResult = await awaitSharedRun(sharedEntry, signal)
    }
    else {
      runResult = await executeOnline(signal)
    }

    signal.throwIfAborted()
    let { outcome, record } = runResult
    if (outcome.status === 'unmatched' && outcome.completeTitleIdentity) {
      if (priority < 2) {
        return {
          hit: 'unmatched',
          binding,
          elapsedMs: Math.max(outcome.elapsedMs, clock.now() - startedAt),
          failureReason: outcome.failureReason,
          onlineCompleted: true,
          pendingTitleIdentity: true,
        }
      }
      outcome = await outcome.completeTitleIdentity(signal)
      signal.throwIfAborted()
      record = await recordForOutcome(outcome)
    }
    const elapsedMs = Math.max(outcome.elapsedMs, clock.now() - startedAt)

    if (outcome.status === 'matched' && record) {
      const settled = await settleBindingWithRecord(
        binding,
        record,
        outcome.matchedSource,
        elapsedMs,
        policy.version,
        true,
        initialOverrideLockedAtMs,
        true,
        false,
        runResult.startedAtMs,
      )
      if (settled.stale) {
        const pinnedRecord = settled.override?.mode === 'pinned_media'
          ? await store.getRecord(settled.override.mediaKey)
          : undefined
        return {
          hit: 'local',
          binding: settled.binding,
          ...(pinnedRecord ? { record: pinnedRecord } : {}),
          elapsedMs,
        }
      }
      return { hit: 'scraped', binding: settled.binding, record: settled.savedRecord ?? record, elapsedMs }
    }

    if (outcome.status === 'failed' && (outcome.allSourcesCooldown || outcome.retryAfterMs !== undefined)) {
      const sleepMs = Math.max(
        MIN_COOLDOWN_SLEEP_MS,
        outcome.retryAfterMs ?? DEFAULT_COOLDOWN_SLEEP_MS,
      )
      const retryAtMs = clock.now() + sleepMs
      const settled = await settleBindingCooldown(
        binding,
        outcome.failureReason,
        retryAtMs,
        elapsedMs,
        policy.version,
        outcome.matchedSource,
        initialOverrideLockedAtMs,
        true,
      )
      const shouldReschedule = !settled.stale
        || (settled.binding.status !== 'matched' && settled.binding.status !== 'unmatched')
      return {
        hit: 'failed',
        binding: settled.binding,
        elapsedMs,
        failureReason: outcome.failureReason,
        ...(outcome.allSourcesCooldown ? { allSourcesCooldown: true } : {}),
        retryAfterMs: sleepMs,
        onlineCompleted: true,
        ...(shouldReschedule ? { ...(outcome.allSourcesCooldown ? { cooldownSleepMs: sleepMs } : {}), nextRetryAtMs: retryAtMs } : {}),
      }
    }

    if (outcome.status === 'failed') {
      const { binding: settled, nextRetryAtMs } = await settleBindingFailedWithBackoff(
        binding,
        outcome.matchedSource,
        outcome.failureReason,
        elapsedMs,
        policy.version,
        initialOverrideLockedAtMs,
        { isQueueTimeout: outcome.errorCode === 'queue_timeout' },
      )
      return {
        hit: 'failed',
        binding: settled,
        elapsedMs,
        failureReason: settled.failureReason,
        onlineCompleted: true,
        nextRetryAtMs,
      }
    }

    const unmatchedReason = outcome.status === 'unmatched' ? outcome.failureReason : undefined
    const now = clock.now()
    const matchCandidates = outcome.status === 'unmatched'
      ? outcome.candidates?.map((result, index) => {
          const record = buildMediaRecordFromResult(binding, result, now)
          if (record.mediaKey.startsWith('local:'))
            record.mediaKey = createMediaKey(`local:${binding.fileUid}:${now}:${index}`)
          return record
        })
      : undefined
    const settled = await settleBindingUnmatched(binding, unmatchedReason, elapsedMs, policy.version, initialOverrideLockedAtMs, matchCandidates)
    return {
      hit: 'unmatched',
      binding: settled.binding,
      elapsedMs,
      failureReason: settled.binding.failureReason,
      onlineCompleted: true,
    }
  }

  function scheduleNextBgTick(delayMs = backgroundTickDelayMs) {
    clearBgTimer()
    if (disposed || !isBackgroundAllowed() || bgQueue.size === 0)
      return
    if (activeBgTasks.size >= getEffectiveBgConcurrency())
      return
    bgTimer = clock.setTimeout(() => {
      bgTimer = undefined
      void pumpBackground()
    }, Math.max(0, delayMs))
  }

  async function runBackgroundTask(
    next: BackgroundQueueItem,
    initialCategory: ScrapableMediaCategory | undefined,
    initialPrimarySource: MovieSourceId | undefined,
  ) {
    const controller = new AbortController()
    const queuedDedupeKey = dedupeKeyByUid.get(next.fileUid)
    const taskState: ActiveBackgroundTask = {
      item: next,
      controller,
      category: initialCategory,
      primarySource: initialPrimarySource,
      ...(queuedDedupeKey ? { dedupeKey: queuedDedupeKey } : {}),
    }
    activeBgTasks.set(next.fileUid, taskState)

    try {
      const binding = await store.getBinding(next.fileUid)
      if (!binding || binding.presence !== 'present' || controller.signal.aborted)
        return

      categoryByUid.set(next.fileUid, binding.parsedIdentity.category)
      if (binding.status === 'failed' && binding.waitingForSource && !binding.pendingRetry) {
        // 保留最后一次冷却，跨重启也只在到期后交还手动操作，不再访问资料源。
        if ((binding.sourceWaitAttempts ?? 0) > retryLimit() && binding.retryNotBeforeMs !== undefined && binding.retryNotBeforeMs <= clock.now()) {
          await store.upsertBindings([{
            ...binding,
            waitingForSource: undefined,
            sourceWaitAttempts: undefined,
            retryNotBeforeMs: undefined,
            failureReason: `${binding.failureReason || '来源暂不可用'}（自动续配已结束）`,
            updatedAtMs: clock.now(),
          }])
          onRecordUpdated?.({ fileUid: binding.fileUid })
          onProgressChanged?.()
          return
        }
        if (options.canResumeSource?.() === false)
          return
      }
      const resolvedDedupeKey = binding.dedupeQueryKey ?? buildDedupeQueryKey(binding.parsedIdentity)
      if (resolvedDedupeKey) {
        taskState.dedupeKey = resolvedDedupeKey
        dedupeKeyByUid.set(next.fileUid, resolvedDedupeKey)
      }
      const resolvedCategory = isScrapableCategory(binding.parsedIdentity.category)
        ? binding.parsedIdentity.category
        : undefined
      if (resolvedCategory && !taskState.category) {
        taskState.category = resolvedCategory
        const policy = getPolicy()
        const healthMap = getHealthMap()
        const state = resolveCategorySchedulingState(resolvedCategory, policy, healthMap, clock.now())
        if (state.status === 'cooldown') {
          const reason = formatHealthCooldownReason(state.sourceId)
          await settleBindingCooldown(binding, reason, state.until, Math.max(0, clock.now() - next.enqueuedAt), policy.version, state.sourceId)
          await propagateCategoryCooldown(resolvedCategory, state.until, reason, state.sourceId, next.fileUid)
          bgQueue.set(next.fileUid, { ...next, notBeforeMs: state.until })
          return
        }
        if (state.status === 'ready')
          taskState.primarySource = state.primarySource
      }

      if (binding.status === 'matched' && !binding.pendingRetry)
        return

      const now = clock.now()
      if (
        binding.status === 'failed'
        && !binding.pendingRetry
        && binding.retryNotBeforeMs !== undefined
        && binding.retryNotBeforeMs > now
      ) {
        bgQueue.set(next.fileUid, { ...next, notBeforeMs: binding.retryNotBeforeMs })
        return
      }

      if (binding.status === 'unmatched' && !binding.pendingRetry)
        return

      if (binding.status === 'failed' && !binding.pendingRetry && !canScheduleAutoRetry(binding.retryCount, retryLimit()))
        return

      const result = await executeScrapeForBinding(binding, next.priority, controller.signal, undefined, next.enqueuedAt, !next.allowLibreDmmLookup)
      const activeCategory = resolvedCategory ?? taskState.category
      if (result.cooldownSleepMs && !controller.signal.aborted && !disposed) {
        const wakeAt = result.nextRetryAtMs ?? (clock.now() + result.cooldownSleepMs)
        bgQueue.set(next.fileUid, { ...next, notBeforeMs: wakeAt })
        if (activeCategory) {
          const healthMap = getHealthMap()
          const catState = resolveCategorySchedulingState(activeCategory, getPolicy(), healthMap, clock.now())
          if (catState.status === 'cooldown') {
            categoryCooldownUntil.set(activeCategory, Math.max(categoryCooldownUntil.get(activeCategory) ?? 0, wakeAt))
            await propagateCategoryCooldown(
              activeCategory,
              wakeAt,
              result.failureReason ?? formatHealthCooldownReason(catState.sourceId),
              catState.sourceId,
              next.fileUid,
            )
          }
        }
      }
      else {
        if (activeCategory)
          categoryCooldownUntil.delete(activeCategory)
        if (result.nextRetryAtMs !== undefined && !controller.signal.aborted && !disposed)
          bgQueue.set(next.fileUid, { ...next, priority: 3, notBeforeMs: result.nextRetryAtMs })
      }
    }
    catch (error) {
      if (!controller.signal.aborted && !disposed) {
        const current = await store.getBinding(next.fileUid)
        if (current && current.presence === 'present' && (current.status === 'pending' || current.pendingRetry || current.status === 'failed')) {
          const policy = getPolicy()
          const msg = error instanceof Error ? error.message : '刮削失败'
          const elapsedMs = Math.max(0, clock.now() - next.enqueuedAt)
          const { nextRetryAtMs } = await settleBindingFailedWithBackoff(current, undefined, msg, elapsedMs, policy.version)
          if (nextRetryAtMs !== undefined && !disposed)
            bgQueue.set(next.fileUid, { ...next, priority: 3, notBeforeMs: nextRetryAtMs })
        }
      }
    }
    finally {
      if (activeBgTasks.get(next.fileUid)?.controller === controller)
        activeBgTasks.delete(next.fileUid)
      if (!disposed && isBackgroundAllowed() && bgQueue.size > 0)
        scheduleNextBgTick(0)
    }
  }

  function pumpBackground() {
    if (disposed || !isBackgroundAllowed())
      return

    const capacity = getEffectiveBgConcurrency()
    if (activeBgTasks.size >= capacity)
      return

    const policy = getPolicy()
    const healthMap = getHealthMap()

    while (activeBgTasks.size < capacity) {
      const picked = nextBackgroundItem(policy, healthMap)
      if (picked.cooldown) {
        void propagateCategoryCooldown(
          picked.cooldown.category,
          picked.cooldown.until,
          formatHealthCooldownReason(picked.cooldown.sourceId),
          picked.cooldown.sourceId,
        ).catch(() => {})
      }
      if (!picked.item) {
        if (activeBgTasks.size === 0 && picked.nextWakeDelayMs !== undefined)
          scheduleNextBgTick(picked.nextWakeDelayMs)
        break
      }
      void runBackgroundTask(picked.item, picked.category, picked.primarySource)
    }
  }

  function enqueueBackground(
    fileUids: readonly FileUid[],
    priority: Extract<ScrapePriority, 2 | 3>,
    enqueueOptions?: {
      notBeforeMs?: number
      categories?: ReadonlyMap<FileUid, MediaCategory>
      dedupeKeys?: ReadonlyMap<FileUid, string>
      libreDmmLookups?: ReadonlySet<FileUid>
    },
  ) {
    if (disposed || !fileUids.length)
      return
    const now = clock.now()
    for (const fileUid of fileUids) {
      const providedCategory = enqueueOptions?.categories?.get(fileUid)
      if (providedCategory)
        categoryByUid.set(fileUid, providedCategory)
      const providedDedupeKey = enqueueOptions?.dedupeKeys?.get(fileUid)
      if (providedDedupeKey)
        dedupeKeyByUid.set(fileUid, providedDedupeKey)
      const existing = bgQueue.get(fileUid)
      const shouldReplace = !existing
        || priority < existing.priority
        || (enqueueOptions?.libreDmmLookups?.has(fileUid) && !existing.allowLibreDmmLookup)
        || (enqueueOptions?.notBeforeMs === undefined && existing.notBeforeMs !== undefined)
      if (shouldReplace) {
        bgQueue.set(fileUid, {
          fileUid,
          priority,
          enqueuedAt: existing?.enqueuedAt ?? now,
          allowLibreDmmLookup: existing?.allowLibreDmmLookup || enqueueOptions?.libreDmmLookups?.has(fileUid),
          ...(enqueueOptions?.notBeforeMs !== undefined ? { notBeforeMs: enqueueOptions.notBeforeMs } : {}),
        })
      }
    }
    scheduleNextBgTick(0)
  }

  function removeFromBackground(fileUids: readonly FileUid[]) {
    for (const fileUid of fileUids) {
      bgQueue.delete(fileUid)
      const active = activeBgTasks.get(fileUid)
      if (active) {
        activeBgTasks.delete(fileUid)
        active.controller.abort(createAbortError('Background item cancelled'))
      }
    }
  }

  async function loadPendingFromStore(): Promise<number> {
    if (disposed)
      return 0
    const pendingList = await store.listPendingBindings()
    const now = clock.now()
    let loaded = 0
    for (const binding of pendingList) {
      if (binding.presence !== 'present')
        continue
      categoryByUid.set(binding.fileUid, binding.parsedIdentity.category)
      const pendingDedupeKey = binding.dedupeQueryKey ?? buildDedupeQueryKey(binding.parsedIdentity)
      if (pendingDedupeKey)
        dedupeKeyByUid.set(binding.fileUid, pendingDedupeKey)
      if (binding.status === 'pending' || binding.pendingRetry) {
        const existing = bgQueue.get(binding.fileUid)
        if (!existing) {
          bgQueue.set(binding.fileUid, {
            fileUid: binding.fileUid,
            priority: binding.pendingRetry ? 2 : 3,
            enqueuedAt: now,
          })
        }
        loaded += 1
      }
      else if (isAutoRetryScheduled(binding, retryLimit())) {
        const existing = bgQueue.get(binding.fileUid)
        if (!existing) {
          bgQueue.set(binding.fileUid, {
            fileUid: binding.fileUid,
            priority: 3,
            enqueuedAt: now,
            notBeforeMs: binding.retryNotBeforeMs,
          })
        }
        loaded += 1
      }
    }
    if (loaded > 0)
      scheduleNextBgTick(0)
    return loaded
  }

  function abortAllActiveBg(reason: string) {
    const tasks = [...activeBgTasks.values()]
    activeBgTasks.clear()
    for (const task of tasks)
      task.controller.abort(createAbortError(reason))
  }

  function pauseBackground() {
    clearBgTimer()
    const tasks = [...activeBgTasks.values()]
    activeBgTasks.clear()
    for (const task of tasks) {
      if (!bgQueue.has(task.item.fileUid))
        bgQueue.set(task.item.fileUid, task.item)
      task.controller.abort(createAbortError('Background paused'))
    }
  }

  function resumeBackground() {
    if (disposed)
      return
    void loadPendingFromStore().then(() => {
      scheduleNextBgTick(0)
    })
  }

  async function onPolicyUpdated(
    nextPolicy: ScrapePolicy,
    affectedCategories: readonly ScrapableMediaCategory[],
  ): Promise<number> {
    if (disposed || !affectedCategories.length)
      return 0
    for (const category of affectedCategories) {
      categoryCooldownUntil.delete(category)
    }
    const affectedSet = new Set<string>(affectedCategories)
    const allBindings = await store.listAllBindings()
    const overrides = new Map((await store.listAllOverrides()).map(row => [row.fileUid, row.override]))
    const toUpdate: MediaBinding[] = []
    const toRequeue: FileUid[] = []
    const now = clock.now()

    for (const binding of allBindings) {
      if (binding.presence !== 'present')
        continue
      categoryByUid.set(binding.fileUid, binding.parsedIdentity.category)
      if (binding.status === 'matched')
        continue
      if (binding.parsedIdentity.category === 'unknown')
        continue
      if (!affectedSet.has(binding.parsedIdentity.category))
        continue
      const override = overrides.get(binding.fileUid)
      if (override?.mode === 'pinned_media' || override?.mode === 'ignored')
        continue

      if (binding.status === 'pending') {
        toRequeue.push(binding.fileUid)
      }
      else if (binding.status === 'unmatched' || binding.status === 'failed') {
        if (!binding.pendingRetry || binding.policyVersion !== nextPolicy.version) {
          toUpdate.push({
            ...binding,
            pendingRetry: true,
            retryNotBeforeMs: undefined,
            updatedAtMs: now,
          })
        }
        toRequeue.push(binding.fileUid)
      }
    }

    if (toUpdate.length)
      await store.upsertBindings(toUpdate)

    if (toRequeue.length) {
      for (const fileUid of toRequeue) {
        if (!bgQueue.has(fileUid))
          bgQueue.set(fileUid, { fileUid, priority: 3, enqueuedAt: now })
      }
      onProgressChanged?.()
      if (isBackgroundAllowed())
        scheduleNextBgTick(0)
    }
    return toRequeue.length
  }

  async function retryItems(
    fileUids: readonly FileUid[],
    priority: Extract<ScrapePriority, 2 | 3> = 2,
  ): Promise<number> {
    if (disposed || !fileUids.length)
      return 0
    const now = clock.now()
    const bindings = await store.getBindings(fileUids)
    if (disposed || !bindings.length)
      return 0
    const bindingByUid = new Map(bindings.map(binding => [binding.fileUid, binding]))
    const presentUids: FileUid[] = []
    for (const fileUid of fileUids) {
      const binding = bindingByUid.get(fileUid)
      if (binding?.presence === 'present' && !binding.pendingRetry && (binding.retryNotBeforeMs === undefined
        || (binding.waitingForSource && options.canResumeSource?.() === false && binding.retryNotBeforeMs <= now))) {
        presentUids.push(fileUid)
      }
    }
    if (!presentUids.length)
      return 0
    let overrides: Map<FileUid, ManualOverride>
    if (store.getOverrides) {
      overrides = await store.getOverrides(presentUids)
    }
    else {
      const fallback = new Map<FileUid, ManualOverride>()
      const values = await Promise.all(presentUids.map(uid => store.getOverride(uid)))
      presentUids.forEach((uid, index) => {
        const override = values[index]
        if (override)
          fallback.set(uid, override)
      })
      overrides = fallback
    }
    if (disposed)
      return 0
    const toUpdate: MediaBinding[] = []
    const queued: FileUid[] = []
    for (const fileUid of presentUids) {
      const binding = bindingByUid.get(fileUid)
      if (!binding || binding.presence !== 'present')
        continue
      const override = overrides.get(fileUid)
      if (override?.mode === 'ignored' || override?.mode === 'pinned_media')
        continue
      categoryByUid.set(fileUid, binding.parsedIdentity.category)
      const retryDedupeKey = binding.dedupeQueryKey ?? buildDedupeQueryKey(binding.parsedIdentity)
      if (retryDedupeKey)
        dedupeKeyByUid.set(fileUid, retryDedupeKey)
      toUpdate.push({
        ...binding,
        pendingRetry: true,
        retryNotBeforeMs: undefined,
        updatedAtMs: now,
      })
      queued.push(fileUid)
    }
    if (toUpdate.length)
      await store.upsertBindings(toUpdate)
    if (queued.length) {
      onProgressChanged?.()
      enqueueBackground(queued, priority, queued.length === 1 ? { libreDmmLookups: new Set(queued) } : undefined)
    }
    return queued.length
  }

  async function retryAllFailed(): Promise<number> {
    const failedUids = store.listFailedBindingUids
      ? await store.listFailedBindingUids()
      : (await store.listAllBindings())
          .filter(binding => binding.presence === 'present' && binding.status === 'failed')
          .map(binding => binding.fileUid)
    return retryItems(failedUids, 2)
  }

  function createForegroundCancelledResult(startedAt: number): ForegroundLookupResult {
    return {
      hit: 'failed',
      elapsedMs: Math.max(0, clock.now() - startedAt),
      failureReason: '影库已更新',
    }
  }

  function cancelForeground(): void {
    foregroundGeneration += 1
    const controllers = [...foregroundControllers.values()]
    foregroundControllers.clear()
    for (const controller of controllers) {
      if (!controller.signal.aborted)
        controller.abort(FOREGROUND_CANCELLED)
    }
  }

  async function waitForForeground(): Promise<void> {
    while (inFlightByUid.size > 0) {
      await Promise.allSettled([...inFlightByUid.values()])
      await Promise.resolve()
    }
  }

  async function requestForeground(
    binding: MediaBinding,
    priority: Extract<ScrapePriority, 0 | 1>,
    reqOptions?: { parentDirNames?: readonly string[], signal?: AbortSignal },
  ): Promise<ForegroundLookupResult> {
    if (disposed)
      return { hit: 'failed', elapsedMs: 0, failureReason: '影库已关闭' }

    const startedAt = clock.now()
    const generation = foregroundGeneration
    const queueGeneration = queueClearGeneration

    const existing = await store.getBinding(binding.fileUid)
    if (disposed || generation !== foregroundGeneration)
      return createForegroundCancelledResult(startedAt)
    if (existing?.status === 'matched' && existing.mediaKey && !existing.pendingRetry) {
      const record = await store.getRecord(existing.mediaKey)
      if (disposed || generation !== foregroundGeneration)
        return createForegroundCancelledResult(startedAt)
      if (record) {
        return {
          hit: 'local',
          binding: existing,
          record,
          elapsedMs: Math.max(0, clock.now() - startedAt),
        }
      }
    }

    const activePromise = inFlightByUid.get(binding.fileUid)
    if (activePromise)
      return activePromise

    const promise = (async (): Promise<ForegroundLookupResult> => {
      fgActiveCount += 1
      const fgCategory = isScrapableCategory(binding.parsedIdentity.category)
        ? binding.parsedIdentity.category
        : undefined
      let fgPrimarySource: MovieSourceId | undefined
      if (fgCategory) {
        const policy = getPolicy()
        const enabledSet = policy.categoryEnabled ?? new Set<MovieSourceId>(policy.enabledSources)
        fgPrimarySource = getEffectiveCategorySources(fgCategory, policy.categoryOrders, enabledSet)[0]
        if (fgPrimarySource)
          activeFgSources.set(fgPrimarySource, (activeFgSources.get(fgPrimarySource) ?? 0) + 1)
      }

      const timeoutController = new AbortController()
      foregroundControllers.set(binding.fileUid, timeoutController)
      const timer = clock.setTimeout(() => {
        timeoutController.abort(createAbortError('前台刮削超时 5 秒'))
      }, foregroundTimeoutMs)

      const onExternalAbort = () => timeoutController.abort(reqOptions?.signal?.reason)
      if (reqOptions?.signal) {
        if (reqOptions.signal.aborted)
          onExternalAbort()
        else
          reqOptions.signal.addEventListener('abort', onExternalAbort, { once: true })
      }

      let foregroundUid: FileUid | undefined
      let removedQueueItem: BackgroundQueueItem | undefined
      let removedFromQueue = false
      const restoreQueuedItem = (notBeforeMs?: number) => {
        if (!removedFromQueue || disposed || foregroundUid === undefined || queueGeneration !== queueClearGeneration)
          return
        if (bgQueue.has(foregroundUid))
          return
        const base: BackgroundQueueItem = removedQueueItem ?? {
          fileUid: foregroundUid,
          priority: 3,
          enqueuedAt: clock.now(),
        }
        const nextItem: BackgroundQueueItem = {
          ...base,
          ...(notBeforeMs !== undefined ? { notBeforeMs } : {}),
        }
        bgQueue.set(foregroundUid, nextItem)
      }

      try {
        if (disposed || generation !== foregroundGeneration)
          return createForegroundCancelledResult(startedAt)
        const storedBinding = existing ?? binding
        foregroundUid = storedBinding.fileUid
        if (!existing)
          await store.upsertBindings([storedBinding])
        if (disposed || generation !== foregroundGeneration)
          return createForegroundCancelledResult(startedAt)

        removedQueueItem = bgQueue.get(storedBinding.fileUid)
        removedFromQueue = true
        bgQueue.delete(storedBinding.fileUid)
        const result = await executeScrapeForBinding(
          storedBinding,
          priority,
          timeoutController.signal,
          reqOptions?.parentDirNames,
          startedAt,
        )
        if (result.pendingTitleIdentity && !activeBgTasks.has(storedBinding.fileUid))
          restoreQueuedItem()
        if (result.hit === 'failed') {
          const retryAtMs = result.nextRetryAtMs
            ?? (result.retryAfterMs !== undefined ? clock.now() + result.retryAfterMs : undefined)
          restoreQueuedItem(retryAtMs)
        }
        if (disposed || generation !== foregroundGeneration)
          return createForegroundCancelledResult(startedAt)
        return {
          hit: result.hit,
          ...(result.binding ? { binding: result.binding } : {}),
          ...(result.record ? { record: result.record } : {}),
          elapsedMs: result.elapsedMs,
          ...(result.failureReason ? { failureReason: result.failureReason } : {}),
          ...(result.allSourcesCooldown ? { allSourcesCooldown: true } : {}),
          ...(result.retryAfterMs !== undefined ? { retryAfterMs: result.retryAfterMs } : {}),
          ...(result.onlineCompleted ? { onlineCompleted: true } : {}),
        }
      }
      catch (error) {
        if (reqOptions?.signal?.aborted) {
          restoreQueuedItem()
          throw error
        }
        if (
          timeoutController.signal.reason === FOREGROUND_CANCELLED
          || disposed
          || generation !== foregroundGeneration
        ) {
          restoreQueuedItem()
          return createForegroundCancelledResult(startedAt)
        }
        const elapsedMs = Math.max(0, clock.now() - startedAt)
        const isTimeout = timeoutController.signal.aborted
        const reason = isTimeout ? '超时 5s' : (error instanceof Error ? error.message : '刮削失败')
        const policy = getPolicy()
        const currentBinding = (await store.getBinding(binding.fileUid)) ?? binding
        const { binding: settled, nextRetryAtMs } = await settleBindingFailedWithBackoff(
          currentBinding,
          undefined,
          reason,
          elapsedMs,
          policy.version,
        )
        restoreQueuedItem(nextRetryAtMs)
        return { hit: 'failed', binding: settled, elapsedMs, failureReason: reason, onlineCompleted: true }
      }
      finally {
        clock.clearTimeout(timer)
        reqOptions?.signal?.removeEventListener('abort', onExternalAbort)
        if (foregroundControllers.get(binding.fileUid) === timeoutController)
          foregroundControllers.delete(binding.fileUid)
        if (fgPrimarySource) {
          const remaining = (activeFgSources.get(fgPrimarySource) ?? 1) - 1
          if (remaining <= 0)
            activeFgSources.delete(fgPrimarySource)
          else
            activeFgSources.set(fgPrimarySource, remaining)
        }
        fgActiveCount = Math.max(0, fgActiveCount - 1)
        if (!disposed && isBackgroundAllowed() && bgQueue.size > 0)
          scheduleNextBgTick(0)
      }
    })()

    inFlightByUid.set(binding.fileUid, promise)
    void promise.finally(() => {
      if (inFlightByUid.get(binding.fileUid) === promise)
        inFlightByUid.delete(binding.fileUid)
    }).catch(() => {})
    return promise
  }

  return {
    enqueueBackground,
    removeFromBackground,
    loadPendingFromStore,
    pauseBackground,
    resumeBackground,
    kickBackground() {
      scheduleNextBgTick(0)
    },
    onPolicyUpdated,
    retryItems,
    retryAllFailed,
    requestForeground,
    waitForForeground,
    clearQueues() {
      queueClearGeneration += 1
      bgQueue.clear()
      categoryCooldownUntil.clear()
      clearBgTimer()
      abortAllActiveBg('Queues cleared')
      cancelForeground()
    },
    dispose() {
      disposed = true
      clearBgTimer()
      bgQueue.clear()
      categoryByUid.clear()
      dedupeKeyByUid.clear()
      categoryCooldownUntil.clear()
      cancelForeground()
      for (const shared of inFlightByDedupeKey.values())
        shared.controller.abort(createAbortError('Scheduler disposed'))
      inFlightByDedupeKey.clear()
      inFlightByUid.clear()
      resolvedParentNamesByDir.clear()
      parentDirInFlight.clear()
      failedWaitKeyByUid.clear()
      failedUidsByBucket.clear()
      abortAllActiveBg('Scheduler disposed')
    },
  }
}
