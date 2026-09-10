import type { Share } from '@115master/drive115'
import type { MaybeRefOrGetter, Ref } from 'vue'
import type { DriveListPage } from './query'
import type { DriveListMode } from '@/hooks/useDriveListMode'
import { Core } from '@115master/drive115'
import { isEqual } from 'lodash'
import { computed, nextTick, onScopeDispose, shallowRef, toValue, watch } from 'vue'
import { drive115 } from '@/utils/drive115Instance'
import { getFilesItemId } from '@/utils/filesItem'
import { appLogger } from '@/utils/logger'
import { encodeTagIds } from '@/utils/tagFilter'
import { fetchDriveListPage, mergeDriveListPages } from './query'

export interface DriveListChange {
  id: string
  patch?: Partial<Share.Entity.FilesItem>
  remove?: boolean
  destination?: string
}

type Input<T> = MaybeRefOrGetter<T>

interface DriveListSource {
  area: Input<string>
  cid: Input<string>
  search?: Input<boolean>
}

interface DriveListFilter {
  keyword?: Input<string>
  suffix?: Input<string>
  type?: Input<string>
  tags?: Input<readonly string[]>
  fc?: Input<string | number>
  nf?: Input<string>
}

interface UseDriveListOptions {
  source: DriveListSource
  page: Ref<number>
  size: Ref<number>
  mode?: Input<DriveListMode>
  filter?: DriveListFilter
  onSortError?: (cause: unknown) => void
}

function read<T>(value: Input<T> | undefined, fallback: T): T {
  return value === undefined ? fallback : toValue(value)
}

export function useDriveList(options: UseDriveListOptions) {
  const requested = shallowRef<{
    order?: Share.Base.Sorter['o']
    asc?: Share.Base.Sorter['asc']
    fcMix?: Share.Base.Sorter['fc_mix']
  }>({})
  const request = computed(() => ({
    area: toValue(options.source.area) || 'all',
    cid: toValue(options.source.cid) || '0',
    page: Math.max(1, options.page.value),
    size: Math.max(1, options.size.value),
    search: read(options.source.search, false),
    keyword: read(options.filter?.keyword, '').trim(),
    suffix: read(options.filter?.suffix, ''),
    type: read(options.filter?.type, ''),
    tags: encodeTagIds(read(options.filter?.tags, [])),
    fc: String(read(options.filter?.fc, '')),
    nf: read(options.filter?.nf, ''),
    order: requested.value.order ?? '',
    asc: requested.value.asc ?? 0,
    fcMix: requested.value.fcMix ?? 0,
  }))
  const mode = computed(() => read(options.mode, 'pagination'))

  const page = shallowRef<DriveListPage>()
  const pages = shallowRef<DriveListPage[]>([])
  const fault = shallowRef<Core.Drive115Error>()
  const moreFault = shallowRef<Core.Drive115Error>()
  const loading = shallowRef(false)
  const refreshing = shallowRef(false)
  const loadingMore = shallowRef(false)
  let controller: AbortController | undefined
  let moreController: AbortController | undefined
  let generation = 0
  let disposed = false
  const stale = shallowRef<number>()
  let task: Promise<boolean> = Promise.resolve(false)

  const pageData = computed(() => page.value)
  const infiniteData = computed(() => mergeDriveListPages(pages.value))
  const normalized = computed(() => mode.value === 'infinite' ? infiniteData.value : pageData.value)
  const items = computed(() => normalized.value?.items ?? [])
  const error = computed(() => fault.value && !normalized.value ? fault.value : null)
  const moreError = computed(() => mode.value === 'infinite' ? moreFault.value ?? null : null)
  const hasMore = computed(() => {
    if (mode.value !== 'infinite')
      return false
    if (stale.value !== undefined)
      return true
    const last = pages.value[pages.value.length - 1]
    return !!last && last.page * last.size < last.total
  })
  const total = computed(() => normalized.value?.total ?? 0)
  const order = computed(() => normalized.value?.order ?? requested.value.order)
  const asc = computed(() => normalized.value?.asc ?? requested.value.asc)
  const fcMix = computed(() => normalized.value?.fcMix ?? requested.value.fcMix)
  const path = computed(() => normalized.value?.path ?? [])
  const pageCount = computed(() => Math.ceil(total.value / options.size.value))

  async function fetchPage(input: typeof request.value, signal: AbortSignal) {
    try {
      return await fetchDriveListPage(input, signal)
    }
    catch (cause) {
      if (signal.aborted || !Core.toDrive115Error(cause).retryable)
        throw cause
      return fetchDriveListPage(input, signal)
    }
  }

  async function load(reset: boolean, from = 1) {
    const current = request.value
    const currentMode = mode.value
    const token = ++generation
    controller?.abort()
    moreController?.abort()
    loadingMore.value = false
    const active = new AbortController()
    controller = active
    fault.value = undefined
    moreFault.value = undefined

    if (reset) {
      stale.value = undefined
      page.value = undefined
      pages.value = []
    }
    loading.value = normalized.value === undefined
    refreshing.value = !loading.value

    try {
      const numbers = currentMode === 'infinite'
        ? reset || pages.value.length === 0 ? [1] : pages.value.map(value => value.page).filter(number => number >= from)
        : [current.page]
      const result = await Promise.all(numbers.map(number => fetchPage({ ...current, page: number }, active.signal)))
      if (token !== generation || active.signal.aborted)
        return false
      const existing = new Map(items.value.map(item => [getFilesItemId(item), item]))
      const reconciled = result.map(data => ({
        ...data,
        items: data.items.map((item) => {
          const previous = existing.get(getFilesItemId(item))
          return previous && isEqual(previous, item) ? previous : item
        }),
      }))
      if (currentMode === 'infinite')
        pages.value = [...pages.value.filter(value => value.page < from), ...reconciled]
      else
        page.value = reconciled[0]
      stale.value = undefined
      return true
    }
    catch (cause) {
      if (token !== generation || active.signal.aborted)
        return false
      fault.value = Core.toDrive115Error(cause)
      if (stale.value !== undefined)
        moreFault.value = fault.value
      appLogger.warn(current.search ? '文件搜索失败' : '文件列表加载失败', Core.toResult(fault.value))
      return false
    }
    finally {
      if (token === generation) {
        loading.value = false
        refreshing.value = false
      }
    }
  }

  /** 捕获操作所属视图，异步完成后不把结果写入另一目录。 */
  function beginMutation() {
    const origin = request.value
    const layout = mode.value
    return async (changes: DriveListChange[]) => {
      if (disposed || origin !== request.value || layout !== mode.value)
        return false
      if (changes.length === 0)
        return true
      const updates = new Map(changes.map((change) => {
        const patch = change.destination === undefined
          ? change.patch
          : { ...change.patch, pid: change.destination }
        const remove = change.remove
          || (origin.area === 'star' && !origin.search && !origin.tags && patch?.m !== undefined && Number(patch.m) === 0)
          || (patch?.fl !== undefined && !!origin.tags && origin.tags.split(',').some(id => !patch.fl!.some(tag => tag.id === id)))
          || (change.destination !== undefined && origin.area === 'all' && !origin.search && !origin.tags && change.destination !== origin.cid)
        return [change.id, { ...change, patch, remove }] as const
      }))
      const removed = new Set(items.value.filter(item => updates.get(getFilesItemId(item))?.remove).map(getFilesItemId))
      const incomplete = total.value > items.value.length
      const affected = layout === 'infinite'
        ? pages.value.find(data => data.items.some(item => removed.has(getFilesItemId(item))))?.page
        : page.value?.page
      const sorted = changes.some(change => change.patch?.is_top !== undefined
        || (change.patch?.n !== undefined && order.value === 'file_name'))
      /** 搜索匹配与跨目录搜索范围由服务端决定，不能用字符串包含模拟。 */
      const uncertain = changes.some(change => (change.patch?.n !== undefined && !!origin.keyword)
        || (change.destination !== undefined && origin.cid !== '0' && (origin.search || !!origin.tags || origin.area === 'star')))
      const pending = loading.value || refreshing.value
      const remoteSort = sorted && (incomplete || order.value === 'file_name' || order.value === 'user_otime')
      generation++
      controller?.abort()
      moreController?.abort()
      loading.value = false
      refreshing.value = false
      loadingMore.value = false
      function update(data: DriveListPage): DriveListPage {
        return {
          ...data,
          total: Math.max(0, data.total - removed.size),
          path: data.path.map((item) => {
            const name = updates.get(item.cid)?.patch?.n
            return name === undefined ? item : { ...item, name }
          }),
          items: data.items.filter(item => !removed.has(getFilesItemId(item))).map((item) => {
            const change = updates.get(getFilesItemId(item))
            return change?.patch
              ? {
                  ...item,
                  ...change.patch,
                  ...(change.patch.n !== undefined && {
                    ns: change.patch.n.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
                  }),
                } as Share.Entity.FilesItem
              : item
          }),
        }
      }
      if (page.value)
        page.value = update(page.value)
      pages.value = pages.value.map(update)
      if (sorted && !remoteSort) {
        const sortedItems = [...items.value].sort((a, b) => {
          const top = Number(b.is_top === 1) - Number(a.is_top === 1)
          const folder = fcMix.value === 0 ? a.fc - b.fc : 0
          const field = order.value === 'file_size' ? 's' : order.value === 'user_utime' ? 'tu' : 't'
          return top || folder || (Number(a[field]) - Number(b[field])) * (asc.value === 1 ? 1 : -1)
        })
        if (layout === 'infinite')
          pages.value = pages.value.map((data, index) => ({ ...data, items: sortedItems.slice(index * origin.size, (index + 1) * origin.size) }))
        else if (page.value)
          page.value = { ...page.value, items: sortedItems }
      }
      const overflow = layout === 'pagination' && options.page.value > Math.max(1, pageCount.value)
      if (!overflow && (pending || uncertain || remoteSort || (removed.size > 0 && incomplete) || stale.value !== undefined)) {
        stale.value = Math.min(stale.value ?? Infinity, pending || uncertain || remoteSort ? 1 : affected ?? 1)
        await load(false, stale.value)
      }
      if (disposed || origin !== request.value || layout !== mode.value)
        return false
      if (layout === 'pagination' && options.page.value > Math.max(1, pageCount.value)) {
        options.page.value = Math.max(1, pageCount.value)
        await nextTick()
        await task
      }
      return true
    }
  }

  function refresh() {
    task = load(false)
    return task
  }

  async function loadMore(): Promise<boolean> {
    if (stale.value !== undefined && !loading.value && !refreshing.value) {
      if (!await load(false, stale.value))
        return false
    }
    const last = pages.value[pages.value.length - 1]
    if (mode.value !== 'infinite' || !last || !hasMore.value || loading.value || refreshing.value || loadingMore.value)
      return false
    const token = generation
    moreController?.abort()
    const active = new AbortController()
    moreController = active
    loadingMore.value = true
    moreFault.value = undefined
    try {
      const result = await fetchPage({ ...request.value, page: last.page + 1 }, active.signal)
      if (token !== generation || active.signal.aborted)
        return false
      pages.value = [...pages.value, result]
      return true
    }
    catch (cause) {
      if (token !== generation || active.signal.aborted)
        return false
      moreFault.value = Core.toDrive115Error(cause)
      appLogger.warn(request.value.search ? '文件搜索失败' : '文件列表加载失败', Core.toResult(moreFault.value))
      return false
    }
    finally {
      if (token === generation)
        loadingMore.value = false
    }
  }

  function changePage(page: number) {
    if (page !== options.page.value)
      options.page.value = page
  }

  function changeSize(size: number) {
    if (size === options.size.value)
      return
    options.size.value = size
    options.page.value = 1
  }

  async function changeSort(
    order: Share.Base.Sorter['o'],
    asc: Share.Base.Sorter['asc'],
    fcMix: Share.Base.Sorter['fc_mix'],
  ) {
    if (request.value.search)
      return false
    const cid = request.value.cid
    if (!request.value.tags) {
      try {
        await drive115.file.setFilesOrder({
          file_id: cid,
          user_order: order ?? '',
          user_asc: asc ?? 1,
          fc_mix: fcMix ?? 0,
        })
      }
      catch (cause) {
        if (!options.onSortError)
          throw cause
        options.onSortError(cause)
      }
    }

    requested.value = { order, asc, fcMix }
    options.page.value = 1
    await nextTick()
    return task
  }

  watch(
    [
      () => request.value.area,
      () => request.value.cid,
      () => request.value.search,
      () => request.value.keyword,
      () => request.value.tags,
      () => request.value.suffix,
      () => request.value.type,
      () => request.value.fc,
      () => request.value.nf,
      () => request.value.size,
      mode,
    ],
    () => {
      options.page.value = 1
    },
    { flush: 'sync' },
  )
  watch(
    [() => request.value.area, () => request.value.cid],
    () => {
      requested.value = {}
    },
    { flush: 'sync' },
  )
  watch([request, mode], () => {
    task = load(true)
  }, { immediate: true })
  onScopeDispose(() => {
    disposed = true
    generation++
    controller?.abort()
    moreController?.abort()
  })

  return {
    items,
    loading,
    refreshing,
    loadingMore,
    error,
    moreError,
    hasMore,
    total,
    order,
    asc,
    fcMix,
    path,
    pageCount,
    beginMutation,
    refresh,
    loadMore,
    changePage,
    changeSize,
    changeSort,
  }
}
