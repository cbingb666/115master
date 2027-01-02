import type { FileIndexEngine, FileUid, IndexedEntry, SourceId, SyncScope } from '@115master/file-index'
import type { IdbFileIndexStore } from '@115master/file-index/idb'
import type {
  AuditQuery,
  AuditQueryResult,
  ForegroundLookupResult,
  MediaKey,
  MediaLibraryDisplayState,
  MediaLibraryEngine,
  MediaLibrarySnapshot,
  MediaRecordArtwork,
  MediaRecordRow,
  MediaVersionGroup,
} from '@115master/media-library'
import type { IdbMediaLibraryStore } from '@115master/media-library/idb'
import type { MediaIdentity, ParsedMediaIdentity, TmdbQuery } from '@115master/movie-code'
import type { MovieSourceEntry, ScrapableMediaCategory, ScrapePolicy, ScrapePriority } from '@115master/movie-source'
import type { BrowserMediaLibraryCoordinator } from './coordination'
import type { Drive115FileSource } from './driveAdapter'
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
  buildMediaRecordFromResult,
  computeMediaLibraryPercent,
  createMediaKey,
  createMediaLibraryEngine,
  deriveMediaLibraryDisplayState,
} from '@115master/media-library'
import { createIdbMediaLibraryStore } from '@115master/media-library/idb'
import { areMovieCodesEquivalent, identifyMedia } from '@115master/movie-code'
import { createCategorySourceEnabledFromIds, createDefaultCategorySourceOrders, getEffectiveCategorySources, isLibreDmmCompatibleFile } from '@115master/movie-source'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { hostScraperEngine } from '@/adapters/movieSource/scraper'
import { lookupJavDetailSource } from '@/adapters/movieSource/service'
import { useGallerySettings } from '@/gallery/preferences'
import { useBrowsingPreferences } from '@/hooks/useBrowsingPreferences'
import { useUserAqStore } from '@/store/userAq'
import { drive115 } from '@/utils/drive115Instance'
import { createBrowserMediaLibraryCoordinator } from './coordination'
import {
  classifyDrive115Error,
  createDrive115Capabilities,
  createDrive115FileSource,
  Drive115SourceError,
  encodeDrive115DeltaCursor,
  extractDrive115Ext,
} from './driveAdapter'
import { refreshFilmRecord } from './filmRefresh'
import { createJavDbRatingRepair } from './javDbRating'
import { matchPending } from './matchAvailability'
import { normalizeLibraryScope } from './types'

export type MediaLibraryPanelView = 'home' | 'scope' | 'pick' | 'results'

type LocalCatalogStatus = { kind: 'loading' | 'ready' } | { kind: 'failed', message: string }

type MatchFileContext = Pick<ParsedMediaIdentity, 'category' | 'season' | 'episode'> & { candidates?: MediaRecordRow[] }

export function identifyMatchQuery(
  title: string,
  year?: number,
  original?: MatchFileContext,
  selectedCategory?: ScrapableMediaCategory,
): MediaIdentity {
  const identity = identifyMedia({ filename: `${title}.mkv` }, { mode: 'strict' })
  const query = identity.parsed
  const originalCategory = original?.category
  let category: ScrapableMediaCategory = 'movie'
  if (selectedCategory)
    category = selectedCategory
  else if (query.category === 'jav_code' || query.category === 'anime')
    category = query.category
  else if (originalCategory === 'anime' || originalCategory === 'tv_episode')
    category = originalCategory
  else if (query.category === 'tv_episode')
    category = 'tv_episode'

  const episodic = category === 'tv_episode' || category === 'anime'
  const explicitEpisode = query.season !== undefined || query.episode !== undefined
  const episodeContext = episodic ? (explicitEpisode ? query : original?.category === category ? original : undefined) : undefined
  const name = explicitEpisode || query.explicitIds ? query.title ?? title : title
  const mediaType = episodic ? 'tv' : 'movie'
  const code = category === 'jav_code' ? identity.code ?? query.javCode : undefined
  let tmdb: TmdbQuery | undefined
  if (category !== 'jav_code') {
    if (identity.tmdb && 'id' in identity.tmdb)
      tmdb = { id: identity.tmdb.id, mediaType }
    else if (!identity.tmdbIds.length)
      tmdb = { title: name, englishTitle: query.altTitle, mediaType, year: year?.toString(), season: episodeContext?.season, episode: episodeContext?.episode }
  }

  return {
    ...identity,
    code,
    isEpisodic: episodic,
    tmdb,
    parsed: {
      ...query,
      category,
      title: name,
      year,
      season: episodeContext?.season,
      episode: episodeContext?.episode,
      javCode: code,
    },
  }
}

const OPEN_SYNC_MIN_INTERVAL_MS = 2 * 60 * 1000
/** 首次点击开启时账号信息可能仍在异步加载，最多等待该时长后明确报错，而不能静默丢弃点击 */
const ACCOUNT_RUNTIME_WAIT_MS = 10_000
const RECORD_EVENT_FLUSH_DELAY_MS = 120
const SCOPE_STORAGE_PREFIX = '115Master_media_library_scope_'
const ENABLED_HINT_STORAGE_PREFIX = '115Master_media_library_enabled_'
const HOST_ERROR_STORAGE_PREFIX = '115Master_media_library_error_'
const VALID_LIBRARY_ERROR_KINDS = new Set(['network', 'auth', 'captcha', 'rate_limit', 'folder_unavailable', 'unknown'])

function storedLibraryHint(uid: string | undefined) {
  if (!uid || typeof localStorage === 'undefined')
    return
  try {
    return localStorage.getItem(`${ENABLED_HINT_STORAGE_PREFIX}${uid}`)
  }
  catch {
    return undefined
  }
}

export function hasStoredMediaLibraryEnabledHint(uid: string | undefined): boolean {
  const hint = storedLibraryHint(uid)
  return hint === '1' || hint === 'scanning'
}

export function hasAnyStoredMediaLibraryEnabledHint(): boolean {
  if (typeof localStorage === 'undefined')
    return false
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)
      if (key?.startsWith(ENABLED_HINT_STORAGE_PREFIX) && hasStoredMediaLibraryEnabledHint(key.slice(ENABLED_HINT_STORAGE_PREFIX.length)))
        return true
    }
  }
  catch {}
  return false
}

function writeStoredEnabledHint(uid: string, enabled: boolean | 'scanning'): void {
  if (!uid || typeof localStorage === 'undefined')
    return
  try {
    if (enabled)
      localStorage.setItem(`${ENABLED_HINT_STORAGE_PREFIX}${uid}`, enabled === true ? '1' : enabled)
    else
      localStorage.removeItem(`${ENABLED_HINT_STORAGE_PREFIX}${uid}`)
  }
  catch {
    // Ignore storage quota or private mode errors
  }
}

function readStoredScope(uid: string, draft = false): LibraryScope | undefined {
  try {
    const key = `${SCOPE_STORAGE_PREFIX}${uid}`
    const raw = (draft ? sessionStorage : localStorage).getItem(key)
    if (draft && raw === null && localStorage.getItem(`${key}_reselect`))
      return { mode: 'folders', folders: [] }
    if (raw === null)
      return undefined
    return normalizeLibraryScope(JSON.parse(raw) as LibraryScope)
  }
  catch {
    return { mode: 'folders', folders: [] }
  }
}

function requireScope(scope: LibraryScope) {
  if (scope.mode === 'folders' && !scope.folders.length)
    throw new Drive115SourceError('folder_unavailable', '请重新选择扫描目录。')
}

function writeStoredScope(uid: string, scope: LibraryScope): boolean {
  if (!uid || typeof localStorage === 'undefined')
    return false
  try {
    localStorage.setItem(`${SCOPE_STORAGE_PREFIX}${uid}`, JSON.stringify(normalizeLibraryScope(scope)))
    return true
  }
  catch {
    return false
  }
}

function readStoredHostError(uid: string): HostLibraryErrorInfo | undefined {
  if (!uid || typeof localStorage === 'undefined')
    return undefined
  try {
    const raw = localStorage.getItem(`${HOST_ERROR_STORAGE_PREFIX}${uid}`)
    if (!raw)
      return undefined
    const parsed = JSON.parse(raw) as Partial<HostLibraryErrorInfo>
    if (
      !parsed
      || typeof parsed.message !== 'string'
      || typeof parsed.kind !== 'string'
      || !VALID_LIBRARY_ERROR_KINDS.has(parsed.kind)
    ) {
      return undefined
    }
    return {
      kind: parsed.kind as HostLibraryErrorInfo['kind'],
      message: parsed.message,
      ...(Array.isArray(parsed.unavailableFolderIds)
        ? { unavailableFolderIds: parsed.unavailableFolderIds.filter(id => typeof id === 'string') }
        : {}),
      ...(typeof parsed.retryAfterMs === 'number' ? { retryAfterMs: parsed.retryAfterMs } : {}),
    }
  }
  catch {
    return undefined
  }
}

function writeStoredHostError(uid: string, error: HostLibraryErrorInfo | undefined): void {
  if (!uid || typeof localStorage === 'undefined')
    return
  try {
    if (error)
      localStorage.setItem(`${HOST_ERROR_STORAGE_PREFIX}${uid}`, JSON.stringify(error))
    else
      localStorage.removeItem(`${HOST_ERROR_STORAGE_PREFIX}${uid}`)
  }
  catch {
    // Ignore storage quota or private mode errors
  }
}

function classifyHostError(error: unknown): HostLibraryErrorInfo {
  const classified = classifyDrive115Error(error)
  return {
    kind: classified.kind,
    message: classified.message,
    ...(classified.unavailableFolderIds ? { unavailableFolderIds: classified.unavailableFolderIds } : {}),
    ...(classified.retryAfterMs !== undefined ? { retryAfterMs: classified.retryAfterMs } : {}),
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
  draft?: LibraryScope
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
  initializationError?: Error
  wasLeader: boolean
  initialOpenSyncTriggered: boolean
  broadcastRefreshTimer?: ReturnType<typeof setTimeout>
  broadcastRefreshInFlight: boolean
  broadcastRefreshPending: boolean
  recordFlushTimer?: ReturnType<typeof setTimeout>
  pendingRecordEvents?: Array<{ fileUid?: FileUid, mediaKey?: string, fid?: string }>
  queueRecordUpdate?: (event: { fileUid?: FileUid, mediaKey?: string }, immediate?: boolean) => void
  pendingBroadcastCleared: boolean
  pendingBroadcastPolicy: boolean
  remoteSyncing: boolean
  remoteTotalKnownInvalidated: boolean
  ratingRepair: ReturnType<typeof createJavDbRatingRepair>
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
  const browsing = useBrowsingPreferences()
  const userAq = useUserAqStore()
  const driveCapabilities = createDrive115Capabilities(drive115)

  const snapshot = shallowRef<HostMediaLibrarySnapshot>(createEmptySnapshot())
  const matchEditor = shallowRef<{
    fileUid: string
    fileName: string
    title?: string
    year?: number
    trigger: HTMLElement
  }>()
  const panelOpen = shallowRef(false)
  const panelView = shallowRef<MediaLibraryPanelView>('home')
  const returnFocusTarget = shallowRef<HTMLElement | null>(null)
  const enabling = shallowRef(false)
  const recordRevision = shallowRef(0)
  const lastUpdatedFid = shallowRef<string | undefined>()
  const catalogInit = shallowRef<LocalCatalogStatus>({ kind: 'loading' })
  const localCatalog = computed<LocalCatalogStatus>(() => {
    if (snapshot.value.uid || userAq.isLoading)
      return catalogInit.value
    return { kind: 'failed', message: '暂时无法确认影库所属账号。' }
  })

  let runtime: AccountRuntime | null = null
  const accountWaiters = new Set<() => void>()
  const externalRecordListeners = new Set<(event: { fid?: string, fileUid?: FileUid, mediaKey?: string }) => void>()
  const refreshingFilms = new Set<string>()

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
      hardDeadlineMs: browsing.matchTimeoutSeconds.value * 1000,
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
      scope: base.enabled ? active.scope : active.draft ?? active.scope,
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

  function publishSnapshot(active: AccountRuntime, base?: MediaLibrarySnapshot) {
    if (runtime !== active)
      return
    snapshot.value = composeSnapshot(base ?? active.libraryEngine.getSnapshot(), active)
  }

  function abortActiveSync(active: AccountRuntime) {
    if (active.activeSyncController) {
      active.activeSyncController.abort(new DOMException('Sync superseded', 'AbortError'))
      active.activeSyncController = undefined
    }
  }

  function teardownRuntime() {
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
    prev.ratingRepair.dispose()
    prev.libraryEngine.dispose()
    prev.fileIndexEngine.dispose()
    prev.coordinator.dispose()
    prev.driveSource.clearCaches()
    void prev.fileIndexStore.close()
    void prev.libraryStore.close()
    matchEditor.value = undefined
    panelOpen.value = false
    panelView.value = 'home'
    returnFocusTarget.value = null
  }

  async function resolveSyncScopes(active: AccountRuntime, signal: AbortSignal): Promise<SyncScope[]> {
    requireScope(active.scope)
    if (active.scope.mode === 'all') {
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
    if (!validCids.length)
      throw new Drive115SourceError('folder_unavailable', '请重新选择扫描目录。')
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
    writeStoredHostError(active.uid, undefined)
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
      error: null,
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
        await persistDeltaCursorAfterFullSync(active, summary.scopeIds, Date.now())
      }
      else {
        for (const scope of scopes) {
          signal.throwIfAborted()
          const summary = await active.fileIndexEngine.syncDelta(scope, { signal })
          if (summary.mode === 'delta_fallback_full')
            await persistDeltaCursorAfterFullSync(active, summary.scopeIds, Date.now())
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
      active.progressTotal = syncedSnapshot.counts.presentFiles > 0
        ? syncedSnapshot.counts.presentFiles
        : undefined
      active.scanDiscoveredVideos = 0
      active.scanTotalHintVideos = undefined
      active.lastSyncAtMs = Date.now()
      active.indexPhase = 'idle'
      active.hostError = undefined
      writeStoredHostError(active.uid, undefined)
      publishSnapshot(active)
      active.coordinator.broadcast({
        type: 'state-changed',
        syncing: false,
        totalKnown: true,
        error: null,
        indexPhase: 'idle',
      })
    }
    catch (error) {
      if (isAbortLike(error, signal) || runtime !== active)
        return
      active.hostError = classifyHostError(error)
      writeStoredHostError(active.uid, active.hostError)
      active.indexPhase = 'error'
      publishSnapshot(active)
      active.coordinator.broadcast({
        type: 'state-changed',
        syncing: false,
        error: active.hostError,
        indexPhase: 'error',
      })
    }
    finally {
      if (active.activeSyncController === controller) {
        active.activeSyncController = undefined
        if (!signal.aborted && storedLibraryHint(active.uid) === 'scanning')
          writeStoredEnabledHint(active.uid, true)
      }
    }
  }

  function mountEngineForAccount(uid: string | undefined) {
    teardownRuntime()
    catalogInit.value = { kind: 'loading' }
    if (!uid) {
      snapshot.value = createEmptySnapshot('')
      matchEditor.value = undefined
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
      canResumeSource: () => browsing.autoResumeMatching.value,
      getRetryLimit: () => browsing.matchRetryLimit.value,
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

    const storedHostError = readStoredHostError(uid)
    const nextRuntime: AccountRuntime = {
      uid,
      sourceId,
      ratingRepair: createJavDbRatingRepair(libraryStore, sourceId),
      scope: readStoredScope(uid) ?? { mode: 'all', folders: [] },
      draft: readStoredScope(uid, true),
      indexPhase: storedHostError ? 'error' : 'idle',
      ...(storedHostError ? { hostError: storedHostError } : {}),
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
      if (becameLeader && next.enabled && catalogInit.value.kind === 'ready')
        onLibraryLeader(nextRuntime)
    })

    function flushRecordUpdates() {
      clearTimeout(nextRuntime.recordFlushTimer)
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
    }

    nextRuntime.queueRecordUpdate = (event, immediate) => {
      if (runtime !== nextRuntime)
        return
      const fid = event.fileUid ? parseFileUid(event.fileUid).nativeId : undefined
      lastUpdatedFid.value = fid
      nextRuntime.pendingRecordEvents ??= []
      nextRuntime.pendingRecordEvents.push({ ...event, ...(fid !== undefined ? { fid } : {}) })
      if (immediate)
        flushRecordUpdates()
      else
        nextRuntime.recordFlushTimer ??= setTimeout(flushRecordUpdates, RECORD_EVENT_FLUSH_DELAY_MS)
    }
    nextRuntime.unsubscribeRecord = libraryEngine.onRecordUpdated(nextRuntime.queueRecordUpdate)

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
      if (message.type === 'retry-requested') {
        scheduleFollowerBroadcastRefresh(nextRuntime)
        return
      }
      nextRuntime.scope = readStoredScope(uid) ?? { mode: 'folders', folders: [] }
      if (message.type === 'cleared') {
        nextRuntime.totalKnown = false
        nextRuntime.progressTotal = undefined
        nextRuntime.scanDiscoveredVideos = 0
        nextRuntime.scanTotalHintVideos = undefined
        nextRuntime.lastSyncAtMs = undefined
        nextRuntime.hostError = undefined
        writeStoredHostError(uid, undefined)
        nextRuntime.indexPhase = 'idle'
        nextRuntime.remoteSyncing = false
        nextRuntime.remoteTotalKnownInvalidated = false
        nextRuntime.pendingBroadcastCleared = true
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
        if (message.error !== undefined) {
          const nextError = message.error ?? undefined
          nextRuntime.hostError = nextError
          writeStoredHostError(uid, nextError)
          if (nextError)
            nextRuntime.indexPhase = message.indexPhase ?? 'error'
          else if (message.indexPhase)
            nextRuntime.indexPhase = message.indexPhase
          else if (nextRuntime.indexPhase === 'error')
            nextRuntime.indexPhase = 'idle'
        }
        else if (message.indexPhase !== undefined && nextRuntime.indexPhase !== 'error') {
          nextRuntime.indexPhase = message.indexPhase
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

    void initializeRuntime(nextRuntime)
  }

  function onLibraryLeader(active: AccountRuntime) {
    if (active.initialOpenSyncTriggered)
      return
    active.initialOpenSyncTriggered = true
    // 仅恢复被关闭页面打断的首次扫描。已完成的空库和失败的任务都不自动重扫。
    if (storedLibraryHint(active.uid) === 'scanning' && !active.hostError) {
      active.remoteSyncing = false
      void runIndexSync(active, { mode: 'full' })
    }
    else if (browsing.autoMatchNewVideos.value) {
      void triggerIncrementalSync({ reason: 'open' })
    }
  }

  async function initializeRuntime(active: AccountRuntime) {
    catalogInit.value = { kind: 'loading' }
    try {
      const initial = await active.libraryEngine.init()
      if (runtime !== active)
        return
      active.initializationError = undefined
      // 已开启的影库丢失范围时，也不能在下次打开时自动扫全盘。
      if (initial.enabled)
        active.scope = readStoredScope(active.uid) ?? { mode: 'folders', folders: [] }
      if (initial.enabled && storedLibraryHint(active.uid) === 'scanning')
        active.remoteSyncing = !initial.isLeader
      else
        writeStoredEnabledHint(active.uid, initial.enabled)
      active.wasLeader = initial.isLeader
      restoreKnownStateFromExisting(active, initial.counts)
      publishSnapshot(active, initial)
      catalogInit.value = { kind: 'ready' }
      if (initial.enabled && initial.isLeader)
        onLibraryLeader(active)
    }
    catch (cause) {
      active.initializationError = cause instanceof Error ? cause : new Error('影库索引初始化失败')
      if (runtime === active)
        catalogInit.value = { kind: 'failed', message: '暂时无法读取本地影库索引。' }
    }
    finally {
      active.markReady()
    }
  }

  async function retryLocalCatalog() {
    if (localCatalog.value.kind !== 'failed')
      return
    if (!runtime) {
      await userAq.execute()
      return
    }
    await initializeRuntime(runtime)
  }

  watch(() => browsing.matchTimeoutSeconds.value, () => {
    void runtime?.libraryEngine.updateSourcePolicy(buildCurrentPolicy()).catch(() => {})
  })

  watch(() => browsing.autoResumeMatching.value, (enabled) => {
    if (enabled && runtime && snapshot.value.enabled && !snapshot.value.backgroundPaused)
      void runtime.libraryEngine.resumeBackground().catch(() => {})
  })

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
    if (snapshot.value.enabled && runtime)
      void runtime.libraryEngine.runGcIfDue().catch(() => {})
  }

  function closePanel() {
    matchEditor.value = undefined
    panelOpen.value = false
    panelView.value = 'home'
  }

  function setPanelView(view: MediaLibraryPanelView) {
    panelView.value = view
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

  /** 引导和侧栏共用当前标签页草稿。只在确认开启时提交，避免影响其他标签页的扫描。 */
  function setScopeDraft(scope?: LibraryScope) {
    const active = runtime
    if (!active)
      return
    active.draft = scope && normalizeLibraryScope(scope)
    const key = `${SCOPE_STORAGE_PREFIX}${active.uid}`
    try {
      // 标签页关闭或草稿丢失时也不能回到默认全盘，跨标签只共享需要重选的标记。
      if (active.draft?.mode === 'folders')
        localStorage.setItem(`${key}_reselect`, '1')
      else if (!active.draft)
        localStorage.removeItem(`${key}_reselect`)
    }
    catch {
      // 本地存储满时仍尝试写入标签页。
    }
    try {
      sessionStorage.removeItem(key)
      if (active.draft)
        sessionStorage.setItem(key, JSON.stringify(active.draft))
    }
    catch {
      // 草稿写入失败时保留内存选择和重选标记。
    }
    publishSnapshot(active)
  }

  function saveScope(active: AccountRuntime, scope: LibraryScope) {
    const nextScope = normalizeLibraryScope(scope)
    requireScope(nextScope)
    if (!writeStoredScope(active.uid, nextScope))
      throw new Error('保存扫描范围失败，请检查浏览器存储空间后重试')
    active.scope = nextScope
    setScopeDraft(undefined)
  }

  let enableTask: Promise<void> | null = null

  function enable(scope?: LibraryScope): Promise<void> {
    if (enableTask)
      return enableTask
    enabling.value = true
    const owner = runtime
    const task = (async () => {
      try {
        const active = await waitForAccountRuntime()
        if (!active)
          throw new Error('账号信息尚未就绪，请稍后重试')
        if (owner && owner !== active)
          throw new Error('账号已切换，请重新选择扫描目录。')
        const start = async () => {
          if (runtime !== active)
            return
          saveScope(active, scope ?? active.draft ?? active.scope)
          active.initialOpenSyncTriggered = true
          await active.libraryEngine.enable()
          if (runtime !== active)
            return
          writeStoredEnabledHint(active.uid, 'scanning')
          await runIndexSync(active, { mode: 'full' })
        }
        // 索引写锁会排队，首次开启只应由一个标签执行，其他标签跟随广播。
        if (typeof navigator !== 'undefined' && navigator.locks) {
          await navigator.locks.request(`${active.coordinator.fileIndexLockKey}:enable`, { ifAvailable: true }, async (lock) => {
            if (lock)
              await start()
          })
        }
        else {
          await start()
        }
      }
      finally {
        enableTask = null
        enabling.value = false
      }
    })()
    enableTask = task
    return task
  }

  async function disable() {
    const active = await waitForAccountRuntime()
    if (!active)
      throw new Error('账号信息尚未就绪，请稍后重试')
    abortActiveSync(active)
    active.indexPhase = 'idle'
    active.hostError = undefined
    writeStoredHostError(active.uid, undefined)
    await active.libraryEngine.disable()
    if (runtime !== active)
      return
    active.remoteSyncing = false
    writeStoredEnabledHint(active.uid, false)
    publishSnapshot(active)
    active.coordinator.broadcast({ type: 'state-changed', syncing: false, error: null, indexPhase: 'idle' })
  }

  async function updateScope(scope: LibraryScope) {
    const active = await waitForAccountRuntime()
    if (!active)
      throw new Error('账号信息尚未就绪，请稍后重试')
    saveScope(active, scope)
    active.totalKnown = false
    active.progressTotal = undefined
    active.scanDiscoveredVideos = 0
    active.scanTotalHintVideos = undefined
    publishSnapshot(active)
    active.coordinator.broadcast({ type: 'state-changed', totalKnown: false })
    if (active.libraryEngine.getSnapshot().enabled) {
      // Scope persistence is already committed; full rescan continues in the
      // background and reports failures through hostError/indexPhase.
      void runIndexSync(active, { mode: 'full', forcePrune: true }).catch(() => {})
    }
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
    const hadHostError = active.indexPhase === 'error'
    active.hostError = undefined
    writeStoredHostError(active.uid, undefined)
    if (hadHostError)
      active.indexPhase = 'idle'
    await active.libraryEngine.resumeBackground()
    if (runtime !== active)
      return
    publishSnapshot(active)
    active.coordinator.broadcast({ type: 'state-changed', error: null, indexPhase: active.indexPhase })
    const syncInFlight = active.indexPhase === 'scanning_full' || active.indexPhase === 'syncing_incremental'
    if (!syncInFlight && (engineHadError || hadHostError || !active.totalKnown))
      await runIndexSync(active, { mode: 'delta' })
  }

  async function triggerIncrementalSync(options?: { force?: boolean, reason?: 'open' | 'idle' | 'background' | 'manual' }) {
    if (!runtime || !snapshot.value.enabled)
      return
    if (runtime.activeSyncController || runtime.remoteSyncing)
      return
    if (options?.reason !== 'manual' && !browsing.autoMatchNewVideos.value)
      return
    const active = runtime
    if (!options?.force && options?.reason === 'open' && active.lastSyncAtMs !== undefined) {
      if ((Date.now() - active.lastSyncAtMs) < OPEN_SYNC_MIN_INTERVAL_MS)
        return
    }
    await runIndexSync(active, { mode: options?.force ? 'full' : 'delta' })
  }

  async function retryItems(fidsOrUids: readonly string[]): Promise<number> {
    if (!runtime || !fidsOrUids.length)
      return 0
    const active = runtime
    const uids: FileUid[] = fidsOrUids.map(raw =>
      raw.includes('::') ? (raw as FileUid) : createFileUid(active.sourceId, raw),
    )
    const count = await active.libraryEngine.retryItems(uids)
    if (runtime !== active)
      return 0
    publishSnapshot(active)
    active.coordinator.broadcast({ type: 'retry-requested' })
    return count
  }

  async function retryAllFailed(): Promise<number> {
    if (!runtime)
      return 0
    const active = runtime
    const count = await active.libraryEngine.retryAllFailed()
    if (runtime !== active)
      return 0
    publishSnapshot(active)
    active.coordinator.broadcast({ type: 'retry-requested' })
    return count
  }

  async function clearLibraryData() {
    const active = await waitForAccountRuntime()
    if (!active)
      throw new Error('账号信息尚未就绪，请稍后重试')
    abortActiveSync(active)
    active.scope = { mode: 'all', folders: [] }
    writeStoredScope(active.uid, active.scope)
    setScopeDraft(undefined)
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
    writeStoredHostError(active.uid, undefined)
    const refreshed = await active.libraryEngine.init()
    if (runtime !== active)
      return
    publishSnapshot(active, refreshed)
    recordRevision.value += 1
    active.coordinator.broadcast({ type: 'cleared' })
  }

  async function notifyOfflineCompleted(notice: OfflineCompletedNotice): Promise<number> {
    if (!runtime || !snapshot.value.enabled || !browsing.autoMatchNewVideos.value)
      return 0
    const dirId = notice.dirId?.trim()
    if (!dirId)
      return 0
    const active = runtime
    const controller = new AbortController()
    try {
      if (active.scope.mode === 'folders') {
        if (!active.scope.folders.length)
          return 0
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

  function getHomeSource() {
    if (runtime && snapshot.value.enabled) {
      const { sourceId, fileIndexStore, libraryStore, libraryEngine } = runtime
      return { sourceId, fileIndexStore, libraryStore, listGroups: () => libraryEngine.listVersionGroups({ sourceId }) }
    }
  }

  async function listVersionGroups(options?: { includeMissing?: boolean }): Promise<MediaVersionGroup[]> {
    if (!runtime || !snapshot.value.enabled)
      return []
    return runtime.libraryEngine.listVersionGroups({
      sourceId: runtime.sourceId,
      ...(options?.includeMissing ? { includeMissing: true } : {}),
    })
  }

  async function getIndexedEntries(fileUids: readonly FileUid[]): Promise<IndexedEntry[]> {
    if (!runtime || !fileUids.length)
      return []
    return runtime.fileIndexStore.getEntries(fileUids)
  }

  async function getFavoriteVideoUids(signal: AbortSignal) {
    if (!runtime || runtime.uid !== snapshot.value.uid || !snapshot.value.enabled)
      return
    return runtime.driveSource.getFavoriteVideoUids(signal)
  }

  async function getFolderFileLabels(cid: string, signal?: AbortSignal) {
    if (!runtime || !cid)
      return []
    return runtime.driveSource.getFolderFileLabels(cid, signal ?? new AbortController().signal)
  }

  function invalidateFolderLabels(cid?: string) {
    runtime?.driveSource.invalidateFolderLabels(cid)
  }

  async function getFolderInfo(cid: string, signal?: AbortSignal) {
    if (!cid || cid === '0')
      return { cid: '0', name: '全部文件', parentId: '0', ancestorIds: [], parentNames: [], available: true }
    const activeSignal = signal ?? new AbortController().signal
    if (runtime)
      return runtime.driveSource.getFolderInfo(cid, activeSignal)
    const fallbackUid = gallerySettings.permission.uid || 'guest'
    return createDrive115FileSource(drive115, fallbackUid).getFolderInfo(cid, activeSignal)
  }

  async function getLocalRecordForFile(fid: string | number) {
    const normalized = String(fid ?? '').trim()
    if (!runtime || !snapshot.value.enabled || !normalized)
      return {}
    const fileUid = normalized.includes('::') ? (normalized as FileUid) : createFileUid(runtime.sourceId, normalized)
    return runtime.libraryEngine.getLocalRecordForFile(fileUid)
  }

  async function ensureLibreDmmFields(record: MediaRecordRow, fileUid: string, sourceId: string, signal: AbortSignal) {
    const active = runtime
    const permission = gallerySettings.permission
    if (!active || active.sourceId !== sourceId || record.mediaType !== 'jav' || !record.ids.javCode
      || !snapshot.value.enabled || permission.uid !== active.uid || !permission.preferences.online
      || !gallerySettings.categorySources.jav_code.enabled.includes('LibreDMM')
      || (record.libreDmm && Date.now() - record.libreDmm.fetchedAtMs < 86_400_000)
      || (record.primaryRating !== undefined && record.actors.length && record.directors.length
        && record.poster && record.backdrop && record.stills.length && record.plot && record.releaseDate
        && record.durationSec && record.studio && record.publisher && record.seriesName && record.genres.length)) {
      return
    }
    const controller = new AbortController()
    const stop = watch([isEnabled, () => gallerySettings.permission], () => controller.abort(), { flush: 'sync' })
    const activeSignal = AbortSignal.any([signal, permission.signal, controller.signal, AbortSignal.timeout(12_000)])
    try {
      const [group] = await active.libraryStore.getVersionGroups(active.sourceId, [record.mediaKey])
      const current = group?.record
      const version = group?.versions.find(item => item.fileUid === fileUid && item.presence === 'present')
      if (!current?.ids.javCode || current.ids.javCode !== record.ids.javCode || !version || !isLibreDmmCompatibleFile(version.fileName))
        return
      const binding = await active.libraryStore.getBinding(version.fileUid)
      if (!binding || binding.mediaKey !== current.mediaKey)
        return
      const result = await lookupJavDetailSource('LibreDMM', current.ids.javCode, 1, activeSignal)
      if (result && await active.libraryStore.completeLibreDmmFields(current, binding, result, activeSignal) && runtime === active)
        active.queueRecordUpdate?.({ mediaKey: record.mediaKey })
    }
    catch {
      // A cancelled or unavailable source leaves the saved record available.
    }
    finally {
      stop()
    }
  }

  async function ensureJavDbRating(record: MediaRecordRow, sourceId: string, signal: AbortSignal) {
    const active = runtime
    const permission = gallerySettings.permission
    if (!active || active.sourceId !== sourceId || !snapshot.value.enabled || permission.uid !== active.uid || !permission.preferences.online)
      return
    const policy = buildCurrentPolicy()
    if (!getEffectiveCategorySources('jav_code', policy.categoryOrders, policy.categoryEnabled ?? new Set(policy.enabledSources)).includes('JavDB'))
      return
    /** 分类开关可以停用 JavDB 而保留站点授权，此时 permission.signal 不会取消。 */
    const controller = new AbortController()
    const stop = watch([isEnabled, () => gallerySettings.permission], () => controller.abort(), { flush: 'sync' })
    try {
      const written = await active.ratingRepair.run(record, AbortSignal.any([signal, permission.signal, controller.signal]))
      if (written && runtime === active)
        active.queueRecordUpdate?.({ mediaKey: record.mediaKey })
    }
    finally {
      stop()
    }
  }

  async function refreshFilm(mediaKey: MediaKey, preferredFileUid: string | undefined, signal: AbortSignal): ReturnType<typeof refreshFilmRecord> {
    const active = runtime
    const permission = gallerySettings.permission
    if (!active || !isEnabled.value || permission.uid !== active.uid || permission.revoked)
      return { status: 'unavailable', message: '影库账号或资料来源尚未就绪' }

    const key = `115master:film-refresh:${active.sourceId}:${mediaKey}`
    const busy = { status: 'busy', message: '这部影片正在重新获取资料' } as const
    if (refreshingFilms.has(key))
      return busy

    const controller = new AbortController()
    const stop = watch([isEnabled, () => gallerySettings.permission], () => controller.abort(), { flush: 'sync' })
    const activeSignal = AbortSignal.any([signal, permission.signal, controller.signal])
    const policy = buildCurrentPolicy()
    if (!permission.preferences.online) {
      policy.enabledSources = []
      policy.categoryEnabled = undefined
    }
    const run = () => refreshFilmRecord({
      store: active.libraryStore,
      index: active.fileIndexEngine.asReader(),
      scraper: hostScraperEngine,
      capabilities: driveCapabilities,
      policy,
      sourceId: active.sourceId,
      mediaKey,
      preferredFileUid,
      signal: activeSignal,
    })
    refreshingFilms.add(key)
    try {
      const result = navigator.locks
        ? await navigator.locks.request(key, { ifAvailable: true }, lock => lock ? run() : busy)
        : await run()
      if (result.status === 'updated' && runtime === active)
        active.queueRecordUpdate?.({ mediaKey }, true)
      activeSignal.throwIfAborted()
      return result
    }
    finally {
      stop()
      refreshingFilms.delete(key)
    }
  }

  function javArtworkRepair(record: MediaRecordRow, sourceId: string | undefined, signal: AbortSignal) {
    const active = runtime
    const permission = gallerySettings.permission
    if (!active || active.sourceId !== sourceId || !snapshot.value.enabled || permission.uid !== active.uid || permission.revoked)
      return
    const activeSignal = AbortSignal.any([signal, permission.signal])
    const policy = buildCurrentPolicy()
    const sources = permission.preferences.online
      ? getEffectiveCategorySources('jav_code', policy.categoryOrders, policy.categoryEnabled ?? new Set(policy.enabledSources))
          .filter(source => source === 'JavDB' || source === 'JavBus')
      : []
    const originalSource = record.poster?.source ?? record.backdrop?.source
    const source = sources.find(source => source !== originalSource) ?? sources[0]
    return {
      lookup: (code: string, interactive: boolean) => {
        if (!source)
          return
        const budget = AbortSignal.any([activeSignal, AbortSignal.timeout(8000)])
        return lookupJavDetailSource(source, code, interactive ? 1 : 2, budget)
      },
      async commit(kind: 'poster' | 'backdrop', artwork: MediaRecordArtwork, origin?: MovieSourceEntry) {
        activeSignal.throwIfAborted()
        if (active !== runtime || !snapshot.value.enabled)
          return false
        const written = await active.libraryStore.replaceJavArtwork(record, kind, artwork, activeSignal, origin)
        if (written && runtime === active)
          active.queueRecordUpdate?.({ mediaKey: record.mediaKey })
        return written
      },
    }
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

  async function listUnmatchedFiles() {
    const active = runtime
    if (!active || !snapshot.value.enabled)
      return []
    const files = await active.libraryStore.listUnmatchedFiles(active.sourceId)
    return runtime === active ? files : []
  }

  async function getMatchFileContext(fileUid: string): Promise<MatchFileContext | undefined> {
    const active = runtime
    const binding = await active?.libraryStore.getBinding(fileUid as FileUid)
    if (!active || runtime !== active || binding?.sourceId !== active.sourceId || binding.presence !== 'present')
      return
    const { category, season, episode } = binding.parsedIdentity
    return { category, season, episode, ...(binding.status === 'unmatched' && binding.matchCandidates?.length ? { candidates: binding.matchCandidates } : {}) }
  }

  async function previewMatchCandidates(
    fileUid: string,
    title: string,
    year: number | undefined,
    signal: AbortSignal,
    category?: ScrapableMediaCategory,
  ) {
    const active = runtime
    if (!active || parseFileUid(fileUid as FileUid).sourceId !== active.sourceId)
      throw new Error('账号已切换，请重新选择文件。')
    const permission = gallerySettings.permission
    if (!isEnabled.value || permission.uid !== active.uid || permission.revoked || !permission.preferences.online)
      throw new Error('在线资料来源不可用，请从影库选片或检查来源设置。')
    const activeSignal = AbortSignal.any([signal, permission.signal])
    const original = await getMatchFileContext(fileUid)
    activeSignal.throwIfAborted()
    if (runtime !== active)
      throw new Error('账号已切换，请重新选择文件。')
    if (!original)
      throw new Error('文件已不在当前影库。')
    const identity = identifyMatchQuery(title, year, original, category)
    if (identity.parsed.category === 'jav_code' && !identity.code)
      throw new Error('请输入有效的番号。')
    const fileName = identity.filename
    const result = await hostScraperEngine.scrapeOne({
      input: { fileName, identity },
      reviewCandidates: true,
      policy: buildCurrentPolicy(),
      priority: 0,
      signal: activeSignal,
    })
    activeSignal.throwIfAborted()
    if (runtime !== active || !isEnabled.value)
      throw new Error('账号已切换，请重新选择文件。')
    const found = result.status === 'matched' ? [result.result] : result.status === 'unmatched' ? result.candidates : undefined
    if (!found?.length)
      throw new Error((result.status !== 'matched' && result.failureReason) || '没有找到符合条件的影片，请修改片名或年份。')
    const records = new Map<MediaKey, MediaRecordRow>()
    const now = Date.now()
    for (const [index, value] of found.entries()) {
      const record = buildMediaRecordFromResult({ fileUid, fileName, parsedIdentity: identity.parsed }, value, now)
      if (record.mediaKey.startsWith('local:'))
        record.mediaKey = createMediaKey(`local:${fileUid}:${now}:${index}`)
      records.set(record.mediaKey, await active.libraryStore.getRecord(record.mediaKey) ?? record)
    }
    return [...records.values()]
  }

  async function previewMatch(...args: Parameters<typeof previewMatchCandidates>) {
    const records = await previewMatchCandidates(...args)
    if (records.length > 1)
      throw new Error('有多个同名版本，请选择年份。')
    return records[0]
  }

  async function findLibraryMatches(title: string, year?: number) {
    const active = runtime
    if (!active)
      return []
    const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase().replace(/[\s._-]+/g, ' ')
    const term = normalize(title)
    const ranks = await active.libraryStore.getHomeRanks()
    let records: (MediaRecordRow | undefined)[]
    if (ranks) {
      const byKey = new Map((await active.libraryStore.listAllRecords()).map(record => [record.mediaKey, record]))
      records = ranks.map(rank => byKey.get(rank.mediaKey))
    }
    else {
      const groups = await active.libraryEngine.listVersionGroups({ sourceId: active.sourceId })
      records = groups.map(group => group.record ?? undefined)
    }
    const exact: MediaRecordRow[] = []
    const partial: MediaRecordRow[] = []
    for (const record of records) {
      if (!record || (year && record.year !== year))
        continue
      const names = [record.title, record.originalTitle, ...record.aliases].filter((name): name is string => !!name).map(normalize)
      const matchesCode = record.mediaKey.startsWith('jav:') && areMovieCodesEquivalent(record.mediaKey.slice(4), title)
      if (matchesCode || names.includes(term))
        exact.push(record)
      else if (!term || names.some(name => name.includes(term)))
        partial.push(record)
    }
    return runtime === active ? [...exact, ...partial].slice(0, 12) : []
  }

  async function correctMatch(fileUid: string, change: MediaRecordRow | 'ignore' | 'restore') {
    const active = runtime
    const uid = fileUid as FileUid
    const binding = await active?.libraryStore.getBinding(uid)
    if (!active || runtime !== active || !snapshot.value.enabled || binding?.presence !== 'present' || binding.sourceId !== active.sourceId)
      throw new Error('文件已不在当前影库。')
    if (matchPending(binding, browsing.autoResumeMatching.value, Date.now()))
      throw new Error('正在等待匹配，请稍后再试。')
    const lockedAtMs = Date.now()
    if (change === 'restore') {
      await active.libraryEngine.clearManualOverride(uid)
    }
    else if (change === 'ignore') {
      await active.libraryEngine.setManualOverride(uid, { mode: 'ignored', lockedAtMs })
    }
    else {
      const existing = await active.libraryStore.getRecord(change.mediaKey)
      if (runtime !== active)
        throw new Error('账号已切换，请重新选择文件。')
      await active.libraryEngine.setManualOverride(uid, { mode: 'pinned_media', mediaKey: change.mediaKey, lockedAtMs }, existing ? undefined : { record: change })
    }
    if (runtime === active) {
      publishSnapshot(active)
      if (change === 'restore')
        active.queueRecordUpdate?.({ fileUid: uid }, true)
    }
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

  async function whenFilmIndexReady(options?: { retry?: boolean, signal?: AbortSignal }): Promise<void> {
    const active = await waitForAccountRuntime()
    options?.signal?.throwIfAborted()
    if (!active)
      throw new Error('暂时无法确认影库所属账号。')
    await active.readyPromise
    options?.signal?.throwIfAborted()
    if (runtime !== active)
      throw new Error('影库账号已切换，请重试。')
    if (active.initializationError && options?.retry)
      await initializeRuntime(active)
    if (active.initializationError)
      throw active.initializationError
  }

  function onRecordUpdated(listener: (event: { fid?: string, fileUid?: FileUid, mediaKey?: string }) => void) {
    externalRecordListeners.add(listener)
    return () => {
      externalRecordListeners.delete(listener)
    }
  }

  return {
    snapshot,
    matchEditor,
    panelOpen,
    panelView,
    returnFocusTarget,
    enabling,
    recordRevision,
    lastUpdatedFid,
    localCatalog,
    retryLocalCatalog,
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
    setScopeDraft,
    pauseBackground,
    resumeBackground,
    triggerIncrementalSync,
    retryItems,
    retryAllFailed,
    clearLibraryData,
    notifyOfflineCompleted,
    getHomeSource,
    listVersionGroups,
    getIndexedEntries,
    getFavoriteVideoUids,
    getFolderFileLabels,
    invalidateFolderLabels,
    getFolderInfo,
    getLocalRecordForFile,
    ensureJavDbRating,
    refreshFilm,
    ensureLibreDmmFields,
    javArtworkRepair,
    requestForeground,
    listUnmatchedFiles,
    getMatchFileContext,
    previewMatch,
    previewMatchCandidates,
    findLibraryMatches,
    correctMatch,
    queryAudit,
    listSubfolders,
    getCurrentSourceId,
    whenReady,
    whenFilmIndexReady,
    onRecordUpdated,
  }
})
