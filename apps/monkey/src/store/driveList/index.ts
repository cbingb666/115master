import type { Share } from '@115master/drive115'
import { Core } from '@115master/drive115'
import { useRouteQuery } from '@vueuse/router'
import { defineStore } from 'pinia'
import { computed, watch } from 'vue'
import { router } from '@/app/router'
import { useDriveList } from '@/hooks/useDriveList'
import { useDriveListMode } from '@/hooks/useDriveListMode'
import { usePathNav } from '@/hooks/useDriveNav'
import { useDriveSelection } from '@/hooks/useDriveSelection'
import { useFilePageSize } from '@/hooks/useFilePageSize'
import { useTagStore } from '@/store/tagList'
import { appLogger } from '@/utils/logger'
import { decodeTagIds, encodeTagIds } from '@/utils/tagFilter'

function virtualPath(cid: string, name: string): Share.Entity.PathItem {
  return { cid, name, aid: '0', pid: '', isp: '', iss: '', fv: '', fvs: '', p_cid: '' }
}

export const useDriveStore = defineStore('drive', () => {
  const query = {
    keyword: useRouteQuery<string>('keyword', '', { mode: 'push' }),
    suffix: useRouteQuery('suffix', ''),
    type: useRouteQuery<string>('type', ''),
    tags: useRouteQuery<string>('tags', ''),
    page: useRouteQuery<number>('page', 1, { transform: Number }),
    size: useFilePageSize(),
  }
  const nav = usePathNav(router)
  const selection = useDriveSelection()
  const labels = useTagStore()
  const mode = useDriveListMode()
  const isSearch = computed(() => nav.area.value === 'search')
  const tagIds = computed(() => decodeTagIds(query.tags.value))
  const tagNames = computed(() => tagIds.value.map(id => (
    labels.tags.find(item => item.id === id)?.name ?? id
  )))

  const list = useDriveList({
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
    },
    onSortError: cause => appLogger.warn(
      '排序保存失败',
      Core.toResult(Core.toDrive115Error(cause)),
    ),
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
    if (query.tags.value)
      return [virtualPath('0', `标签： ${tagNames.value.join('、')}`)]
    if (isSearch.value) {
      const keyword = query.keyword.value.trim()
      return [virtualPath('0', keyword ? `搜索: ${keyword}` : '搜索')]
    }
    if (nav.area.value === 'star')
      return [virtualPath('0', '星标')]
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
    query.page.value = 1
    query.type.value = type
    selection.clear()
  }

  function changeTags(ids: readonly string[]) {
    selection.clear()
    return router.push({
      query: {
        ...router.currentRoute.value.query,
        page: undefined,
        tags: encodeTagIds(ids) || undefined,
      },
    })
  }

  function beginMutation() {
    const commit = list.beginMutation()
    const selected = [...selection.values.value]
    return async (changes: Parameters<typeof commit>[0]) => {
      const applied = await commit(changes)
      if (applied)
        selected.forEach(item => selection.toggle(item, false))
      return applied
    }
  }

  function afterAction() {
    selection.clear()
    return refresh()
  }

  watch(
    [() => query.keyword.value, () => query.tags.value, () => query.size.value, () => mode.value],
    () => {
      selection.clear()
    },
    { flush: 'sync' },
  )
  watch(
    () => query.tags.value,
    (value) => {
      if (value && tagIds.value.some(id => !labels.tags.some(tag => tag.id === id)) && !labels.loading)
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
    query,
    tagIds,
    nav,
    selection,
    items,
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
    loadMore,
    changePage,
    changeSize,
    changeSort,
    changeType,
    changeTags,
    beginMutation,
    afterAction,
  }
})
