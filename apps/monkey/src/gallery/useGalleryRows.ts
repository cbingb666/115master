import type { Share } from '@115master/drive115'
import type { InjectionKey, Ref } from 'vue'
import type { GalleryRow, GalleryState } from './media'
import type { GalleryPreferences } from './preferences'
import type { GalleryMeta, OriginVerificationState } from './sources'
import type { GalleryList, useGalleryDirectory } from './useGalleryDirectory'
import type { GalleryPicture, GalleryRowData } from '@/components/FileItem'
import type { GalleryIndexRowProjection } from '@/mediaIndex'
import { retainAllowedMovieSnapshot } from '@115master/movie-source/service'
import { computed, inject, onScopeDispose, provide, shallowReactive, shallowRef, watch, watchEffect } from 'vue'
import { galleryFileNames } from '@/components/FileItem/gallery'
import { createGalleryDemandBridge, mediaIndexRuntime } from '@/mediaIndex'
import { hlsSourceRequests } from '@/pages/video/data/videoSourceRequests'
import { getFilesItemId, getFilesItemParent } from '@/utils/filesItem'
import { createGalleryScheduler } from './media'
import { useGalleryPermission } from './preferences'
import { createGallerySources } from './sources'
import { createGalleryVersions, galleryVersionsKey } from './useGalleryDirectory'

type Directory = ReturnType<typeof useGalleryDirectory>
type State = GalleryState<GalleryMeta>
type Sources = ReturnType<typeof createGallerySources>
const pageKey: InjectionKey<ReturnType<typeof createPage>> = Symbol('galleryPage')

/** 撤权后只展示已加载且仍获许可的内容，旧索引和加载闭包一律丢弃。 */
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
  const indexProjections = shallowReactive(new Map<string, GalleryIndexRowProjection>())
  const scheduler = createGalleryScheduler<GalleryMeta>({
    sources: (code, signal, load) => hlsSourceRequests.get(code, 'preview', signal, load),
    update(id, state) {
      if (state)
        states.set(id, state)
      else
        states.delete(id)
    },
  })
  const demandBridge = createGalleryDemandBridge({
    runtime: mediaIndexRuntime,
    onUpdate(fid, projection) {
      if (projection)
        indexProjections.set(fid, projection)
      else
        indexProjections.delete(fid)
    },
  })
  const directories = new Map<string, { scope: string, sources: Map<string, Sources> }>()
  const verification: OriginVerificationState = { blocked: new Map(), allowed: new Set(), pending: new Map() }

  function disposeSources() {
    for (const entry of directories.values())
      entry.sources.forEach(source => source.dispose())
    directories.clear()
  }
  watch(() => mediaIndexRuntime.enabled.value, (indexEnabled) => {
    // 切换接入模式：先结束旧资料会话、取消旧 resolve 与图句柄、清空旧订阅结果，禁止回退旧链路重查
    disposeSources()
    scheduler.clear()
    indexProjections.clear()
    if (!indexEnabled)
      demandBridge.dispose()
  }, { flush: 'sync' })
  watch(() => permission.value.uid, () => {
    verification.blocked.clear()
    verification.allowed.clear()
    verification.pending.clear()
    indexProjections.clear()
    demandBridge.dispose()
  }, { flush: 'sync' })
  watch(permission, (next) => {
    if (next.revoked)
      scheduler.revoke((_, state) => retainedGalleryState(state, next.preferences))
    else
      scheduler.clear()
    disposeSources()
  }, { flush: 'sync' })
  onScopeDispose(() => {
    demandBridge.dispose()
    scheduler.dispose()
    disposeSources()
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

  return { permission, states, indexProjections, demandBridge, scheduler, sourcesFor, verification }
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

export function useGalleryRows(store: GalleryList, directory: Directory, filmOpen: Ref<boolean>) {
  const { permission, states, indexProjections, demandBridge, scheduler, sourcesFor, verification } = inject(pageKey)!
  const names = computed(() => galleryFileNames(directory.items.value))
  const preview = shallowRef<string>()
  const revoked = shallowRef(false)
  const indexMode = computed(() => mediaIndexRuntime.enabled.value && mediaIndexRuntime.activeUid.value === directory.account.value)
  const enabled = computed(() => directory.active.value && !!permission.value.uid && permission.value.uid === directory.account.value)
  const scope = computed(() => JSON.stringify([directory.version.value, permission.value.revision]))
  const paused = computed(() => directory.paused.value || !!preview.value)
  const signal = computed(() => AbortSignal.any([directory.signal.value, permission.value.signal]))
  watch(permission, next => revoked.value = store.active && next.revoked, { flush: 'sync' })
  watch(() => store.active, (active) => {
    if (!active && revoked.value) {
      scheduler.clear()
      revoked.value = false
    }
  }, { flush: 'sync' })

  function canResolveFilm(cid: string) {
    if (indexMode.value)
      return true
    const { preferences } = permission.value
    return preferences.nfo ? !!cid : preferences.online
  }

  watch([enabled, scope, revoked, indexMode], ([active, version, stopped, useIndex], _, cleanup) => {
    if (!active || stopped)
      return
    if (useIndex) {
      /** 索引接入模式：仅走统一通用需求接口 openDemand / replace / onResult，严禁旁路旧 resolve */
      const stopIndex = watchEffect(() => {
        const isRecent = store.nav.area === 'recent'
        const inActiveFilterScope = store.nav.area === 'all' && !store.query.keyword
        demandBridge.syncViewport({
          scopeKey: version,
          paused: paused.value,
          fast: directory.fast.value,
          isRecentArea: isRecent,
          inActiveFilterScope,
          visible: directory.visible.value,
          ahead: directory.ahead.value,
        })
      })
      cleanup(() => {
        stopIndex()
        demandBridge.syncViewport({
          scopeKey: version,
          paused: true,
          fast: false,
          isRecentArea: store.nav.area === 'recent',
          inActiveFilterScope: false,
          visible: [],
          ahead: [],
        })
      })
      return
    }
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
        const ahead = index >= visible.length
        const video = file.fc === 1 && file.iv === 1 ? file : undefined
        const cid = getFilesItemParent(file)
        let source = sources.get(cid)
        if (!ahead && video && canResolveFilm(cid)) {
          visibleParents.add(cid)
          if (!source) {
            source = createGallerySources({ cid, history: store.nav.area === 'recent', permission: permission.value, verification, snapshot: cid === store.nav.cid ? snapshot(store) : undefined })
            source.pause(paused.value)
            sources.set(cid, source)
          }
        }
        return {
          id: getFilesItemId(file),
          ahead,
          parentId: cid,
          version: JSON.stringify([cid, file.n, file.sha, file.tu, file.s, file.pc, video?.play_long]),
          hasCover: Boolean(file.u),
          pickCode: video?.pc,
          sha1: video?.sha,
          duration: video?.play_long,
          // 返回目录时复用缓存行，只绑定资料源和视频，避免保留旧页面。
          resolve: !ahead && video && source ? source.resolve.bind(source, video) : undefined,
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
    if (indexMode.value && enabled.value) {
      const projection = indexProjections.get(id)
      const isVideo = file.fc === 1 && file.iv === 1
      const isPending = !projection || projection.status === 'pending' || projection.status === 'absent'
      const indexMessage = projection?.status === 'ambiguous'
        ? '无法确认资料匹配'
        : projection?.status === 'failed' || projection?.status === 'blocked'
          ? '资料暂时不可用'
          : undefined
      return {
        filename: names.value.get(id),
        reserveFilm: isVideo && (isPending || !!projection?.movie),
        movie: projection?.movie,
        source: projection?.source,
        poster: projection?.posterRef && /^(?:https?:|\/|blob:|data:)/.test(projection.posterRef) ? projection.posterRef : undefined,
        pictures: projection?.stillRefs
          .filter(ref => /^(?:https?:|\/|blob:|data:)/.test(ref))
          .map(ref => ({ id: ref, src: ref })),
        message: indexMessage,
        detail: projection?.stale ? '当前展示缓存资料（刷新失败）' : undefined,
        loading: isVideo && isPending ? 3 : 0,
        onViewerChange: open => filmOpen.value = open,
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
