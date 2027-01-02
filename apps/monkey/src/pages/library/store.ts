import type { IndexedEntry } from '@115master/file-index'
import type { MediaRecordRow, MediaVersionGroup } from '@115master/media-library'
import type { HomePreview } from '@115master/media-library/idb'
import type { GfriendsAliasIndex } from '@115master/movie-source/actress'
import type { LibraryRows } from './homeIndex'
import type { LibraryFileLabel, LibraryFilm, LibraryVersion } from './model'
import type { RecentItem } from '@/pages/recent/model'
import type { FileTagChange } from '@/utils/fileTag'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { classifyDrive115Error, extractDrive115Ext } from '@/mediaLibrary/driveAdapter'
import { fetchRecentPage, mergeRecent } from '@/pages/recent/model'
import { historyAccount, verifyHistoryAccount } from '@/pages/video/data/historyAccount'
import { useTagStore } from '@/store/tagList'
import { libraryActivity } from './activity'
import { readHome, readPersonalRows } from './homeIndex'
import { buildLibraryFilms } from './model'

const RECENT_LIMIT = 100
const REFRESH_DEBOUNCE_MS = 160
const SCANNING_REFRESH_DEBOUNCE_MS = 700
const RECENT_STALE_MS = 5_000
const FAVORITES_STALE_MS = 30_000

export type LabelFolderLoadState = 'loading' | 'ready' | 'error'

interface RefreshOptions {
  forceRecent?: boolean
  reuseRecent?: boolean
}

interface LibraryIndexRead {
  uid: string
  revision: string
  preview?: HomePreview
  groups: MediaVersionGroup[]
  entries: IndexedEntry[]
}

export const useLibraryDataStore = defineStore('libraryData', () => {
  const mediaLibrary = useMediaLibraryStore()
  const tagStore = useTagStore()

  const index = shallowRef<LibraryIndexRead>()
  let previewOnly = false
  let retainedKeys: HomePreview['keys'] | undefined
  const preview = computed(() => index.value?.preview)
  const personal = shallowRef<LibraryRows & { favorites: number }>()
  const groups = computed(() => personal.value?.groups.length
    ? [...index.value?.groups ?? [], ...personal.value.groups]
    : index.value?.groups ?? [])
  const entries = computed(() => personal.value?.entries.length
    ? [...index.value?.entries ?? [], ...personal.value.entries]
    : index.value?.entries ?? [])
  const recent = shallowRef<RecentItem[]>([])
  const portraitAliases = shallowRef<GfriendsAliasIndex>()
  const portraitAliasesLoading = ref(false)
  const folderLabels = ref<Record<string, LibraryFileLabel[]>>({})
  const writtenLabels = ref<Record<string, LibraryFileLabel[]>>({})
  const folderStars = ref<Record<string, boolean>>({})
  const favoritesError = ref('')
  const favoritesLoading = ref(false)
  const favoriteUids = shallowRef<string[]>()
  const writtenStars = shallowRef(new Map<string, boolean>())
  const favoriteRanks = computed(() => {
    const ranks = new Map(favoriteUids.value?.map((uid, rank) => [uid, rank]))
    let latest = 0
    for (const [uid, starred] of writtenStars.value) {
      if (starred)
        ranks.set(uid, --latest)
      else
        ranks.delete(uid)
    }
    return ranks
  })
  const labelFolderStates = ref<Record<string, LabelFolderLoadState>>({})
  const folderNames = ref<Record<string, string>>({})
  const loading = ref(false)
  const initialized = ref(false)
  const refreshing = ref(false)
  const error = ref('')
  const recentError = ref('')
  const accountUid = computed(() => mediaLibrary.snapshot.uid)
  const indexRevision = computed(() => {
    const snapshot = mediaLibrary.snapshot
    return JSON.stringify([
      snapshot.uid,
      snapshot.enabled,
      snapshot.scope.mode,
      snapshot.scope.folders.map(folder => folder.cid).sort(),
      snapshot.counts.presentFiles,
      snapshot.counts.matched,
      snapshot.counts.unmatched,
      snapshot.counts.failed,
      snapshot.counts.pending,
      snapshot.counts.pendingRetry,
      snapshot.counts.retrying,
      isScanning(),
      snapshot.lastSyncAtMs,
      snapshot.policyVersion,
      mediaLibrary.recordRevision,
    ])
  })
  const indexReading = ref(false)
  const indexPending = computed(() => indexReading.value || index.value?.revision !== indexRevision.value)

  let refreshSeq = 0
  let indexRefresh: Promise<void> | undefined
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  let refreshQueued = false
  let lastRecentRefreshAt = 0
  let recentRequest: AbortController | undefined
  let recentTimer: ReturnType<typeof setTimeout> | undefined
  let recentQueued = false
  let metadataSession = new AbortController()
  const metadataBatchStopped = ref(false)
  let favoriteRequest: Promise<void> | undefined
  let favoritesStaleAt = 0
  const labelFoldersLoaded = new Set<string>()
  const labelFolderRequests = new Map<string, Promise<void>>()
  const folderNameRequests = new Map<string, Promise<string | undefined>>()
  let folderMetaQueue: Promise<void> = Promise.resolve()
  let previousFilms: LibraryFilm[] = []

  watch([index, recent, favoriteRanks], async ([current, history, favorites], [previous], onCleanup) => {
    if (current !== previous)
      personal.value = undefined
    if (!current?.preview || (!history.length && !favorites.size)) {
      personal.value = undefined
      return
    }
    const source = mediaLibrary.getHomeSource()
    if (!source)
      return
    let stale = false
    onCleanup(() => stale = true)
    try {
      const extra = await readPersonalRows(source, current.preview, history, favorites)
      if (!stale)
        personal.value = extra
    }
    catch (cause) {
      if (!stale)
        error.value = cause instanceof Error ? cause.message : '影库数据加载失败'
    }
  }, { flush: 'sync' })

  const indexedLabels = computed(() => {
    const labels: Record<string, LibraryFileLabel[]> = {}
    for (const entry of entries.value) {
      const indexed = extractDrive115Ext(entry).labels
      if (indexed)
        labels[entry.nativeId] = indexed
    }
    return labels
  })
  const labelsByFid = computed(() => ({ ...indexedLabels.value, ...folderLabels.value, ...writtenLabels.value }))

  const tagsById = computed<Record<string, LibraryFileLabel>>(() => {
    const map: Record<string, LibraryFileLabel> = {}
    for (const tag of tagStore.tags)
      map[tag.id] = { id: tag.id, name: tag.name, color: tag.color }
    for (const labels of Object.values(labelsByFid.value)) {
      for (const label of labels)
        map[label.id] = { id: label.id, name: label.name, color: label.color }
    }
    return map
  })

  const films = computed<LibraryFilm[]>(() => {
    const next = buildLibraryFilms({
      groups: groups.value,
      entries: entries.value.map((entry) => {
        const starred = favoriteUids.value
          ? favoriteRanks.value.has(entry.uid)
          : writtenStars.value.get(entry.uid) ?? folderStars.value[entry.nativeId]
        return starred === undefined || starred === entry.ext?.starred
          ? entry
          : { ...entry, ext: { ...entry.ext, starred } }
      }),
      recent: recent.value,
      labelsByFid: labelsByFid.value,
      portraitAliases: portraitAliases.value,
      previous: previousFilms,
    })
    previousFilms = next
    return next
  })

  async function loadPortraitAliases() {
    if (portraitAliases.value || portraitAliasesLoading.value)
      return
    portraitAliasesLoading.value = true
    try {
      const { actressFaceDB } = await import('@/adapters/movieSource/actress')
      portraitAliases.value = await actressFaceDB.getAliasIndex()
    }
    catch {
      // 头像库不可用时继续搜索已有演职员资料。
    }
    finally {
      portraitAliasesLoading.value = false
    }
  }

  function clearData() {
    retainedKeys = undefined
    refreshSeq += 1
    indexRefresh = undefined
    refreshQueued = false
    recentRequest?.abort()
    recentRequest = undefined
    clearTimeout(recentTimer)
    recentTimer = undefined
    recentQueued = false
    metadataSession.abort()
    metadataSession = new AbortController()
    metadataBatchStopped.value = false
    index.value = undefined
    personal.value = undefined
    indexReading.value = false
    recent.value = []
    folderLabels.value = {}
    writtenLabels.value = {}
    folderStars.value = {}
    favoriteUids.value = undefined
    favoriteRequest = undefined
    favoritesError.value = ''
    favoritesLoading.value = false
    favoritesStaleAt = 0
    writtenStars.value = new Map()
    labelFolderStates.value = {}
    folderNames.value = {}
    error.value = ''
    recentError.value = ''
    loading.value = false
    refreshing.value = false
    lastRecentRefreshAt = 0
    labelFoldersLoaded.clear()
    labelFolderRequests.clear()
    folderNameRequests.clear()
    previousFilms = []
  }

  function cancelScheduled() {
    if (refreshTimer !== undefined) {
      clearTimeout(refreshTimer)
      refreshTimer = undefined
    }
  }

  function setLabelFolderState(cid: string, state: LabelFolderLoadState | undefined) {
    const next = { ...labelFolderStates.value }
    if (state)
      next[cid] = state
    else
      delete next[cid]
    labelFolderStates.value = next
  }

  async function loadRecent(seq: number) {
    recentRequest?.abort()
    const controller = new AbortController()
    recentRequest = controller
    lastRecentRefreshAt = Date.now()
    try {
      const uid = mediaLibrary.snapshot.uid
      const cached = historyAccount.value
      const account = cached && cached.uid === uid ? cached : await verifyHistoryAccount()
      if (seq !== refreshSeq || controller.signal.aborted)
        return
      if (!account || (uid && account.uid !== uid)) {
        recentError.value = '暂时无法确认播放历史所属账号。'
        return
      }
      const page = await fetchRecentPage(0, RECENT_LIMIT, controller.signal, account)
      if (seq !== refreshSeq)
        return
      recent.value = mergeRecent([], page.items)
      recentError.value = ''
    }
    catch (cause) {
      if (seq === refreshSeq && recentRequest === controller && !controller.signal.aborted)
        recentError.value = cause instanceof Error ? cause.message : '最近播放加载失败'
    }
    finally {
      if (recentRequest === controller) {
        recentRequest = undefined
        if (recentQueued)
          scheduleRecentRefresh()
      }
    }
  }

  function refresh(options?: RefreshOptions): Promise<void> {
    const request = refreshIndex(options).finally(() => {
      if (indexRefresh === request)
        indexRefresh = undefined
    })
    indexRefresh = request
    return request
  }

  async function readIndex(isCurrent: () => boolean) {
    const source = mediaLibrary.getHomeSource()
    if (previewOnly && source)
      return readHome(source, retainedKeys)

    /**
     * 大库按来源和类型批量读取，避免逐个版本请求 IndexedDB。
     * 匹配不足一半时仍按需读取，限制额外读入的未匹配视频数量。
     */
    const { matched, presentFiles } = mediaLibrary.snapshot.counts
    if (source && matched >= 1000 && matched * 2 >= presentFiles) {
      const [groups, { items }] = await Promise.all([
        source.listGroups(),
        source.fileIndexStore.queryEntries({ sourceId: source.sourceId, kinds: ['video'] }),
      ])
      if (!isCurrent())
        return
      const byUid = new Map(items.map(entry => [entry.uid, entry]))
      const entries: IndexedEntry[] = []
      for (const group of groups) {
        for (const version of group.versions) {
          const entry = byUid.get(version.fileUid)
          if (entry)
            entries.push(entry)
        }
      }
      return { groups, entries }
    }
    const groups = await mediaLibrary.listVersionGroups()
    if (!isCurrent())
      return
    const entries = await mediaLibrary.getIndexedEntries(groups.flatMap(group => group.versions.map(version => version.fileUid)))
    return { groups, entries }
  }

  async function refreshIndex(options?: RefreshOptions) {
    const seq = ++refreshSeq
    const { enabled, uid } = mediaLibrary.snapshot
    if (!enabled) {
      clearData()
      initialized.value = true
      return
    }
    const isCurrent = () => seq === refreshSeq && accountUid.value === uid && mediaLibrary.snapshot.enabled
    let readRecent = false
    refreshing.value = true
    if (!initialized.value)
      loading.value = true
    if (!tagStore.tags.length && !tagStore.loading)
      void tagStore.load().catch(() => {})
    try {
      while (isCurrent()) {
        indexReading.value = true
        const revision = indexRevision.value
        try {
          const rows = await readIndex(isCurrent)
          if (!rows || !isCurrent())
            return
          if (revision !== indexRevision.value)
            continue
          index.value = { uid, revision, ...rows }
          error.value = ''
          indexReading.value = false
          const snapshot = mediaLibrary.snapshot
          const settled = !snapshot.syncing
            && snapshot.counts.pending === 0
            && snapshot.counts.pendingRetry === 0
          const shouldReadRecent = options?.forceRecent
            || (!options?.reuseRecent && settled && (rows.groups.length > 0 || snapshot.counts.matched > 0))
          if (!readRecent && shouldReadRecent) {
            readRecent = true
            await loadRecent(seq)
          }
          if (revision === indexRevision.value)
            return
        }
        catch (cause) {
          if (!isCurrent())
            return
          if (revision !== indexRevision.value)
            continue
          error.value = cause instanceof Error ? cause.message : '影库数据加载失败'
          return
        }
      }
    }
    finally {
      if (seq === refreshSeq) {
        indexReading.value = false
        loading.value = false
        refreshing.value = false
        initialized.value = true
        if (refreshQueued) {
          refreshQueued = false
          if (index.value?.revision !== indexRevision.value && !error.value)
            scheduleRefresh()
        }
      }
    }
  }

  function isScanning() {
    return Boolean(libraryActivity(mediaLibrary))
  }

  function scheduleRefresh(delay?: number) {
    if (refreshing.value) {
      refreshQueued = true
      return
    }
    // 首部匹配完成就读，后续连续入库不反复推迟同一个定时器。
    if (!index.value?.groups.length && mediaLibrary.snapshot.counts.matched > 0) {
      cancelScheduled()
      void refresh()
      return
    }
    if (refreshTimer !== undefined && isScanning() && delay === undefined)
      return
    cancelScheduled()
    const wait = delay ?? (isScanning() ? SCANNING_REFRESH_DEBOUNCE_MS : REFRESH_DEBOUNCE_MS)
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined
      if (refreshing.value) {
        refreshQueued = true
        return
      }
      void refresh()
    }, wait)
  }

  async function ensureLoaded() {
    if (mediaLibrary.localCatalog.kind !== 'ready')
      return
    if (!mediaLibrary.snapshot.enabled) {
      initialized.value = true
      return
    }
    if (!initialized.value && !refreshing.value)
      await refresh()
  }

  function openHome(previewRoute = false) {
    retainedKeys = undefined
    const changed = previewOnly !== previewRoute
    previewOnly = previewRoute
    if (mediaLibrary.localCatalog.kind !== 'ready' || !mediaLibrary.snapshot.enabled || (!changed && (refreshing.value || error.value)))
      return
    cancelScheduled()
    void refresh({ reuseRecent: initialized.value })
  }

  function retryHome() {
    if (mediaLibrary.localCatalog.kind === 'failed')
      void mediaLibrary.retryLocalCatalog()
    else if (!indexReading.value)
      void refresh()
  }

  function scheduleRecentRefresh() {
    clearTimeout(recentTimer)
    recentTimer = undefined
    recentQueued = Boolean(recentRequest)
    if (!mediaLibrary.snapshot.enabled || recentQueued)
      return
    const delay = Math.max(0, lastRecentRefreshAt + RECENT_STALE_MS - Date.now())
    if (!delay) {
      void refreshRecentNow()
    }
    else {
      recentTimer = setTimeout(() => {
        void refreshRecentNow()
      }, delay)
    }
  }

  async function refreshRecentNow() {
    if (!mediaLibrary.snapshot.enabled)
      return
    clearTimeout(recentTimer)
    recentTimer = undefined
    recentQueued = false
    await loadRecent(refreshSeq)
  }

  function rememberFolderName(cid: string, name: string) {
    if (!cid || !name)
      return
    folderNames.value = { ...folderNames.value, [cid]: name }
  }

  function enqueueFolderMeta<T>(task: () => Promise<T>): Promise<T> {
    const result = folderMetaQueue.then(task, task)
    folderMetaQueue = result.then(() => undefined, () => undefined)
    return result
  }

  async function ensureFolderName(cid: string): Promise<string | undefined> {
    if (!cid || cid === '0')
      return '全部文件'
    const cached = folderNames.value[cid]
    if (cached)
      return cached
    const existing = folderNameRequests.get(cid)
    if (existing)
      return existing
    const signal = metadataSession.signal
    const request = enqueueFolderMeta(async () => {
      if (signal.aborted)
        return
      const current = folderNames.value[cid]
      if (current)
        return current
      try {
        const info = await mediaLibrary.getFolderInfo(cid, signal)
        if (!signal.aborted && info?.name) {
          rememberFolderName(cid, info.name)
          return info.name
        }
      }
      catch {}
      return undefined
    }).finally(() => {
      if (folderNameRequests.get(cid) === request)
        folderNameRequests.delete(cid)
    })
    folderNameRequests.set(cid, request)
    return request
  }

  async function ensureFolderNames(cids: readonly string[]) {
    const signal = metadataSession.signal
    for (const cid of new Set(cids)) {
      if (signal.aborted)
        return
      if (!cid || cid === '0')
        continue
      if (folderNames.value[cid])
        continue
      await ensureFolderName(cid)
    }
  }

  function handleMetadataError(cause: unknown) {
    const error = classifyDrive115Error(cause)
    if (error.kind === 'auth' || error.captchaRequired || error.rateLimited)
      metadataBatchStopped.value = true
  }

  async function ensureFolderLabels(cids: readonly string[], options?: { retry?: boolean }) {
    if (options?.retry)
      metadataBatchStopped.value = false
    const signal = metadataSession.signal
    for (const cid of new Set(cids)) {
      if (!cid || signal.aborted)
        continue
      if (labelFoldersLoaded.has(cid)) {
        if (labelFolderStates.value[cid] !== 'ready')
          setLabelFolderState(cid, 'ready')
        continue
      }
      const existing = labelFolderRequests.get(cid)
      if (existing) {
        await existing
        continue
      }
      setLabelFolderState(cid, 'loading')
      const request = enqueueFolderMeta(async () => {
        if (signal.aborted || labelFoldersLoaded.has(cid))
          return
        if (metadataBatchStopped.value) {
          setLabelFolderState(cid, 'error')
          return
        }
        try {
          const rows = await mediaLibrary.getFolderFileLabels(cid, signal)
          if (signal.aborted)
            return
          const labels = { ...folderLabels.value }
          const stars = { ...folderStars.value }
          for (const row of rows) {
            labels[row.fid] = row.labels
            if (row.starred !== undefined)
              stars[row.fid] = row.starred
          }
          folderLabels.value = labels
          folderStars.value = stars
          labelFoldersLoaded.add(cid)
          setLabelFolderState(cid, 'ready')
        }
        catch (cause) {
          if (signal.aborted)
            return
          handleMetadataError(cause)
          setLabelFolderState(cid, 'error')
        }
      }).finally(() => {
        if (labelFolderRequests.get(cid) === request)
          labelFolderRequests.delete(cid)
      })
      labelFolderRequests.set(cid, request)
      await request
    }
  }

  function needsFolderLabels(version: LibraryVersion) {
    return indexedLabels.value[version.fid] === undefined
  }

  async function ensureFilmLabels(versions: readonly LibraryVersion[]) {
    await ensureFolderLabels(versions.filter(version => needsFolderLabels(version) || version.starred === undefined)
      .map(version => version.parentNativeId))
  }

  function applyVersionLabels(changes: readonly FileTagChange[]) {
    const labels = { ...writtenLabels.value }
    for (const change of changes) {
      labels[change.fileId] = change.labelIds.map(id => tagsById.value[id]
        ?? labelsByFid.value[change.fileId]?.find(label => label.id === id)
        ?? { id, name: id, color: '' })
    }
    writtenLabels.value = labels
  }

  async function reloadFolderLabels(cids: readonly string[]) {
    const signal = metadataSession.signal
    const unique = [...new Set(cids.filter(Boolean))]
    for (const cid of unique) {
      labelFoldersLoaded.delete(cid)
      setLabelFolderState(cid, undefined)
      mediaLibrary.invalidateFolderLabels(cid)
    }
    const pending = unique
      .map(cid => labelFolderRequests.get(cid))
      .filter((request): request is Promise<void> => Boolean(request))
    if (pending.length)
      await Promise.all(pending)
    if (signal.aborted)
      return
    for (const cid of unique) {
      labelFoldersLoaded.delete(cid)
      setLabelFolderState(cid, undefined)
      mediaLibrary.invalidateFolderLabels(cid)
    }
    await ensureFolderLabels(unique)
  }

  function refreshFavorites() {
    if (favoriteRequest || !mediaLibrary.snapshot.enabled || isScanning() || Date.now() < favoritesStaleAt)
      return favoriteRequest
    const signal = metadataSession.signal
    favoritesLoading.value = true
    favoritesError.value = ''
    favoriteRequest = enqueueFolderMeta(async () => {
      if (signal.aborted || isScanning())
        return
      if (metadataBatchStopped.value) {
        favoritesError.value = '网盘请求已暂停，暂时无法读取收藏。'
        return
      }
      const writes = writtenStars.value
      try {
        const uids = await mediaLibrary.getFavoriteVideoUids(signal)
        if (signal.aborted || !uids)
          return
        favoriteUids.value = uids
        favoritesStaleAt = Date.now() + FAVORITES_STALE_MS
        // 请求期间完成的收藏操作仍应覆盖旧响应。
        if (writes === writtenStars.value)
          writtenStars.value = new Map()
      }
      catch (cause) {
        if (signal.aborted)
          return
        handleMetadataError(cause)
        favoritesError.value = metadataBatchStopped.value ? '网盘请求已暂停，暂时无法读取收藏。' : '收藏加载失败，列表可能不完整。'
      }
    }).finally(() => {
      if (!signal.aborted) {
        favoritesLoading.value = false
        favoriteRequest = undefined
      }
    })
    return favoriteRequest
  }

  function setVersionStars(fileUids: readonly string[], starred: boolean) {
    const next = new Map(writtenStars.value)
    for (const uid of fileUids) {
      next.delete(uid)
      next.set(uid, starred)
    }
    writtenStars.value = next
  }

  function findFilm(mediaKey: string): LibraryFilm | undefined {
    if (index.value?.uid === accountUid.value)
      return films.value.find(film => film.mediaKey === mediaKey)
  }

  async function refreshFilm(record: MediaRecordRow, fileUid: string | undefined, signal: AbortSignal) {
    const uid = accountUid.value
    const result = await mediaLibrary.refreshFilm(record.mediaKey, fileUid, signal)
    signal.throwIfAborted()
    const current = index.value
    if (result.status === 'updated' && current && current.uid === uid && uid === accountUid.value) {
      index.value = {
        ...current,
        groups: current.groups.map(group => group.mediaKey === result.record.mediaKey ? { ...group, record: result.record } : group),
      }
    }
    return result
  }

  async function loadFilm(mediaKey: string, options?: { retry?: boolean, signal?: AbortSignal }): Promise<LibraryFilm | undefined> {
    await mediaLibrary.whenFilmIndexReady(options)
    options?.signal?.throwIfAborted()

    const wasInitialized = initialized.value
    const fromPreview = previewOnly
    previewOnly = false
    let request: Promise<void> | undefined = (!fromPreview && indexRefresh) || refresh({ reuseRecent: wasInitialized })
    do {
      options?.signal?.throwIfAborted()
      await request
      request = indexRefresh
    } while (request)
    options?.signal?.throwIfAborted()
    if (error.value)
      throw new Error(error.value)
    if (wasInitialized)
      scheduleRecentRefresh()
    const film = findFilm(mediaKey)
    const version = film?.versions.find(item => item.presence === 'present' && item.matchedSource === 'JavDB')
    const present = film?.versions.find(item => item.presence === 'present')
    if (present && film?.record && options?.signal) {
      const { record } = film
      const { signal } = options
      void (async () => {
        if (version && film.rating === undefined)
          await mediaLibrary.ensureJavDbRating(record, version.sourceId, signal)
        if (!signal.aborted)
          await mediaLibrary.ensureLibreDmmFields(record, present.fileUid, present.sourceId, signal)
      })()
    }
    return film
  }

  watch(() => mediaLibrary.snapshot.uid, () => {
    cancelScheduled()
    clearData()
    initialized.value = false
  }, { flush: 'sync' })

  watch(
    [indexRevision, () => mediaLibrary.localCatalog.kind],
    () => {
      if (mediaLibrary.localCatalog.kind !== 'ready')
        return
      if (!mediaLibrary.snapshot.enabled) {
        cancelScheduled()
        clearData()
        initialized.value = true
        return
      }
      if (previewOnly && isScanning() && preview.value?.keys.length)
        retainedKeys ??= preview.value.keys
      if (!initialized.value)
        void (indexRefresh ?? refresh())
      else
        scheduleRefresh()
    },
    { flush: 'post' },
  )

  onScopeDispose(() => {
    cancelScheduled()
    clearData()
  })

  return {
    preview,
    favoriteTotal: computed(() => personal.value?.favorites),
    groups,
    entries,
    recent,
    labelsByFid,
    labelFolderStates,
    folderNames,
    loading,
    initialized,
    refreshing,
    indexReading,
    indexPending,
    error,
    recentError,
    accountUid,
    films,
    portraitAliasesLoading,
    loadPortraitAliases,
    tagsById,
    refresh,
    openHome,
    retryHome,
    ensureLoaded,
    refreshRecentNow,
    ensureFolderName,
    ensureFolderNames,
    ensureFolderLabels,
    ensureFilmLabels,
    needsFolderLabels,
    applyVersionLabels,
    reloadFolderLabels,
    favoriteRanks,
    favoritesError,
    favoritesLoading,
    canRetryFavorites: computed(() => !metadataBatchStopped.value && !isScanning()),
    refreshFavorites,
    setVersionStars,
    findFilm,
    loadFilm,
    refreshFilm,
  }
})
