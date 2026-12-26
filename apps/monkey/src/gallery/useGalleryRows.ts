import type { Share } from '@115master/drive115'
import type { ForegroundLookupResult } from '@115master/media-library'
import type { ScrapableMediaCategory } from '@115master/movie-source'
import type { InjectionKey, Ref } from 'vue'
import type { GalleryRow, GalleryState } from './media'
import type { GalleryPreferences } from './preferences'
import type { GalleryMeta, GalleryResult, OriginVerificationState } from './sources'
import type { GalleryList, useGalleryDirectory } from './useGalleryDirectory'
import type { GalleryPicture, GalleryRowData } from '@/components/FileItem'
import { createSourceId } from '@115master/file-index'
import { retainAllowedMovieSnapshot } from '@115master/movie-source/service'
import { getActivePinia } from 'pinia'
import { computed, inject, onScopeDispose, provide, shallowReactive, shallowRef, watch, watchEffect } from 'vue'
import {
  hostCircuitBreaker,
  hostOriginVerification,
  hostRateLimiter,
} from '@/adapters/movieSource'
import { galleryFileNames } from '@/components/FileItem/gallery'
import { filesItemToIndexedEntry, useMediaLibraryStore } from '@/mediaLibrary'
import { hlsSourceRequests } from '@/pages/video/data/videoSourceRequests'
import { getFilesItemId, getFilesItemParent } from '@/utils/filesItem'
import { setGalleryMatchingRowCount } from './matchingState'
import { createGalleryScheduler } from './media'
import { useGalleryPermission } from './preferences'
import { createGallerySources } from './sources'
import { createGalleryVersions, galleryVersionsKey } from './useGalleryDirectory'

type Directory = ReturnType<typeof useGalleryDirectory>
type State = GalleryState<GalleryMeta>
type Sources = ReturnType<typeof createGallerySources>
const pageKey: InjectionKey<ReturnType<typeof createPage>> = Symbol('galleryPage')
export const MAX_GALLERY_FOREGROUND_CONCURRENCY = 5

export interface ForegroundConcurrencyGate {
  run: <T>(signal: AbortSignal, task: () => Promise<T>) => Promise<T>
  getActiveCount: () => number
}

export function createForegroundConcurrencyGate(
  limit: number = MAX_GALLERY_FOREGROUND_CONCURRENCY,
): ForegroundConcurrencyGate {
  const maxActive = Math.max(1, Math.floor(limit))
  let active = 0
  const waiters: Array<{
    signal: AbortSignal
    onAbort: () => void
    grant: () => void
  }> = []

  function pump() {
    while (active < maxActive && waiters.length > 0) {
      const next = waiters.shift()!
      next.signal.removeEventListener('abort', next.onAbort)
      if (next.signal.aborted)
        continue
      active += 1
      next.grant()
    }
  }

  async function run<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    signal.throwIfAborted()
    if (active < maxActive) {
      active += 1
    }
    else {
      await new Promise<void>((resolve, reject) => {
        const waiter = {
          signal,
          onAbort: () => {
            const idx = waiters.indexOf(waiter)
            if (idx !== -1)
              waiters.splice(idx, 1)
            reject(signal.reason)
          },
          grant: () => resolve(),
        }
        signal.addEventListener('abort', waiter.onAbort, { once: true })
        waiters.push(waiter)
      })
    }

    try {
      signal.throwIfAborted()
      return await task()
    }
    finally {
      active = Math.max(0, active - 1)
      pump()
    }
  }

  return {
    run,
    getActiveCount: () => active,
  }
}

function retainedGalleryState(state: State, preferences: GalleryPreferences): State | undefined {
  const retained = retainAllowedMovieSnapshot(state, {
    nfo: preferences.nfo,
    sources: preferences.sites.map(site => ({ id: site.name })),
  })
  if (!retained)
    return
  return {
    ...retained,
    status: 'done',
    bad: new Set(),
    retryable: false,
  }
}

function snapshot(store: GalleryList) {
  const { query } = store
  if (store.nav.area !== 'all' || !store.order || store.asc === undefined || store.fc_mix === undefined)
    return
  if ((query.page ?? 1) > 1 || query.type || query.star || query.suffix || query.keyword || query.tags || query.date)
    return
  return { items: store.items, total: store.total, order: store.order, asc: store.asc, fcMix: store.fc_mix }
}

function createPage() {
  const permission = useGalleryPermission()
  const states = shallowReactive(new Map<string, State>())
  function syncMatchingCount() {
    let loadingCount = 0
    for (const state of states.values()) {
      if (state.status === 'loading')
        loadingCount++
    }
    setGalleryMatchingRowCount(loadingCount)
  }

  const scheduler = createGalleryScheduler<GalleryMeta>({
    sources: (code, signal, load) => hlsSourceRequests.get(code, 'preview', signal, load),
    update(id, state) {
      if (state)
        states.set(id, state)
      else
        states.delete(id)
      syncMatchingCount()
    },
  })
  const directories = new Map<string, { scope: string, sources: Map<string, Sources> }>()
  const verification: OriginVerificationState = hostOriginVerification
  const rateLimiter = hostRateLimiter
  const circuitBreaker = hostCircuitBreaker
  const foregroundGate = createForegroundConcurrencyGate(MAX_GALLERY_FOREGROUND_CONCURRENCY)

  function disposeSources() {
    for (const entry of directories.values())
      entry.sources.forEach(source => source.dispose())
    directories.clear()
  }
  watch(() => permission.value.uid, () => {
    verification.blocked.clear()
    verification.allowed.clear()
    verification.pending.clear()
    circuitBreaker.reset()
  }, { flush: 'sync' })
  watch(permission, (next) => {
    if (next.changeKind === 'reordered' || next.changeKind === 'expanded') {
      for (const entry of directories.values()) {
        for (const source of entry.sources.values())
          source.updatePreferences(next)
      }
      if (next.affectedCategories?.length)
        scheduler.requeueAffected(next.affectedCategories)
      return
    }
    if (next.revoked)
      scheduler.revoke((_, state) => retainedGalleryState(state, next.preferences))
    else
      scheduler.clear()
    disposeSources()
  }, { flush: 'sync' })
  onScopeDispose(() => {
    scheduler.dispose()
    disposeSources()
    setGalleryMatchingRowCount(0)
  })

  function forget(cid: string) {
    const entry = directories.get(cid)
    if (entry) {
      directories.delete(cid)
      scheduler.forget(entry.scope)
      entry.sources.forEach(source => source.dispose())
    }
  }

  function sourcesFor(store: GalleryList, scope: string) {
    const key = JSON.stringify([store.nav.area, store.nav.cid])
    const prior = directories.get(key)
    if (prior && prior.scope !== scope)
      forget(key)
    const sources = directories.get(key)?.sources ?? new Map<string, Sources>()
    directories.delete(key)
    directories.set(key, { sources, scope })
    if (directories.size > 8)
      forget(directories.keys().next().value!)
    return sources
  }

  return { permission, states, scheduler, sourcesFor, verification, rateLimiter, circuitBreaker, foregroundGate }
}

export function provideGalleryPage() {
  const page = createPage()
  const versions = createGalleryVersions()
  watch(() => page.permission.value.uid, versions.clear, { flush: 'sync' })
  provide(galleryVersionsKey, versions)
  provide(pageKey, page)
}

function message(state: State) {
  if (state.videoFailure)
    return state.items.length ? '部分截帧失败' : '视频预览失败'
  switch (state.meta?.status) {
    case 'incomplete': return state.meta.detail ? '资料不完整' : '目录尚未查全'
    case 'ambiguous': return '无法确认资料匹配'
    case 'unavailable': return '资料暂时不可用'
  }
  switch (state.status) {
    case 'failed':
    case 'unavailable': return '资料暂时不可用'
  }
}

function toScrapableCategory(raw: string | undefined): ScrapableMediaCategory | undefined {
  return raw === 'movie' || raw === 'tv_episode' || raw === 'anime' || raw === 'jav_code'
    ? raw
    : undefined
}

function mapTerminalForegroundToGalleryResult(fg: ForegroundLookupResult): GalleryResult {
  const category = toScrapableCategory(fg.binding?.parsedIdentity.category)
  if (fg.hit === 'unmatched') {
    return {
      meta: {
        status: 'ready',
        category,
        detail: fg.failureReason,
        stills: [],
      },
      stills: [],
      portraits: [],
      confirmed: true,
    }
  }

  const retryAt = fg.retryAfterMs !== undefined ? Date.now() + fg.retryAfterMs : undefined
  return {
    meta: {
      status: 'unavailable',
      category,
      detail: fg.failureReason,
      stills: [],
      ...(retryAt !== undefined ? { retryAt } : {}),
    },
    stills: [],
    portraits: [],
    confirmed: false,
    status: 'unavailable',
  }
}

export function bindLibraryAwareResolve(
  mediaLibrary: Pick<
    ReturnType<typeof useMediaLibraryStore>,
    'isEnabled' | 'getLocalRecordForFile' | 'getCurrentSourceId' | 'requestForeground' | 'snapshot'
  > | undefined,
  source: Pick<Sources, 'resolve' | 'fromMediaRecord'>,
  video: Share.Entity.FileItem,
  ahead: boolean,
  parentDirNames: readonly string[] | undefined,
  foregroundGate?: ForegroundConcurrencyGate,
  onMediaKey?: (mediaKey: string) => void,
) {
  if (!mediaLibrary?.isEnabled)
    return source.resolve.bind(source, video)
  function fromRecord(record: Parameters<Sources['fromMediaRecord']>[0]) {
    onMediaKey?.(record.mediaKey)
    return source.fromMediaRecord(record)
  }
  return async (ctx: Parameters<Sources['resolve']>[1], overrides?: Parameters<Sources['resolve']>[2]) => {
    const needsBadArtworkFallback = Boolean(overrides?.bad?.size || ctx.bad?.size)
    if (needsBadArtworkFallback)
      return source.resolve(video, ctx, overrides)

    const fid = getFilesItemId(video)
    const local = await mediaLibrary.getLocalRecordForFile(fid)
    ctx.signal.throwIfAborted()
    if (local.record)
      return fromRecord(local.record)

    const sourceId = mediaLibrary.getCurrentSourceId()
      ?? (mediaLibrary.snapshot.uid ? createSourceId('115', mediaLibrary.snapshot.uid) : undefined)
    if (sourceId) {
      const request = () => mediaLibrary.requestForeground(
        filesItemToIndexedEntry(video, sourceId),
        ahead ? 1 : 0,
        { parentDirNames, signal: ctx.signal },
      )
      const fg = foregroundGate
        ? await foregroundGate.run(ctx.signal, request)
        : await request()
      ctx.signal.throwIfAborted()
      if (fg?.record)
        return fromRecord(fg.record)
      if (fg && (fg.hit === 'unmatched' || fg.allSourcesCooldown || fg.onlineCompleted || fg.hit === 'failed'))
        return mapTerminalForegroundToGalleryResult(fg)
    }
    return source.resolve(video, ctx, overrides)
  }
}

export function useGalleryRows(store: GalleryList, directory: Directory, filmOpen: Ref<boolean>) {
  const { permission, states, scheduler, sourcesFor, verification, rateLimiter, circuitBreaker, foregroundGate } = inject(pageKey)!
  const mediaLibrary = getActivePinia() ? useMediaLibraryStore() : undefined
  const names = computed(() => galleryFileNames(directory.items.value))
  const preview = shallowRef<string>()
  const revoked = shallowRef(false)
  const enabled = computed(() => directory.active.value && !!permission.value.uid && permission.value.uid === directory.account.value)
  const scope = computed(() => JSON.stringify([
    directory.version.value,
    permission.value.revision,
    mediaLibrary?.isEnabled ? 1 : 0,
  ]))
  const paused = computed(() => directory.paused.value || !!preview.value)
  const signal = computed(() => AbortSignal.any([directory.signal.value, permission.value.signal]))
  watch(permission, next => revoked.value = store.active && next.revoked, { flush: 'sync' })
  watch(() => store.active, (active) => {
    if (!active && revoked.value) {
      scheduler.clear()
      revoked.value = false
    }
  }, { flush: 'sync' })

  const rowRevisions = shallowReactive(new Map<string, number>())
  const rowMediaKeys = new Map<string, string>()
  watch(scope, () => {
    rowRevisions.clear()
    rowMediaKeys.clear()
  }, { flush: 'sync' })
  const stopRecordUpdates = mediaLibrary?.onRecordUpdated(({ fid, mediaKey }) => {
    if (!mediaLibrary.isEnabled || (!mediaKey && (!fid || !rowMediaKeys.has(fid))))
      return
    if (fid && !mediaKey)
      rowMediaKeys.delete(fid)
    const affected = new Set<string>()
    if (fid && directory.items.value.some(file => getFilesItemId(file) === fid))
      affected.add(fid)
    if (mediaKey) {
      for (const [id, key] of rowMediaKeys) {
        if (key === mediaKey)
          affected.add(id)
      }
    }
    for (const id of affected)
      rowRevisions.set(id, (rowRevisions.get(id) ?? 0) + 1)
  })
  if (stopRecordUpdates)
    onScopeDispose(stopRecordUpdates)

  function canResolveFilm(cid: string) {
    if (mediaLibrary?.isEnabled)
      return true
    const { preferences } = permission.value
    return preferences.nfo ? !!cid : preferences.online
  }

  watch([enabled, scope, revoked], ([active, version, stopped], _, cleanup) => {
    if (!active || stopped)
      return
    const sources = sourcesFor(store, version)
    const stopPause = watch(paused, value => sources.forEach(source => source.pause(value)), { immediate: true, flush: 'sync' })
    let published = false
    const stop = watchEffect(() => {
      if (!published && !directory.visible.value.length)
        return
      published = true
      const visibleParents = new Set<string>()
      const visible = directory.visible.value
      const rows = [...visible, ...directory.ahead.value].map((file, index): GalleryRow<GalleryMeta> => {
        const id = getFilesItemId(file)
        const ahead = index >= visible.length
        const video = file.fc === 1 && file.iv === 1 ? file : undefined
        const cid = getFilesItemParent(file)
        let source = sources.get(cid)
        const parentDirNames = !ahead && video && cid === store.nav.cid && store.path?.length
          ? [...store.path].reverse().map(node => node.name).filter(Boolean)
          : undefined
        if (!ahead && video && canResolveFilm(cid)) {
          visibleParents.add(cid)
          if (!source) {
            source = createGallerySources({
              cid,
              parentDirNames,
              history: store.nav.area === 'recent',
              permission: permission.value,
              verification,
              rateLimiter,
              circuitBreaker,
              snapshot: cid === store.nav.cid ? snapshot(store) : undefined,
            })
            source.pause(paused.value)
            sources.set(cid, source)
          }
        }
        return {
          id,
          ahead,
          parentId: cid,
          version: JSON.stringify([
            cid,
            file.n,
            file.sha,
            file.tu,
            file.s,
            file.pc,
            video?.play_long,
            rowRevisions.get(id) ?? 0,
          ]),
          hasCover: Boolean(file.u),
          pickCode: video?.pc,
          sha1: video?.sha,
          duration: video?.play_long,
          resolve: !ahead && video && source
            ? bindLibraryAwareResolve(mediaLibrary, source, video, ahead, parentDirNames, foregroundGate, key => rowMediaKeys.set(id, key))
            : undefined,
        }
      })
      for (const [cid, source] of sources) {
        if (sources.size <= 8)
          break
        if (!visibleParents.has(cid)) {
          scheduler.forget(version, cid)
          sources.delete(cid)
          source.dispose()
        }
      }
      scheduler.viewport({
        scope: version,
        rows,
        height: directory.height.value,
        paused: paused.value,
        scrolling: directory.scrolling.value,
        fast: directory.fast.value,
      })
    })
    cleanup(() => {
      stop()
      stopPause()
      sources.forEach(source => source.pause(true))
      if (published && version === scope.value && !revoked.value)
        scheduler.viewport({ scope: version, rows: [], height: 0, paused: true, scrolling: false })
    })
  }, { immediate: true, flush: 'sync' })

  const isPreviewPaused = () => filmOpen.value || !enabled.value || directory.paused.value || directory.scrolling.value

  function pictures(state: State) {
    const result: GalleryPicture[] = []
    for (const image of state.meta?.stills ?? []) {
      if (state.bad.has(image.id))
        continue
      const src = state.items.find(item => item.id === image.id)?.url
      result.push({ id: image.id, src, load: signal => scheduler.openImage(image, signal) })
    }
    for (const item of state.items) {
      if (item.time !== undefined || !result.some(image => image.id === item.id))
        result.push({ id: item.id, src: item.url, seconds: item.time })
    }
    return result.sort((a, b) => Number(!!b.src) - Number(!!a.src))
  }

  function resolveActorPortraits(state: State | undefined): ReadonlyMap<string, string> | undefined {
    const handles = state?.meta?.actorPortraits
    if (!handles?.size || !state?.portraits?.size)
      return undefined
    const resolved = new Map<string, string>()
    for (const [actor, image] of handles) {
      const url = state.portraits.get(image.id)
      if (url)
        resolved.set(actor, url)
    }
    return resolved.size ? resolved : undefined
  }

  return (file: Share.Entity.FilesItem): GalleryRowData => {
    const id = getFilesItemId(file)
    const state = enabled.value ? states.get(id) : undefined
    const waitingForFilm = store.nav.area !== 'recent' && !revoked.value && (!state || (state.status === 'loading' && !state.meta))
    return {
      filename: names.value.get(id),
      reserveFilm: file.fc === 1 && file.iv === 1 && canResolveFilm(getFilesItemParent(file))
        && (waitingForFilm || !!state?.meta?.movie),
      movie: state?.meta?.movie,
      source: state?.meta?.source,
      actorPortraits: resolveActorPortraits(state),
      poster: state?.poster,
      pictures: state && pictures(state),
      message: state && message(state),
      detail: [state?.meta?.detail, state?.detail].filter(Boolean).join('。'),
      loading: state?.status === 'loading' ? 5 - state.items.length : 0,
      onRetry: state?.retryable ? () => scheduler.retry(id) : undefined,
      retryAt: state?.retryAt,
      onViewerChange: open => filmOpen.value = open,
      onPictureError: picture => scheduler.rejectPicture(id, picture),
      isPreviewPaused,
      signal: signal.value,
      scrollLeft: directory.strips.get(id),
      onScroll: left => directory.strips.set(id, left),
      onPreviewChange(mode) {
        if (mode)
          preview.value = id
        else if (preview.value === id)
          preview.value = undefined
      },
    }
  }
}
