import type { FileIndexReader, FileUid, IndexedEntry, SourceId } from '@115master/file-index'
import type { MediaIdentity } from '@115master/movie-code'
import type {
  ScrapableMediaCategory,
  ScrapeInput,
  ScrapeOutcome,
  ScrapePolicy,
  ScrapePriority,
  ScraperEngine,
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
import { identifyMedia } from '@115master/movie-code'
import {
  fileStem,
  getEffectiveCategorySources,
  getMovieSourceMeta,
  MAX_NFO_BYTES,
} from '@115master/movie-source'
import { buildDedupeQueryKey, buildMediaRecordFromResult } from './recordBuilder.ts'
import {
  DEFAULT_FILE_BACKOFF_SCHEDULE_MS,
  DEFAULT_MAX_AUTO_RETRIES,
} from './types.ts'
import { cloneBinding, createAbortError, extractPathParentNames, isSameContentHash } from './utils.ts'

export const DEFAULT_BACKGROUND_TICK_DELAY_MS = 50
export const DEFAULT_FOREGROUND_TIMEOUT_MS = 5000
const MIN_COOLDOWN_SLEEP_MS = 1000
const MAX_COOLDOWN_SLEEP_MS = 10 * 60_000
const DEFAULT_COOLDOWN_SLEEP_MS = 60_000

interface BackgroundQueueItem {
  fileUid: FileUid
  priority: Extract<ScrapePriority, 2 | 3>
  enqueuedAt: number
  notBeforeMs?: number
}

interface SharedDedupeRun {
  policyVersion: number
  controller: AbortController
  subscribers: Set<AbortSignal>
  promise: Promise<{
    outcome: ScrapeOutcome
    record?: MediaRecordRow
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
  foregroundTimeoutMs?: number
  fileBackoffScheduleMs?: readonly number[]
  maxAutoRetries?: number
}

export interface MediaScrapeScheduler {
  enqueueBackground: (
    fileUids: readonly FileUid[],
    priority: Extract<ScrapePriority, 2 | 3>,
    options?: { notBeforeMs?: number },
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
  clearQueues: () => void
  dispose: () => void
}

function isScrapableCategory(category: string): category is ScrapableMediaCategory {
  return category === 'movie' || category === 'tv_episode' || category === 'anime' || category === 'jav_code'
}

/**
 * 仅在当前分类有效启用的数据源包含支持 `oshash` 能力的来源且来源提供 `oshash` 能力时才注入 `computeOshash`。
 * 常规电影/剧集/动画不注入 `computeOshash`，从而保留 `ScraperEngine` 内存 in-flight 同剧去重合并。
 */
function shouldInjectOshash(
  category: string,
  policy: ScrapePolicy,
  capabilities: FileCapabilitiesPort | undefined,
): boolean {
  if (!capabilities?.oshash || !isScrapableCategory(category))
    return false
  const enabledSet = new Set(policy.enabledSources)
  const effectiveSources = getEffectiveCategorySources(category, policy.categoryOrders, enabledSet)
  return effectiveSources.some(id => getMovieSourceMeta(id).capabilities.includes('oshash'))
}

export async function findMatchingSidecarNfo(
  indexReader: FileIndexReader,
  target: Pick<MediaBinding, 'fileUid' | 'sourceId'> & { fileName: string, parentNativeId: string | null },
): Promise<IndexedEntry | undefined> {
  const siblings = await indexReader.listSiblings(
    { sourceId: target.sourceId, parentNativeId: target.parentNativeId },
    ['video', 'nfo'],
  )
  const nfos = siblings.filter(item => item.kind === 'nfo')
  if (!nfos.length)
    return undefined
  const targetStem = fileStem(target.fileName)
  const exact = nfos.find(item => fileStem(item.name) === targetStem)
  if (exact)
    return exact
  const videos = siblings.filter(item => item.kind === 'video')
  if (videos.length === 1 && videos[0]?.uid === target.fileUid)
    return nfos.find(item => item.name.toLowerCase() === 'movie.nfo')
  return undefined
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

  return identifyMedia({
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
  const foregroundTimeoutMs = options.foregroundTimeoutMs ?? DEFAULT_FOREGROUND_TIMEOUT_MS
  const fileBackoffScheduleMs = options.fileBackoffScheduleMs?.length
    ? options.fileBackoffScheduleMs
    : DEFAULT_FILE_BACKOFF_SCHEDULE_MS
  const maxAutoRetries = options.maxAutoRetries ?? DEFAULT_MAX_AUTO_RETRIES

  const bgQueue = new Map<FileUid, BackgroundQueueItem>()
  const inFlightByDedupeKey = new Map<string, SharedDedupeRun>()
  const inFlightByUid = new Map<FileUid, Promise<ForegroundLookupResult>>()

  let disposed = false
  let bgPaused = false
  let bgRunning = false
  let bgController: AbortController | null = null
  let bgActiveUid: FileUid | null = null
  let bgTimer: ReturnType<typeof setTimeout> | undefined
  let fgActiveCount = 0

  function clearBgTimer() {
    if (bgTimer !== undefined) {
      clock.clearTimeout(bgTimer)
      bgTimer = undefined
    }
  }

  function nextBackgroundItem(): { item?: BackgroundQueueItem, nextWakeDelayMs?: number } {
    const now = clock.now()
    let best: BackgroundQueueItem | undefined
    let earliestFuture = Number.POSITIVE_INFINITY

    for (const item of bgQueue.values()) {
      if (item.notBeforeMs !== undefined && item.notBeforeMs > now) {
        if (item.notBeforeMs < earliestFuture)
          earliestFuture = item.notBeforeMs
        continue
      }
      if (!best) {
        best = item
        continue
      }
      const rankDiff = item.priority - best.priority
      if (rankDiff < 0 || (rankDiff === 0 && item.enqueuedAt < best.enqueuedAt))
        best = item
    }

    if (best) {
      bgQueue.delete(best.fileUid)
      return { item: best }
    }
    if (Number.isFinite(earliestFuture))
      return { nextWakeDelayMs: Math.max(10, earliestFuture - now) }
    return {}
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

  async function settleBindingWithRecord(
    binding: MediaBinding,
    record: MediaRecordRow,
    matchedSource: string,
    elapsedMs: number,
    policyVersion: number,
    commitRecord: boolean,
    initialOverrideLockedAtMs?: number,
  ): Promise<{ binding: MediaBinding, stale: boolean, override?: ManualOverride }> {
    const guard = await resolveWritableBinding(binding, initialOverrideLockedAtMs)
    if (guard.stale)
      return { binding: guard.latest, stale: true, override: guard.override }

    const now = clock.now()
    const mergedDerived = guard.latest.derived ?? binding.derived
    const updated: MediaBinding = {
      ...cloneBinding(guard.latest),
      parsedIdentity: structuredClone(binding.parsedIdentity),
      ...(binding.season !== undefined ? { season: binding.season } : {}),
      ...(binding.episode !== undefined ? { episode: binding.episode } : {}),
      ...(mergedDerived !== undefined ? { derived: mergedDerived } : {}),
      mediaKey: record.mediaKey,
      dedupeQueryKey: binding.dedupeQueryKey ?? record.dedupeQueryKey ?? buildDedupeQueryKey(binding.parsedIdentity),
      status: 'matched',
      matchedSource,
      elapsedMs,
      failureReason: undefined,
      pendingRetry: false,
      retryCount: 0,
      retryNotBeforeMs: undefined,
      scrapedAtMs: now,
      updatedAtMs: now,
      policyVersion,
    }
    if (commitRecord || record.unreferencedSinceMs !== undefined)
      await store.commitMatch(record, [updated])
    else
      await store.upsertBindings([updated])
    onRecordUpdated?.({ fileUid: updated.fileUid, mediaKey: record.mediaKey })
    onProgressChanged?.()
    return { binding: updated, stale: false, override: guard.override }
  }

  async function settleBindingUnmatched(
    binding: MediaBinding,
    failureReason: string | undefined,
    elapsedMs: number,
    policyVersion: number,
    initialOverrideLockedAtMs?: number,
  ): Promise<{ binding: MediaBinding, stale: boolean }> {
    const guard = await resolveWritableBinding(binding, initialOverrideLockedAtMs)
    if (guard.stale)
      return { binding: guard.latest, stale: true }

    const now = clock.now()
    const mergedDerived = guard.latest.derived ?? binding.derived
    const updated: MediaBinding = {
      ...cloneBinding(guard.latest),
      parsedIdentity: structuredClone(binding.parsedIdentity),
      ...(mergedDerived !== undefined ? { derived: mergedDerived } : {}),
      mediaKey: undefined,
      matchedSource: undefined,
      status: 'unmatched',
      elapsedMs,
      failureReason,
      pendingRetry: false,
      retryCount: 0,
      retryNotBeforeMs: undefined,
      scrapedAtMs: now,
      updatedAtMs: now,
      policyVersion,
    }
    await store.upsertBindings([updated])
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
  ): Promise<{ binding: MediaBinding, nextRetryAtMs?: number, stale: boolean }> {
    const guard = await resolveWritableBinding(binding, initialOverrideLockedAtMs)
    if (guard.stale)
      return { binding: guard.latest, stale: true }

    const now = clock.now()
    const nextRetryCount = guard.latest.retryCount + 1
    const backoffDelay = fileBackoffScheduleMs[Math.min(nextRetryCount - 1, fileBackoffScheduleMs.length - 1)] ?? 300_000
    const nextRetryAtMs = nextRetryCount <= maxAutoRetries ? now + backoffDelay : undefined
    const mergedDerived = guard.latest.derived ?? binding.derived

    const updated: MediaBinding = {
      ...cloneBinding(guard.latest),
      parsedIdentity: structuredClone(binding.parsedIdentity),
      ...(mergedDerived !== undefined ? { derived: mergedDerived } : {}),
      status: 'failed',
      ...(matchedSource ? { matchedSource } : {}),
      elapsedMs,
      failureReason,
      pendingRetry: false,
      retryCount: nextRetryCount,
      ...(nextRetryAtMs !== undefined ? { retryNotBeforeMs: nextRetryAtMs } : { retryNotBeforeMs: undefined }),
      scrapedAtMs: now,
      updatedAtMs: now,
      policyVersion,
    }
    await store.upsertBindings([updated])
    onRecordUpdated?.({ fileUid: updated.fileUid })
    onProgressChanged?.()
    return { binding: updated, nextRetryAtMs, stale: false }
  }

  function awaitSharedRun(
    shared: SharedDedupeRun,
    callerSignal: AbortSignal,
  ): Promise<{ outcome: ScrapeOutcome, record?: MediaRecordRow }> {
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
  ): Promise<ForegroundLookupResult & { cooldownSleepMs?: number, nextRetryAtMs?: number }> {
    const startedAt = clock.now()
    const policy = getPolicy()
    const binding = cloneBinding(initialBinding)

    /** 1. 遵循 manual_overrides 单真相源 */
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

    /** 2. 补查父目录名（仅无剧名纯集数文件或缺少目录上下文时按需解析） */
    let resolvedParents = parentDirNames?.length
      ? parentDirNames
      : extractPathParentNames(binding.fileSnapshot.path)
    if (
      !resolvedParents?.length
      && resolveParentDirNames
      && !binding.parsedIdentity.title
      && binding.fileSnapshot.parentNativeId
    ) {
      const fetched = await resolveParentDirNames(binding.sourceId, binding.fileSnapshot.parentNativeId, signal)
      signal.throwIfAborted()
      if (fetched?.length)
        resolvedParents = fetched
    }

    const identity = buildScrapeIdentity(binding, override, resolvedParents)
    binding.parsedIdentity = identity.parsed
    if (identity.parsed.season !== undefined)
      binding.season = identity.parsed.season
    if (identity.parsed.episode !== undefined)
      binding.episode = identity.parsed.episode

    const capabilities = capabilitiesFor?.(binding.sourceId)

    /** 3. 检测同目录匹配侧车 .nfo（存在时优先本地 NFO，跳过在线去重缓存） */
    const matchingNfo = policy.nfoEnabled && capabilities?.sidecar
      ? await findMatchingSidecarNfo(indexReader, {
          fileUid: binding.fileUid,
          sourceId: binding.sourceId,
          fileName: binding.fileSnapshot.name,
          parentNativeId: binding.fileSnapshot.parentNativeId,
        })
      : undefined
    signal.throwIfAborted()

    /** 4. 计算是否需要注入 OSHASH（仅在当前分类启用源包含支持 oshash 的源且能力存在时注入） */
    const injectOshash = shouldInjectOshash(identity.parsed.category, policy, capabilities)

    // 5. 未识别且无侧车 NFO、无 OSHASH、无自定义查询时直接 0 请求落盘 unmatched
    if (
      identity.parsed.category === 'unknown'
      && !identity.tmdb
      && !matchingNfo
      && !injectOshash
      && override?.mode !== 'custom_query'
    ) {
      const settled = await settleBindingUnmatched(binding, '未识别出影片名称或番号', 0, policy.version, initialOverrideLockedAtMs)
      return { hit: 'unmatched', binding: settled.binding, elapsedMs: 0, failureReason: settled.binding.failureReason }
    }

    const dedupeKey = override?.mode === 'custom_query'
      ? undefined
      : (buildDedupeQueryKey(identity.parsed) ?? binding.dedupeQueryKey)
    if (dedupeKey)
      binding.dedupeQueryKey = dedupeKey

    const bypassLocalRecordCache = Boolean(matchingNfo)
      || override?.mode === 'custom_query'
      || Boolean(binding.pendingRetry)

    // 6. 本地 records 去重命中（0ms / 0 次外部请求）
    if (dedupeKey && !bypassLocalRecordCache) {
      const existingRecord = await store.findRecordByDedupeKey(dedupeKey)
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

    /** 7. 同剧多集 / 同片多版本内存 in-flight 并发合并（非 OSHASH、非本地 NFO、非 custom_query） */
    const canDedupeInFlight = Boolean(dedupeKey) && !matchingNfo && !injectOshash && override?.mode !== 'custom_query'
    if (canDedupeInFlight && dedupeKey) {
      const active = inFlightByDedupeKey.get(dedupeKey)
      if (active && active.policyVersion === policy.version && !active.controller.signal.aborted) {
        const shared = await awaitSharedRun(active, signal)
        const elapsedMs = Math.max(0, clock.now() - startedAt)
        if (shared.outcome.status === 'matched' && shared.record) {
          /** 统一原子提交 record + binding，避免领头方提前取消导致等待方留下悬空 mediaKey */
          const settled = await settleBindingWithRecord(
            binding,
            shared.record,
            shared.outcome.matchedSource,
            elapsedMs,
            policy.version,
            true,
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
              elapsedMs,
            }
          }
          return { hit: 'scraped', binding: settled.binding, record: shared.record, elapsedMs }
        }
        if (shared.outcome.status === 'failed' && shared.outcome.allSourcesCooldown) {
          const sleepMs = Math.max(
            MIN_COOLDOWN_SLEEP_MS,
            Math.min(MAX_COOLDOWN_SLEEP_MS, shared.outcome.retryAfterMs ?? DEFAULT_COOLDOWN_SLEEP_MS),
          )
          return {
            hit: 'failed',
            binding,
            elapsedMs,
            failureReason: shared.outcome.failureReason,
            cooldownSleepMs: sleepMs,
          }
        }
        if (shared.outcome.status === 'failed') {
          const { binding: settled, nextRetryAtMs } = await settleBindingFailedWithBackoff(
            binding,
            shared.outcome.matchedSource,
            shared.outcome.failureReason,
            elapsedMs,
            policy.version,
            initialOverrideLockedAtMs,
          )
          return { hit: 'failed', binding: settled, elapsedMs, failureReason: settled.failureReason, nextRetryAtMs }
        }
        const unmatchedReason = shared.outcome.status === 'unmatched' ? shared.outcome.failureReason : undefined
        const settled = await settleBindingUnmatched(binding, unmatchedReason, elapsedMs, policy.version, initialOverrideLockedAtMs)
        return { hit: 'unmatched', binding: settled.binding, elapsedMs, failureReason: settled.binding.failureReason }
      }
    }

    /** 8. 构造无状态 ScrapeInput（不传 fileUid 给刮削器；派生缓存保存在 binding.derived 且绝不回写索引库） */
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

    const executeOnline = async (runSignal: AbortSignal): Promise<{ outcome: ScrapeOutcome, record?: MediaRecordRow }> => {
      const outcome = await scraper.scrapeOne({
        input: buildInput(),
        policy,
        priority,
        signal: runSignal,
      })

      if (outcome.status === 'matched') {
        const now = clock.now()
        const tempRecord = buildMediaRecordFromResult(binding, outcome.result, now)
        const existingRecord = await store.getRecord(tempRecord.mediaKey)
        const record = existingRecord
          ? buildMediaRecordFromResult(binding, outcome.result, now, existingRecord)
          : tempRecord
        return { outcome, record }
      }
      return { outcome }
    }

    let runResult: { outcome: ScrapeOutcome, record?: MediaRecordRow }
    if (canDedupeInFlight && dedupeKey) {
      const sharedController = new AbortController()
      const sharedEntry: SharedDedupeRun = {
        policyVersion: policy.version,
        controller: sharedController,
        subscribers: new Set<AbortSignal>(),
        promise: executeOnline(sharedController.signal).finally(() => {
          if (inFlightByDedupeKey.get(dedupeKey) === sharedEntry)
            inFlightByDedupeKey.delete(dedupeKey)
        }),
      }
      void sharedEntry.promise.catch(() => {})
      inFlightByDedupeKey.set(dedupeKey, sharedEntry)
      runResult = await awaitSharedRun(sharedEntry, signal)
    }
    else {
      runResult = await executeOnline(signal)
    }

    signal.throwIfAborted()
    const { outcome, record } = runResult
    const elapsedMs = outcome.elapsedMs ?? Math.max(0, clock.now() - startedAt)

    if (outcome.status === 'matched' && record) {
      const settled = await settleBindingWithRecord(
        binding,
        record,
        outcome.matchedSource,
        elapsedMs,
        policy.version,
        true,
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
          elapsedMs,
        }
      }
      return { hit: 'scraped', binding: settled.binding, record, elapsedMs }
    }

    // 全源熔断冷却：调度器休眠至 retryAfterMs，严禁累加文件 retryCount 或误标 failed
    if (outcome.status === 'failed' && outcome.allSourcesCooldown) {
      const sleepMs = Math.max(
        MIN_COOLDOWN_SLEEP_MS,
        Math.min(MAX_COOLDOWN_SLEEP_MS, outcome.retryAfterMs ?? DEFAULT_COOLDOWN_SLEEP_MS),
      )
      return {
        hit: 'failed',
        binding,
        elapsedMs,
        failureReason: outcome.failureReason,
        cooldownSleepMs: sleepMs,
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
      )
      return { hit: 'failed', binding: settled, elapsedMs, failureReason: settled.failureReason, nextRetryAtMs }
    }

    const unmatchedReason = outcome.status === 'unmatched' ? outcome.failureReason : undefined
    const settled = await settleBindingUnmatched(binding, unmatchedReason, elapsedMs, policy.version, initialOverrideLockedAtMs)
    return { hit: 'unmatched', binding: settled.binding, elapsedMs, failureReason: settled.binding.failureReason }
  }

  function scheduleNextBgTick(delayMs = backgroundTickDelayMs) {
    clearBgTimer()
    if (disposed || bgPaused || bgRunning || !isBackgroundAllowed() || bgQueue.size === 0)
      return
    bgTimer = clock.setTimeout(() => {
      bgTimer = undefined
      void pumpBackground()
    }, Math.max(0, delayMs))
  }

  async function pumpBackground() {
    if (disposed || bgPaused || bgRunning || !isBackgroundAllowed())
      return
    if (fgActiveCount > 0) {
      scheduleNextBgTick(Math.max(backgroundTickDelayMs, 50))
      return
    }

    const { item: next, nextWakeDelayMs } = nextBackgroundItem()
    if (!next) {
      if (nextWakeDelayMs !== undefined)
        scheduleNextBgTick(nextWakeDelayMs)
      return
    }

    bgRunning = true
    const controller = new AbortController()
    bgController = controller
    bgActiveUid = next.fileUid

    try {
      const binding = await store.getBinding(next.fileUid)
      if (!binding || binding.presence !== 'present' || controller.signal.aborted)
        return

      // 跳过已被前台匹配且无需重刮的绑定
      if (binding.status === 'matched' && !binding.pendingRetry)
        return

      /** 跳过未到持久化退避时间点的失败条目，重新放回等待队列 */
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

      if (binding.status === 'failed' && !binding.pendingRetry && binding.retryCount >= maxAutoRetries)
        return

      const result = await executeScrapeForBinding(binding, next.priority, controller.signal)
      if (result.cooldownSleepMs && !controller.signal.aborted && !disposed) {
        bgQueue.set(next.fileUid, { ...next, notBeforeMs: clock.now() + result.cooldownSleepMs })
      }
      else if (result.nextRetryAtMs !== undefined && !controller.signal.aborted && !disposed) {
        bgQueue.set(next.fileUid, { ...next, priority: 3, notBeforeMs: result.nextRetryAtMs })
      }
    }
    catch (error) {
      if (!controller.signal.aborted && !disposed) {
        const current = await store.getBinding(next.fileUid)
        if (current && current.presence === 'present' && (current.status === 'pending' || current.pendingRetry || current.status === 'failed')) {
          const policy = getPolicy()
          const msg = error instanceof Error ? error.message : '刮削失败'
          const { nextRetryAtMs } = await settleBindingFailedWithBackoff(current, undefined, msg, 0, policy.version)
          if (nextRetryAtMs !== undefined && !disposed)
            bgQueue.set(next.fileUid, { ...next, priority: 3, notBeforeMs: nextRetryAtMs })
        }
      }
      else if (controller.signal.aborted && !disposed && bgPaused) {
        bgQueue.set(next.fileUid, next)
      }
    }
    finally {
      if (bgController === controller) {
        bgController = null
        bgActiveUid = null
      }
      bgRunning = false
      if (!disposed && !bgPaused && isBackgroundAllowed() && bgQueue.size > 0)
        scheduleNextBgTick(backgroundTickDelayMs)
    }
  }

  function enqueueBackground(
    fileUids: readonly FileUid[],
    priority: Extract<ScrapePriority, 2 | 3>,
    enqueueOptions?: { notBeforeMs?: number },
  ) {
    if (disposed || !fileUids.length)
      return
    const now = clock.now()
    for (const fileUid of fileUids) {
      const existing = bgQueue.get(fileUid)
      const shouldReplace = !existing
        || priority < existing.priority
        || (enqueueOptions?.notBeforeMs === undefined && existing.notBeforeMs !== undefined)
      if (shouldReplace) {
        bgQueue.set(fileUid, {
          fileUid,
          priority,
          enqueuedAt: existing?.enqueuedAt ?? now,
          ...(enqueueOptions?.notBeforeMs !== undefined ? { notBeforeMs: enqueueOptions.notBeforeMs } : {}),
        })
      }
    }
    scheduleNextBgTick(0)
  }

  function removeFromBackground(fileUids: readonly FileUid[]) {
    for (const fileUid of fileUids) {
      bgQueue.delete(fileUid)
      if (bgActiveUid === fileUid) {
        bgController?.abort(createAbortError('Background item cancelled'))
        bgController = null
        bgActiveUid = null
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
      else if (
        binding.status === 'failed'
        && binding.retryNotBeforeMs !== undefined
        && binding.retryCount < maxAutoRetries
      ) {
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

  function pauseBackground() {
    bgPaused = true
    clearBgTimer()
    bgController?.abort(createAbortError('Background paused'))
    bgController = null
    bgActiveUid = null
  }

  function resumeBackground() {
    if (disposed)
      return
    bgPaused = false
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
    const affectedSet = new Set<string>(affectedCategories)
    const allBindings = await store.listAllBindings()
    const overrides = new Map((await store.listAllOverrides()).map(row => [row.fileUid, row.override]))
    const toUpdate: MediaBinding[] = []
    const toRequeue: FileUid[] = []
    const now = clock.now()

    for (const binding of allBindings) {
      if (binding.presence !== 'present')
        continue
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
      if (!bgPaused && isBackgroundAllowed())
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
    const toUpdate: MediaBinding[] = []
    const queued: FileUid[] = []
    for (const fileUid of fileUids) {
      const binding = await store.getBinding(fileUid)
      if (!binding || binding.presence !== 'present')
        continue
      const override = await store.getOverride(fileUid)
      if (override?.mode === 'ignored' || override?.mode === 'pinned_media')
        continue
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
      enqueueBackground(queued, priority)
    }
    return queued.length
  }

  async function retryAllFailed(): Promise<number> {
    const allBindings = await store.listAllBindings()
    const failedUids = allBindings
      .filter(binding => binding.presence === 'present' && binding.status === 'failed')
      .map(binding => binding.fileUid)
    return retryItems(failedUids, 2)
  }

  async function requestForeground(
    binding: MediaBinding,
    priority: Extract<ScrapePriority, 0 | 1>,
    reqOptions?: { parentDirNames?: readonly string[], signal?: AbortSignal },
  ): Promise<ForegroundLookupResult> {
    if (disposed)
      return { hit: 'failed', elapsedMs: 0, failureReason: '影库已关闭' }

    const startedAt = clock.now()

    /** 1. 优先 0ms 命中本地 records（即使后台已暂停也照常返回） */
    const existing = await store.getBinding(binding.fileUid)
    if (existing?.status === 'matched' && existing.mediaKey && !existing.pendingRetry) {
      const record = await store.getRecord(existing.mediaKey)
      if (record) {
        return {
          hit: 'local',
          binding: existing,
          record,
          elapsedMs: Math.max(0, clock.now() - startedAt),
        }
      }
    }

    /** 2. 合并同一 fileUid 的并发前台请求 */
    const activePromise = inFlightByUid.get(binding.fileUid)
    if (activePromise)
      return activePromise

    /** 3. P0/P1 前台抢占：无视 backgroundPaused，受 foregroundTimeoutMs 硬超时保护 */
    const promise = (async (): Promise<ForegroundLookupResult> => {
      fgActiveCount += 1
      const timeoutController = new AbortController()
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

      try {
        const storedBinding = existing ?? binding
        if (!existing)
          await store.upsertBindings([storedBinding])

        bgQueue.delete(storedBinding.fileUid)
        const result = await executeScrapeForBinding(
          storedBinding,
          priority,
          timeoutController.signal,
          reqOptions?.parentDirNames,
        )
        return {
          hit: result.hit,
          ...(result.binding ? { binding: result.binding } : {}),
          ...(result.record ? { record: result.record } : {}),
          elapsedMs: result.elapsedMs,
          ...(result.failureReason ? { failureReason: result.failureReason } : {}),
        }
      }
      catch (error) {
        if (reqOptions?.signal?.aborted)
          throw error
        const elapsedMs = Math.max(0, clock.now() - startedAt)
        const isTimeout = timeoutController.signal.aborted
        const reason = isTimeout ? '超时 5s' : (error instanceof Error ? error.message : '刮削失败')
        const policy = getPolicy()
        const currentBinding = (await store.getBinding(binding.fileUid)) ?? binding
        const { binding: settled } = await settleBindingFailedWithBackoff(
          currentBinding,
          undefined,
          reason,
          elapsedMs,
          policy.version,
        )
        return { hit: 'failed', binding: settled, elapsedMs, failureReason: reason }
      }
      finally {
        clock.clearTimeout(timer)
        reqOptions?.signal?.removeEventListener('abort', onExternalAbort)
        fgActiveCount = Math.max(0, fgActiveCount - 1)
        if (fgActiveCount === 0 && !bgPaused && !disposed && isBackgroundAllowed() && bgQueue.size > 0)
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
    clearQueues() {
      bgQueue.clear()
      clearBgTimer()
      bgController?.abort(createAbortError('Queues cleared'))
      bgController = null
      bgActiveUid = null
    },
    dispose() {
      disposed = true
      bgPaused = true
      clearBgTimer()
      bgQueue.clear()
      for (const shared of inFlightByDedupeKey.values())
        shared.controller.abort(createAbortError('Scheduler disposed'))
      inFlightByDedupeKey.clear()
      inFlightByUid.clear()
      bgController?.abort(createAbortError('Scheduler disposed'))
      bgController = null
      bgActiveUid = null
    },
  }
}
