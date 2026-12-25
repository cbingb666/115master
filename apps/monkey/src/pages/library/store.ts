import type { IndexedEntry } from '@115master/file-index'
import type { AuditRow, MediaVersionGroup } from '@115master/media-library'
import type { LibraryFileLabel, LibraryFilm, LibraryVersion } from './model'
import type { RecentItem } from '@/pages/recent/model'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { fetchRecentPage, mergeRecent } from '@/pages/recent/model'
import { historyAccount, verifyHistoryAccount } from '@/pages/video/data/historyAccount'
import { useTagStore } from '@/store/tagList'
import { buildLibraryFilms } from './model'

const AUDIT_LIMIT = 500
const RECENT_LIMIT = 100
const REFRESH_DEBOUNCE_MS = 160
const SCANNING_REFRESH_DEBOUNCE_MS = 700

function mergeLabels(
  current: Record<string, LibraryFileLabel[]>,
  updates: ReadonlyArray<{ fid: string, labels: readonly LibraryFileLabel[] }>,
): Record<string, LibraryFileLabel[]> {
  if (!updates.length)
    return current
  const next: Record<string, LibraryFileLabel[]> = { ...current }
  for (const update of updates) {
    next[update.fid] = update.labels.map(label => ({ ...label }))
  }
  return next
}

export const useLibraryDataStore = defineStore('libraryData', () => {
  const mediaLibrary = useMediaLibraryStore()
  const tagStore = useTagStore()

  const groups = shallowRef<MediaVersionGroup[]>([])
  const audits = shallowRef<AuditRow[]>([])
  const entries = shallowRef<IndexedEntry[]>([])
  const recent = shallowRef<RecentItem[]>([])
  const labelsByFid = ref<Record<string, LibraryFileLabel[]>>({})
  const folderNames = ref<Record<string, string>>({})
  const loading = ref(false)
  const initialized = ref(false)
  const refreshing = ref(false)
  const error = ref('')

  let refreshSeq = 0
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  let refreshQueued = false
  let recentRequest: AbortController | undefined
  const labelFoldersLoaded = new Set<string>()
  const labelFolderRequests = new Map<string, Promise<void>>()
  const folderNameRequests = new Map<string, Promise<string | undefined>>()
  let folderMetaQueue: Promise<void> = Promise.resolve()
  let previousFilms: LibraryFilm[] = []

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
      entries: entries.value,
      recent: recent.value,
      labelsByFid: labelsByFid.value,
      previous: previousFilms,
    })
    previousFilms = next
    return next
  })

  function clearData() {
    refreshSeq += 1
    refreshQueued = false
    recentRequest?.abort()
    recentRequest = undefined
    groups.value = []
    audits.value = []
    entries.value = []
    recent.value = []
    labelsByFid.value = {}
    folderNames.value = {}
    error.value = ''
    loading.value = false
    refreshing.value = false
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

  async function loadRecent(seq: number) {
    recentRequest?.abort()
    const controller = new AbortController()
    recentRequest = controller
    try {
      const account = historyAccount.value ?? await verifyHistoryAccount()
      if (!account || seq !== refreshSeq)
        return
      const page = await fetchRecentPage(0, RECENT_LIMIT, controller.signal, account)
      if (seq !== refreshSeq)
        return
      recent.value = mergeRecent([], page.items)
    }
    catch {
      // 最近播放失败不阻塞影库元数据展示
    }
    finally {
      if (recentRequest === controller)
        recentRequest = undefined
    }
  }

  async function refresh(options?: { forceRecent?: boolean }) {
    const seq = ++refreshSeq
    const enabled = mediaLibrary.snapshot.enabled
    if (!enabled) {
      clearData()
      initialized.value = true
      return
    }
    refreshing.value = true
    if (!initialized.value)
      loading.value = true
    try {
      if (!tagStore.tags.length && !tagStore.loading)
        void tagStore.load().catch(() => {})
      const [rawGroups, audit] = await Promise.all([
        mediaLibrary.listVersionGroups(),
        mediaLibrary.queryAudit({ offset: 0, limit: AUDIT_LIMIT }),
      ])
      if (seq !== refreshSeq)
        return
      const fileUids = rawGroups.flatMap(group => group.versions.map(version => version.fileUid))
      const indexed = await mediaLibrary.getIndexedEntries(fileUids)
      if (seq !== refreshSeq)
        return
      groups.value = rawGroups
      audits.value = audit.rows
      entries.value = indexed
      const snapshot = mediaLibrary.snapshot
      const settled = !snapshot.syncing
        && snapshot.counts.pending === 0
        && snapshot.counts.pendingRetry === 0
      if (settled && (rawGroups.length > 0 || snapshot.counts.matched > 0))
        await loadRecent(seq)
      else if (options?.forceRecent && snapshot.enabled)
        await loadRecent(seq)
      if (seq === refreshSeq)
        error.value = ''
    }
    catch (cause) {
      if (seq === refreshSeq)
        error.value = cause instanceof Error ? cause.message : '影库数据加载失败'
    }
    finally {
      if (seq === refreshSeq) {
        loading.value = false
        refreshing.value = false
        initialized.value = true
        if (refreshQueued) {
          refreshQueued = false
          scheduleRefresh()
        }
      }
    }
  }

  function isScanning(): boolean {
    const snapshot = mediaLibrary.snapshot
    return snapshot.enabled && (
      snapshot.syncing
      || snapshot.indexPhase === 'scanning_full'
      || snapshot.indexPhase === 'syncing_incremental'
      || mediaLibrary.displayState === 'building'
    )
  }

  function scheduleRefresh(delay?: number) {
    if (refreshing.value) {
      refreshQueued = true
      return
    }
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
    if (!mediaLibrary.snapshot.enabled) {
      initialized.value = true
      return
    }
    if (!initialized.value)
      await refresh()
  }

  async function refreshRecentNow() {
    if (!mediaLibrary.snapshot.enabled)
      return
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
    const request = enqueueFolderMeta(async () => {
      const current = folderNames.value[cid]
      if (current)
        return current
      try {
        const info = await mediaLibrary.getFolderInfo(cid)
        if (info?.name) {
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
    for (const cid of new Set(cids)) {
      if (!cid || cid === '0')
        continue
      if (folderNames.value[cid])
        continue
      await ensureFolderName(cid)
    }
  }

  async function ensureFolderLabels(cids: readonly string[]) {
    for (const cid of new Set(cids)) {
      if (!cid)
        continue
      if (labelFoldersLoaded.has(cid))
        continue
      const existing = labelFolderRequests.get(cid)
      if (existing) {
        await existing
        continue
      }
      const request = enqueueFolderMeta(async () => {
        if (labelFoldersLoaded.has(cid))
          return
        try {
          const rows = await mediaLibrary.getFolderFileLabels(cid)
          labelsByFid.value = mergeLabels(labelsByFid.value, rows)
          labelFoldersLoaded.add(cid)
        }
        catch {
          // 标签读取失败不影响版本卡片展示
        }
      }).finally(() => {
        if (labelFolderRequests.get(cid) === request)
          labelFolderRequests.delete(cid)
      })
      labelFolderRequests.set(cid, request)
      await request
    }
  }

  async function ensureFilmLabels(versions: readonly LibraryVersion[]) {
    await ensureFolderLabels(versions.map(version => version.parentNativeId))
  }

  async function reloadFolderLabels(cids: readonly string[]) {
    const unique = [...new Set(cids.filter(Boolean))]
    for (const cid of unique) {
      labelFoldersLoaded.delete(cid)
      mediaLibrary.invalidateFolderLabels(cid)
    }
    const pending = unique
      .map(cid => labelFolderRequests.get(cid))
      .filter((request): request is Promise<void> => Boolean(request))
    if (pending.length)
      await Promise.all(pending)
    for (const cid of unique)
      mediaLibrary.invalidateFolderLabels(cid)
    await ensureFolderLabels(unique)
  }

  function findFilm(mediaKey: string): LibraryFilm | undefined {
    return films.value.find(film => film.mediaKey === mediaKey)
  }

  async function loadFilm(mediaKey: string): Promise<LibraryFilm | undefined> {
    await ensureLoaded()
    let film = findFilm(mediaKey)
    if (!film) {
      await refresh()
      film = findFilm(mediaKey)
    }
    return film
  }

  watch(
    () => {
      const snapshot = mediaLibrary.snapshot
      return [
        snapshot.uid,
        snapshot.enabled,
        snapshot.scope.mode,
        snapshot.scope.folders.map(folder => folder.cid).join(','),
        snapshot.counts.matched,
        snapshot.counts.unmatched,
        snapshot.counts.failed,
        snapshot.counts.pending,
        snapshot.counts.pendingRetry,
        snapshot.lastSyncAtMs ?? 0,
        snapshot.policyVersion ?? 0,
        mediaLibrary.recordRevision,
      ].join('|')
    },
    () => {
      if (!mediaLibrary.snapshot.enabled) {
        cancelScheduled()
        clearData()
        initialized.value = true
        return
      }
      if (!initialized.value)
        void refresh()
      else
        scheduleRefresh()
    },
    { flush: 'post' },
  )

  watch(
    () => isScanning(),
    (scanning, previous) => {
      if (!previous || scanning || !initialized.value || !mediaLibrary.snapshot.enabled)
        return
      scheduleRefresh(REFRESH_DEBOUNCE_MS)
    },
    { flush: 'post' },
  )

  return {
    groups,
    audits,
    entries,
    recent,
    labelsByFid,
    folderNames,
    loading,
    initialized,
    refreshing,
    error,
    films,
    tagsById,
    refresh,
    ensureLoaded,
    refreshRecentNow,
    ensureFolderName,
    ensureFolderNames,
    ensureFolderLabels,
    ensureFilmLabels,
    reloadFolderLabels,
    findFilm,
    loadFilm,
  }
})
