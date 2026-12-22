import type { LibraryStore } from './store.ts'
import type {
  DriveVideoEntry,
  DriveVideoPage,
  LibraryClockPort,
  LibraryDrivePort,
  LibraryErrorKind,
  LibraryFileRow,
  LibraryScope,
  OfflineCompletedNotice,
  SyncStateRow,
} from './types.ts'
import { extractQualityTags, parseMediaIdentity } from '@115master/movie-code'
import { buildDedupeQueryKey } from './recordBuilder.ts'
import { normalizeLibraryScope } from './store.ts'

export const FULL_SCAN_PAGE_LIMIT = 1150
export const INCREMENTAL_WATERMARK_OVERLAP_SEC = 60
export const DEFAULT_FULL_RESCAN_INTERVAL_MS = 24 * 60 * 60 * 1000

const BARE_EPISODE_FILE_RE = /^(?:s\d{1,2}[ ._-]?e\d{1,4}|(?:(?:season[ ._-]?\d{1,2}|第[ \t]*[零〇一二两三四五六七八九十\d]+[ \t]*季)[ ._-])?(?:(?:ep?|ova|oad|sp)[ ._-]?\d{1,4}|\d{1,2}x\d{1,4}|第?[ \t]*[零〇一二两三四五六七八九十\d]{1,4}[ \t]*[集话話回]|\[?\d{1,4}(?:v\d)?\]?))(?:[ ._-].*)?\.[a-z0-9]{2,5}$/iu

export class LibraryIndexError extends Error {
  constructor(
    readonly kind: LibraryErrorKind,
    message: string,
    readonly unavailableFolderIds?: string[],
    readonly retryAfterMs?: number,
  ) {
    super(message)
    this.name = 'LibraryIndexError'
  }
}

export interface IndexScanCallbacks {
  onPhaseChange?: (phase: 'idle' | 'scanning_full' | 'syncing_incremental' | 'error') => void
  onTotalKnown?: (total: number) => void
  onPageIndexed?: (rows: LibraryFileRow[]) => void
}

export interface IndexEngineOptions {
  store: LibraryStore
  drive: LibraryDrivePort
  clock: LibraryClockPort
  fullRescanIntervalMs?: number
}

function classifyDriveError(error: unknown): LibraryIndexError {
  if (error instanceof LibraryIndexError)
    return error
  const err = error as { code?: string | number, status?: number, action?: string, retryAfterMs?: number, message?: string } | undefined
  if (err?.action === 'relogin' || err?.status === 401 || err?.code === 'SESSION_EXPIRED' || err?.code === 99)
    return new LibraryIndexError('auth', '登录状态已失效，请重新登录后重试。')
  if (err?.status === 404 || err?.code === 'NOT_FOUND')
    return new LibraryIndexError('folder_unavailable', '所选目录已不可用，请重新选择目录。')
  if (err?.status === 429 || err?.code === 'RATE_LIMITED') {
    return new LibraryIndexError(
      'network',
      '网盘请求过于频繁，请稍后重试。',
      undefined,
      err.retryAfterMs ?? 30_000,
    )
  }
  return new LibraryIndexError('network', err?.message || '暂时无法连接网盘，请检查网络后重试。')
}

function sleepWithClock(clock: LibraryClockPort, ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0)
    return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
      return
    }
    let timer: ReturnType<typeof setTimeout>
    const onAbort = () => {
      clock.clearTimeout(timer)
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    timer = clock.setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function needsParentDirContext(fileName: string, parsedTitle: string | undefined, category: string): boolean {
  if (parsedTitle && parsedTitle.trim().length >= 2)
    return false
  if (category === 'tv_episode' || category === 'anime')
    return true
  return BARE_EPISODE_FILE_RE.test(fileName.trim())
}

function deriveVdiQualityTags(vdi: number | undefined): string[] {
  if (!vdi || vdi <= 0)
    return []
  if (vdi >= 5)
    return ['4K']
  if (vdi === 4)
    return ['1080P']
  if (vdi === 3)
    return ['720P']
  return []
}

function mergeQualityTags(fileTags: readonly string[], vdi: number | undefined): string[] {
  const seen = new Set<string>(fileTags)
  for (const tag of deriveVdiQualityTags(vdi))
    seen.add(tag)
  return [...seen]
}

export function buildLibraryFileRow(
  entry: DriveVideoEntry,
  scanEpoch: number,
  parentDirNames?: readonly string[],
): LibraryFileRow {
  const parsedIdentity = parseMediaIdentity(entry.fileName, parentDirNames?.length ? { parentDirNames } : undefined)
  const qualityTags = mergeQualityTags(
    parsedIdentity.qualityTags.length ? parsedIdentity.qualityTags : extractQualityTags(entry.fileName),
    entry.vdi,
  )
  const dedupeQueryKey = buildDedupeQueryKey(parsedIdentity)
  const isUnknown = parsedIdentity.category === 'unknown'
  return {
    fid: entry.fid,
    parentId: entry.parentId,
    pickCode: entry.pickCode,
    fileName: entry.fileName,
    sizeBytes: entry.sizeBytes,
    ...(entry.sha1 ? { sha1: entry.sha1 } : {}),
    ...(entry.videoDurationSec !== undefined ? { videoDurationSec: entry.videoDurationSec } : {}),
    ...(entry.vdi !== undefined ? { vdi: entry.vdi } : {}),
    updatedAt: entry.updatedAt,
    qualityTags,
    parsedIdentity,
    ...(dedupeQueryKey ? { dedupeQueryKey } : {}),
    ...(parsedIdentity.season !== undefined ? { season: parsedIdentity.season } : {}),
    ...(parsedIdentity.episode !== undefined ? { episode: parsedIdentity.episode } : {}),
    status: isUnknown ? 'unmatched' : 'pending',
    ...(isUnknown ? { failureReason: '未识别出影片名称或番号' } : {}),
    scanEpoch,
  }
}

export interface IndexEngine {
  /** 解耦全速全量扫描（limit=1150, type=4, show_dir=0, 每页 1 次 IDB 事务，不被刮削反压） */
  runFullScan: (scope: LibraryScope, signal: AbortSignal, callbacks?: IndexScanCallbacks) => Promise<{
    totalFiles: number
    inserted: number
    removed: number
    epoch: number
  }>
  /** 机制一：周期时间倒排增量（o='user_ptime', asc=0, 水位线 lastMaxTime - 60，24h 满则全量 epoch 巡检） */
  runIncrementalSync: (scope: LibraryScope, signal: AbortSignal, callbacks?: IndexScanCallbacks) => Promise<{
    mode: 'incremental' | 'full'
    inserted: number
    pagesFetched: number
  }>
  /** 机制二：离线下载完成即时入队（扫描目标目录与 files 做差集，新视频返回后立刻 P2 入队） */
  scanOfflineDirectory: (
    notice: OfflineCompletedNotice,
    scope: LibraryScope,
    signal: AbortSignal,
  ) => Promise<LibraryFileRow[]>
  /** 为无剧名剧集按 parentId 轻量查父目录名（带内存缓存） */
  resolveParentDirNames: (parentId: string, signal: AbortSignal) => Promise<string[] | undefined>
  clearCaches: () => void
}

export function createIndexEngine(options: IndexEngineOptions): IndexEngine {
  const { store, drive, clock } = options
  const fullRescanIntervalMs = options.fullRescanIntervalMs ?? DEFAULT_FULL_RESCAN_INTERVAL_MS
  const parentDirCache = new Map<string, string[] | null>()

  async function resolveParentDirNames(parentId: string, signal: AbortSignal): Promise<string[] | undefined> {
    if (!parentId || parentId === '0' || !drive.getFolderInfo)
      return undefined
    if (parentDirCache.has(parentId))
      return parentDirCache.get(parentId) ?? undefined
    try {
      const info = await drive.getFolderInfo(parentId, signal)
      signal.throwIfAborted()
      if (!info || !info.available) {
        parentDirCache.set(parentId, null)
        return undefined
      }
      const names = [info.name, ...(info.parentNames ?? [])].map(s => s.trim()).filter(Boolean)
      const result = names.length ? names : null
      parentDirCache.set(parentId, result)
      return result ?? undefined
    }
    catch (error) {
      if (signal.aborted)
        throw error
      return undefined
    }
  }

  async function enrichAndBuildRows(
    entries: readonly DriveVideoEntry[],
    scanEpoch: number,
    signal: AbortSignal,
  ): Promise<LibraryFileRow[]> {
    /** 1. 首次快速解析，收集疑似无剧名的剧集/动画 parentId */
    const initialParsed = entries.map(entry => ({
      entry,
      identity: parseMediaIdentity(entry.fileName),
    }))

    const missingParentIds = new Set<string>()
    for (const item of initialParsed) {
      if (needsParentDirContext(item.entry.fileName, item.identity.title, item.identity.category)) {
        if (item.entry.parentId && item.entry.parentId !== '0')
          missingParentIds.add(item.entry.parentId)
      }
    }

    // 2. 按 parentId 聚合去重查询（绝不逐文件发请求）
    if (missingParentIds.size && drive.getFolderInfo) {
      for (const pid of missingParentIds) {
        signal.throwIfAborted()
        await resolveParentDirNames(pid, signal)
      }
    }

    return initialParsed.map(({ entry, identity }) => {
      const needsParent = needsParentDirContext(entry.fileName, identity.title, identity.category)
      const parentNames = needsParent ? (parentDirCache.get(entry.parentId) ?? undefined) : undefined
      return buildLibraryFileRow(entry, scanEpoch, parentNames)
    })
  }

  async function fetchPageWithRetry(
    req: Parameters<LibraryDrivePort['listVideos']>[0],
  ): Promise<DriveVideoPage> {
    let attempt = 0
    while (true) {
      req.signal.throwIfAborted()
      try {
        return await drive.listVideos(req)
      }
      catch (error) {
        if (req.signal.aborted)
          throw error
        const classified = classifyDriveError(error)
        if (classified.kind === 'auth' || classified.kind === 'folder_unavailable' || attempt >= 2)
          throw classified
        attempt++
        const delayMs = classified.retryAfterMs ?? (attempt * 400)
        await sleepWithClock(clock, delayMs, req.signal)
      }
    }
  }

  async function validateAndDedupeFolders(scope: LibraryScope, signal: AbortSignal): Promise<string[]> {
    const normalized = normalizeLibraryScope(scope)
    const folderIds = normalized.folders.map(item => item.cid)
    if (!folderIds.length)
      return []
    if (!drive.getFolderInfo)
      return folderIds

    const unavailable: string[] = []
    const ancestorsByCid = new Map<string, Set<string>>()

    for (const cid of folderIds) {
      signal.throwIfAborted()
      try {
        const info = await drive.getFolderInfo(cid, signal)
        if (!info || !info.available) {
          unavailable.push(cid)
          continue
        }
        const set = new Set<string>()
        if (info.parentId)
          set.add(info.parentId)
        ancestorsByCid.set(cid, set)
      }
      catch (error) {
        if (signal.aborted)
          throw error
        const classified = classifyDriveError(error)
        if (classified.kind === 'folder_unavailable')
          unavailable.push(cid)
        else
          throw classified
      }
    }

    if (unavailable.length) {
      throw new LibraryIndexError(
        'folder_unavailable',
        '所选目录已不可用，请重新选择目录。',
        unavailable,
      )
    }

    const selectedSet = new Set(folderIds)
    return folderIds.filter((cid) => {
      const ancestors = ancestorsByCid.get(cid)
      if (!ancestors)
        return true
      for (const ancestor of ancestors) {
        if (selectedSet.has(ancestor))
          return false
      }
      return true
    })
  }

  async function runFullScan(
    rawScope: LibraryScope,
    signal: AbortSignal,
    callbacks?: IndexScanCallbacks,
  ) {
    const scope = normalizeLibraryScope(rawScope)
    callbacks?.onPhaseChange?.('scanning_full')
    const now = clock.now()

    if (scope.mode === 'all') {
      const scopeKey = 'all'
      const prevSync = await store.getSyncState(scopeKey)
      const nextEpoch = (prevSync?.currentEpoch ?? 0) + 1
      let offset = 0
      let maxSeenTime = prevSync?.lastMaxTime ?? 0
      let totalInserted = 0
      let totalSeen = 0
      let reportedTotal = false

      while (true) {
        signal.throwIfAborted()
        const page = await fetchPageWithRetry({
          cid: '0',
          offset,
          limit: FULL_SCAN_PAGE_LIMIT,
          order: 'user_ptime',
          asc: 0,
          cur: 0,
          signal,
        })
        signal.throwIfAborted()

        if (!reportedTotal && page.totalCount !== undefined && Number.isFinite(page.totalCount)) {
          reportedTotal = true
          callbacks?.onTotalKnown?.(page.totalCount)
        }

        if (page.items.length > 0) {
          for (const item of page.items) {
            if (item.updatedAt > maxSeenTime)
              maxSeenTime = item.updatedAt
          }
          const rows = await enrichAndBuildRows(page.items, nextEpoch, signal)
          signal.throwIfAborted()
          const result = await store.upsertFilesBatch(rows)
          totalInserted += result.inserted.length
          totalSeen += page.items.length
          const changedRows = [...result.inserted, ...result.updated]
          if (changedRows.length)
            callbacks?.onPageIndexed?.(changedRows)
        }

        offset += page.items.length
        const exhausted = page.items.length === 0
          || (page.hasMore === false)
          || (page.totalCount !== undefined && offset >= page.totalCount)
          || (page.totalCount === undefined && page.items.length < FULL_SCAN_PAGE_LIMIT)
        if (exhausted)
          break
      }

      if (!reportedTotal)
        callbacks?.onTotalKnown?.(totalSeen)

      const removedFids = await store.deleteFilesByEpochLessThan(nextEpoch)
      if (removedFids.length)
        await store.pruneOrphanMediaRecords()

      const finalCounts = await store.getCounts()
      const syncRow: SyncStateRow = {
        scopeKey,
        lastMaxTime: maxSeenTime,
        lastFullScanAt: now,
        lastIncrementalAt: now,
        currentEpoch: nextEpoch,
        totalVideoCount: finalCounts.totalFiles,
      }
      await store.putSyncState(syncRow)
      callbacks?.onPhaseChange?.('idle')
      return {
        totalFiles: finalCounts.totalFiles,
        inserted: totalInserted,
        removed: removedFids.length,
        epoch: nextEpoch,
      }
    }

    /** 选定目录模式：校验目录可用性、父子归并去重，并清理范围外文件 */
    const rootCids = await validateAndDedupeFolders(scope, signal)
    const seenFids = new Set<string>()
    let totalInserted = 0
    let highestEpoch = 1

    for (const cid of rootCids) {
      signal.throwIfAborted()
      const scopeKey = `folder:${cid}`
      const prevSync = await store.getSyncState(scopeKey)
      const nextEpoch = (prevSync?.currentEpoch ?? 0) + 1
      highestEpoch = Math.max(highestEpoch, nextEpoch)
      let offset = 0
      let maxSeenTime = prevSync?.lastMaxTime ?? 0
      let folderCount = 0

      while (true) {
        signal.throwIfAborted()
        const page = await fetchPageWithRetry({
          cid,
          offset,
          limit: FULL_SCAN_PAGE_LIMIT,
          order: 'user_ptime',
          asc: 0,
          cur: 0,
          signal,
        })
        signal.throwIfAborted()

        if (page.items.length > 0) {
          const freshItems: DriveVideoEntry[] = []
          for (const item of page.items) {
            if (item.updatedAt > maxSeenTime)
              maxSeenTime = item.updatedAt
            if (!seenFids.has(item.fid)) {
              seenFids.add(item.fid)
              freshItems.push(item)
            }
          }
          if (freshItems.length) {
            const rows = await enrichAndBuildRows(freshItems, nextEpoch, signal)
            signal.throwIfAborted()
            const result = await store.upsertFilesBatch(rows)
            totalInserted += result.inserted.length
            folderCount += freshItems.length
            const changedRows = [...result.inserted, ...result.updated]
            if (changedRows.length)
              callbacks?.onPageIndexed?.(changedRows)
          }
        }

        offset += page.items.length
        const exhausted = page.items.length === 0
          || (page.hasMore === false)
          || (page.totalCount !== undefined && offset >= page.totalCount)
          || (page.totalCount === undefined && page.items.length < FULL_SCAN_PAGE_LIMIT)
        if (exhausted)
          break
      }

      await store.putSyncState({
        scopeKey,
        lastMaxTime: maxSeenTime,
        lastFullScanAt: now,
        lastIncrementalAt: now,
        currentEpoch: nextEpoch,
        totalVideoCount: folderCount,
      })
    }

    callbacks?.onTotalKnown?.(seenFids.size)
    const removedFids = await store.deleteFilesOutsideSet(seenFids)
    if (removedFids.length)
      await store.pruneOrphanMediaRecords()

    const finalCounts = await store.getCounts()
    callbacks?.onPhaseChange?.('idle')
    return {
      totalFiles: finalCounts.totalFiles,
      inserted: totalInserted,
      removed: removedFids.length,
      epoch: highestEpoch,
    }
  }

  async function runIncrementalSync(
    rawScope: LibraryScope,
    signal: AbortSignal,
    callbacks?: IndexScanCallbacks,
  ) {
    const scope = normalizeLibraryScope(rawScope)
    const now = clock.now()

    const targets: Array<{ scopeKey: string, cid: string }> = scope.mode === 'all'
      ? [{ scopeKey: 'all', cid: '0' }]
      : (await validateAndDedupeFolders(scope, signal)).map(cid => ({ scopeKey: `folder:${cid}`, cid }))

    /** 若任一目标从未全量扫过，或距上次全量巡检已超过 24 小时，则切到全量 epoch 巡检以清理已删视频 */
    let needsFullRescan = targets.length === 0
    for (const target of targets) {
      const state = await store.getSyncState(target.scopeKey)
      if (!state?.lastFullScanAt || (now - state.lastFullScanAt) >= fullRescanIntervalMs) {
        needsFullRescan = true
        break
      }
    }

    if (needsFullRescan) {
      const fullResult = await runFullScan(scope, signal, callbacks)
      return {
        mode: 'full' as const,
        inserted: fullResult.inserted,
        pagesFetched: 1,
      }
    }

    callbacks?.onPhaseChange?.('syncing_incremental')
    let totalInserted = 0
    let pagesFetched = 0

    for (const target of targets) {
      signal.throwIfAborted()
      const state = (await store.getSyncState(target.scopeKey))!
      const watermark = Math.max(0, state.lastMaxTime - INCREMENTAL_WATERMARK_OVERLAP_SEC)
      let offset = 0
      let maxSeenTime = state.lastMaxTime

      while (true) {
        signal.throwIfAborted()
        const page = await fetchPageWithRetry({
          cid: target.cid,
          offset,
          limit: FULL_SCAN_PAGE_LIMIT,
          order: 'user_ptime',
          asc: 0,
          cur: 0,
          signal,
        })
        pagesFetched++
        signal.throwIfAborted()

        if (!page.items.length)
          break

        const relevantItems: DriveVideoEntry[] = []
        for (const item of page.items) {
          if (item.updatedAt > maxSeenTime)
            maxSeenTime = item.updatedAt
          if (item.updatedAt >= watermark)
            relevantItems.push(item)
        }

        if (relevantItems.length) {
          const rows = await enrichAndBuildRows(relevantItems, state.currentEpoch, signal)
          signal.throwIfAborted()
          const result = await store.upsertFilesBatch(rows)
          totalInserted += result.inserted.length
          const changedRows = [...result.inserted, ...result.updated]
          if (changedRows.length)
            callbacks?.onPageIndexed?.(changedRows)
        }

        const lastItem = page.items[page.items.length - 1]!
        offset += page.items.length
        // 关键：只要当前页最后一条时间 < watermark，立即停止翻页（日常增量仅 1 次请求）
        if (lastItem.updatedAt < watermark)
          break
        if (page.hasMore === false || (page.totalCount !== undefined && offset >= page.totalCount))
          break
        if (page.totalCount === undefined && page.items.length < FULL_SCAN_PAGE_LIMIT)
          break
      }

      const counts = await store.getCounts()
      await store.putSyncState({
        ...state,
        lastMaxTime: maxSeenTime,
        lastIncrementalAt: now,
        totalVideoCount: counts.totalFiles,
      })
    }

    callbacks?.onPhaseChange?.('idle')
    return {
      mode: 'incremental' as const,
      inserted: totalInserted,
      pagesFetched,
    }
  }

  async function scanOfflineDirectory(
    notice: OfflineCompletedNotice,
    rawScope: LibraryScope,
    signal: AbortSignal,
  ): Promise<LibraryFileRow[]> {
    const dirId = notice.dirId?.trim()
    if (!dirId)
      return []
    const scope = normalizeLibraryScope(rawScope)

    // 选定目录模式下，若可快速判定目标目录不在已选目录内则忽略
    if (scope.mode === 'folders') {
      const selectedIds = new Set(scope.folders.map(item => item.cid))
      if (!selectedIds.has(dirId) && drive.getFolderInfo) {
        try {
          const info = await drive.getFolderInfo(dirId, signal)
          if (info && !info.available)
            return []
          if (info?.parentId && !selectedIds.has(info.parentId) && info.parentId === '0')
            return []
        }
        catch {
          // 无法快速判定时允许对目标目录做一次轻量检查
        }
      }
    }

    const syncState = await store.getSyncState(scope.mode === 'all' ? 'all' : `folder:${dirId}`)
    const scanEpoch = syncState?.currentEpoch ?? 1
    let offset = 0
    const newlyAdded: LibraryFileRow[] = []

    while (true) {
      signal.throwIfAborted()
      const page = await fetchPageWithRetry({
        cid: dirId,
        offset,
        limit: FULL_SCAN_PAGE_LIMIT,
        order: 'user_ptime',
        asc: 0,
        cur: 0,
        signal,
      })
      signal.throwIfAborted()

      if (!page.items.length)
        break

      const rows = await enrichAndBuildRows(page.items, scanEpoch, signal)
      signal.throwIfAborted()
      const result = await store.upsertFilesBatch(rows)
      newlyAdded.push(...result.inserted)

      offset += page.items.length
      if (page.hasMore === false || (page.totalCount !== undefined && offset >= page.totalCount))
        break
      if (page.totalCount === undefined && page.items.length < FULL_SCAN_PAGE_LIMIT)
        break
    }

    return newlyAdded
  }

  return {
    runFullScan,
    runIncrementalSync,
    scanOfflineDirectory,
    resolveParentDirNames,
    clearCaches() {
      parentDirCache.clear()
    },
  }
}
