import type { FileIndexEngine, FileUid, IndexedEntry, SourceId, SyncScope } from '@115master/file-index'
import type { IdbFileIndexStore } from '@115master/file-index/idb'
import type {
  AuditQuery,
  AuditQueryResult,
  ForegroundLookupResult,
  MediaLibraryDisplayState,
  MediaLibraryEngine,
  MediaLibrarySnapshot,
  RecentMatchedItem,
} from '@115master/media-library'
import type { IdbMediaLibraryStore } from '@115master/media-library/idb'
import type { ScrapePolicy, ScrapePriority } from '@115master/movie-source'
import type { BrowserMediaLibraryCoordinator } from './coordination'
import type { Drive115FileSource } from './driveAdapter'
import type { LocalSearchEntryQuery, LocalSearchSnapshot } from './localSearch'
import type {
  DriveDirectoryEntry,
  HostLibraryErrorInfo,
  HostMediaLibrarySnapshot,
  LibraryIndexPhase,
  LibraryScope,
  OfflineCompletedNotice,
} from './types'
import { createFileIndexEngine, createFileUid, createSourceId, parseFileUid } from '@115master/file-index'
import { createIdbFileIndexStore } from '@115master/file-index/idb'
import {
  computeMediaLibraryPercent,
  createMediaLibraryEngine,
  deriveMediaLibraryDisplayState,
} from '@115master/media-library'
import { createIdbMediaLibraryStore } from '@115master/media-library/idb'
import { createCategorySourceEnabledFromIds, createDefaultCategorySourceOrders } from '@115master/movie-source'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { hostScraperEngine } from '@/adapters/movieSource/scraper'
import { useGallerySettings } from '@/gallery/preferences'
import { useUserAqStore } from '@/store/userAq'
import { drive115 } from '@/utils/drive115Instance'
import { createBrowserMediaLibraryCoordinator } from './coordination'
import {
  classifyDrive115Error,
  createDrive115Capabilities,
  createDrive115FileSource,
  encodeDrive115DeltaCursor,
  extractDrive115Ext,
} from './driveAdapter'
import {
  clearFolderHierarchy,
  folderLastCheckedFor,
  folderParentsFor,
  isFolderEdgeFresh,
  rememberFolderChecks,
  rememberFolderEdges,
} from './folderHierarchy'
import { buildLocalSearchSnapshot, emptyLocalSearchSnapshot, queryLocalEntries } from './localSearch'
import { normalizeLibraryScope } from './types'

export type MediaLibraryPanelView = 'home' | 'scope' | 'pick' | 'results'

const OPEN_SYNC_MIN_INTERVAL_MS = 2 * 60 * 1000
/** 首次点击开启时账号信息可能仍在异步加载，最多等待该时长后明确报错，而不能静默丢弃点击 */
const ACCOUNT_RUNTIME_WAIT_MS = 10_000
const RECENT_MATCHED_REFRESH_DELAY_MS = 120
const RECORD_EVENT_FLUSH_DELAY_MS = 120
const SCOPE_STORAGE_PREFIX = '115Master_media_library_scope_'
const ENABLED_HINT_STORAGE_PREFIX = '115Master_media_library_enabled_'

export function hasStoredMediaLibraryEnabledHint(uid: string | undefined): boolean {
  if (!uid || typeof localStorage === 'undefined')
    return false
  try {
    return localStorage.getItem(`${ENABLED_HINT_STORAGE_PREFIX}${uid}`) === '1'
  }
  catch {
    return false
  }
}

export function hasAnyStoredMediaLibraryEnabledHint(): boolean {
  if (typeof localStorage === 'undefined')
    return false
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)
      if (key?.startsWith(ENABLED_HINT_STORAGE_PREFIX) && localStorage.getItem(key) === '1')
        return true
    }
  }
  catch {}
  return false
}

function writeStoredEnabledHint(uid: string, enabled: boolean): void {
  if (!uid || typeof localStorage === 'undefined')
    return
  try {
    if (enabled)
      localStorage.setItem(`${ENABLED_HINT_STORAGE_PREFIX}${uid}`, '1')
    else
      localStorage.removeItem(`${ENABLED_HINT_STORAGE_PREFIX}${uid}`)
  }
  catch {
    // Ignore storage quota or private mode errors
  }
}

function readStoredScope(uid: string): LibraryScope {
  if (!uid || typeof localStorage === 'undefined')
    return { mode: 'all', folders: [] }
  try {
    const raw = localStorage.getItem(`${SCOPE_STORAGE_PREFIX}${uid}`)
    if (!raw)
      return { mode: 'all', folders: [] }
    return normalizeLibraryScope(JSON.parse(raw) as LibraryScope)
  }
  catch {
    return { mode: 'all', folders: [] }
  }
}

function writeStoredScope(uid: string, scope: LibraryScope): void {
  if (!uid || typeof localStorage === 'undefined')
    return
  try {
    localStorage.setItem(`${SCOPE_STORAGE_PREFIX}${uid}`, JSON.stringify(normalizeLibraryScope(scope)))
  }
  catch {
    // Ignore storage quota or private mode errors
  }
}

function createEmptySnapshot(uid = ''): HostMediaLibrarySnapshot {
  return {
    uid,
    enabled: false,
    backgroundPaused: false,
    scope: { mode: 'all', folders: [] },
    indexPhase: 'idle',
    syncing: false,
    totalKnown: false,
    counts: {
      totalFiles: 0,
      presentFiles: 0,
      missingFiles: 0,
      matched: 0,
      unmatched: 0,
      failed: 0,
      pending: 0,
      processed: 0,
      pendingRetry: 0,
      retrying: 0,
    },
    hasPendingWork: false,
    activeSources: [],
    policyVersion: 0,
    isLeader: false,
  }
}

interface AccountRuntime {
  uid: string
  sourceId: SourceId
  scope: LibraryScope
  indexPhase: LibraryIndexPhase
  totalKnown: boolean
  progressTotal?: number
  scanDiscoveredVideos: number
  scanTotalHintVideos?: number
  lastSyncAtMs?: number
  hostError?: HostLibraryErrorInfo
  driveSource: Drive115FileSource
  fileIndexStore: IdbFileIndexStore
  libraryStore: IdbMediaLibraryStore
  fileIndexEngine: FileIndexEngine
  libraryEngine: MediaLibraryEngine
  coordinator: BrowserMediaLibraryCoordinator
  readyPromise: Promise<void>
  markReady: () => void
  wasLeader: boolean
  initialOpenSyncTriggered: boolean
  broadcastRefreshTimer?: ReturnType<typeof setTimeout>
  broadcastRefreshInFlight: boolean
  broadcastRefreshPending: boolean
  recordFlushTimer?: ReturnType<typeof setTimeout>
  pendingRecordEvents?: Array<{ fileUid?: FileUid, mediaKey?: string, fid?: string }>
  pendingBroadcastCleared: boolean
  pendingBroadcastPolicy: boolean
  remoteSyncing: boolean
  remoteTotalKnownInvalidated: boolean
  activeSyncController?: AbortController
  unsubscribeSnapshot?: () => void
  unsubscribeRecord?: () => void
  unsubscribeBroadcast?: () => void
  unsubscribePageHide?: () => void
}

function isAbortLike(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted)
    return true
  return error instanceof DOMException && error.name === 'AbortError'
}

export const useMediaLibraryStore = defineStore('mediaLibrary', () => {
  const gallerySettings = useGallerySettings()
  const userAq = useUserAqStore()
  const driveCapabilities = createDrive115Capabilities(drive115)

  const snapshot = shallowRef<HostMediaLibrarySnapshot>(createEmptySnapshot())
  const recentMatched = shallowRef<RecentMatchedItem[]>([])
  const panelOpen = shallowRef(false)
  const panelView = shallowRef<MediaLibraryPanelView>('home')
  const returnFocusTarget = shallowRef<HTMLElement | null>(null)
  const recordRevision = shallowRef(0)
  const lastUpdatedFid = shallowRef<string | undefined>()

  let runtime: AccountRuntime | null = null
  let localSearchCache: { key: string, snapshot: LocalSearchSnapshot } | undefined
  let localSearchInFlight: { key: string, generation: number, promise: Promise<LocalSearchSnapshot> } | undefined
  let localSearchDirty = false
  let localSearchGeneration = 0
  let localSearchRefreshTimer: ReturnType<typeof setTimeout> | undefined
  let recentRefreshTimer: ReturnType<typeof setTimeout> | undefined
  let recentMatchedSeq = 0
  const accountWaiters = new Set<() => void>()
  const externalRecordListeners = new Set<(event: { fid?: string, fileUid?: FileUid, mediaKey?: string }) => void>()
  const localSearchSnapshotListeners = new Set<(snapshot: LocalSearchSnapshot) => void>()

  function notifyLocalSearchSnapshot(snapshot: LocalSearchSnapshot) {
    for (const listener of [...localSearchSnapshotListeners]) {
      try {
        listener(snapshot)
      }
      catch {}
    }
  }

  function notifyAccountWaiters() {
    for (const resolve of [...accountWaiters])
      resolve()
    accountWaiters.clear()
  }

  function buildCurrentPolicy(): ScrapePolicy {
    const perm = gallerySettings.permission
    const categoryOrders = perm.preferences.categoryOrders ?? createDefaultCategorySourceOrders()
    const categoryEnabled = perm.preferences.categoryEnabled
      ?? createCategorySourceEnabledFromIds(categoryOrders, perm.preferences.sites.map(site => site.name))
    return {
      version: perm.policyVersion ?? 0,
      nfoEnabled: perm.preferences.nfo,
      enabledSources: perm.preferences.sites.map(site => site.name),
      categoryOrders,
      categoryEnabled,
    }
  }

  function composeSnapshot(base: MediaLibrarySnapshot, active: AccountRuntime): HostMediaLibrarySnapshot {
    const { error: baseError, ...baseRest } = base
    const syncing = baseRest.syncing
      || active.remoteSyncing
      || active.indexPhase === 'scanning_full'
      || active.indexPhase === 'syncing_incremental'
    const error: HostLibraryErrorInfo | undefined = active.hostError
      ?? (baseError ? { kind: 'network', message: baseError.message } : undefined)
    const lastSyncAtMs = active.lastSyncAtMs ?? baseRest.lastSyncAtMs
    const scanningFull = !error && active.indexPhase === 'scanning_full'
    return {
      ...baseRest,
      uid: active.uid,
      scope: active.scope,
      indexPhase: error ? 'error' : active.indexPhase,
      syncing,
      totalKnown: scanningFull ? false : active.totalKnown,
      ...(active.progressTotal !== undefined ? { progressTotal: active.progressTotal } : {}),
      ...(scanningFull
        ? {
            scanProgress: {
              discoveredVideos: active.scanDiscoveredVideos,
              ...(active.scanTotalHintVideos !== undefined
                ? { totalHintVideos: active.scanTotalHintVideos }
                : {}),
            },
          }
        : {}),
      hasPendingWork: syncing || baseRest.hasPendingWork,
      ...(lastSyncAtMs !== undefined ? { lastSyncAtMs, lastSyncAt: lastSyncAtMs } : {}),
      ...(error ? { error } : {}),
    }
  }

  function restoreKnownStateFromExisting(
    active: AccountRuntime,
    counts: Pick<MediaLibrarySnapshot['counts'], 'totalFiles' | 'presentFiles'>,
  ) {
    if (active.indexPhase === 'scanning_full' || active.remoteTotalKnownInvalidated)
      return
    if (counts.totalFiles <= 0)
      return
    active.totalKnown = true
    if (active.progressTotal === undefined && counts.presentFiles > 0)
      active.progressTotal = counts.presentFiles
  }

  function shouldRefreshRecentMatched(): boolean {
    return snapshot.value.enabled
      && snapshot.value.counts.matched > 0
      && panelOpen.value
      && panelView.value === 'home'
  }

  function publishSnapshot(active: AccountRuntime, base?: MediaLibrarySnapshot) {
    if (runtime !== active)
      return
    const next = composeSnapshot(base ?? active.libraryEngine.getSnapshot(), active)
    snapshot.value = next
    if (next.enabled && localSearchDirty && !isLocalSearchIndexBusy(active))
      scheduleLocalSearchRefresh(active)
    if (next.enabled && next.counts.matched > 0) {
      if (panelOpen.value && panelView.value === 'home')
        scheduleRecentMatchedRefresh()
    }
    else if (!next.counts.matched) {
      invalidateRecentMatchedRefresh()
      recentMatched.value = []
    }
  }

  function invalidateRecentMatchedRefresh() {
    recentMatchedSeq += 1
    if (recentRefreshTimer !== undefined) {
      clearTimeout(recentRefreshTimer)
      recentRefreshTimer = undefined
    }
  }

  function scheduleRecentMatchedRefresh() {
    if (recentRefreshTimer !== undefined || !shouldRefreshRecentMatched())
      return
    const seq = ++recentMatchedSeq
    recentRefreshTimer = setTimeout(() => {
      recentRefreshTimer = undefined
      if (!runtime || !shouldRefreshRecentMatched() || seq !== recentMatchedSeq)
        return
      const active = runtime
      void active.libraryEngine.getRecentMatched(3, active.sourceId).then((items) => {
        if (runtime === active && seq === recentMatchedSeq && shouldRefreshRecentMatched())
          recentMatched.value = items
      }).catch(() => {})
    }, RECENT_MATCHED_REFRESH_DELAY_MS)
  }

  function abortActiveSync(active: AccountRuntime) {
    if (active.activeSyncController) {
      active.activeSyncController.abort(new DOMException('Sync superseded', 'AbortError'))
      active.activeSyncController = undefined
    }
  }

  function teardownRuntime() {
    invalidateRecentMatchedRefresh()
    invalidateLocalSearchCache()
    localSearchInFlight = undefined
    if (!runtime)
      return
    const prev = runtime
    runtime = null
    prev.markReady()
    if (prev.broadcastRefreshTimer !== undefined) {
      clearTimeout(prev.broadcastRefreshTimer)
      prev.broadcastRefreshTimer = undefined
    }
    prev.broadcastRefreshInFlight = false
    prev.broadcastRefreshPending = false
    if (prev.recordFlushTimer !== undefined) {
      clearTimeout(prev.recordFlushTimer)
      prev.recordFlushTimer = undefined
    }
    prev.pendingRecordEvents = undefined
    abortActiveSync(prev)
    prev.unsubscribeSnapshot?.()
    prev.unsubscribeRecord?.()
    prev.unsubscribeBroadcast?.()
    prev.unsubscribePageHide?.()
    prev.libraryEngine.dispose()
    prev.fileIndexEngine.dispose()
    prev.coordinator.dispose()
    prev.driveSource.clearCaches()
    void prev.fileIndexStore.close()
    void prev.libraryStore.close()
    recentMatched.value = []
    panelOpen.value = false
    panelView.value = 'home'
    returnFocusTarget.value = null
  }

  async function resolveSyncScopes(active: AccountRuntime, signal: AbortSignal): Promise<SyncScope[]> {
    if (active.scope.mode === 'all' || active.scope.folders.length === 0) {
      return [{
        id: 'all',
        sourceId: active.sourceId,
        rootNativeId: '0',
        label: '全部文件',
        recursive: true,
        kinds: ['video', 'nfo'],
      }]
    }
    const validCids = await active.driveSource.validateAndDedupeFolders(active.scope, signal)
    const labelByCid = new Map(active.scope.folders.map(folder => [folder.cid, folder.name]))
    return validCids.map(cid => ({
      id: `folder:${cid}`,
      sourceId: active.sourceId,
      rootNativeId: cid,
      label: labelByCid.get(cid) ?? cid,
      recursive: true,
      kinds: ['video', 'nfo'],
    }))
  }

  async function persistDeltaCursorAfterFullSync(active: AccountRuntime, scopeIds: readonly string[], nowMs: number) {
    const entries = await active.fileIndexStore.listEntriesBySource(active.sourceId)
    let maxPtimeMs = 0
    for (const entry of entries) {
      if (entry.kind !== 'video')
        continue
      const ptimeMs = extractDrive115Ext(entry).ptimeMs ?? entry.modifiedAtMs
      if (ptimeMs > maxPtimeMs)
        maxPtimeMs = ptimeMs
    }
    const deltaCursor = encodeDrive115DeltaCursor(maxPtimeMs, nowMs)
    const states = await active.fileIndexStore.listScopeStates(active.sourceId)
    const scopeIdSet = new Set(scopeIds)
    for (const state of states) {
      if (!scopeIdSet.has(state.scopeId))
        continue
      await active.fileIndexStore.saveScopeState({
        ...state,
        deltaCursor,
        updatedAtMs: nowMs,
      })
    }
  }

  const MAX_SCAN_FOLDER_HIERARCHY_LOOKUPS = 16

  /**
   * 扫描末尾记录索引中的目录边，并对少量未知父目录做有界、串行、可取消的目录信息校准，
   * 让当前文件夹范围在断网/限流时仍能凭已持久化的父子链过滤子树。失败即停止，不影响扫描结果。
   */
  async function refreshFolderHierarchyFromIndex(active: AccountRuntime, signal: AbortSignal) {
    let entries: readonly IndexedEntry[] = []
    try {
      entries = await active.fileIndexStore.listEntriesBySource(active.sourceId)
    }
    catch {
      return
    }
    if (signal.aborted || runtime !== active)
      return
    const edges: Array<readonly [string, string]> = []
    const parentIds = new Set<string>()
    for (const entry of entries) {
      if (entry.kind === 'directory' && entry.parentNativeId) {
        if (entry.nativeId !== entry.parentNativeId)
          edges.push([entry.nativeId, entry.parentNativeId])
        continue
      }
      if (entry.parentNativeId && entry.parentNativeId !== '0')
        parentIds.add(entry.parentNativeId)
    }
    if (edges.length)
      rememberFolderEdges(active.sourceId, edges)
    const lastChecked = folderLastCheckedFor(active.sourceId)
    const orderedParentIds = [...parentIds].sort((a, b) => (lastChecked[a] ?? 0) - (lastChecked[b] ?? 0))
    let lookups = 0
    const attempted: string[] = []
    try {
      for (const startId of orderedParentIds) {
        let current: string | undefined = startId
        const visited = new Set<string>()
        while (current && current !== '0' && !visited.has(current) && lookups < MAX_SCAN_FOLDER_HIERARCHY_LOOKUPS) {
          if (signal.aborted || runtime !== active)
            return
          visited.add(current)
          if (isFolderEdgeFresh(active.sourceId, current)) {
            const knownParent: string | undefined = folderParentsFor(active.sourceId)[current]
            if (!knownParent || knownParent === current || knownParent === '0')
              break
            current = knownParent
            continue
          }
          attempted.push(current)
          try {
            const info = await active.driveSource.getFolderInfoPaced(current, signal)
            lookups += 1
            if (!info?.available)
              break
            const parent: string | undefined = folderParentsFor(active.sourceId)[current]
            if (!parent || parent === current || parent === '0')
              break
            current = parent
          }
          catch {
            return
          }
        }
        if (lookups >= MAX_SCAN_FOLDER_HIERARCHY_LOOKUPS)
          break
      }
    }
    finally {
      if (attempted.length)
        rememberFolderChecks(active.sourceId, attempted)
    }
  }

  async function runIndexSync(
    active: AccountRuntime,
    options: { mode: 'full' | 'delta', forcePrune?: boolean },
  ): Promise<void> {
    if (runtime !== active)
      return
    abortActiveSync(active)
    const controller = new AbortController()
    active.activeSyncController = controller
    const { signal } = controller

    active.hostError = undefined
    active.indexPhase = options.mode === 'full' ? 'scanning_full' : 'syncing_incremental'
    if (options.mode === 'full') {
      active.scanDiscoveredVideos = 0
      active.scanTotalHintVideos = undefined
      active.progressTotal = undefined
    }
    publishSnapshot(active)
    active.coordinator.broadcast({
      type: 'state-changed',
      syncing: true,
      ...(options.mode === 'full' ? { totalKnown: false } : {}),
    })

    try {
      const scopes = await resolveSyncScopes(active, signal)
      signal.throwIfAborted()
      if (runtime !== active)
        return

      if (options.mode === 'full') {
        const summary = await active.fileIndexEngine.syncScopes(scopes, {
          signal,
          forcePrune: options.forcePrune,
          onPageFetched(info) {
            if (runtime !== active)
              return
            const nextDiscovered = Math.max(active.scanDiscoveredVideos, info.fetchedVideoTotal)
            const nextTotalHint = scopes.length === 1 && info.totalHint !== undefined
              ? info.totalHint
              : active.scanTotalHintVideos
            if (nextDiscovered === active.scanDiscoveredVideos && nextTotalHint === active.scanTotalHintVideos)
              return
            active.scanDiscoveredVideos = nextDiscovered
            active.scanTotalHintVideos = nextTotalHint
            publishSnapshot(active)
          },
        })
        signal.throwIfAborted()
        if (runtime !== active)
          return
        await refreshFolderHierarchyFromIndex(active, signal)
        signal.throwIfAborted()
        if (runtime !== active)
          return
        await persistDeltaCursorAfterFullSync(active, summary.scopeIds, Date.now())
      }
      else {
        let fellBackToFull = false
        for (const scope of scopes) {
          signal.throwIfAborted()
          const summary = await active.fileIndexEngine.syncDelta(scope, { signal })
          if (summary.mode === 'delta_fallback_full') {
            fellBackToFull = true
            await persistDeltaCursorAfterFullSync(active, summary.scopeIds, Date.now())
          }
        }
        if (fellBackToFull) {
          signal.throwIfAborted()
          if (runtime !== active)
            return
          await refreshFolderHierarchyFromIndex(active, signal)
          signal.throwIfAborted()
          if (runtime !== active)
            return
        }
      }

      signal.throwIfAborted()
      if (runtime !== active)
        return

      await active.libraryEngine.syncFromIndex(active.sourceId, { signal })
      if (runtime !== active)
        return

      const syncedSnapshot = active.libraryEngine.getSnapshot()
      active.totalKnown = true
      if (options.mode === 'full' || active.progressTotal === undefined) {
        active.progressTotal = syncedSnapshot.counts.presentFiles > 0
          ? syncedSnapshot.counts.presentFiles
          : undefined
      }
      active.scanDiscoveredVideos = 0
      active.scanTotalHintVideos = undefined
      active.lastSyncAtMs = Date.now()
      active.indexPhase = 'idle'
      active.hostError = undefined
      publishSnapshot(active)
      active.coordinator.broadcast({ type: 'state-changed', syncing: false, totalKnown: true })
    }
    catch (error) {
      if (isAbortLike(error, signal) || runtime !== active)
        return
      const classified = classifyDrive115Error(error)
      active.hostError = {
        kind: classified.kind,
        message: classified.message,
        ...(classified.unavailableFolderIds ? { unavailableFolderIds: classified.unavailableFolderIds } : {}),
      }
      active.indexPhase = 'error'
      publishSnapshot(active)
      active.coordinator.broadcast({ type: 'state-changed', syncing: false })
    }
    finally {
      if (active.activeSyncController === controller)
        active.activeSyncController = undefined
    }
  }

  function mountEngineForAccount(uid: string | undefined) {
    teardownRuntime()
    if (!uid) {
      snapshot.value = createEmptySnapshot('')
      panelOpen.value = false
      panelView.value = 'home'
      notifyAccountWaiters()
      return
    }

    const sourceId = createSourceId('115', uid)
    const driveSource = createDrive115FileSource(drive115, uid)
    const fileIndexStore = createIdbFileIndexStore({ namespace: uid })
    const libraryStore = createIdbMediaLibraryStore({ namespace: uid })
    const coordinator = createBrowserMediaLibraryCoordinator(uid)

    const fileIndexEngine = createFileIndexEngine({
      source: driveSource,
      store: fileIndexStore,
      leaderGuard: coordinator.leaderGuard,
      leaderLockKey: coordinator.fileIndexLockKey,
    })

    const libraryEngine = createMediaLibraryEngine({
      indexReader: fileIndexEngine.asReader(),
      store: libraryStore,
      scraper: hostScraperEngine,
      initialPolicy: buildCurrentPolicy(),
      capabilitiesFor: targetSourceId => (targetSourceId === sourceId ? driveCapabilities : undefined),
      resolveParentDirNames: (targetSourceId, parentNativeId, signal) =>
        targetSourceId === sourceId && driveSource.getAncestorNames
          ? driveSource.getAncestorNames(parentNativeId, signal)
          : Promise.resolve(undefined),
      leaderGuard: coordinator.leaderGuard,
      leaderLockKey: coordinator.mediaLibraryLockKey,
    })

    let resolveReady!: () => void
    const readyPromise = new Promise<void>((resolve) => {
      resolveReady = resolve
    })

    const nextRuntime: AccountRuntime = {
      uid,
      sourceId,
      scope: readStoredScope(uid),
      indexPhase: 'idle',
      totalKnown: false,
      scanDiscoveredVideos: 0,
      driveSource,
      fileIndexStore,
      libraryStore,
      fileIndexEngine,
      libraryEngine,
      coordinator,
      readyPromise,
      markReady: () => resolveReady(),
      wasLeader: false,
      initialOpenSyncTriggered: false,
      broadcastRefreshInFlight: false,
      broadcastRefreshPending: false,
      pendingBroadcastCleared: false,
      pendingBroadcastPolicy: false,
      remoteSyncing: false,
      remoteTotalKnownInvalidated: false,
    }
    runtime = nextRuntime
    notifyAccountWaiters()

    publishSnapshot(nextRuntime, libraryEngine.getSnapshot())

    nextRuntime.unsubscribeSnapshot = libraryEngine.subscribe((next) => {
      const becameLeader = !nextRuntime.wasLeader && next.isLeader
      nextRuntime.wasLeader = next.isLeader
      publishSnapshot(nextRuntime, next)
      if (becameLeader && next.enabled && !nextRuntime.initialOpenSyncTriggered) {
        nextRuntime.initialOpenSyncTriggered = true
        void triggerIncrementalSync({ reason: 'open' })
      }
    })

    nextRuntime.unsubscribeRecord = libraryEngine.onRecordUpdated((event) => {
      if (runtime !== nextRuntime)
        return
      const fid = event.fileUid ? parseFileUid(event.fileUid).nativeId : undefined
      lastUpdatedFid.value = fid
      nextRuntime.pendingRecordEvents ??= []
      nextRuntime.pendingRecordEvents.push({
        ...(event.fileUid ? { fileUid: event.fileUid } : {}),
        ...(event.mediaKey ? { mediaKey: event.mediaKey } : {}),
        ...(fid !== undefined ? { fid } : {}),
      })
      if (nextRuntime.recordFlushTimer !== undefined)
        return
      nextRuntime.recordFlushTimer = setTimeout(() => {
        nextRuntime.recordFlushTimer = undefined
        if (runtime !== nextRuntime)
          return
        const pendingEvents = nextRuntime.pendingRecordEvents ?? []
        nextRuntime.pendingRecordEvents = undefined
        if (!pendingEvents.length)
          return
        recordRevision.value += 1
        for (const pending of pendingEvents) {
          for (const listener of externalRecordListeners)
            listener(pending)
          nextRuntime.coordinator.broadcast({
            type: 'record-updated',
            ...(pending.fileUid ? { fileUid: pending.fileUid } : {}),
            ...(pending.mediaKey ? { mediaKey: pending.mediaKey } : {}),
          })
        }
      }, RECORD_EVENT_FLUSH_DELAY_MS)
    })

    function scheduleFollowerBroadcastRefresh(active: AccountRuntime) {
      if (runtime !== active)
        return
      if (active.broadcastRefreshInFlight) {
        active.broadcastRefreshPending = true
        return
      }
      if (active.broadcastRefreshTimer !== undefined)
        return
      active.broadcastRefreshTimer = setTimeout(() => {
        active.broadcastRefreshTimer = undefined
        void runFollowerBroadcastRefresh(active)
      }, 120)
    }

    async function runFollowerBroadcastRefresh(active: AccountRuntime) {
      if (runtime !== active || active.broadcastRefreshInFlight)
        return
      active.broadcastRefreshInFlight = true
      let cleared = false
      let policyUpdated = false
      let keepRefreshing = true
      try {
        do {
          keepRefreshing = false
          active.broadcastRefreshPending = false
          if (active.pendingBroadcastCleared) {
            cleared = true
            active.pendingBroadcastCleared = false
          }
          if (active.pendingBroadcastPolicy) {
            policyUpdated = true
            active.pendingBroadcastPolicy = false
          }
          let snap = await active.libraryEngine.init()
          if (runtime !== active)
            return
          if (policyUpdated) {
            await active.libraryEngine.updateSourcePolicy(buildCurrentPolicy())
            if (runtime !== active)
              return
            policyUpdated = false
            snap = active.libraryEngine.getSnapshot()
          }
          const wasCleared = cleared
          cleared = false
          if (wasCleared) {
            active.totalKnown = false
            active.progressTotal = undefined
            active.scanDiscoveredVideos = 0
            active.scanTotalHintVideos = undefined
            recentMatched.value = []
          }
          else {
            restoreKnownStateFromExisting(active, snap.counts)
            if (active.totalKnown) {
              if (active.progressTotal === undefined && snap.counts.presentFiles > 0)
                active.progressTotal = snap.counts.presentFiles
            }
            else {
              active.progressTotal = undefined
            }
          }
          publishSnapshot(active, snap)
          if (!snap.enabled || wasCleared)
            recentMatched.value = []
          keepRefreshing = active.broadcastRefreshPending && runtime === active
        } while (keepRefreshing)
      }
      catch {
        if (runtime === active) {
          if (cleared)
            active.pendingBroadcastCleared = true
          if (policyUpdated)
            active.pendingBroadcastPolicy = true
        }
      }
      finally {
        active.broadcastRefreshInFlight = false
      }
    }

    nextRuntime.unsubscribeBroadcast = coordinator.subscribe((message) => {
      if (runtime !== nextRuntime)
        return
      if (message.type === 'record-updated') {
        const fid = message.fileUid ? parseFileUid(message.fileUid).nativeId : undefined
        lastUpdatedFid.value = fid
        recordRevision.value += 1
        for (const listener of externalRecordListeners) {
          listener({
            fid,
            ...(message.fileUid ? { fileUid: message.fileUid as FileUid } : {}),
            mediaKey: message.mediaKey,
          })
        }
        scheduleFollowerBroadcastRefresh(nextRuntime)
        return
      }
      nextRuntime.scope = readStoredScope(uid)
      if (message.type === 'cleared') {
        nextRuntime.totalKnown = false
        nextRuntime.progressTotal = undefined
        nextRuntime.scanDiscoveredVideos = 0
        nextRuntime.scanTotalHintVideos = undefined
        nextRuntime.lastSyncAtMs = undefined
        nextRuntime.hostError = undefined
        nextRuntime.indexPhase = 'idle'
        nextRuntime.remoteSyncing = false
        nextRuntime.remoteTotalKnownInvalidated = false
        nextRuntime.pendingBroadcastCleared = true
        invalidateRecentMatchedRefresh()
        recentMatched.value = []
        recordRevision.value += 1
      }
      else if (message.type === 'policy-updated') {
        nextRuntime.pendingBroadcastPolicy = true
      }
      else {
        if (typeof message.syncing === 'boolean')
          nextRuntime.remoteSyncing = message.syncing
        if (typeof message.totalKnown === 'boolean') {
          nextRuntime.totalKnown = message.totalKnown
          if (message.totalKnown) {
            nextRuntime.remoteTotalKnownInvalidated = false
          }
          else {
            nextRuntime.progressTotal = undefined
            if (message.syncing === true)
              nextRuntime.remoteTotalKnownInvalidated = true
          }
        }
      }
      scheduleFollowerBroadcastRefresh(nextRuntime)
    })

    if (typeof window !== 'undefined') {
      const onPageHide = () => {
        if (runtime !== nextRuntime)
          return
        if (nextRuntime.indexPhase === 'scanning_full' || nextRuntime.indexPhase === 'syncing_incremental')
          nextRuntime.coordinator.broadcast({ type: 'state-changed', syncing: false })
      }
      window.addEventListener('pagehide', onPageHide)
      nextRuntime.unsubscribePageHide = () => window.removeEventListener('pagehide', onPageHide)
    }

    void libraryEngine.init().then(async (initial) => {
      if (runtime !== nextRuntime)
        return
      writeStoredEnabledHint(uid, initial.enabled)
      nextRuntime.wasLeader = initial.isLeader
      restoreKnownStateFromExisting(nextRuntime, initial.counts)
      publishSnapshot(nextRuntime, initial)
      resolveReady()
      if (initial.enabled) {
        if (initial.isLeader && !nextRuntime.initialOpenSyncTriggered) {
          nextRuntime.initialOpenSyncTriggered = true
          void triggerIncrementalSync({ reason: 'open' })
        }
      }
    }).catch(() => {
      resolveReady()
    })
  }

  watch(
    () => gallerySettings.permission.uid,
    (uid, previous) => {
      if (previous && previous !== uid)
        clearFolderHierarchy(createSourceId('115', previous))
      mountEngineForAccount(uid)
    },
    { immediate: true, flush: 'sync' },
  )

  watch(
    () => gallerySettings.permission,
    (perm) => {
      if (!runtime || !perm.uid || perm.uid !== runtime.uid)
        return
      if (perm.changeKind === 'reordered' || perm.changeKind === 'expanded' || perm.changeKind === 'revoked') {
        const active = runtime
        void active.libraryEngine.updateSourcePolicy(buildCurrentPolicy(), perm.affectedCategories).then(() => {
          if (runtime === active)
            active.coordinator.broadcast({ type: 'policy-updated', policyVersion: perm.policyVersion })
        }).catch(() => {})
      }
    },
    { flush: 'sync' },
  )

  onScopeDispose(() => {
    teardownRuntime()
    notifyAccountWaiters()
    externalRecordListeners.clear()
    localSearchSnapshotListeners.clear()
  })

  const displayState = computed<MediaLibraryDisplayState>(() => deriveMediaLibraryDisplayState(snapshot.value))
  const percent = computed<number | undefined>(() =>
    snapshot.value.indexPhase === 'scanning_full'
      ? undefined
      : computeMediaLibraryPercent(snapshot.value),
  )
  const isEnabled = computed(() => snapshot.value.enabled)
  const isAccountReady = computed(() => Boolean(gallerySettings.permission.uid))

  const sourcePolicyHint = computed<string | undefined>(() => {
    if (!snapshot.value.enabled)
      return undefined
    if (displayState.value === 'paused')
      return '影库已暂停，继续后使用新顺序。长廊即时生效。'
    if (displayState.value === 'building') {
      const pct = percent.value
      return `影库构建中${pct !== undefined ? ` · ${pct}%` : ''}　调序保留进度和已匹配影片。`
    }
    return undefined
  })

  const sourceOrderToastSuffix = computed<string>(() => {
    if (!snapshot.value.enabled)
      return ''
    if (displayState.value === 'paused')
      return '，影库继续后生效'
    if (displayState.value === 'building')
      return '，后续匹配按新顺序进行'
    return ''
  })

  function openPanel(view: MediaLibraryPanelView = 'home', trigger?: HTMLElement | null) {
    if (trigger)
      returnFocusTarget.value = trigger
    panelView.value = view
    panelOpen.value = true
    if (view === 'home' && snapshot.value.enabled && snapshot.value.counts.matched > 0)
      scheduleRecentMatchedRefresh()
    else
      invalidateRecentMatchedRefresh()
  }

  function closePanel() {
    panelOpen.value = false
    panelView.value = 'home'
    invalidateRecentMatchedRefresh()
  }

  function setPanelView(view: MediaLibraryPanelView) {
    panelView.value = view
    if (view === 'home' && panelOpen.value && snapshot.value.enabled && snapshot.value.counts.matched > 0)
      scheduleRecentMatchedRefresh()
    else if (view !== 'home')
      invalidateRecentMatchedRefresh()
  }

  /** 等待当前账号运行时就绪；账号尚未加载或此前加载失败时触发一次补拉，超时返回 null 由调用方明确报错 */
  async function waitForAccountRuntime(): Promise<AccountRuntime | null> {
    if (runtime)
      return runtime
    const wait = new Promise<void>((resolve) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const done = () => {
        if (settled)
          return
        settled = true
        if (timer !== undefined)
          clearTimeout(timer)
        accountWaiters.delete(done)
        resolve()
      }
      timer = setTimeout(done, ACCOUNT_RUNTIME_WAIT_MS)
      accountWaiters.add(done)
    })
    if (!userAq.isLoading && !runtime) {
      try {
        void userAq.execute().catch(() => {})
      }
      catch {}
    }
    await wait
    return runtime
  }

  async function enable(scope?: LibraryScope) {
    const active = await waitForAccountRuntime()
    if (!active)
      throw new Error('账号信息尚未就绪，请稍后重试')
    invalidateLocalSearchCache()
    if (scope) {
      active.scope = normalizeLibraryScope(scope)
      writeStoredScope(active.uid, active.scope)
    }
    await active.libraryEngine.enable()
    if (runtime !== active)
      return
    writeStoredEnabledHint(active.uid, true)
    publishSnapshot(active)
    await runIndexSync(active, { mode: 'full' })
  }

  async function disable() {
    if (!runtime)
      return
    const active = runtime
    invalidateLocalSearchCache()
    abortActiveSync(active)
    active.indexPhase = 'idle'
    active.hostError = undefined
    await active.libraryEngine.disable()
    if (runtime !== active)
      return
    active.remoteSyncing = false
    writeStoredEnabledHint(active.uid, false)
    publishSnapshot(active)
    active.coordinator.broadcast({ type: 'state-changed', syncing: false })
  }

  async function updateScope(scope: LibraryScope) {
    if (!runtime)
      return
    const active = runtime
    invalidateLocalSearchCache()
    active.scope = normalizeLibraryScope(scope)
    writeStoredScope(active.uid, active.scope)
    active.totalKnown = false
    active.progressTotal = undefined
    active.scanDiscoveredVideos = 0
    active.scanTotalHintVideos = undefined
    publishSnapshot(active)
    active.coordinator.broadcast({ type: 'state-changed', totalKnown: false })
    if (active.libraryEngine.getSnapshot().enabled)
      await runIndexSync(active, { mode: 'full', forcePrune: true })
  }

  async function pauseBackground() {
    if (!runtime)
      return
    const active = runtime
    await active.libraryEngine.pauseBackground()
    if (runtime !== active)
      return
    publishSnapshot(active)
    active.coordinator.broadcast({ type: 'state-changed' })
  }

  async function resumeBackground() {
    if (!runtime)
      return
    const active = runtime
    const engineHadError = Boolean(active.libraryEngine.getSnapshot().error)
    active.hostError = undefined
    await active.libraryEngine.resumeBackground()
    if (runtime !== active)
      return
    publishSnapshot(active)
    active.coordinator.broadcast({ type: 'state-changed' })
    const syncInFlight = active.indexPhase === 'scanning_full' || active.indexPhase === 'syncing_incremental'
    if (!syncInFlight && (engineHadError || active.indexPhase === 'error' || !active.totalKnown))
      await runIndexSync(active, { mode: 'delta' })
  }

  async function triggerIncrementalSync(options?: { force?: boolean, reason?: 'open' | 'idle' | 'manual' }) {
    if (!runtime || !snapshot.value.enabled)
      return
    const active = runtime
    if (!options?.force && options?.reason === 'open' && active.lastSyncAtMs !== undefined) {
      if ((Date.now() - active.lastSyncAtMs) < OPEN_SYNC_MIN_INTERVAL_MS)
        return
    }
    await runIndexSync(active, { mode: options?.force ? 'full' : 'delta' })
  }

  async function retryItems(fidsOrUids: readonly string[]) {
    if (!runtime || !fidsOrUids.length)
      return
    const active = runtime
    const uids: FileUid[] = fidsOrUids.map(raw =>
      raw.includes('::') ? (raw as FileUid) : createFileUid(active.sourceId, raw),
    )
    await active.libraryEngine.retryItems(uids)
    if (runtime !== active)
      return
    publishSnapshot(active)
  }

  async function retryAllFailed() {
    if (!runtime)
      return
    const active = runtime
    await active.libraryEngine.retryAllFailed()
    if (runtime !== active)
      return
    publishSnapshot(active)
  }

  async function clearLibraryData() {
    if (!runtime)
      return
    invalidateLocalSearchCache()
    clearFolderHierarchy(runtime.sourceId)
    const active = runtime
    abortActiveSync(active)
    await active.libraryEngine.disable()
    if (runtime !== active)
      return
    await active.libraryEngine.resetDerivedState({ keepManualOverrides: false, resync: false })
    if (runtime !== active)
      return
    writeStoredEnabledHint(active.uid, false)
    active.indexPhase = 'idle'
    active.totalKnown = false
    active.progressTotal = undefined
    active.scanDiscoveredVideos = 0
    active.scanTotalHintVideos = undefined
    active.lastSyncAtMs = undefined
    active.hostError = undefined
    invalidateRecentMatchedRefresh()
    recentMatched.value = []
    const refreshed = await active.libraryEngine.init()
    if (runtime !== active)
      return
    publishSnapshot(active, refreshed)
    recordRevision.value += 1
    active.coordinator.broadcast({ type: 'cleared' })
  }

  async function notifyOfflineCompleted(notice: OfflineCompletedNotice): Promise<number> {
    if (!runtime || !snapshot.value.enabled)
      return 0
    const dirId = notice.dirId?.trim()
    if (!dirId)
      return 0
    const active = runtime
    const controller = new AbortController()
    try {
      if (active.scope.mode === 'folders' && active.scope.folders.length > 0) {
        const selectedIds = new Set(active.scope.folders.map(folder => folder.cid))
        if (!selectedIds.has(dirId)) {
          const info = await active.driveSource.getFolderInfo(dirId, controller.signal)
          if (!info || !info.available)
            return 0
          const inSelectedScope = selectedIds.has(info.cid)
            || Boolean(info.parentId && selectedIds.has(info.parentId))
            || Boolean(info.ancestorIds?.some(id => selectedIds.has(id)))
          if (!inSelectedScope)
            return 0
        }
      }

      const summary = await active.fileIndexEngine.syncFull({
        id: `offline:${dirId}`,
        sourceId: active.sourceId,
        rootNativeId: dirId,
        recursive: true,
        kinds: ['video', 'nfo'],
      }, { signal: controller.signal })
      if (runtime !== active)
        return 0
      await active.libraryEngine.syncFromIndex(active.sourceId, { signal: controller.signal })
      if (runtime !== active)
        return 0
      publishSnapshot(active)
      active.coordinator.broadcast({ type: 'state-changed' })
      return summary.added
    }
    catch {
      return 0
    }
  }

  function invalidateLocalSearchCache() {
    localSearchGeneration += 1
    localSearchDirty = false
    localSearchCache = undefined
    localSearchInFlight = undefined
    if (localSearchRefreshTimer !== undefined) {
      clearTimeout(localSearchRefreshTimer)
      localSearchRefreshTimer = undefined
    }
  }

  function isLocalSearchIndexBusy(active: AccountRuntime): boolean {
    return active.indexPhase === 'scanning_full' || active.indexPhase === 'syncing_incremental'
  }

  function localSearchKey(active: AccountRuntime): string {
    const counts = snapshot.value.counts
    return [
      active.sourceId,
      recordRevision.value,
      counts.totalFiles,
      counts.presentFiles,
      counts.matched,
      counts.unmatched,
      counts.failed,
      active.indexPhase,
      active.lastSyncAtMs ?? '',
    ].join('|')
  }

  function scheduleLocalSearchRefresh(active: AccountRuntime) {
    if (localSearchRefreshTimer !== undefined || runtime !== active || !snapshot.value.enabled)
      return
    const generation = localSearchGeneration
    localSearchRefreshTimer = setTimeout(() => {
      localSearchRefreshTimer = undefined
      if (runtime !== active || generation !== localSearchGeneration || !snapshot.value.enabled)
        return
      if (isLocalSearchIndexBusy(active)) {
        localSearchDirty = true
        return
      }
      void loadLocalSearchSnapshot().catch(() => {})
    }, 0)
  }

  /**
   * 读取本机搜索快照（影库扫描范围内的 video / nfo / directory 与已匹配影片）。
   *
   * 快照按账号、记录版本与索引计数缓存；同一时刻最多一次全表读取。
   * 扫描/同步期间只复用已有快照并标记待刷新，结束后自动再刷新一次；
   * 写入缓存前校验代际与账号，避免旧查询覆盖新结果。
   */
  async function loadLocalSearchSnapshot(): Promise<LocalSearchSnapshot> {
    const active = runtime
    if (!active || !snapshot.value.enabled)
      return emptyLocalSearchSnapshot(active?.sourceId)
    const busy = isLocalSearchIndexBusy(active)
    const key = localSearchKey(active)
    if (localSearchInFlight) {
      if (localSearchInFlight.generation === localSearchGeneration && localSearchInFlight.key === key) {
        if (busy)
          localSearchDirty = true
        return localSearchInFlight.promise
      }
      // 键或代际已变化：作废旧 in-flight，不能把过期 promise/结果交给新调用。
      localSearchGeneration += 1
      localSearchInFlight = undefined
      if (busy)
        localSearchDirty = true
    }
    if (busy) {
      localSearchDirty = true
      if (localSearchCache)
        return localSearchCache.snapshot
    }
    else if (!localSearchDirty && localSearchCache?.key === key) {
      return localSearchCache.snapshot
    }
    const generation = ++localSearchGeneration
    localSearchDirty = false
    const promise = (async () => {
      const [entriesResult, groups] = await Promise.all([
        active.fileIndexEngine.queryEntries({
          sourceId: active.sourceId,
          kinds: ['video', 'nfo', 'directory'],
        }),
        active.libraryEngine.listVersionGroups({ sourceId: active.sourceId }),
      ])
      if (runtime !== active || generation !== localSearchGeneration)
        return emptyLocalSearchSnapshot(active.sourceId)
      const directoryEdges: Array<readonly [string, string]> = []
      for (const entry of entriesResult.items) {
        if (entry.kind === 'directory' && entry.parentNativeId && entry.nativeId !== entry.parentNativeId)
          directoryEdges.push([entry.nativeId, entry.parentNativeId])
      }
      if (directoryEdges.length)
        rememberFolderEdges(active.sourceId, directoryEdges)
      const result = buildLocalSearchSnapshot(
        active.sourceId,
        entriesResult.items,
        groups,
        folderParentsFor(active.sourceId),
      )
      if (runtime !== active || generation !== localSearchGeneration)
        return emptyLocalSearchSnapshot(active.sourceId)
      const afterBusy = isLocalSearchIndexBusy(active)
      const afterKey = localSearchKey(active)
      if (!afterBusy && afterKey === key && !localSearchDirty) {
        localSearchCache = { key: afterKey, snapshot: result }
        notifyLocalSearchSnapshot(result)
        return result
      }
      localSearchCache = { key: afterBusy ? afterKey : key, snapshot: result }
      localSearchDirty = true
      notifyLocalSearchSnapshot(result)
      if (!afterBusy)
        scheduleLocalSearchRefresh(active)
      return result
    })()
    localSearchInFlight = { key, generation, promise }
    try {
      return await promise
    }
    finally {
      if (localSearchInFlight?.promise === promise)
        localSearchInFlight = undefined
    }
  }

  /** 订阅新构建的本机搜索快照（例如扫描结束后台刷新完成），返回取消订阅函数。 */
  function subscribeLocalSearchSnapshot(listener: (snapshot: LocalSearchSnapshot) => void) {
    localSearchSnapshotListeners.add(listener)
    return () => {
      localSearchSnapshotListeners.delete(listener)
    }
  }

  /** 只读封装：在已加载的本机快照上按名称、类型、路径或直接父目录过滤。 */
  function queryLocalSearchEntries(query: LocalSearchEntryQuery) {
    return queryLocalEntries(localSearchCache?.snapshot.entries ?? [], query)
  }

  async function getLocalRecordForFile(fid: string | number) {
    const normalized = String(fid ?? '').trim()
    if (!runtime || !snapshot.value.enabled || !normalized)
      return {}
    const fileUid = normalized.includes('::') ? (normalized as FileUid) : createFileUid(runtime.sourceId, normalized)
    return runtime.libraryEngine.getLocalRecordForFile(fileUid)
  }

  async function requestForeground(
    entry: IndexedEntry | FileUid,
    priority: Extract<ScrapePriority, 0 | 1> = 0,
    options?: { parentDirNames?: readonly string[], signal?: AbortSignal },
  ): Promise<ForegroundLookupResult | undefined> {
    if (!runtime || !snapshot.value.enabled)
      return undefined
    return runtime.libraryEngine.requestForeground(entry, priority, options)
  }

  async function queryAudit(query: AuditQuery): Promise<AuditQueryResult> {
    if (!runtime) {
      return {
        rows: [],
        total: 0,
        counts: snapshot.value.counts,
      }
    }
    return runtime.libraryEngine.queryAudit({
      ...query,
      sourceId: query.sourceId ?? runtime.sourceId,
    })
  }

  async function listSubfolders(cid: string, signal: AbortSignal): Promise<DriveDirectoryEntry[]> {
    if (runtime)
      return runtime.driveSource.listSubfolders(cid, signal)
    const fallbackUid = gallerySettings.permission.uid || 'guest'
    return createDrive115FileSource(drive115, fallbackUid).listSubfolders(cid, signal)
  }

  function getCurrentSourceId(): SourceId | undefined {
    return runtime?.sourceId
  }

  async function whenReady(): Promise<void> {
    if (!runtime) {
      if (!hasAnyStoredMediaLibraryEnabledHint())
        return
      await new Promise<void>((resolve) => {
        let settled = false
        let timer: ReturnType<typeof setTimeout> | undefined
        const done = () => {
          if (settled)
            return
          settled = true
          if (timer !== undefined)
            clearTimeout(timer)
          accountWaiters.delete(done)
          resolve()
        }
        timer = setTimeout(done, 1500)
        accountWaiters.add(done)
      })
    }
    if (!runtime)
      return
    await runtime.readyPromise
  }

  function onRecordUpdated(listener: (event: { fid?: string, fileUid?: FileUid, mediaKey?: string }) => void) {
    externalRecordListeners.add(listener)
    return () => {
      externalRecordListeners.delete(listener)
    }
  }

  return {
    snapshot,
    recentMatched,
    panelOpen,
    panelView,
    returnFocusTarget,
    recordRevision,
    lastUpdatedFid,
    displayState,
    percent,
    isEnabled,
    isAccountReady,
    sourcePolicyHint,
    sourceOrderToastSuffix,
    openPanel,
    closePanel,
    setPanelView,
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
    loadLocalSearchSnapshot,
    subscribeLocalSearchSnapshot,
    queryLocalSearchEntries,
    getLocalRecordForFile,
    requestForeground,
    queryAudit,
    listSubfolders,
    getCurrentSourceId,
    whenReady,
    onRecordUpdated,
  }
})
