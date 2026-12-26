import type { Api, Core, Share } from '@115master/drive115'
import type { MaybeRefOrGetter, Ref } from 'vue'
import type { ReadDrivePage } from './favoriteTimePages'
import type { ImagePreviewSource } from './imagePreviewSource'
import type { DriveListOrder, DriveListPage, DriveListRequest } from './queryCore'
import type { DriveMove } from '@/app/driveMoves'
import type { DriveListClient } from '@/components/FileBroswer/runtime'
import type { DriveListMode } from '@/hooks/useDriveListMode'
import { toDrive115Error } from '@115master/drive115/offline-web'
import { isEqual } from 'lodash'
import { computed, nextTick, onScopeDispose, shallowRef, toValue, watch } from 'vue'
import { getFilesItemId } from '@/utils/filesItem'
import { appLogger } from '@/utils/logger'
import { encodeTagIds } from '@/utils/tagFilter'
import { createFavoriteTimePages } from './favoriteTimePages'
import { fetchDriveListPageWithClient, mergeDriveListPages } from './queryCore'

export interface DriveListChange {
  id: string
  patch?: Partial<Share.Entity.FilesItem>
  remove?: boolean
  destination?: string
}

type Input<T> = MaybeRefOrGetter<T>

export interface DriveListSource {
  area: Input<string>
  cid: Input<string>
  search?: Input<boolean>
}

export interface DriveListFilter {
  keyword?: Input<string>
  suffix?: Input<string>
  type?: Input<string>
  tags?: Input<readonly string[]>
  fc?: Input<string | number>
  nf?: Input<string>
  date?: Input<string>
  star?: Input<string>
}

export interface UseDriveListOptions {
  source: DriveListSource
  page: Ref<number>
  size: Ref<number>
  mode?: Input<DriveListMode>
  /** 失活后冻结已有结果；首次请求可续接，重新激活时补查已确认的变更。 */
  active?: Input<boolean>
  filter?: DriveListFilter
  onSortError?: (cause: unknown) => void
}

export interface UseDriveListCoreOptions extends UseDriveListOptions {
  client: DriveListClient
  scheduleFavoriteRead?: (task: (signal: AbortSignal) => Promise<DriveListPage>, signal: AbortSignal) => Promise<DriveListPage>
  createPreview?: (options: {
    request: DriveListRequest
    pages: DriveListPage[]
    readPage?: ReadDrivePage
    startItem: Share.Entity.FilesItem
    onDispose: () => void
  }) => ImagePreviewSource
  clearPreviewCache?: () => void
}

function read<T>(value: Input<T> | undefined, fallback: T): T {
  return value === undefined ? fallback : toValue(value)
}

function directoryKey(request: DriveListRequest) {
  return JSON.stringify([request.area, request.cid])
}

const sortWrites = new Map<string, Promise<void>>()

async function saveSort(
  client: Pick<DriveListClient, 'setFilesOrder'>,
  params: Api.FileApi.Req.PostFilesOrder,
) {
  const cid = params.file_id
  const previous = sortWrites.get(cid)
  const save = async () => client.setFilesOrder(params)
  const write = previous ? previous.then(save) : save()
  const settled = write.then(() => {}, () => {})
  sortWrites.set(cid, settled)
  try {
    await write
  }
  finally {
    if (sortWrites.get(cid) === settled)
      sortWrites.delete(cid)
  }
}

export function useDriveListCore(options: UseDriveListCoreOptions) {
  const { client } = options
  const requested = shallowRef<{
    order?: DriveListOrder
    asc?: Share.Base.Sorter['asc']
    fcMix?: Share.Base.Sorter['fc_mix']
  }>({})
  const request = computed<DriveListRequest>((previous) => {
    const area = toValue(options.source.area) || 'all'
    const search = read(options.source.search, false)
    const tags = encodeTagIds(read(options.filter?.tags, []))
    const favorite = area === 'star' && !search && !tags
    const order = requested.value.order ?? (favorite ? 'star_time' : '')
    const current = {
      area,
      cid: toValue(options.source.cid) || '0',
      page: Math.max(1, options.page.value),
      size: Math.max(1, options.size.value),
      search,
      keyword: read(options.filter?.keyword, '').trim(),
      suffix: read(options.filter?.suffix, ''),
      type: read(options.filter?.type, ''),
      tags,
      fc: String(read(options.filter?.fc, '')),
      nf: read(options.filter?.nf, ''),
      date: read(options.filter?.date, ''),
      star: read(options.filter?.star, ''),
      order: order === 'star_time' && !favorite ? '' : order,
      asc: requested.value.asc ?? 0,
      fcMix: requested.value.fcMix ?? 0,
    }
    return previous && isEqual(previous, current) ? previous : current
  })
  const mode = computed(() => read(options.mode, 'pagination'))
  const enabled = computed(() => read(options.active, true))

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
  let activation = 0
  const favoriteVisit = shallowRef(0)
  let sortIntent = 0
  let disposed = false
  const stale = shallowRef<number>()
  const pendingRevalidations = new Map<string, symbol>()
  let task: Promise<boolean> = Promise.resolve(false)
  let repair: number | undefined
  const previews = new Set<ImagePreviewSource>()
  let favoritePages: { query: Omit<DriveListRequest, 'page'>, read: ReadDrivePage } | undefined

  function readFavoritePage(input: DriveListRequest) {
    const { page: _page, ...query } = input
    if (!favoritePages || !isEqual(query, favoritePages.query)) {
      favoritePages = {
        query,
        read: createFavoriteTimePages(input.size, input.asc === 1 ? 1 : 0, input.fcMix === 1 ? 1 : 0, (page, signal) => {
          const read = (active: AbortSignal) =>
            fetchDriveListPageWithClient(client, { ...input, page }, active, { singleEndpoint: true })
          return options.scheduleFavoriteRead ? options.scheduleFavoriteRead(read, signal) : read(signal)
        }),
      }
    }
    return favoritePages.read
  }

  function disposePreviews() {
    previews.forEach(source => source.dispose())
    options.clearPreviewCache?.()
  }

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
  const order = computed(() => {
    if (request.value.area === 'star' && request.value.order)
      return request.value.order as DriveListOrder
    const current = normalized.value?.order
    if (request.value.area === 'star' && current === 'star_time' && request.value.order !== current)
      return undefined
    return current ?? (request.value.order || undefined) as DriveListOrder
  })
  const asc = computed(() => request.value.area === 'star' && request.value.order
    ? request.value.asc as Share.Base.Sorter['asc']
    : normalized.value?.asc ?? requested.value.asc)
  const fcMix = computed(() => normalized.value?.fcMix ?? requested.value.fcMix)
  const path = computed(() => normalized.value?.path ?? [])
  const pageCount = computed(() => Math.ceil(total.value / options.size.value))

  function createImagePreviewSource(startItem: Share.Entity.FilesItem) {
    if (disposed || !enabled.value || !options.createPreview)
      throw new Error('列表已关闭，请重新打开')
    const source = options.createPreview({
      request: { ...request.value, order: order.value ?? request.value.order, asc: asc.value ?? request.value.asc, fcMix: fcMix.value ?? request.value.fcMix },
      pages: mode.value === 'infinite' ? pages.value : page.value ? [page.value] : [],
      readPage: request.value.order === 'star_time' ? readFavoritePage(request.value) : undefined,
      startItem,
      onDispose: () => previews.delete(source),
    })
    previews.add(source)
    return source
  }

  async function fetchPage(input: typeof request.value, signal: AbortSignal) {
    if (input.order === 'star_time')
      return readFavoritePage(input)(input.page, signal)
    favoritePages = undefined
    const session = activation
    try {
      return await fetchDriveListPageWithClient(client, input, signal)
    }
    catch (cause) {
      if (signal.aborted || !enabled.value || session !== activation || !toDrive115Error(cause).retryable)
        throw cause
      return fetchDriveListPageWithClient(client, input, signal)
    }
  }

  function trimEmptyTail(list: DriveListPage[]) {
    while (list.length > 1) {
      const last = list[list.length - 1]!
      if (last.items.length || (last.page - 1) * last.size < last.total)
        break
      list.pop()
    }
    return list
  }

  async function load(reset: boolean, from = 1, reason: 'read' | 'move' = 'read') {
    if (disposed || (!enabled.value && reason === 'read'))
      return false
    disposePreviews()
    const current = reason === 'move'
      ? { ...request.value, order: order.value ?? request.value.order, asc: asc.value ?? request.value.asc, fcMix: fcMix.value ?? request.value.fcMix }
      : request.value
    const favoriteTime = current.order === 'star_time'
    if (!reset) {
      favoritePages = undefined
      if (favoriteTime)
        from = 1
    }
    const key = directoryKey(current)
    const revalidation = pendingRevalidations.get(key)
    if (revalidation)
      from = 1
    const currentMode = mode.value
    const token = ++generation
    repair = reason === 'move' ? token : undefined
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
    loading.value = reason === 'read' && normalized.value === undefined
    refreshing.value = reason === 'read' && !loading.value

    try {
      const numbers = currentMode === 'infinite'
        ? reset || pages.value.length === 0 ? [1] : pages.value.map(value => value.page).filter(number => number >= from)
        : [current.page]
      const result: DriveListPage[] = []
      if (favoriteTime) {
        for (const number of numbers)
          result.push(await fetchPage({ ...current, page: number }, active.signal))
      }
      else {
        result.push(...await Promise.all(numbers.map(number => fetchPage({ ...current, page: number }, active.signal))))
      }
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
        pages.value = trimEmptyTail([...pages.value.filter(value => value.page < from), ...reconciled])
      else
        page.value = reconciled[0]
      stale.value = undefined
      if (revalidation && pendingRevalidations.get(key) === revalidation)
        pendingRevalidations.delete(key)
      return true
    }
    catch (cause) {
      if (token !== generation || active.signal.aborted)
        return false
      fault.value = toDrive115Error(cause)
      if (stale.value !== undefined)
        moreFault.value = fault.value
      appLogger.warn(current.search ? '文件搜索失败' : '文件列表加载失败')
      return false
    }
    finally {
      if (token === generation) {
        repair = undefined
        loading.value = false
        refreshing.value = false
      }
    }
  }

  function captureView() {
    const origin = request.value
    const layout = mode.value
    const session = activation
    const isCurrent = () => !disposed && enabled.value && session === activation && origin === request.value && layout === mode.value
    return { origin, layout, isCurrent }
  }

  /** 捕获操作所属视图，异步完成后不把结果写入另一目录。 */
  function beginMutation() {
    const { origin, layout, isCurrent } = captureView()
    return async (changes: DriveListChange[]) => {
      if (!isCurrent()) {
        if (changes.length > 0)
          void revalidateAfterWrite(origin)
        return false
      }
      if (changes.length === 0)
        return true
      const updates = new Map(changes.map((change) => {
        const patch = change.destination === undefined
          ? change.patch
          : { ...change.patch, pid: change.destination }
        const remove = change.remove
          || (((origin.area === 'star' && !origin.search && !origin.tags) || origin.star === '1') && patch?.m !== undefined && Number(patch.m) === 0)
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
      const remoteSort = sorted && (origin.order === 'star_time' || incomplete || order.value === 'file_name' || order.value === 'user_otime')
      disposePreviews()
      favoritePages = undefined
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
      pages.value = trimEmptyTail(pages.value.map(update))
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
        if (!await load(false, stale.value) && !isCurrent())
          void revalidateAfterWrite(origin)
      }
      if (!isCurrent())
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

  function revalidateAfterWrite(origin: DriveListRequest) {
    if (disposed)
      return Promise.resolve(false)
    const key = directoryKey(origin)
    pendingRevalidations.set(key, Symbol('accepted drive write'))
    return enabled.value && key === directoryKey(request.value) ? refresh() : Promise.resolve(false)
  }

  /** 同步已确认的目标目录变更，与当前页面的交互资格分开。 */
  async function applyMove(move: DriveMove) {
    if (disposed || request.value.cid !== move.destination)
      return
    const known = new Set(items.value.map(getFilesItemId))
    const added = move.items.filter(item => !known.has(getFilesItemId(item))).map(item => ({
      ...item,
      pid: move.destination,
      ...(item.fc === 1 && { cid: move.destination }),
    }))
    const data = normalized.value
    const removed = move.removed && known.has(move.removed) ? 1 : 0
    const incomplete = !data || data.total > items.value.length
    if (added.length === 0 && !removed && !(move.removed && incomplete))
      return
    const filtered = request.value.area !== 'all' || request.value.search || request.value.tags || request.value.keyword
      || request.value.type || request.value.suffix || request.value.fc || request.value.nf || request.value.date || request.value.star
    if (filtered || !data || incomplete || order.value === 'file_name' || order.value === 'user_otime'
      || (mode.value === 'pagination' && items.value.length + added.length > request.value.size)) {
      stale.value = 1
      await load(false, 1, 'move')
      return
    }
    disposePreviews()
    generation++
    controller?.abort()
    moreController?.abort()
    loading.value = false
    refreshing.value = false
    loadingMore.value = false
    stale.value = undefined
    const sorted = [...items.value.filter(item => getFilesItemId(item) !== move.removed), ...added].sort((a, b) => {
      const top = Number(b.is_top === 1) - Number(a.is_top === 1)
      const folder = fcMix.value === 0 ? a.fc - b.fc : 0
      const field = order.value === 'file_size' ? 's' : order.value === 'user_utime' ? 'tu' : 't'
      return top || folder || (Number(a[field]) - Number(b[field])) * (asc.value === 1 ? 1 : -1)
    })
    const total = data.total + added.length - removed
    if (mode.value === 'infinite') {
      pages.value = Array.from({ length: Math.max(1, Math.ceil(sorted.length / data.size)) }, (_, index) => ({
        ...data,
        total,
        page: index + 1,
        items: sorted.slice(index * data.size, (index + 1) * data.size),
      }))
    }
    else {
      page.value = { ...data, total, items: sorted }
    }
  }

  function beginRefresh({ activeOnly = false } = {}) {
    const { origin, isCurrent } = captureView()
    return async () => {
      if (activeOnly)
        return isCurrent() && await refresh() && isCurrent()
      const current = isCurrent()
      const validation = revalidateAfterWrite(origin)
      return current && await validation && isCurrent()
    }
  }

  async function loadMore(): Promise<boolean> {
    if (!enabled.value)
      return false
    const session = activation
    if (stale.value !== undefined && !loading.value && !refreshing.value) {
      if (!await load(false, stale.value))
        return false
    }
    const last = pages.value[pages.value.length - 1]
    if (!enabled.value || session !== activation || mode.value !== 'infinite' || !last || !hasMore.value || loading.value || refreshing.value || loadingMore.value)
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
      moreFault.value = toDrive115Error(cause)
      appLogger.warn(request.value.search ? '文件搜索失败' : '文件列表加载失败')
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

  async function locateFile(id: string, signal: AbortSignal, kind: 'file' | 'folder' = 'file') {
    const { origin, layout, isCurrent } = captureView()
    const valid = () => !signal.aborted && isCurrent()
    const matches = (item: Share.Entity.FilesItem) => kind === 'file'
      ? item.fc === 1 && item.fid === id
      : item.fc === 0 && item.cid === id
    if (!valid() || origin.area !== 'all' || origin.search)
      return false
    if (items.value.some(matches))
      return true
    if (layout === 'infinite') {
      while (valid() && hasMore.value) {
        const count = items.value.length
        if (!await loadMore() || !valid() || count === items.value.length)
          return false
        if (items.value.some(matches))
          return true
      }
      return false
    }
    const size = 1000
    const count = total.value
    if (count <= origin.size)
      return false
    for (let offset = 0; offset < count && valid(); offset += size) {
      const result = await fetchDriveListPageWithClient(client, { ...origin, size, page: offset / size + 1 }, signal)
      if (!valid())
        return false
      const index = result.items.findIndex(matches)
      if (index >= 0) {
        changePage(1 + Math.floor((offset + index) / origin.size))
        return true
      }
      if (result.items.length < size)
        break
    }
    return false
  }

  function changeSize(size: number) {
    if (size === options.size.value)
      return
    options.size.value = size
    options.page.value = 1
  }

  async function changeSort(
    order: DriveListOrder,
    asc: Share.Base.Sorter['asc'],
    fcMix: Share.Base.Sorter['fc_mix'],
  ) {
    if (disposed || !enabled.value)
      return false
    const origin = request.value
    const session = activation
    const intent = ++sortIntent
    const isCurrent = () => !disposed && enabled.value && session === activation && origin === request.value && intent === sortIntent
    if (order === 'star_time' && (origin.area !== 'star' || origin.search || origin.tags))
      return false
    if (origin.area !== 'star' && order !== 'star_time' && !origin.search && !origin.tags) {
      try {
        await saveSort(client, {
          file_id: origin.cid,
          user_order: order ?? '',
          user_asc: asc ?? 1,
          fc_mix: fcMix ?? 0,
        })
      }
      catch (cause) {
        if (!isCurrent())
          return false
        if (!options.onSortError)
          throw cause
        options.onSortError(cause)
      }
    }

    if (!isCurrent())
      return false
    requested.value = { order, asc, fcMix }
    options.page.value = 1
    await nextTick()
    return task
  }

  watch(enabled, (value) => {
    if (value) {
      if (request.value.area === 'star') {
        requested.value = {}
        favoritePages = undefined
        options.page.value = 1
        favoriteVisit.value++
        return
      }
      if (pendingRevalidations.has(directoryKey(request.value)))
        void refresh()
      return
    }
    activation++
    disposePreviews()
    if (normalized.value === undefined || repair === generation)
      return
    generation++
    controller?.abort()
    moreController?.abort()
    loading.value = false
    refreshing.value = false
    loadingMore.value = false
  }, { flush: 'sync' })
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
      () => request.value.date,
      () => request.value.star,
      () => request.value.size,
      mode,
    ],
    () => {
      if (!enabled.value)
        return
      options.page.value = 1
    },
    { flush: 'sync' },
  )
  watch(
    [() => request.value.area, () => request.value.cid],
    () => {
      if (!enabled.value)
        return
      requested.value = {}
    },
    { flush: 'sync' },
  )
  watch([request, mode, favoriteVisit], () => {
    if (enabled.value)
      task = load(true)
  }, { immediate: true })
  onScopeDispose(() => {
    disposed = true
    disposePreviews()
    generation++
    controller?.abort()
    moreController?.abort()
  })

  return {
    items,
    createImagePreviewSource,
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
    applyMove,
    beginRefresh,
    refresh,
    locateFile,
    loadMore,
    changePage,
    changeSize,
    changeSort,
  }
}
