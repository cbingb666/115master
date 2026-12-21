import type { Share } from '@115master/drive115'
import type {
  BroadcastPort,
  Change,
  CycleEvent,
  DemandHandle,
  DrivePort,
  Entry,
  Grant,
  InboxSource,
  MediaIndexService,
  MediaIndexStore,
  ProviderLookupOutcome,
  ProviderLookupRequest,
  ScopeStatus,
  SourceLookupPort,
  VerifiedRowContext,
} from '@115master/media-index'
import type { MovieSourceId } from '@115master/movie-source'
import {
  createIndexedDBMediaIndexStore,
  createMediaIndexService,
  createMemoryMediaIndexStore,
  deriveSidebarStatus,
  normalizeListRow,
  projectNfoMovie,
  projectSourceArtwork,
} from '@115master/media-index'
import { MAX_NFO_BYTES } from '@115master/movie-source'
import { isSupportedHttpsOrigin, resolveConfiguredSources } from '@115master/movie-source/service'
import { computed, ref, shallowRef } from 'vue'
import {
  createHostJavBusClient,
  createHostJavDBClient,
  createHostStashDBClient,
  createHostThePornDBClient,
  createHostTmdbClient,
  monkeyMovieConfigPort,
} from '@/adapters/movieSource'
import { drive115 } from '@/utils/drive115Instance'
import { getFilesItemId, getFilesItemParent } from '@/utils/filesItem'
import { randomUUID } from '@/utils/randomUUID'
import { GMRequestInstance } from '@/utils/request/gmRequest'
import { parseResourceUrl } from '@/utils/resourceUrl'

export interface MediaIndexLogItem {
  id: string
  at: number
  text: string
}

export interface MediaIndexConsentOptions {
  localNfo: boolean
  localImage: boolean
  onlineSources: Array<{
    provider: MovieSourceId
    batch: boolean
    persist: boolean
    image: boolean
    order: number
  }>
}

const BROADCAST_CHANNEL_NAME = '115master_media_index_bc_v1'
const RECENT_LOG_LIMIT = 20

function createBrowserBroadcastPort(): BroadcastPort | undefined {
  if (typeof BroadcastChannel === 'undefined')
    return undefined
  const listenersByScope = new Map<string, Set<(change: Change) => void>>()
  let channel: BroadcastChannel | null = null

  function ensureChannel(): BroadcastChannel | null {
    if (channel)
      return channel
    try {
      channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME)
      channel.onmessage = (event: MessageEvent<{ scopeId?: string, change?: Change }>) => {
        const data = event.data
        if (!data || typeof data.scopeId !== 'string' || !data.change)
          return
        const set = listenersByScope.get(data.scopeId)
        if (!set)
          return
        for (const fn of [...set]) {
          try {
            fn(data.change)
          }
          catch {}
        }
      }
      return channel
    }
    catch {
      return null
    }
  }

  return {
    post(scopeId, change) {
      try {
        ensureChannel()?.postMessage({ scopeId, change })
      }
      catch {}
    },
    subscribe(scopeId, listener) {
      ensureChannel()
      let set = listenersByScope.get(scopeId)
      if (!set) {
        set = new Set()
        listenersByScope.set(scopeId, set)
      }
      set.add(listener)
      return () => {
        set?.delete(listener)
        if (set && set.size === 0)
          listenersByScope.delete(scopeId)
      }
    },
  }
}

function createHostDrivePort(): DrivePort {
  return {
    async listFiles(query, signal) {
      return drive115.file.getFiles({
        aid: 1,
        cid: query.cid,
        offset: query.offset,
        limit: query.limit,
        show_dir: query.show_dir,
        cur: query.cur,
        ...(query.type !== undefined ? { type: query.type } : {}),
        ...(query.natsort !== undefined ? { natsort: query.natsort } : {}),
        format: query.format ?? 'json',
      }, signal)
    },

    async getFileInfo(fid, signal) {
      return drive115.file.getFileInfo({ cid: fid }, signal)
    },

    async readNfoBytes(nfo, signal) {
      if (nfo.sizeBytes !== null && Number(nfo.sizeBytes) > MAX_NFO_BYTES)
        throw new RangeError('NFO exceeds 2 MiB limit')
      if (!nfo.pickCode?.trim())
        throw Object.assign(new Error('Missing pick_code'), { code: 'needsBody' })

      const result = await drive115.video.getFileDownloadUrl(nfo.pickCode, signal)
      signal.throwIfAborted()
      if (Number(result.file_size) > MAX_NFO_BYTES)
        throw new RangeError('NFO exceeds 2 MiB limit')
      const rawUrl = result.url.url
      const href = rawUrl.startsWith('/') && typeof location !== 'undefined'
        ? new URL(rawUrl, location.origin).href
        : parseResourceUrl(rawUrl).href
      const response = await GMRequestInstance.get(href, {
        signal,
        responseType: 'arraybuffer',
        redirect: 'follow',
        maxResponseBytes: MAX_NFO_BYTES,
      })
      signal.throwIfAborted()
      if (!response.ok)
        throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status })
      const contentLen = Number(response.headers.get('content-length'))
      if (Number.isFinite(contentLen) && contentLen > MAX_NFO_BYTES)
        throw new RangeError('NFO exceeds 2 MiB limit')
      const buffer = await response.arrayBuffer()
      signal.throwIfAborted()
      if (buffer.byteLength > MAX_NFO_BYTES)
        throw new RangeError('NFO exceeds 2 MiB limit')

      return {
        bytes: new Uint8Array(buffer),
        contentType: response.headers.get('content-type') ?? '',
      }
    },

    async listOfflineTasks(query) {
      return drive115.offline.getOfflineTaskLists({ page: query.page, stat: query.stat })
    },
  }
}

function createHostSourceLookupPort(): SourceLookupPort {
  return {
    getConfigRev(provider) {
      const snapshot = monkeyMovieConfigPort.getSnapshot()
      if (provider === 'JavBus' || provider === 'JavDB')
        return snapshot.javOrigins[provider]
      if (provider === 'StashDB')
        return snapshot.stashDB.endpoint
      if (provider === 'TMDB')
        return snapshot.tmdb?.configId ?? 'tmdb-none'
      return 'default'
    },

    async lookup(request: ProviderLookupRequest): Promise<ProviderLookupOutcome> {
      const snapshot = monkeyMovieConfigPort.getSnapshot()
      const { provider, query, signal, refreshRunId } = request
      const retry = refreshRunId !== null

      let result
      if (provider === 'JavBus') {
        const origin = snapshot.javOrigins.JavBus
        if (!isSupportedHttpsOrigin(origin))
          throw Object.assign(new Error('Unsupported origin'), { code: 'permission' })
        if (!query.code)
          return { result: 'notFound' }
        const client = createHostJavBusClient(origin)
        result = await client.lookup({ code: query.code }, { signal, strict: true, retry })
      }
      else if (provider === 'JavDB') {
        const origin = snapshot.javOrigins.JavDB
        if (!isSupportedHttpsOrigin(origin))
          throw Object.assign(new Error('Unsupported origin'), { code: 'permission' })
        if (!query.code)
          return { result: 'notFound' }
        const client = createHostJavDBClient(origin)
        result = await client.lookup({ code: query.code }, { signal, strict: true, retry })
      }
      else if (provider === 'StashDB') {
        if (!snapshot.stashDB.apiKey || !query.code)
          return { result: 'notFound' }
        const client = createHostStashDBClient(snapshot.stashDB)
        result = await client.lookup({ code: query.code, duration: query.durationSec ?? undefined }, { signal, strict: true, retry })
      }
      else if (provider === 'ThePornDB') {
        if (!snapshot.thePornDB.apiKey || !query.code)
          return { result: 'notFound' }
        const client = createHostThePornDBClient(snapshot.thePornDB)
        result = await client.lookup({ code: query.code, duration: query.durationSec ?? undefined }, { signal, strict: true, retry })
      }
      else if (provider === 'TMDB') {
        const configId = snapshot.tmdb?.configId
        if (!configId || !query.tmdb)
          return { result: 'notFound' }
        const client = createHostTmdbClient(configId)
        result = await client.lookup({ tmdb: query.tmdb }, { signal, strict: true, retry })
      }

      if (!result)
        return { result: 'notFound' }

      return {
        result: 'hit',
        externalId: result.provider.detailUrl ?? null,
        sourceResult: result,
        movie: projectNfoMovie(result.movie),
        art: projectSourceArtwork(provider, result),
      }
    },
  }
}

export function buildGrantsFromConsent(consent: MediaIndexConsentOptions): Grant[] {
  const grants: Grant[] = [
    {
      provider: 'drive',
      browse: true,
      batch: true,
      persist: true,
      image: true,
      allowedFields: [],
      order: 0,
    },
    {
      provider: 'local',
      browse: consent.localNfo,
      batch: consent.localNfo,
      persist: consent.localNfo,
      image: consent.localNfo && consent.localImage,
      allowedFields: [],
      order: 1,
    },
  ]

  for (const src of consent.onlineSources) {
    const allowedFields = src.provider === 'TMDB'
      ? ['tmdbId', 'title', 'englishTitle', 'year']
      : (src.provider === 'StashDB' || src.provider === 'ThePornDB')
          ? ['code', 'duration']
          : ['code']

    grants.push({
      provider: src.provider,
      browse: src.batch && src.persist,
      batch: src.batch,
      persist: src.persist,
      image: src.batch && src.persist && src.image,
      allowedFields,
      order: src.order,
    })
  }
  return grants
}

export function getAvailableOnlineProviders(): Array<{ id: MovieSourceId, origin: string }> {
  return resolveConfiguredSources(monkeyMovieConfigPort.getSnapshot()).map(s => ({
    id: s.id,
    origin: s.origin,
  }))
}

export function mapFilesItemToEntry(item: Share.Entity.FilesItem): Entry | null {
  const parsed = normalizeListRow(item)
  if (!parsed.ok || parsed.row.fc !== 1)
    return null
  return parsed.row.entry
}

export interface MediaIndexRuntimeOverrides {
  store?: MediaIndexStore
  drive?: DrivePort
  sources?: SourceLookupPort
  broadcast?: BroadcastPort | null
  autoPump?: boolean
}

function createMediaIndexRuntime(overrides: MediaIndexRuntimeOverrides = {}) {
  const status = shallowRef<ScopeStatus | null>(null)
  const panelOpen = ref(false)
  const justFinished = ref(false)
  const recentLogs = shallowRef<MediaIndexLogItem[]>([])
  const activeUid = shallowRef<string>('')
  const serviceRef = shallowRef<MediaIndexService | null>(null)
  const lastChangeSeq = ref(0)

  let epoch = 1
  let currentScopeId: string | null = null
  let unsubChange: (() => void) | null = null
  let unsubCycle: (() => void) | null = null
  let justFinishedTimer: ReturnType<typeof setTimeout> | null = null
  const rowContexts = new Map<string, VerifiedRowContext>()
  let sharedStore: MediaIndexStore | null = overrides.store ?? null

  function ensureStore(): MediaIndexStore {
    if (sharedStore)
      return sharedStore
    sharedStore = typeof indexedDB !== 'undefined'
      ? createIndexedDBMediaIndexStore()
      : createMemoryMediaIndexStore()
    return sharedStore
  }

  function pushLog(text: string) {
    const now = Date.now()
    const matchUpdate = /^(\d+) 个视频已更新资料$/.exec(text)
    if (matchUpdate && recentLogs.value.length > 0) {
      const head = recentLogs.value[0]!
      const headMatch = /^(\d+) 个视频已更新资料$/.exec(head.text)
      if (headMatch && now - head.at < 60_000) {
        const mergedCount = Number(headMatch[1]) + Number(matchUpdate[1])
        recentLogs.value = [
          { ...head, at: now, text: `${mergedCount} 个视频已更新资料` },
          ...recentLogs.value.slice(1),
        ]
        return
      }
    }
    const next: MediaIndexLogItem = {
      id: `${now}-${Math.random().toString(36).slice(2, 6)}`,
      at: now,
      text,
    }
    recentLogs.value = [next, ...recentLogs.value].slice(0, RECENT_LOG_LIMIT)
  }

  async function refreshStatusSnapshot(svc: MediaIndexService) {
    const snap = await svc.getStatus()
    if (svc !== serviceRef.value)
      return
    if (snap.epoch < epoch)
      return
    if (snap.changeSeq < lastChangeSeq.value && snap.status?.enabled === status.value?.enabled)
      return
    lastChangeSeq.value = snap.changeSeq
    status.value = snap.status
  }

  function clearJustFinished() {
    justFinished.value = false
    if (justFinishedTimer !== null) {
      clearTimeout(justFinishedTimer)
      justFinishedTimer = null
    }
  }

  function teardownService() {
    unsubChange?.()
    unsubChange = null
    unsubCycle?.()
    unsubCycle = null
    serviceRef.value?.dispose()
    serviceRef.value = null
    currentScopeId = null
    rowContexts.clear()
    status.value = null
    lastChangeSeq.value = 0
    clearJustFinished()
  }

  async function bindAccount(uid: string | undefined | null): Promise<void> {
    const normalized = typeof uid === 'string' && /^[1-9]\d*$/.test(uid.trim()) ? uid.trim() : ''
    if (normalized === activeUid.value && serviceRef.value)
      return

    // 切号或退出先同步关闭旧会话、清理内存上下文与快照
    epoch++
    teardownService()
    activeUid.value = normalized
    if (!normalized)
      return

    const origin = typeof location !== 'undefined' && location.origin ? location.origin : 'https://115.com'
    const scopeId = `scope:${origin}:u:${normalized}:main`
    currentScopeId = scopeId

    const svc = createMediaIndexService({
      scopeId,
      store: ensureStore(),
      drive: overrides.drive ?? createHostDrivePort(),
      sources: overrides.sources ?? createHostSourceLookupPort(),
      broadcast: overrides.broadcast === null ? undefined : (overrides.broadcast ?? createBrowserBroadcastPort()),
      autoPump: overrides.autoPump ?? true,
      identity: {
        getScopeId: () => currentScopeId,
        getEpoch: () => epoch,
        isSessionValid: () => Boolean(activeUid.value && currentScopeId === scopeId),
        verifyContext: (contextId, fid) => {
          const ctx = rowContexts.get(contextId)
          if (!ctx || ctx.fid !== fid || ctx.scopeId !== scopeId)
            return null
          return ctx
        },
      },
    })

    serviceRef.value = svc

    /** 严格遵守 01 §7 统一订阅顺序：先挂订阅缓冲，再初始化与取同事务快照 */
    let snapshotReady = false
    const bufferedChanges: Change[] = []

    unsubChange = svc.subscribe((change) => {
      if (svc !== serviceRef.value || change.epoch < epoch)
        return
      if (!snapshotReady) {
        bufferedChanges.push(change)
        return
      }
      if (change.kind === 'files.changed' && change.fids.length > 0)
        pushLog(`${change.fids.length} 个视频已更新资料`)
      void refreshStatusSnapshot(svc)
    })

    unsubCycle = svc.onCycle(0, (event: CycleEvent) => {
      if (svc !== serviceRef.value)
        return
      if (event.type === 'cycle.completed') {
        if (event.outcome === 'success' || event.outcome === 'noChanges') {
          justFinished.value = true
          if (justFinishedTimer !== null)
            clearTimeout(justFinishedTimer)
          justFinishedTimer = setTimeout(() => {
            justFinished.value = false
          }, 5000)
          pushLog(event.outcome === 'noChanges' ? '本轮完成，未发现需要更新的影片' : `本轮完成，新增 ${event.delta.added} / 更新 ${event.delta.updated}`)
        }
        else {
          pushLog(`本轮部分完成，失败 ${event.work.failed} 项`)
        }
      }
      else {
        pushLog('已停止当前后台轮次')
      }
      void refreshStatusSnapshot(svc)
    }, `host-ui:${scopeId}`)

    const initialStatus = await svc.init()
    if (svc !== serviceRef.value)
      return

    status.value = initialStatus
    snapshotReady = true
    if (bufferedChanges.length > 0) {
      bufferedChanges.length = 0
      await refreshStatusSnapshot(svc)
    }
  }

  function registerRowContext(
    item: Share.Entity.FilesItem,
    source: InboxSource = 'primaryRow',
    inActiveFilterScope = false,
  ): string | null {
    if (!currentScopeId || item.fc !== 1)
      return null
    const fid = getFilesItemId(item)
    const parentId = getFilesItemParent(item)
    const entry = mapFilesItemToEntry(item)
    const contextId = `${currentScopeId}:${fid}:${randomUUID()}`
    rowContexts.set(contextId, {
      contextId,
      scopeId: currentScopeId,
      fid,
      parentId: parentId || null,
      source,
      authorized: true,
      pickCode: item.pc || undefined,
      entry,
      inActiveFilterScope,
    })
    // 控制内存上下文数量，避免长期浏览增长
    if (rowContexts.size > 4000) {
      const oldest = rowContexts.keys().next().value
      if (oldest)
        rowContexts.delete(oldest)
    }
    return contextId
  }

  function releaseRowContexts(contextIds: Iterable<string>) {
    for (const id of contextIds)
      rowContexts.delete(id)
  }

  const enabled = computed(() => Boolean(status.value?.enabled && serviceRef.value))
  const sidebarStatus = computed(() => {
    const current = status.value ?? {
      enabled: false,
      userPaused: false,
      pausing: false,
      blockCode: null,
      active: null,
      foregroundPending: 0,
      latest: null,
      queued: [],
      waitingInputs: 0,
      pauseAdded: 0,
      statuses: { pending: 0, matched: 0, unmatched: 0, ambiguous: 0, blocked: 0, failed: 0 },
      suspect: 0,
      hidden: 0,
      removed: 0,
      uncertain: 0,
      lastVerifiedAt: null,
    }
    return deriveSidebarStatus(current, justFinished.value)
  })

  return {
    status,
    enabled,
    sidebarStatus,
    panelOpen,
    justFinished,
    recentLogs,
    activeUid,
    service: serviceRef,
    bindAccount,
    registerRowContext,
    releaseRowContexts,
    openDemand(): DemandHandle | null {
      return serviceRef.value?.openDemand() ?? null
    },
    async enableWithConsent(consent: MediaIndexConsentOptions) {
      const svc = serviceRef.value
      if (!svc)
        return
      const grants = buildGrantsFromConsent(consent)
      status.value = await svc.configure({ enabled: true, grants })
      pushLog('已启用影片索引与刮削，开始首次建库')
      status.value = await svc.start('full', `initial-${Date.now()}`, { refresh: 'reuse' })
    },
    async updateConsent(consent: MediaIndexConsentOptions) {
      const svc = serviceRef.value
      if (!svc)
        return
      const grants = buildGrantsFromConsent(consent)
      status.value = await svc.configure({ grants })
      pushLog('已更新来源授权配置')
    },
    async startDelta() {
      const svc = serviceRef.value
      if (!svc)
        return
      clearJustFinished()
      pushLog('已发起增量刮削')
      status.value = await svc.start('delta', `delta-${Date.now()}`, { refresh: 'reuse' })
    },
    async startFullForce() {
      const svc = serviceRef.value
      if (!svc)
        return
      clearJustFinished()
      pushLog('已发起全量重新刮削')
      status.value = await svc.start('full', `full-${Date.now()}`, { refresh: 'force' })
    },
    async retryFailed() {
      const svc = serviceRef.value
      if (!svc)
        return
      clearJustFinished()
      pushLog('已发起失败项重试')
      status.value = await svc.start('retry', `retry-${Date.now()}`, { refresh: 'reuse' })
    },
    async pause() {
      const svc = serviceRef.value
      if (!svc)
        return
      status.value = await svc.pause()
      pushLog('后台刮削已暂停')
    },
    async resume() {
      const svc = serviceRef.value
      if (!svc)
        return
      status.value = await svc.resume()
      pushLog('后台刮削已继续')
    },
    async stopActive() {
      const svc = serviceRef.value
      const runId = status.value?.active?.runId
      if (!svc || !runId)
        return
      status.value = await svc.stop(runId)
    },
    async cancelQueued(requestId: string) {
      const svc = serviceRef.value
      if (!svc)
        return
      status.value = await svc.cancelQueued(requestId)
      pushLog('已取消排队任务')
    },
    async clearLocal() {
      const svc = serviceRef.value
      if (!svc)
        return
      status.value = await svc.clearLocal()
      recentLogs.value = []
      pushLog('已清除本机索引数据')
    },
    async notifyOfflineHint(eventId: string) {
      const svc = serviceRef.value
      if (!svc || !status.value?.enabled)
        return
      await svc.ingest({
        eventId,
        origin: 'offline',
        intent: 'targeted',
        targetType: 'offlineScan',
        targetId: null,
        parentId: null,
        observedAt: Date.now(),
        requestId: null,
        source: 'offline',
        generation: null,
        obsSeq: null,
        versionHint: null,
      })
      pushLog('收到离线完成线索，已登记落点核对')
    },
    async invalidateSession() {
      await serviceRef.value?.invalidateSession('auth')
    },
    dispose() {
      teardownService()
      sharedStore?.close()
      sharedStore = null
    },
  }
}

export type MediaIndexRuntime = ReturnType<typeof createMediaIndexRuntime>
export { createMediaIndexRuntime }
export const mediaIndexRuntime = createMediaIndexRuntime()
