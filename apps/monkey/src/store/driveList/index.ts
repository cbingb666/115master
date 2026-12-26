import type { Share } from '@115master/drive115'
import type { InjectionKey, Ref } from 'vue'
import type { Router } from 'vue-router'
import type { DriveEntry } from '@/app/driveHistory'
import type { DriveRatings } from '@/app/driveRatings'
import type { DriveStars } from '@/app/driveStars'
import type { DriveView } from '@/gallery/useDriveView'
import { useStorage } from '@vueuse/core'
import { useRouteQuery } from '@vueuse/router'
import { defineStore } from 'pinia'
import { computed, hasInjectionContext, inject, nextTick, reactive, ref, watch } from 'vue'
import { router as applicationRouter } from '@/app/router'
import { useActivePreference } from '@/hooks/useActivePreference'
import { useDriveList } from '@/hooks/useDriveList'
import { useDriveListMode } from '@/hooks/useDriveListMode'
import { usePathNav } from '@/hooks/useDriveNav'
import { useDriveSelection } from '@/hooks/useDriveSelection'
import { useFilePageSize } from '@/hooks/useFilePageSize'
import { historyAccount, historyProgress } from '@/pages/video/data/historyAccount'
import { historyPrivacy } from '@/pages/video/data/historyPrivacy'
import { useTagStore } from '@/store/tagList'
import { getFilesItemId } from '@/utils/filesItem'
import { appLogger } from '@/utils/logger'
import { decodeTagIds, encodeTagIds } from '@/utils/tagFilter'

function virtualPath(cid: string, name: string): Share.Entity.PathItem {
  return { cid, name, aid: '0', pid: '', isp: '', iss: '', fv: '', fvs: '', p_cid: '' }
}

function state(entry?: DriveEntry, dormant = false, router = applicationRouter) {
  const active = entry?.active ?? ref(!dormant)
  const route = entry?.route ?? computed(() => router.currentRoute.value)
  const fields: { name: string, fallback: string, value: Ref<string> }[] = []
  const pending = new Map<string, string | undefined>()
  let syncing = false
  let scheduled = false
  function write(name: string, value: string | undefined) {
    if (!active.value || syncing)
      return
    pending.set(name, value)
    if (scheduled)
      return
    scheduled = true
    void nextTick(() => {
      scheduled = false
      const changes = [...pending]
      pending.clear()
      if (!active.value || changes.every(([name, value]) => router.currentRoute.value.query[name] === value))
        return
      void router.replace({ query: { ...router.currentRoute.value.query, ...Object.fromEntries(changes) } })
    })
  }
  function field(name: string, fallback: string, push = false) {
    if (!entry)
      return useRouteQuery(name, fallback, { mode: push ? 'push' : 'replace' })
    const value = ref(typeof route.value.query[name] === 'string' ? route.value.query[name] as string : fallback)
    fields.push({ name, fallback, value })
    if (!push) {
      watch(value, next => write(name, next === fallback ? undefined : next), { flush: 'sync' })
      return value
    }
    return computed({
      get: () => value.value,
      set: (next: string) => {
        if (active.value)
          void router.push({ query: { ...router.currentRoute.value.query, [name]: next === fallback ? undefined : next } })
      },
    })
  }
  function preference<T extends string | number>(saved: Ref<T>): Ref<T> {
    return entry ? useActivePreference(saved, active) : saved
  }
  const query = {
    keyword: field('keyword', '', true),
    suffix: field('suffix', ''),
    type: field('type', ''),
    tags: field('tags', ''),
    date: field('date', ''),
    star: field('star', ''),
    page: entry
      ? ref(Math.max(1, Number(route.value.query.page) || 1))
      : useRouteQuery<number>('page', 1, { transform: Number }),
    size: preference<number>(useFilePageSize()),
  }
  if (entry) {
    watch(query.page, page => write('page', page === 1 ? undefined : String(page)), { flush: 'sync' })
    watch(route, (current) => {
      syncing = true
      pending.clear()
      fields.forEach(({ name, fallback, value }) => {
        value.value = typeof current.query[name] === 'string' ? current.query[name] as string : fallback
      })
      query.page.value = Math.max(1, Number(current.query.page) || 1)
      syncing = false
    }, { flush: 'sync' })
  }
  const nav = usePathNav(entry ? { currentRoute: entry.route } : router)
  const selection = useDriveSelection()
  const labels = useTagStore()
  const mode = preference<'pagination' | 'infinite'>(useDriveListMode())
  const viewType = useStorage<DriveView>('115Master_drive_view_type', 'card')
  const isSearch = computed(() => nav.area.value === 'search')
  const tagIds = computed(() => decodeTagIds(query.tags.value).filter(id => !labels.deletedIds.has(id)))
  const tagNames = computed(() => tagIds.value.map(id => (
    labels.tags.find(item => item.id === id)?.name ?? id
  )))

  const list = useDriveList({
    active,
    source: {
      area: nav.area,
      cid: nav.cid,
      search: isSearch,
    },
    page: query.page,
    size: query.size,
    mode,
    filter: {
      keyword: query.keyword,
      suffix: query.suffix,
      type: query.type,
      tags: tagIds,
      date: query.date,
      star: query.star,
    },
    onSortError: () => appLogger.warn('排序保存失败'),
  })

  const items = list.items
  const loading = list.loading
  const refreshing = list.refreshing
  const loadingMore = list.loadingMore
  const error = list.error
  const moreError = list.moreError
  const total = list.total
  const order = list.order
  const asc = list.asc
  const fc_mix = list.fcMix
  const pageCount = list.pageCount
  const hasMore = list.hasMore

  const path = computed((): Share.Entity.PathItem[] => {
    if (isSearch.value) {
      const keyword = query.keyword.value.trim()
      return [virtualPath('0', keyword ? `搜索: ${keyword}` : '搜索')]
    }
    if (tagIds.value.length > 0)
      return [virtualPath('0', `标签： ${tagNames.value.join('、')}`)]
    if (nav.area.value === 'star')
      return [virtualPath('0', '收藏')]
    return list.path.value
  })
  const prevLevel = computed(() => path.value[path.value.length - 2])

  const refresh = list.refresh
  const loadMore = list.loadMore
  const changePage = list.changePage
  const changeSize = list.changeSize
  const changeSort = list.changeSort

  function changeType(type: string) {
    if (query.type.value === type)
      return
    selection.clear()
    if (entry) {
      void router.replace({ query: { ...router.currentRoute.value.query, page: undefined, type: type || undefined } })
      return
    }
    query.page.value = 1
    query.type.value = type
  }

  function changeTags(ids: readonly string[]) {
    const next = ids.filter(id => !labels.deletedIds.has(id))
    if (query.star.value === '1' && next.length > 0)
      return Promise.resolve(false)
    selection.clear()
    return router.push({
      query: {
        ...router.currentRoute.value.query,
        page: undefined,
        tags: encodeTagIds(next) || undefined,
      },
    })
  }

  function changeStar(enabled: boolean) {
    if (nav.area.value !== 'all' || (enabled && tagIds.value.length > 0) || (query.star.value === '1') === enabled)
      return Promise.resolve(false)
    selection.clear()
    return router.replace({
      query: {
        ...router.currentRoute.value.query,
        page: undefined,
        star: enabled ? '1' : undefined,
      },
    })
  }

  function clearFilters(key?: 'type' | 'tags' | 'suffix' | 'date' | 'star') {
    selection.clear()
    return router.push({
      query: {
        ...router.currentRoute.value.query,
        page: undefined,
        ...Object.fromEntries((key ? [key] : ['type', 'tags', 'suffix', 'date', 'star']).map(key => [key, undefined])),
      },
    })
  }

  function beginMutation() {
    const commit = list.beginMutation()
    const selectedIds = new Set(selection.values.value.map(getFilesItemId))
    return async (changes: Parameters<typeof commit>[0]) => {
      const applied = await commit(changes)
      if (applied)
        selection.batch({ add: [], remove: selection.values.value.filter(item => selectedIds.has(getFilesItemId(item))) })
      return applied
    }
  }

  function beginRefresh(...args: Parameters<typeof list.beginRefresh>) {
    const refresh = list.beginRefresh(...args)
    return async () => {
      const applied = await refresh()
      if (applied)
        selection.clear()
      return applied
    }
  }

  if (entry) {
    const watched = new Map<string, NonNullable<typeof historyProgress.value>>()
    watch(historyProgress, (progress) => {
      if (!progress)
        watched.clear()
      else if (!active.value && progress.uid === historyAccount.value?.uid)
        watched.set(progress.pickCode, progress)
    }, { flush: 'sync' })
    watch(active, (visible) => {
      if (!visible || !watched.size)
        return
      const account = historyAccount.value
      if (account && !account.signal.aborted && !loading.value && !refreshing.value && !loadingMore.value) {
        const privacy = historyPrivacy(account)
        const changes = items.value.flatMap((item) => {
          const progress = watched.get(item.pc)
          if (!progress || progress.uid !== account.uid || item.fc !== 1 || !item.iv || privacy.hidden({ fid: item.fid, pickCode: item.pc }))
            return []
          const seconds = progress.done ? item.play_long : progress.seconds
          return seconds === item.current_time ? [] : [{ id: item.fid, patch: { current_time: seconds } }]
        })
        if (changes.length)
          void list.beginMutation()(changes)
      }
      watched.clear()
    })
  }

  function applyRating({ ids, score }: DriveRatings) {
    const affected = new Set(ids)
    if (loading.value || refreshing.value || loadingMore.value || items.value.some(item => affected.has(getFilesItemId(item))))
      return list.beginMutation()(ids.map(id => ({ id, patch: { score } })))
  }

  function applyStars({ ids, starred }: DriveStars) {
    if (active.value)
      return
    const affected = new Set(ids)
    if (nav.area.value === 'star' || query.star.value === '1' || items.value.some(item => affected.has(getFilesItemId(item))))
      return list.beginMutation()(ids.map(id => ({ id, patch: { m: starred ? 1 : 0 } })))
  }

  watch(items, (items) => {
    if (!selection.count.value)
      return
    const current = new Map(items.map(item => [getFilesItemId(item), item]))
    const selected = selection.values.value
    const rebound = selected.flatMap((item) => {
      const next = current.get(getFilesItemId(item))
      return next?.n === item.n ? [next] : []
    })
    if (rebound.length !== selected.length || rebound.some((item, index) => item !== selected[index]))
      selection.selectAll(rebound)
  }, { flush: 'sync' })

  watch(
    [query.keyword, query.tags, query.type, query.suffix, query.star, query.page, query.size, mode],
    () => {
      selection.clear()
    },
    { flush: 'sync' },
  )
  watch(
    () => query.tags.value,
    (value) => {
      if (active.value && value && tagIds.value.some(id => !labels.tags.some(tag => tag.id === id)) && !labels.loading)
        labels.load()
    },
    { immediate: true },
  )
  watch(
    [nav.cid, nav.area],
    () => {
      selection.clear()
    },
    { flush: 'sync' },
  )

  return {
    active,
    route,
    viewType,
    beginRefresh,
    query,
    tagIds,
    tagNames,
    nav,
    selection,
    items,
    createImagePreviewSource: list.createImagePreviewSource,
    loading,
    refreshing,
    loadingMore,
    error,
    moreError,
    total,
    order,
    asc,
    fc_mix,
    path,
    prevLevel,
    isSearch,
    pageCount,
    hasMore,
    mode,
    refresh,
    locateFile: list.locateFile,
    loadMore,
    changePage,
    changeSize,
    changeSort,
    changeType,
    changeTags,
    changeStar,
    clearFilters,
    beginMutation,
    applyRating,
    applyStars,
    applyMove: list.applyMove,
    beginMove: list.beginMutation,
  }
}

/** 独立会话只在创建时读取偏好，历史页面不跟随当前 URL。 */
export function createDriveSession(entry?: DriveEntry, router: Router = applicationRouter) {
  return reactive(state(entry, !entry, router))
}

export type DriveStore = ReturnType<typeof createDriveSession>
export const driveStoreKey: InjectionKey<DriveStore> = Symbol('driveSession')
const legacy = defineStore('drive', () => state())

export function useDriveStore(): DriveStore {
  return (hasInjectionContext() ? inject(driveStoreKey, undefined) : undefined) ?? legacy()
}
