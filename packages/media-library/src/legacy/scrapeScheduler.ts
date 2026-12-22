import type { ScrapableMediaCategory } from '@115master/movie-source'
import type { LibraryStore } from './store.ts'
import type {
  ForegroundLookupResult,
  LibraryClockPort,
  LibraryFileRow,
  LibraryPriority,
  LibraryScrapeOutcome,
  LibraryScrapePort,
  LibrarySourcePolicy,
  MediaRecordRow,
} from './types.ts'
import { buildDedupeQueryKey, buildMediaRecordFromResult } from './recordBuilder.ts'

export const DEFAULT_BACKGROUND_DOUBAN_MIN_INTERVAL_MS = 2500
export const DEFAULT_BACKGROUND_TICK_DELAY_MS = 50
export const DEFAULT_FOREGROUND_TIMEOUT_MS = 5000
const MIN_COOLDOWN_SLEEP_MS = 1000
const MAX_COOLDOWN_SLEEP_MS = 10 * 60_000

const PRIORITY_RANK: Record<LibraryPriority, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3,
}

interface BackgroundQueueItem {
  fid: string
  priority: Extract<LibraryPriority, 'P2' | 'P3'>
  enqueuedAt: number
  /** 当该分类全部候选源冷却时，延迟至该时间戳后再尝试，避免空转且不阻塞其他分类 */
  notBefore?: number
}

interface InFlightDedupeEntry {
  policyVersion: number
  promise: Promise<{
    outcome: LibraryScrapeOutcome
    record?: MediaRecordRow
  }>
}

export interface ScrapeSchedulerOptions {
  store: LibraryStore
  scraper: LibraryScrapePort
  clock: LibraryClockPort
  getPolicy: () => LibrarySourcePolicy
  resolveParentDirNames?: (parentId: string, signal: AbortSignal) => Promise<string[] | undefined>
  isBackgroundAllowed: () => boolean
  onProgressChanged?: () => void
  onRecordUpdated?: (event: { fid: string, mediaKey?: string }) => void
  backgroundDoubanMinIntervalMs?: number
  backgroundTickDelayMs?: number
  foregroundTimeoutMs?: number
}

export interface ScrapeScheduler {
  enqueueBackground: (fids: readonly string[], priority: Extract<LibraryPriority, 'P2' | 'P3'>) => void
  loadPendingFromStore: () => Promise<number>
  pauseBackground: () => void
  resumeBackground: () => void
  kickBackground: () => void
  onPolicyUpdated: (policy: LibrarySourcePolicy, affectedCategories: readonly ScrapableMediaCategory[]) => Promise<number>
  retryFids: (fids: readonly string[], priority?: Extract<LibraryPriority, 'P2' | 'P3'>) => Promise<number>
  retryAllFailed: () => Promise<number>
  requestForeground: (
    file: LibraryFileRow,
    priority: Extract<LibraryPriority, 'P0' | 'P1'>,
    options?: { parentDirNames?: readonly string[], signal?: AbortSignal },
  ) => Promise<ForegroundLookupResult>
  clearQueues: () => void
  dispose: () => void
}

function isScrapableCategory(category: string): category is ScrapableMediaCategory {
  return category === 'movie' || category === 'tv_episode' || category === 'anime' || category === 'jav_code'
}

function usesDoubanInPolicy(policy: LibrarySourcePolicy, category: string): boolean {
  if (!isScrapableCategory(category))
    return false
  if (!policy.enabledSources.includes('Douban'))
    return false
  const order = policy.categoryOrders[category]
  return Boolean(order?.includes('Douban'))
}

function waitWithClock(clock: LibraryClockPort, ms: number, signal: AbortSignal): Promise<void> {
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

export function createScrapeScheduler(options: ScrapeSchedulerOptions): ScrapeScheduler {
  const {
    store,
    scraper,
    clock,
    getPolicy,
    resolveParentDirNames,
    isBackgroundAllowed,
    onProgressChanged,
    onRecordUpdated,
  } = options

  const backgroundDoubanMinIntervalMs = options.backgroundDoubanMinIntervalMs ?? DEFAULT_BACKGROUND_DOUBAN_MIN_INTERVAL_MS
  const backgroundTickDelayMs = options.backgroundTickDelayMs ?? DEFAULT_BACKGROUND_TICK_DELAY_MS
  const foregroundTimeoutMs = options.foregroundTimeoutMs ?? DEFAULT_FOREGROUND_TIMEOUT_MS

  const bgQueue = new Map<string, BackgroundQueueItem>()
  const inFlightByDedupeKey = new Map<string, InFlightDedupeEntry>()
  const inFlightByFid = new Map<string, Promise<ForegroundLookupResult>>()

  let disposed = false
  let bgPaused = false
  let bgRunning = false
  let bgController: AbortController | null = null
  let bgTimer: ReturnType<typeof setTimeout> | undefined
  let lastBgDoubanAt = 0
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
      if (item.notBefore !== undefined && item.notBefore > now) {
        if (item.notBefore < earliestFuture)
          earliestFuture = item.notBefore
        continue
      }
      if (!best) {
        best = item
        continue
      }
      const rankDiff = PRIORITY_RANK[item.priority] - PRIORITY_RANK[best.priority]
      if (rankDiff < 0 || (rankDiff === 0 && item.enqueuedAt < best.enqueuedAt))
        best = item
    }
    if (best) {
      bgQueue.delete(best.fid)
      return { item: best }
    }
    if (Number.isFinite(earliestFuture))
      return { nextWakeDelayMs: Math.max(MIN_COOLDOWN_SLEEP_MS, Math.min(MAX_COOLDOWN_SLEEP_MS, earliestFuture - now)) }
    return {}
  }

  function isDoubanCoolingDown(): boolean {
    const healthList = scraper.getSourceHealth?.()
    if (!healthList?.length)
      return false
    const douban = healthList.find(item => item.id === 'Douban')
    return douban?.health === 'cooldown'
  }

  async function settleFileWithRecord(
    file: LibraryFileRow,
    record: MediaRecordRow,
    matchedSource: string,
    elapsedMs: number,
    policyVersion: number,
  ): Promise<LibraryFileRow> {
    const now = clock.now()
    const updatedFile: LibraryFileRow = {
      ...file,
      mediaKey: record.mediaKey,
      dedupeQueryKey: file.dedupeQueryKey ?? record.dedupeQueryKey ?? buildDedupeQueryKey(file.parsedIdentity),
      status: 'matched',
      matchedSource,
      elapsedMs,
      failureReason: undefined,
      scrapedAt: now,
      policyVersion,
      pendingRetry: false,
    }
    await store.putFile(updatedFile)
    onRecordUpdated?.({ fid: updatedFile.fid, mediaKey: record.mediaKey })
    onProgressChanged?.()
    return updatedFile
  }

  async function settleFileWithoutMatch(
    file: LibraryFileRow,
    status: 'unmatched' | 'failed',
    matchedSource: string | undefined,
    failureReason: string | undefined,
    elapsedMs: number,
    policyVersion: number,
  ): Promise<LibraryFileRow> {
    const now = clock.now()
    const updatedFile: LibraryFileRow = {
      ...file,
      mediaKey: undefined,
      status,
      matchedSource,
      elapsedMs,
      failureReason,
      scrapedAt: now,
      policyVersion,
      pendingRetry: false,
    }
    await store.putFile(updatedFile)
    onRecordUpdated?.({ fid: updatedFile.fid })
    onProgressChanged?.()
    return updatedFile
  }

  async function executeScrapeForFile(
    file: LibraryFileRow,
    priority: LibraryPriority,
    signal: AbortSignal,
    parentDirNames?: readonly string[],
  ): Promise<ForegroundLookupResult> {
    const startedAt = clock.now()
    const policy = getPolicy()

    // 1. 未识别文件直接 0 请求落盘为 unmatched
    if (file.parsedIdentity.category === 'unknown') {
      const settled = await settleFileWithoutMatch(
        file,
        'unmatched',
        undefined,
        '未识别出影片名称或番号',
        0,
        policy.version,
      )
      return { hit: 'unmatched', file: settled, elapsedMs: 0, failureReason: settled.failureReason }
    }

    /** 2. 同剧多集 & 同片多版本去重：先查本地 media_records（0ms 命中，0 次外部请求） */
    const dedupeKey = file.dedupeQueryKey ?? buildDedupeQueryKey(file.parsedIdentity)
    if (dedupeKey) {
      const existingRecord = await store.findMediaRecordByDedupeKey(dedupeKey)
      if (existingRecord) {
        const settled = await settleFileWithRecord(
          file,
          existingRecord,
          existingRecord.sources[0] || 'LocalCache',
          Math.max(0, clock.now() - startedAt),
          policy.version,
        )
        return {
          hit: 'local',
          file: settled,
          record: existingRecord,
          elapsedMs: Math.max(0, clock.now() - startedAt),
        }
      }

      /** 3. 合并内存 in-flight 查询：40 集同一剧集并发入队只发 1 次外部请求！ */
      const inFlight = inFlightByDedupeKey.get(dedupeKey)
      if (inFlight && inFlight.policyVersion === policy.version) {
        const shared = await inFlight.promise
        signal.throwIfAborted()
        const elapsedMs = Math.max(0, clock.now() - startedAt)
        if (shared.outcome.status === 'matched' && shared.record) {
          const settled = await settleFileWithRecord(
            file,
            shared.record,
            shared.outcome.matchedSource,
            elapsedMs,
            policy.version,
          )
          return { hit: 'scraped', file: settled, record: shared.record, elapsedMs }
        }
        const failureReason = shared.outcome.status === 'matched' ? undefined : shared.outcome.failureReason
        const status = shared.outcome.status === 'failed' ? 'failed' : 'unmatched'
        const settled = await settleFileWithoutMatch(
          file,
          status,
          shared.outcome.matchedSource,
          failureReason,
          elapsedMs,
          policy.version,
        )
        return { hit: status, file: settled, elapsedMs, failureReason: settled.failureReason }
      }
    }

    /** 4. 发起受控外部刮削，并用 inFlightByDedupeKey 共享给同时到达的同剧/同片文件 */
    const resolvedParents = parentDirNames?.length
      ? parentDirNames
      : (resolveParentDirNames && !file.parsedIdentity.title && file.parentId !== '0'
          ? await resolveParentDirNames(file.parentId, signal)
          : undefined)

    const isBackgroundP3 = priority === 'P3'
    if (isBackgroundP3 && usesDoubanInPolicy(policy, file.parsedIdentity.category) && !isDoubanCoolingDown()) {
      const elapsedSinceLast = clock.now() - lastBgDoubanAt
      if (lastBgDoubanAt > 0 && elapsedSinceLast < backgroundDoubanMinIntervalMs)
        await waitWithClock(clock, backgroundDoubanMinIntervalMs - elapsedSinceLast, signal)
      lastBgDoubanAt = clock.now()
    }

    const runPromise = (async () => {
      const outcome = await scraper.scrape({
        file,
        priority,
        policy,
        parentDirNames: resolvedParents,
        backgroundConservative: isBackgroundP3,
        signal,
      })

      if (outcome.status === 'matched') {
        const now = clock.now()
        const tempRecord = buildMediaRecordFromResult(file, outcome.result, now)
        const existingRecord = await store.getMediaRecord(tempRecord.mediaKey)
        const record = existingRecord
          ? buildMediaRecordFromResult(file, outcome.result, now, existingRecord)
          : tempRecord
        await store.putMediaRecord(record)
        return { outcome, record }
      }
      return { outcome, record: undefined }
    })()

    if (dedupeKey) {
      inFlightByDedupeKey.set(dedupeKey, { policyVersion: policy.version, promise: runPromise })
      void runPromise.finally(() => {
        const current = inFlightByDedupeKey.get(dedupeKey)
        if (current?.promise === runPromise)
          inFlightByDedupeKey.delete(dedupeKey)
      }).catch(() => {})
    }

    const { outcome, record } = await runPromise
    signal.throwIfAborted()
    const elapsedMs = outcome.elapsedMs ?? Math.max(0, clock.now() - startedAt)

    if (outcome.status === 'matched' && record) {
      const settled = await settleFileWithRecord(file, record, outcome.matchedSource, elapsedMs, policy.version)
      return { hit: 'scraped', file: settled, record, elapsedMs }
    }

    // 后台 P2/P3 遇全源熔断冷却时，不将文件标为 failed，交由 pumpBackground 按 retryAt 自动休眠等待恢复
    if ((priority === 'P2' || priority === 'P3') && outcome.status === 'failed' && outcome.allSourcesCooldown) {
      const sleepMs = outcome.retryAt !== undefined
        ? Math.max(MIN_COOLDOWN_SLEEP_MS, Math.min(MAX_COOLDOWN_SLEEP_MS, outcome.retryAt - clock.now()))
        : 60_000
      return {
        hit: 'failed',
        file,
        elapsedMs,
        failureReason: outcome.failureReason,
        ...(sleepMs > 0 ? { cooldownSleepMs: sleepMs } : {}),
      } as ForegroundLookupResult & { cooldownSleepMs?: number }
    }

    const failureReason = outcome.status === 'matched' ? undefined : outcome.failureReason
    const status = outcome.status === 'failed' ? 'failed' : 'unmatched'
    const settled = await settleFileWithoutMatch(
      file,
      status,
      outcome.matchedSource,
      failureReason,
      elapsedMs,
      policy.version,
    )
    return { hit: status, file: settled, elapsedMs, failureReason: settled.failureReason }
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
    // 若有前台 P0/P1 请求在跑，后台 P2/P3 严格让路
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
    const nextTickDelay = backgroundTickDelayMs

    try {
      const file = await store.getFile(next.fid)
      if (!file || controller.signal.aborted)
        return
      // 已被前台或先前同剧去重处理完毕且非 pendingRetry 时跳过
      if (file.status === 'matched' && !file.pendingRetry)
        return
      if (file.status !== 'pending' && !file.pendingRetry)
        return

      const result = await executeScrapeForFile(file, next.priority, controller.signal) as ForegroundLookupResult & { cooldownSleepMs?: number }
      if (result.cooldownSleepMs && !controller.signal.aborted && !disposed) {
        const wakeAt = clock.now() + result.cooldownSleepMs
        bgQueue.set(next.fid, { ...next, notBefore: wakeAt })
      }
    }
    catch (error) {
      if (!controller.signal.aborted && !disposed) {
        const currentFile = await store.getFile(next.fid)
        if (currentFile && (currentFile.status === 'pending' || currentFile.pendingRetry)) {
          const policy = getPolicy()
          const msg = error instanceof Error ? error.message : '刮削失败'
          await settleFileWithoutMatch(currentFile, 'failed', undefined, msg, 0, policy.version)
        }
      }
      else if (controller.signal.aborted && !disposed && bgPaused) {
        // 暂停中断的条目重新放回队头，恢复后从原处继续
        bgQueue.set(next.fid, next)
      }
    }
    finally {
      if (bgController === controller)
        bgController = null
      bgRunning = false
      if (!disposed && !bgPaused && isBackgroundAllowed() && bgQueue.size > 0)
        scheduleNextBgTick(nextTickDelay)
    }
  }

  function enqueueBackground(fids: readonly string[], priority: Extract<LibraryPriority, 'P2' | 'P3'>) {
    if (disposed || !fids.length)
      return
    const now = clock.now()
    for (const fid of fids) {
      const existing = bgQueue.get(fid)
      if (!existing || PRIORITY_RANK[priority] < PRIORITY_RANK[existing.priority]) {
        bgQueue.set(fid, { fid, priority, enqueuedAt: existing?.enqueuedAt ?? now })
      }
    }
    scheduleNextBgTick(0)
  }

  async function loadPendingFromStore(): Promise<number> {
    if (disposed)
      return 0
    const allFiles = await store.getAllFiles()
    const pendingFids: string[] = []
    for (const file of allFiles) {
      if (file.status === 'pending' || file.pendingRetry)
        pendingFids.push(file.fid)
    }
    if (pendingFids.length)
      enqueueBackground(pendingFids, 'P3')
    return pendingFids.length
  }

  function pauseBackground() {
    bgPaused = true
    clearBgTimer()
    bgController?.abort(new DOMException('Background paused', 'AbortError'))
    bgController = null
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
    nextPolicy: LibrarySourcePolicy,
    affectedCategories: readonly ScrapableMediaCategory[],
  ): Promise<number> {
    if (disposed || !affectedCategories.length)
      return 0
    const affectedSet = new Set<string>(affectedCategories)
    const allFiles = await store.getAllFiles()
    const toRequeue: string[] = []

    for (const file of allFiles) {
      // 已匹配记录绝对保留，不重刮！
      if (file.status === 'matched')
        continue
      if (file.parsedIdentity.category === 'unknown')
        continue
      if (!affectedSet.has(file.parsedIdentity.category))
        continue

      if (file.status === 'pending') {
        toRequeue.push(file.fid)
      }
      else if (file.status === 'unmatched' || file.status === 'failed') {
        // 保留旧结果状态，使已处理分子不回退、分母不变；标记 pendingRetry=true 使进度上限 99% 直至补查收尾
        if (!file.pendingRetry || file.policyVersion !== nextPolicy.version) {
          await store.putFile({
            ...file,
            pendingRetry: true,
          })
        }
        toRequeue.push(file.fid)
      }
    }

    if (toRequeue.length) {
      const now = clock.now()
      for (const fid of toRequeue) {
        if (!bgQueue.has(fid))
          bgQueue.set(fid, { fid, priority: 'P3', enqueuedAt: now })
      }
      onProgressChanged?.()
      // 暂停期只记下新版本与待重试集合，绝不发后台请求；运行中则立刻按新顺序继续推进
      if (!bgPaused && isBackgroundAllowed())
        scheduleNextBgTick(0)
    }
    return toRequeue.length
  }

  async function retryFids(
    fids: readonly string[],
    priority: Extract<LibraryPriority, 'P2' | 'P3'> = 'P2',
  ): Promise<number> {
    if (disposed || !fids.length)
      return 0
    const queued: string[] = []
    for (const fid of fids) {
      const file = await store.getFile(fid)
      if (!file || file.parsedIdentity.category === 'unknown')
        continue
      await store.putFile({
        ...file,
        pendingRetry: true,
      })
      queued.push(fid)
    }
    if (queued.length) {
      onProgressChanged?.()
      enqueueBackground(queued, priority)
    }
    return queued.length
  }

  async function retryAllFailed(): Promise<number> {
    const allFiles = await store.getAllFiles()
    const failedFids = allFiles
      .filter(file => file.status === 'failed' && file.parsedIdentity.category !== 'unknown')
      .map(file => file.fid)
    return retryFids(failedFids, 'P2')
  }

  async function requestForeground(
    file: LibraryFileRow,
    priority: Extract<LibraryPriority, 'P0' | 'P1'>,
    reqOptions?: { parentDirNames?: readonly string[], signal?: AbortSignal },
  ): Promise<ForegroundLookupResult> {
    if (disposed)
      return { hit: 'failed', elapsedMs: 0, failureReason: '影库已关闭' }

    const startedAt = clock.now()

    /** 1. 优先 0ms 命中本地 media_records（即使后台已暂停也照常返回） */
    const existing = await store.getFileWithRecord(file.fid)
    if (existing.file?.status === 'matched' && existing.record) {
      return {
        hit: 'local',
        file: existing.file,
        record: existing.record,
        elapsedMs: Math.max(0, clock.now() - startedAt),
      }
    }

    /** 2. 合并同一 fid 的并发前台请求 */
    const activePromise = inFlightByFid.get(file.fid)
    if (activePromise)
      return activePromise

    /** 3. P0/P1 前台抢占：无视 backgroundPaused，受 ≤ 5s 硬上限保护 */
    const promise = (async (): Promise<ForegroundLookupResult> => {
      fgActiveCount++
      const timeoutController = new AbortController()
      const timer = clock.setTimeout(() => {
        timeoutController.abort(new DOMException('前台刮削超时 5 秒', 'TimeoutError'))
      }, foregroundTimeoutMs)

      const onExternalAbort = () => timeoutController.abort(reqOptions?.signal?.reason)
      if (reqOptions?.signal) {
        if (reqOptions.signal.aborted)
          onExternalAbort()
        else
          reqOptions.signal.addEventListener('abort', onExternalAbort, { once: true })
      }

      try {
        /** 确保文件记录已落库（若长廊先于全盘扫描访问到该视频） */
        const storedFile = existing.file ?? file
        if (!existing.file)
          await store.putFile(storedFile)

        // 从后台队列移除避免重复刮削
        bgQueue.delete(storedFile.fid)

        return await executeScrapeForFile(
          storedFile,
          priority,
          timeoutController.signal,
          reqOptions?.parentDirNames,
        )
      }
      catch (error) {
        if (reqOptions?.signal?.aborted)
          throw error
        const elapsedMs = Math.max(0, clock.now() - startedAt)
        const isTimeout = timeoutController.signal.aborted
        const reason = isTimeout ? '超时 5s' : (error instanceof Error ? error.message : '刮削失败')
        const policy = getPolicy()
        const currentFile = (await store.getFile(file.fid)) ?? file
        const settled = await settleFileWithoutMatch(currentFile, 'failed', undefined, reason, elapsedMs, policy.version)
        return { hit: 'failed', file: settled, elapsedMs, failureReason: reason }
      }
      finally {
        clock.clearTimeout(timer)
        reqOptions?.signal?.removeEventListener('abort', onExternalAbort)
        fgActiveCount = Math.max(0, fgActiveCount - 1)
        if (fgActiveCount === 0 && !bgPaused && !disposed && bgQueue.size > 0)
          scheduleNextBgTick(0)
      }
    })()

    inFlightByFid.set(file.fid, promise)
    void promise.finally(() => {
      if (inFlightByFid.get(file.fid) === promise)
        inFlightByFid.delete(file.fid)
    }).catch(() => {})
    return promise
  }

  return {
    enqueueBackground,
    loadPendingFromStore,
    pauseBackground,
    resumeBackground,
    kickBackground() {
      scheduleNextBgTick(0)
    },
    onPolicyUpdated,
    retryFids,
    retryAllFailed,
    requestForeground,
    clearQueues() {
      bgQueue.clear()
      clearBgTimer()
      bgController?.abort(new DOMException('Queues cleared', 'AbortError'))
      bgController = null
    },
    dispose() {
      disposed = true
      bgPaused = true
      clearBgTimer()
      bgQueue.clear()
      inFlightByDedupeKey.clear()
      inFlightByFid.clear()
      bgController?.abort(new DOMException('Scheduler disposed', 'AbortError'))
      bgController = null
    },
  }
}
