import type { ScrapableMediaCategory } from '@115master/movie-source'
import type {
  DriveVideoEntry,
  LibraryClockPort,
  LibraryErrorInfo,
  LibraryIndexPhase,
  LibraryPriority,
  LibraryScope,
  LibrarySettingRow,
  LibrarySourcePolicy,
  MediaLibraryEngine,
  MediaLibraryEngineOptions,
  MediaLibrarySnapshot,
  OfflineCompletedNotice,
} from './types.ts'
import { createLibraryCoordinator } from './coordination.ts'
import {
  buildLibraryFileRow,
  createIndexEngine,
  DEFAULT_FULL_RESCAN_INTERVAL_MS,
  LibraryIndexError,
} from './indexEngine.ts'
import { createScrapeScheduler } from './scrapeScheduler.ts'
import {
  createDefaultSettings,
  createLibraryStore,
  isSameScope,
  normalizeLibraryScope,
} from './store.ts'

export const DEFAULT_OPEN_SYNC_MIN_INTERVAL_MS = 2 * 60 * 1000
export const DEFAULT_IDLE_SYNC_INTERVAL_MS = 20 * 60 * 1000

function createSystemClock(): LibraryClockPort {
  return {
    now: () => Date.now(),
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: handle => globalThis.clearTimeout(handle),
  }
}

export function createMediaLibraryEngine(options: MediaLibraryEngineOptions): MediaLibraryEngine {
  const { uid, drive, scraper } = options
  const clock = options.clock ?? createSystemClock()
  const store = createLibraryStore(uid, options.storage)
  const coordinator = createLibraryCoordinator(uid, {
    locks: options.locks,
    broadcast: options.broadcast,
  })

  const openSyncMinIntervalMs = options.openSyncMinIntervalMs ?? DEFAULT_OPEN_SYNC_MIN_INTERVAL_MS
  const idleSyncIntervalMs = options.idleSyncIntervalMs ?? DEFAULT_IDLE_SYNC_INTERVAL_MS

  let disposed = false
  let initialized = false
  let currentPolicy: LibrarySourcePolicy = options.initialPolicy
  let settings: LibrarySettingRow = createDefaultSettings(clock.now())
  let indexPhase: LibraryIndexPhase = 'idle'
  let totalKnown = false
  let lastSyncAt: number | undefined
  let errorInfo: LibraryErrorInfo | undefined
  let scopeChangedWhilePaused = false
  let hasCompletedInitialScan = false

  const lifecycleController = new AbortController()
  let scanController: AbortController | null = null
  let stopLeaderElection: (() => void) | undefined
  let idleTimer: ReturnType<typeof setTimeout> | undefined

  const snapshotListeners = new Set<(snapshot: MediaLibrarySnapshot) => void>()
  const recordListeners = new Set<(event: { fid?: string, mediaKey?: string }) => void>()

  let cachedSnapshot: MediaLibrarySnapshot = {
    uid,
    enabled: false,
    backgroundPaused: false,
    scope: { mode: 'all', folders: [] },
    indexPhase: 'idle',
    totalKnown: false,
    counts: {
      totalFiles: 0,
      matched: 0,
      unmatched: 0,
      failed: 0,
      pending: 0,
      processed: 0,
      pendingRetry: 0,
    },
    hasPendingWork: false,
    activeSources: scraper.getSourceHealth?.() ?? [],
    policyVersion: currentPolicy.version,
    isLeader: false,
  }

  const indexEngine = createIndexEngine({
    store,
    drive,
    clock,
    fullRescanIntervalMs: options.fullRescanIntervalMs ?? DEFAULT_FULL_RESCAN_INTERVAL_MS,
  })

  const scheduler = createScrapeScheduler({
    store,
    scraper,
    clock,
    getPolicy: () => currentPolicy,
    resolveParentDirNames: (parentId, signal) => indexEngine.resolveParentDirNames(parentId, signal),
    isBackgroundAllowed: () => !disposed && settings.enabled && !settings.backgroundPaused && coordinator.isLeader(),
    onProgressChanged: () => {
      void refreshSnapshot()
    },
    onRecordUpdated: (event) => {
      for (const listener of recordListeners)
        listener(event)
      coordinator.broadcast({ type: 'record-updated', fid: event.fid, mediaKey: event.mediaKey })
    },
    backgroundDoubanMinIntervalMs: options.backgroundDoubanMinIntervalMs,
    backgroundTickDelayMs: options.backgroundTickDelayMs,
    foregroundTimeoutMs: options.foregroundTimeoutMs,
  })

  function currentScope(): LibraryScope {
    return {
      mode: settings.scopeMode,
      folders: settings.folders.map(item => ({ ...item })),
    }
  }

  function emitSnapshot(next: MediaLibrarySnapshot) {
    cachedSnapshot = next
    for (const listener of snapshotListeners)
      listener(next)
  }

  async function refreshSnapshot(): Promise<MediaLibrarySnapshot> {
    if (disposed)
      return cachedSnapshot
    const counts = await store.getCounts()
    const next: MediaLibrarySnapshot = {
      uid,
      enabled: settings.enabled,
      backgroundPaused: settings.backgroundPaused,
      scope: currentScope(),
      indexPhase,
      totalKnown: totalKnown || counts.totalFiles > 0 || hasCompletedInitialScan,
      counts,
      hasPendingWork: indexPhase === 'scanning_full' || counts.pending > 0 || counts.pendingRetry > 0,
      activeSources: scraper.getSourceHealth?.() ?? [],
      ...(lastSyncAt !== undefined ? { lastSyncAt } : {}),
      ...(errorInfo ? { error: errorInfo } : {}),
      policyVersion: currentPolicy.version,
      isLeader: coordinator.isLeader(),
    }
    emitSnapshot(next)
    return next
  }

  function clearIdleTimer() {
    if (idleTimer !== undefined) {
      clock.clearTimeout(idleTimer)
      idleTimer = undefined
    }
  }

  function scheduleIdleSync() {
    clearIdleTimer()
    if (disposed || !settings.enabled || settings.backgroundPaused || !coordinator.isLeader() || idleSyncIntervalMs <= 0)
      return
    idleTimer = clock.setTimeout(() => {
      idleTimer = undefined
      void triggerIncrementalSync({ reason: 'idle' })
    }, idleSyncIntervalMs)
  }

  function abortActiveScan() {
    scanController?.abort(new DOMException('Scan aborted', 'AbortError'))
    scanController = null
    if (indexPhase === 'scanning_full' || indexPhase === 'syncing_incremental')
      indexPhase = 'idle'
  }

  function startBackgroundFullScan() {
    if (disposed || !settings.enabled || settings.backgroundPaused || !coordinator.isLeader())
      return
    abortActiveScan()
    const controller = new AbortController()
    scanController = controller
    const combinedSignal = AbortSignal.any([lifecycleController.signal, controller.signal])
    errorInfo = undefined
    scopeChangedWhilePaused = false

    void indexEngine.runFullScan(currentScope(), combinedSignal, {
      onPhaseChange: (phase) => {
        indexPhase = phase
        void refreshSnapshot()
      },
      onTotalKnown: () => {
        totalKnown = true
        void refreshSnapshot()
      },
      onPageIndexed: (rows) => {
        const pendingFids = rows.filter(row => row.status === 'pending' || row.pendingRetry).map(row => row.fid)
        if (pendingFids.length)
          scheduler.enqueueBackground(pendingFids, 'P3')
        void refreshSnapshot()
      },
    }).then(async () => {
      if (combinedSignal.aborted || disposed)
        return
      hasCompletedInitialScan = true
      totalKnown = true
      lastSyncAt = clock.now()
      indexPhase = 'idle'
      errorInfo = undefined
      await scheduler.loadPendingFromStore()
      await refreshSnapshot()
      coordinator.broadcast({ type: 'state-changed' })
      scheduleIdleSync()
    }).catch(async (error: unknown) => {
      if (combinedSignal.aborted || disposed)
        return
      indexPhase = 'error'
      if (error instanceof LibraryIndexError) {
        errorInfo = {
          kind: error.kind,
          message: error.message,
          ...(error.unavailableFolderIds?.length ? { unavailableFolderIds: error.unavailableFolderIds } : {}),
        }
      }
      else {
        errorInfo = {
          kind: 'network',
          message: error instanceof Error ? error.message : '暂时无法连接网盘，请检查网络后重试。',
        }
      }
      await refreshSnapshot()
    }).finally(() => {
      if (scanController === controller)
        scanController = null
    })
  }

  function ensureLeaderElection() {
    if (disposed || !settings.enabled)
      return
    if (stopLeaderElection)
      return
    stopLeaderElection = coordinator.startLeaderElection(lifecycleController.signal, (isLeader) => {
      if (disposed)
        return
      if (isLeader && settings.enabled && !settings.backgroundPaused) {
        void (async () => {
          await refreshSnapshot()
          if (disposed || !settings.enabled || settings.backgroundPaused || !coordinator.isLeader())
            return
          if (!hasCompletedInitialScan || scopeChangedWhilePaused) {
            if (!scanController)
              startBackgroundFullScan()
          }
          else {
            await scheduler.loadPendingFromStore()
            scheduler.kickBackground()
            scheduleIdleSync()
          }
        })()
      }
      else if (!isLeader) {
        clearIdleTimer()
        abortActiveScan()
        void refreshSnapshot()
      }
    })
  }

  function stopLeadership() {
    clearIdleTimer()
    abortActiveScan()
    stopLeaderElection?.()
    stopLeaderElection = undefined
  }

  const unsubscribeBroadcast = coordinator.subscribe((message) => {
    if (disposed)
      return
    if (message.type === 'record-updated') {
      for (const listener of recordListeners)
        listener({ fid: message.fid, mediaKey: message.mediaKey })
      void refreshSnapshot()
      return
    }
    if (message.type === 'state-changed' || message.type === 'cleared') {
      void (async () => {
        const stored = await store.getSettings()
        settings = stored ?? createDefaultSettings(clock.now())
        if (settings.backgroundPaused)
          scheduler.pauseBackground()
        await refreshSnapshot()
      })()
    }
  })

  async function init(): Promise<MediaLibrarySnapshot> {
    if (disposed)
      return cachedSnapshot
    await store.open()
    const storedSettings = await store.getSettings()
    settings = storedSettings ?? createDefaultSettings(clock.now())

    const syncStates = await store.getAllSyncStates()
    let latestFull = 0
    let latestInc = 0
    for (const row of syncStates) {
      if (row.lastFullScanAt && row.lastFullScanAt > latestFull)
        latestFull = row.lastFullScanAt
      if (row.lastIncrementalAt && row.lastIncrementalAt > latestInc)
        latestInc = row.lastIncrementalAt
    }
    if (latestFull > 0) {
      hasCompletedInitialScan = true
      totalKnown = true
    }
    lastSyncAt = Math.max(latestFull, latestInc) || undefined

    if (settings.backgroundPaused)
      scheduler.pauseBackground()

    initialized = true
    const snap = await refreshSnapshot()

    if (settings.enabled) {
      ensureLeaderElection()
      if (!settings.backgroundPaused && coordinator.isLeader()) {
        await scheduler.loadPendingFromStore()
        scheduleIdleSync()
      }
    }

    return snap
  }

  async function ensureInitialized() {
    if (!initialized && !disposed)
      await init()
  }

  async function enable(scope?: LibraryScope): Promise<void> {
    if (disposed)
      return
    await ensureInitialized()
    const normalized = normalizeLibraryScope(scope ?? currentScope())
    const scopeChanged = !isSameScope(currentScope(), normalized)
    settings = {
      key: 'config',
      enabled: true,
      backgroundPaused: false,
      scopeMode: normalized.mode,
      folders: normalized.folders,
      updatedAt: clock.now(),
    }
    errorInfo = undefined
    if (scopeChanged || !hasCompletedInitialScan) {
      totalKnown = false
      hasCompletedInitialScan = false
    }
    await store.putSettings(settings)
    scheduler.resumeBackground()
    await refreshSnapshot()
    coordinator.broadcast({ type: 'state-changed' })
    ensureLeaderElection()
    if (coordinator.isLeader() && !scanController)
      startBackgroundFullScan()
  }

  async function disable(): Promise<void> {
    if (disposed)
      return
    await ensureInitialized()
    stopLeadership()
    scheduler.clearQueues()
    settings = {
      ...settings,
      enabled: false,
      backgroundPaused: false,
      updatedAt: clock.now(),
    }
    errorInfo = undefined
    indexPhase = 'idle'
    await store.putSettings(settings)
    await refreshSnapshot()
    coordinator.broadcast({ type: 'state-changed' })
  }

  async function updateScope(nextScope: LibraryScope): Promise<void> {
    if (disposed)
      return
    await ensureInitialized()
    const normalized = normalizeLibraryScope(nextScope)
    if (normalized.mode === 'folders' && normalized.folders.length === 0)
      return
    if (isSameScope(currentScope(), normalized) && errorInfo?.kind !== 'folder_unavailable')
      return

    settings = {
      ...settings,
      scopeMode: normalized.mode,
      folders: normalized.folders,
      updatedAt: clock.now(),
    }
    errorInfo = undefined
    await store.putSettings(settings)

    if (!settings.enabled) {
      await refreshSnapshot()
      return
    }

    // 暂停期间只更新范围，绝不派发扫描或刮削，点继续后再按新范围处理
    if (settings.backgroundPaused) {
      scopeChangedWhilePaused = true
      await refreshSnapshot()
      coordinator.broadcast({ type: 'state-changed' })
      return
    }

    abortActiveScan()
    scheduler.clearQueues()
    totalKnown = false
    hasCompletedInitialScan = false
    await refreshSnapshot()
    coordinator.broadcast({ type: 'state-changed' })
    ensureLeaderElection()
    if (coordinator.isLeader() && !scanController)
      startBackgroundFullScan()
  }

  async function pauseBackground(): Promise<void> {
    if (disposed)
      return
    await ensureInitialized()
    if (!settings.enabled)
      return
    clearIdleTimer()
    abortActiveScan()
    scheduler.pauseBackground()
    settings = {
      ...settings,
      backgroundPaused: true,
      updatedAt: clock.now(),
    }
    await store.putSettings(settings)
    await refreshSnapshot()
    coordinator.broadcast({ type: 'state-changed' })
  }

  async function resumeBackground(): Promise<void> {
    if (disposed)
      return
    await ensureInitialized()
    if (!settings.enabled)
      return
    errorInfo = undefined
    settings = {
      ...settings,
      backgroundPaused: false,
      updatedAt: clock.now(),
    }
    await store.putSettings(settings)
    scheduler.resumeBackground()
    await refreshSnapshot()
    coordinator.broadcast({ type: 'state-changed' })
    ensureLeaderElection()
    if (coordinator.isLeader() && !scanController) {
      if (!hasCompletedInitialScan || scopeChangedWhilePaused) {
        totalKnown = false
        startBackgroundFullScan()
      }
      else {
        await scheduler.loadPendingFromStore()
        scheduler.kickBackground()
        scheduleIdleSync()
      }
    }
  }

  async function triggerIncrementalSync(syncOptions: { force?: boolean, reason?: 'open' | 'idle' | 'manual' } = {}): Promise<void> {
    if (disposed)
      return
    await ensureInitialized()
    if (!settings.enabled)
      return
    if (settings.backgroundPaused && !syncOptions.force)
      return
    if (!coordinator.isLeader())
      return
    if (scanController)
      return

    const reason = syncOptions.reason ?? 'manual'
    if (reason === 'open' && !syncOptions.force && lastSyncAt !== undefined) {
      if ((clock.now() - lastSyncAt) < openSyncMinIntervalMs)
        return
    }

    const controller = new AbortController()
    scanController = controller
    const combinedSignal = AbortSignal.any([lifecycleController.signal, controller.signal])
    errorInfo = undefined

    try {
      await indexEngine.runIncrementalSync(currentScope(), combinedSignal, {
        onPhaseChange: (phase) => {
          indexPhase = phase
          void refreshSnapshot()
        },
        onTotalKnown: () => {
          totalKnown = true
          void refreshSnapshot()
        },
        onPageIndexed: (rows) => {
          const pendingFids = rows.filter(row => row.status === 'pending' || row.pendingRetry).map(row => row.fid)
          if (pendingFids.length)
            scheduler.enqueueBackground(pendingFids, 'P3')
          void refreshSnapshot()
        },
      })
      if (combinedSignal.aborted || disposed)
        return
      hasCompletedInitialScan = true
      totalKnown = true
      lastSyncAt = clock.now()
      indexPhase = 'idle'
      errorInfo = undefined
      await scheduler.loadPendingFromStore()
      await refreshSnapshot()
      scheduleIdleSync()
    }
    catch (error: unknown) {
      if (combinedSignal.aborted || disposed)
        return
      indexPhase = 'error'
      if (error instanceof LibraryIndexError) {
        errorInfo = {
          kind: error.kind,
          message: error.message,
          ...(error.unavailableFolderIds?.length ? { unavailableFolderIds: error.unavailableFolderIds } : {}),
        }
      }
      else {
        errorInfo = {
          kind: 'network',
          message: error instanceof Error ? error.message : '暂时无法连接网盘，请检查网络后重试。',
        }
      }
      await refreshSnapshot()
    }
    finally {
      if (scanController === controller)
        scanController = null
    }
  }

  async function notifyOfflineCompleted(notice: OfflineCompletedNotice): Promise<number> {
    if (disposed)
      return 0
    await ensureInitialized()
    if (!settings.enabled)
      return 0
    try {
      const added = await indexEngine.scanOfflineDirectory(notice, currentScope(), lifecycleController.signal)
      if (!added.length || disposed)
        return 0
      const pendingFids = added.filter(row => row.status === 'pending').map(row => row.fid)
      if (pendingFids.length)
        scheduler.enqueueBackground(pendingFids, 'P2')
      lastSyncAt = clock.now()
      await refreshSnapshot()
      return added.length
    }
    catch {
      // 离线即时入队失败不抛出阻断宿主离线列表；周期时间倒排增量自动兜底
      return 0
    }
  }

  async function updateSourcePolicy(
    policy: LibrarySourcePolicy,
    affectedCategories?: readonly ScrapableMediaCategory[],
  ): Promise<void> {
    if (disposed)
      return
    currentPolicy = policy
    await ensureInitialized()
    if (settings.enabled && affectedCategories?.length)
      await scheduler.onPolicyUpdated(policy, affectedCategories)
    await refreshSnapshot()
    coordinator.broadcast({ type: 'policy-updated', policyVersion: policy.version })
  }

  async function retryItems(fids: readonly string[]): Promise<void> {
    if (disposed)
      return
    await ensureInitialized()
    await scheduler.retryFids(fids, 'P2')
    await refreshSnapshot()
  }

  async function retryAllFailed(): Promise<void> {
    if (disposed)
      return
    await ensureInitialized()
    await scheduler.retryAllFailed()
    await refreshSnapshot()
  }

  async function clearLibraryData(): Promise<void> {
    if (disposed)
      return
    await ensureInitialized()
    stopLeadership()
    scheduler.clearQueues()
    indexEngine.clearCaches()
    await store.clearAll()
    settings = createDefaultSettings(clock.now())
    indexPhase = 'idle'
    totalKnown = false
    hasCompletedInitialScan = false
    scopeChangedWhilePaused = false
    lastSyncAt = undefined
    errorInfo = undefined
    await refreshSnapshot()
    coordinator.broadcast({ type: 'cleared' })
  }

  async function getLocalRecordForFile(fid: string) {
    if (disposed)
      return {}
    await ensureInitialized()
    return store.getFileWithRecord(fid)
  }

  async function requestForeground(
    entry: DriveVideoEntry,
    priority: Extract<LibraryPriority, 'P0' | 'P1'> = 'P0',
    reqOptions?: { parentDirNames?: readonly string[], signal?: AbortSignal },
  ) {
    await ensureInitialized()
    const fileRow = buildLibraryFileRow(entry, 1, reqOptions?.parentDirNames)
    return scheduler.requestForeground(fileRow, priority, reqOptions)
  }

  async function queryAudit(query: Parameters<MediaLibraryEngine['queryAudit']>[0]) {
    await ensureInitialized()
    return store.queryAudit(query)
  }

  async function getRecentMatched(limit = 3) {
    await ensureInitialized()
    return store.getRecentMatched(limit)
  }

  function dispose() {
    if (disposed)
      return
    disposed = true
    clearIdleTimer()
    abortActiveScan()
    stopLeadership()
    lifecycleController.abort(new DOMException('MediaLibraryEngine disposed', 'AbortError'))
    unsubscribeBroadcast()
    scheduler.dispose()
    coordinator.dispose()
    indexEngine.clearCaches()
    store.close()
    snapshotListeners.clear()
    recordListeners.clear()
  }

  return {
    uid,
    init,
    getSnapshot: () => cachedSnapshot,
    subscribe(listener) {
      snapshotListeners.add(listener)
      return () => {
        snapshotListeners.delete(listener)
      }
    },
    onRecordUpdated(listener) {
      recordListeners.add(listener)
      return () => {
        recordListeners.delete(listener)
      }
    },
    enable,
    disable,
    updateScope,
    pauseBackground,
    resumeBackground,
    triggerIncrementalSync,
    retryItems,
    retryAllFailed,
    clearLibraryData,
    notifyOfflineCompleted,
    updateSourcePolicy,
    getLocalRecordForFile,
    requestForeground,
    queryAudit,
    getRecentMatched,
    dispose,
  }
}
