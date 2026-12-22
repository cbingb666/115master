import type {
  AuditQuery,
  AuditQueryResult,
  DriveDirectoryEntry,
  DriveVideoEntry,
  ForegroundLookupResult,
  LibraryPriority,
  LibraryScope,
  LibrarySourcePolicy,
  MediaLibraryDisplayState,
  MediaLibraryEngine,
  MediaLibrarySnapshot,
  OfflineCompletedNotice,
  RecentMatchedItem,
} from '@115master/media-library/legacy'
import {
  computeMediaLibraryPercent,
  createMediaLibraryEngine,
  deriveMediaLibraryDisplayState,
} from '@115master/media-library/legacy'
import { createDefaultCategorySourceOrders } from '@115master/movie-source'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { useGallerySettings } from '@/gallery/preferences'
import { createMonkeyScrapePort } from '@/mediaLibrary/scraperAdapter'
import { drive115 } from '@/utils/drive115Instance'
import { createMonkeyDrivePort } from './driveAdapter'

export type MediaLibraryPanelView = 'home' | 'scope' | 'pick' | 'results'

function createEmptySnapshot(uid = ''): MediaLibrarySnapshot {
  return {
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
    activeSources: [],
    policyVersion: 0,
    isLeader: false,
  }
}

export const useMediaLibraryStore = defineStore('mediaLibrary', () => {
  const gallerySettings = useGallerySettings()
  const drivePort = createMonkeyDrivePort(drive115)
  const scrapePort = createMonkeyScrapePort()

  const snapshot = shallowRef<MediaLibrarySnapshot>(createEmptySnapshot())
  const recentMatched = shallowRef<RecentMatchedItem[]>([])
  const panelOpen = shallowRef(false)
  const panelView = shallowRef<MediaLibraryPanelView>('home')
  const returnFocusTarget = shallowRef<HTMLElement | null>(null)
  const recordRevision = shallowRef(0)
  const lastUpdatedFid = shallowRef<string | undefined>()

  let engine: MediaLibraryEngine | null = null
  let unsubscribeSnapshot: (() => void) | undefined
  let unsubscribeRecord: (() => void) | undefined
  let recentRefreshTimer: ReturnType<typeof setTimeout> | undefined
  const externalRecordListeners = new Set<(event: { fid?: string, mediaKey?: string }) => void>()

  function buildCurrentPolicy(): LibrarySourcePolicy {
    const perm = gallerySettings.permission
    return {
      version: perm.policyVersion ?? 0,
      nfoEnabled: perm.preferences.nfo,
      enabledSources: perm.preferences.sites.map(site => site.name),
      categoryOrders: perm.preferences.categoryOrders ?? createDefaultCategorySourceOrders(),
    }
  }

  function scheduleRecentMatchedRefresh() {
    if (recentRefreshTimer !== undefined)
      return
    recentRefreshTimer = setTimeout(() => {
      recentRefreshTimer = undefined
      if (!engine)
        return
      void engine.getRecentMatched(3).then((items) => {
        recentMatched.value = items
      }).catch(() => {})
    }, 120)
  }

  function teardownEngine() {
    if (recentRefreshTimer !== undefined) {
      clearTimeout(recentRefreshTimer)
      recentRefreshTimer = undefined
    }
    unsubscribeSnapshot?.()
    unsubscribeSnapshot = undefined
    unsubscribeRecord?.()
    unsubscribeRecord = undefined
    engine?.dispose()
    engine = null
    recentMatched.value = []
  }

  function mountEngineForAccount(uid: string | undefined) {
    teardownEngine()
    if (!uid) {
      snapshot.value = createEmptySnapshot('')
      panelOpen.value = false
      panelView.value = 'home'
      return
    }
    const instance = createMediaLibraryEngine({
      uid,
      drive: drivePort,
      scraper: scrapePort,
      initialPolicy: buildCurrentPolicy(),
    })
    engine = instance
    snapshot.value = instance.getSnapshot()
    unsubscribeSnapshot = instance.subscribe((next) => {
      if (engine !== instance)
        return
      snapshot.value = next
      if (next.enabled && next.counts.matched > 0)
        scheduleRecentMatchedRefresh()
      else if (!next.counts.matched)
        recentMatched.value = []
    })
    unsubscribeRecord = instance.onRecordUpdated((event) => {
      if (engine !== instance)
        return
      lastUpdatedFid.value = event.fid
      recordRevision.value++
      for (const listener of externalRecordListeners)
        listener(event)
    })
    void instance.init().then(async (initial) => {
      if (engine !== instance)
        return
      snapshot.value = initial
      if (initial.enabled) {
        recentMatched.value = await instance.getRecentMatched(3)
        // 打开 Space 且距上次同步 > 2min 时静默触发轻量时间倒排增量
        void instance.triggerIncrementalSync({ reason: 'open' })
      }
    }).catch(() => {})
  }

  watch(
    () => gallerySettings.permission.uid,
    (uid) => {
      mountEngineForAccount(uid)
    },
    { immediate: true, flush: 'sync' },
  )

  watch(
    () => gallerySettings.permission,
    (perm) => {
      if (!engine || !perm.uid || perm.uid !== engine.uid)
        return
      if (perm.changeKind === 'reordered' || perm.changeKind === 'expanded' || perm.changeKind === 'revoked') {
        void engine.updateSourcePolicy(buildCurrentPolicy(), perm.affectedCategories).catch(() => {})
      }
    },
    { flush: 'sync' },
  )

  onScopeDispose(() => {
    teardownEngine()
    externalRecordListeners.clear()
  })

  const displayState = computed<MediaLibraryDisplayState>(() => deriveMediaLibraryDisplayState(snapshot.value))
  const percent = computed<number | undefined>(() => computeMediaLibraryPercent(snapshot.value))
  const isEnabled = computed(() => snapshot.value.enabled)
  const isAccountReady = computed(() => Boolean(gallerySettings.permission.uid))

  /** 供统一「影片外部源」页面顶部动态展示影库联动提示（精确对齐 Codex §4 & §6.4） */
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
  }

  function closePanel() {
    panelOpen.value = false
    panelView.value = 'home'
  }

  function setPanelView(view: MediaLibraryPanelView) {
    panelView.value = view
  }

  async function enable(scope?: LibraryScope) {
    if (!engine)
      return
    await engine.enable(scope)
  }

  async function disable() {
    if (!engine)
      return
    await engine.disable()
  }

  async function updateScope(scope: LibraryScope) {
    if (!engine)
      return
    await engine.updateScope(scope)
  }

  async function pauseBackground() {
    if (!engine)
      return
    await engine.pauseBackground()
  }

  async function resumeBackground() {
    if (!engine)
      return
    await engine.resumeBackground()
  }

  async function triggerIncrementalSync(options?: { force?: boolean, reason?: 'open' | 'idle' | 'manual' }) {
    if (!engine)
      return
    await engine.triggerIncrementalSync(options)
  }

  async function retryItems(fids: readonly string[]) {
    if (!engine)
      return
    await engine.retryItems(fids)
  }

  async function retryAllFailed() {
    if (!engine)
      return
    await engine.retryAllFailed()
  }

  async function clearLibraryData() {
    if (!engine)
      return
    await engine.clearLibraryData()
    recentMatched.value = []
  }

  async function notifyOfflineCompleted(notice: OfflineCompletedNotice): Promise<number> {
    if (!engine)
      return 0
    return engine.notifyOfflineCompleted(notice)
  }

  async function getLocalRecordForFile(fid: string) {
    if (!engine || !snapshot.value.enabled)
      return {}
    return engine.getLocalRecordForFile(fid)
  }

  async function requestForeground(
    entry: DriveVideoEntry,
    priority: Extract<LibraryPriority, 'P0' | 'P1'> = 'P0',
    options?: { parentDirNames?: readonly string[], signal?: AbortSignal },
  ): Promise<ForegroundLookupResult | undefined> {
    if (!engine || !snapshot.value.enabled)
      return undefined
    return engine.requestForeground(entry, priority, options)
  }

  async function queryAudit(query: AuditQuery): Promise<AuditQueryResult> {
    if (!engine) {
      return {
        rows: [],
        total: 0,
        counts: snapshot.value.counts,
      }
    }
    return engine.queryAudit(query)
  }

  async function listSubfolders(cid: string, signal: AbortSignal): Promise<DriveDirectoryEntry[]> {
    if (!drivePort.listSubfolders)
      return []
    return drivePort.listSubfolders(cid, signal)
  }

  function onRecordUpdated(listener: (event: { fid?: string, mediaKey?: string }) => void) {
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
    getLocalRecordForFile,
    requestForeground,
    queryAudit,
    listSubfolders,
    onRecordUpdated,
  }
})
