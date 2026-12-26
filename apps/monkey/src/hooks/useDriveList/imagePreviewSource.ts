/// <reference lib="es2021.weakref" />

import type { Share } from '@115master/drive115'
import type { ReadDrivePage } from './favoriteTimePages'
import type { DriveListPage, DriveListRequest } from './query'
import { schedulePreviewRequest } from '@/components/ImagePreviewer/previewRequests'
import { getFilesItemId } from '@/utils/filesItem'
import { fetchDriveListPage } from './query'

export interface ImagePreviewPage {
  items: Share.Entity.FilesItem[]
  page: number
  hasMore: boolean
}

export interface ImagePreviewPosition {
  /** 从列表开头数起的图片序号；前面的页未知时不返回。 */
  index?: number
  /** 图片总数；仅当完整列表均已缓存时返回。 */
  total?: number
  /** 当前快照所有已缓存页中不重复的图片数。 */
  loaded: number
}

export interface ImagePreviewSource {
  signal: AbortSignal
  initial: Share.Entity.FilesItem[]
  initialPage: number
  readonly totalPages: number
  readonly hasPrevious: boolean
  readonly hasNext: boolean
  getImagePosition?: (id: string) => ImagePreviewPosition
  prepareImagePositions?: () => Promise<void>
  load: (direction: -1 | 1, signal: AbortSignal) => Promise<ImagePreviewPage>
  dispose: () => void
}

interface ImagePreviewSourceOptions {
  request: DriveListRequest
  pages: DriveListPage[]
  readPage?: ReadDrivePage
  startItem: Share.Entity.FilesItem
  /** 同一列表快照共享原分页大小的元数据；关闭预览不清空。 */
  cache?: ReturnType<typeof createImagePreviewCache>
  onDispose?: () => void
}

function pageIsComplete(page: DriveListPage | undefined, number: number, size: number, total: number) {
  return !!page && page.size === size && page.page === number
    && page.items.length === Math.min(size, Math.max(0, total - (number - 1) * size))
}

interface CachedImagePositions {
  size: number
  total: number
  totalPages: number
  indexes: ReadonlyMap<string, number>
  complete: boolean
  loaded: number
}

function hasSameImagePositions(previous: DriveListPage, next: DriveListPage) {
  return previous.page === next.page && previous.size === next.size && previous.items.length === next.items.length
    && previous.items.every((item, index) => {
      const current = next.items[index]!
      return item.u ? !!current.u && getFilesItemId(item) === getFilesItemId(current) : !current.u
    })
}

export function createImagePreviewCache() {
  const pages = new Map<number, DriveListPage>()
  let reusablePositions: WeakRef<CachedImagePositions> | undefined

  function set(number: number, page: DriveListPage) {
    const previous = pages.get(number)
    if (page === previous)
      return
    pages.set(number, page)
    if (!reusablePositions?.deref())
      return
    if (!previous || !hasSameImagePositions(previous, page))
      reusablePositions = undefined
  }

  function getPositions(size: number, total: number, totalPages: number) {
    const positions = reusablePositions?.deref()
    if (positions?.size === size && positions.total === total && positions.totalPages === totalPages)
      return positions

    const indexes = new Map<string, number>()
    let prefix = 0
    let complete = true
    for (let number = 1; number <= totalPages; number++) {
      const page = pages.get(number)
      if (!page) {
        complete = false
        break
      }
      for (const item of page.items) {
        if (item.u) {
          const id = getFilesItemId(item)
          if (!indexes.has(id))
            indexes.set(id, indexes.size + 1)
        }
      }
      prefix = number
      if (!pageIsComplete(page, number, size, total)) {
        complete = false
        break
      }
    }

    let loaded = indexes.size
    if (pages.size > prefix) {
      const remaining = new Set<string>()
      for (const [number, page] of pages) {
        if (number >= 1 && number <= prefix)
          continue
        for (const item of page.items) {
          if (item.u) {
            const id = getFilesItemId(item)
            if (!indexes.has(id))
              remaining.add(id)
          }
        }
      }
      loaded += remaining.size
    }
    const next = { size, total, totalPages, indexes, complete, loaded }
    if (typeof WeakRef === 'function')
      reusablePositions = new WeakRef(next)
    return next
  }

  return {
    get: (number: number) => pages.get(number),
    set,
    getPositions,
    clear() {
      pages.clear()
      reusablePositions = undefined
    },
  }
}

/** 取消等待不会中断其他导航仍需复用的请求。 */
function waitForMetadata<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    task.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

/** 独立的预览快照复用列表已加载页，翻图不会改变后台页码或筛选条件。 */
export function createImagePreviewSource(options: ImagePreviewSourceOptions) {
  const request = { ...options.request }
  const cached = options.cache ?? createImagePreviewCache()
  for (const page of options.pages)
    cached.set(page.page, page)
  const startId = getFilesItemId(options.startItem)
  const start = options.pages.find(page => page.items.some(item => getFilesItemId(item) === startId))
    ?? cached.get(request.page)
  if (!start)
    throw new Error('图片所在的列表页尚未加载')
  const initialSize = start.size
  const controller = new AbortController()
  let total = start.total
  let totalPages = Math.ceil(start.total / start.size)
  let firstPage = start.page
  let lastPage = start.page
  let loading = false
  let disposed = false
  let indexInvalidated = false
  let preparation: Promise<void> | undefined
  let batchRequest: { first: number, last: number, task: Promise<void> } | undefined
  let pageRequest: { number: number, task: Promise<DriveListPage> } | undefined
  let positions: CachedImagePositions | undefined

  function getImagePosition(id: string): ImagePreviewPosition {
    if (disposed)
      return { index: undefined, total: undefined, loaded: 0 }
    positions ??= cached.getPositions(request.size, total, totalPages)
    // 文件列表 count 包含其他文件和目录，图片排名只从完整、有序的元数据计算。
    return {
      index: indexInvalidated ? undefined : positions.indexes.get(id),
      total: !indexInvalidated && positions.complete ? positions.indexes.size : undefined,
      loaded: positions.loaded,
    }
  }

  /** 只索引元数据，不推进预览前后游标；每批单独排队，导航可以插入队列。 */
  function prepareImagePositions(): Promise<void> {
    if (options.readPage)
      return Promise.resolve()
    if (preparation)
      return preparation
    preparation = (async () => {
      controller.signal.throwIfAborted()
      const expectedTotal = total
      if (!Number.isSafeInteger(expectedTotal) || expectedTotal < 0 || !Number.isSafeInteger(request.size) || request.size <= 0 || initialSize !== request.size)
        throw new Error('图片列表分页信息无效')
      const pagesPerBatch = Math.max(1, Math.floor(1000 / request.size))
      const size = request.size * pagesPerBatch
      const batches = Math.ceil(expectedTotal / size)
      const assertSnapshot = () => {
        controller.signal.throwIfAborted()
        if (total !== expectedTotal) {
          indexInvalidated = true
          positions = undefined
          throw new Error('图片列表已更新，请重新打开')
        }
      }
      for (let number = 1; number <= batches; number++) {
        assertSnapshot()
        const first = (number - 1) * pagesPerBatch + 1
        const last = Math.min(number * pagesPerBatch, totalPages)
        /** 先接收同范围的导航结果，再判断这一批次是否已完整缓存。 */
        const navigation = pageRequest
        if (navigation && navigation.number >= first && navigation.number <= last) {
          await waitForMetadata(navigation.task, controller.signal)
          assertSnapshot()
        }
        let complete = true
        for (let page = first; page <= last; page++) {
          const data = cached.get(page)
          if (!pageIsComplete(data, page, request.size, expectedTotal) || data?.total !== expectedTotal) {
            complete = false
            break
          }
        }
        if (complete)
          continue
        const task = schedulePreviewRequest(
          signal => fetchDriveListPage({ ...request, page: number, size }, signal, { singleEndpoint: true }),
          controller.signal,
        ).then((data) => {
          assertSnapshot()
          const length = Math.min(size, expectedTotal - (number - 1) * size)
          if (data.total !== expectedTotal || data.page !== number || data.size !== size || data.items.length !== length) {
            indexInvalidated = true
            positions = undefined
            throw new Error('图片列表发生变化或响应不完整，请重新打开预览')
          }
          for (let page = first; page <= last; page++) {
            const offset = (page - first) * request.size
            cached.set(page, { ...data, page, size: request.size, items: data.items.slice(offset, offset + request.size) })
          }
        })
        const batch = { first, last, task }
        batchRequest = batch
        try {
          await waitForMetadata(task, controller.signal)
        }
        finally {
          if (batchRequest === batch)
            batchRequest = undefined
        }
      }
      assertSnapshot()
      positions = undefined
    })()
    return preparation
  }

  function dispose() {
    if (disposed)
      return
    disposed = true
    controller.abort()
    if (!options.cache)
      cached.clear()
    positions = undefined
    options.onDispose?.()
  }

  async function load(direction: -1 | 1, signal: AbortSignal): Promise<ImagePreviewPage> {
    signal.throwIfAborted()
    controller.signal.throwIfAborted()
    if (loading)
      throw new Error('正在加载图片列表，请稍候')
    const number = direction === -1 ? firstPage - 1 : lastPage + 1
    if (number < 1 || number > totalPages)
      return { items: [], page: direction === -1 ? firstPage : lastPage, hasMore: false }
    loading = true
    const active = new AbortController()
    const abort = () => active.abort()
    signal.addEventListener('abort', abort, { once: true })
    controller.signal.addEventListener('abort', abort, { once: true })
    try {
      let data = cached.get(number)
      const batch = batchRequest
      if (!data && batch && number >= batch.first && number <= batch.last) {
        await waitForMetadata(batch.task, active.signal)
        data = cached.get(number)
      }
      if (!data) {
        const requestPage = options.readPage
          ? options.readPage(number, active.signal)
          : schedulePreviewRequest(
              requestSignal => fetchDriveListPage({ ...request, page: number }, requestSignal, { singleEndpoint: true }),
              active.signal,
            )
        const task = requestPage.then((page) => {
          active.signal.throwIfAborted()
          cached.set(number, page)
          positions = undefined
          return page
        })
        const pending = { number, task }
        pageRequest = pending
        try {
          data = await task
        }
        finally {
          if (pageRequest === pending)
            pageRequest = undefined
        }
      }
      active.signal.throwIfAborted()
      const nextTotalPages = Math.ceil(data.total / data.size)
      if (total !== data.total || totalPages !== nextTotalPages)
        positions = undefined
      total = data.total
      totalPages = nextTotalPages
      if (direction === -1)
        firstPage = number
      else
        lastPage = number
      return {
        items: [...data.items],
        page: number,
        hasMore: direction === -1 ? firstPage > 1 : lastPage < totalPages,
      }
    }
    finally {
      signal.removeEventListener('abort', abort)
      controller.signal.removeEventListener('abort', abort)
      loading = false
    }
  }

  return {
    signal: controller.signal,
    initial: [...start.items],
    initialPage: start.page,
    get totalPages() { return totalPages },
    get hasPrevious() { return firstPage > 1 },
    get hasNext() { return lastPage < totalPages },
    getImagePosition,
    prepareImagePositions,
    load,
    dispose,
  } satisfies ImagePreviewSource
}
