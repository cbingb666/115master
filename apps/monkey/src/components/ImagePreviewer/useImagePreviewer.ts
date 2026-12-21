import type { Share } from '@115master/drive115'
import type { LightboxInstance, LightboxOriginalState, LightboxSlide } from '@115master/ui'
import type { OriginalImageResult } from './originalImage'
import type { ImagePreviewSource } from '@/hooks/useDriveList/imagePreviewSource'
import { downloadBlobUrl } from '@115master/player-features'
import { LightboxImagePerformanceError } from '@115master/ui'
import { onScopeDispose, shallowRef } from 'vue'
import { getFilesItemId } from '@/utils/filesItem'
import { Utils115 } from '@/utils/utils115'
import { createImagePageBuffer, IMAGE_PAGE_PREFETCH_DISTANCE } from './imagePageBuffer'
import { createImageThumbnailFallback } from './imageThumbnailFallback'
import { createOriginalImageLoader, readOriginalDownload } from './originalImage'
import { createOriginalImagePreloader } from './originalImagePreload'
import { useImageViewer } from './useImageViewer'

/** 分批接入图片时让浏览器先绘制，并允许按键/关闭事件执行。 */
function yieldImageFrame(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    let timer: ReturnType<typeof setTimeout> | undefined
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => {
        signal.removeEventListener('abort', abort)
        resolve()
      }, 0)
    })
    function abort() {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}

/** 连续翻图只显示预览；短暂停留后才请求、解码原图，取消时不占用 API 队列。 */
function waitForImageIdle(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, 160)
    function abort() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}

type ImageLoader = Pick<ReturnType<typeof createOriginalImageLoader>, 'load' | 'dispose'> & Parameters<typeof createOriginalImagePreloader>[0]

export function useImagePreviewer(options: {
  createLoader?: () => ImageLoader
} = {}) {
  const { open: openViewer, updateControls } = useImageViewer()
  const isOpen = shallowRef(false)
  const loading = shallowRef(false)
  let instance: LightboxInstance | undefined
  let dispose: (() => void) | undefined

  function close() {
    dispose?.()
    instance?.close()
  }

  function open(files: Share.Entity.FilesItem[], startItem: Share.Entity.FilesItem, source?: ImagePreviewSource) {
    close()
    instance?.destroy()
    const items = (source?.initial ?? files).filter(item => !!item.u)
    let index = items.findIndex(item => getFilesItemId(item) === getFilesItemId(startItem))
    if (index < 0 || source?.signal.aborted) {
      source?.dispose()
      return
    }
    const device = navigator as Navigator & { deviceMemory?: number, connection?: { saveData?: boolean, effectiveType?: string } }
    const maxOriginalCacheBytes = (device.deviceMemory !== undefined && device.deviceMemory <= 4 ? 32 : 96) * 1024 * 1024
    const loader = options.createLoader?.() ?? createOriginalImageLoader({ maxCacheBytes: maxOriginalCacheBytes })
    const originalPreloader = createOriginalImagePreloader(loader)
    const thumbnailFallback = createImageThumbnailFallback()
    const session = new AbortController()
    let navigation: AbortController | undefined
    const buffer = source && createImagePageBuffer(source)
    let browseDirection: -1 | 1 = 1
    let thumbnailBrowse: { first: number, last: number, direction: -1 | 1, requestedEdge?: string } | undefined
    let originalStatus: LightboxOriginalState['status'] = 'loading'
    let originalResult: OriginalImageResult | undefined
    const downloads = new Map<string, 'downloading' | 'failed'>()
    let message = ''
    let errorMessage = ''
    let background: Promise<void> | undefined
    let pageInsertion = Promise.resolve(0)
    let pendingInsertions = 0
    const pendingDirections = new Map<-1 | 1, number>()
    const insertionListeners = new Set<() => void>()
    let lastMoveAt = 0
    let browseInterval = 1000
    let pageLatency = 2000
    const initialImageCount = items.length
    let api: LightboxInstance | undefined

    function preloadPolicy() {
      return { browseInterval, deviceMemory: device.deviceMemory, saveData: device.connection?.saveData, effectiveType: device.connection?.effectiveType, maxCacheBytes: maxOriginalCacheBytes }
    }

    function slides(files = items): LightboxSlide[] {
      return files.map(item => ({
        kind: 'image',
        src: Utils115.getScaleThumbnail(item.u),
        originalSrc: signal => loadOriginal(item, signal),
        thumbnail: item.u,
        alt: item.n,
      }))
    }

    function appendPage(page: { items: Share.Entity.FilesItem[] }, direction: -1 | 1) {
      /** 前台等待可取消，已经取得的页面仍须按顺序接入，不能与后续预取页交错。 */
      pendingInsertions++
      pendingDirections.set(direction, (pendingDirections.get(direction) ?? 0) + 1)
      const task = pageInsertion.then(() => appendPageBatches(page, direction)).finally(() => {
        pendingInsertions--
        const remaining = pendingDirections.get(direction)! - 1
        if (remaining)
          pendingDirections.set(direction, remaining)
        else
          pendingDirections.delete(direction)
        if (!session.signal.aborted) {
          updateControls()
          prefetch()
        }
      })
      pageInsertion = task.catch(() => 0)
      return task
    }

    /** 相邻图片一旦接入就响应翻页；剩余批次继续有序插入，不阻塞用户。 */
    async function waitForNeighbor(task: Promise<unknown>, direction: -1 | 1, signal: AbortSignal) {
      signal.throwIfAborted()
      let notify: () => void = () => {}
      let abort: () => void = () => {}
      try {
        await new Promise<void>((resolve, reject) => {
          notify = () => {
            const next = index + direction
            if (next >= 0 && next < items.length)
              resolve()
          }
          abort = () => reject(signal.reason)
          insertionListeners.add(notify)
          signal.addEventListener('abort', abort, { once: true })
          task.then(() => resolve(), reject)
          notify()
        })
        signal.throwIfAborted()
      }
      finally {
        insertionListeners.delete(notify)
        signal.removeEventListener('abort', abort)
      }
    }

    async function appendPageBatches(page: { items: Share.Entity.FilesItem[] }, direction: -1 | 1) {
      const existing = new Set(items.map(getFilesItemId))
      const added = page.items.filter((item) => {
        const id = getFilesItemId(item)
        if (!item.u || existing.has(id))
          return false
        existing.add(id)
        return true
      })
      const pending = [...added]
      let batchSize = 8
      while (pending.length) {
        session.signal.throwIfAborted()
        const started = performance.now()
        const batch = direction === 1 ? pending.splice(0, batchSize) : pending.splice(-batchSize)
        if (direction === 1) {
          const at = items.length
          items.push(...batch)
          api?.insert(at, slides(batch))
        }
        else {
          items.unshift(...batch)
          index += batch.length
          if (thumbnailBrowse) {
            thumbnailBrowse.first += batch.length
            thumbnailBrowse.last += batch.length
          }
          api?.insert(0, slides(batch))
        }
        updateControls()
        originalPreloader.refresh(items, index, browseDirection, preloadPolicy())
        insertionListeners.forEach(notify => notify())
        // 限制每批图片的初始化耗时，并让出一帧响应输入。
        batchSize = Math.max(1, Math.min(256, Math.floor(batchSize * 8 / Math.max(1, performance.now() - started))))
        if (pending.length)
          await yieldImageFrame(session.signal)
      }
      return added.length
    }

    function prefetch() {
      if (!buffer || background || pendingInsertions || loading.value || session.signal.aborted)
        return
      const thumbnails = thumbnailBrowse
      const direction = thumbnails?.direction ?? browseDirection
      const sameIntent = () => thumbnails
        ? thumbnailBrowse === thumbnails && thumbnails.direction === direction
        : !thumbnailBrowse && browseDirection === direction
      /** 以 12 张为起点，结合半页大小与翻图速度调整，最多提前 36 张。 */
      const ahead = Math.min(36, Math.max(IMAGE_PAGE_PREFETCH_DISTANCE, Math.ceil(initialImageCount / 2), Math.ceil((pageLatency + 3000) / browseInterval)))
      const remaining = () => {
        if (!thumbnails)
          return direction === 1 ? items.length - index - 1 : index
        return direction === 1 ? items.length - thumbnails.last - 1 : thumbnails.first
      }
      if (remaining() > ahead || !buffer.hasMore(direction))
        return
      if (thumbnails) {
        const edge = `${direction}:${getFilesItemId(items[direction === 1 ? items.length - 1 : 0]!)}`
        // 同一边界最多启动一轮；空图片页、失败和回弹帧不会反复发起读取。
        if (thumbnails.requestedEdge === edge)
          return
        thumbnails.requestedEdge = edge
      }
      background = (async () => {
        // 每轮最多三页，稀疏目录不会在后台无界扫描。
        for (let attempt = 0; attempt < 3 && sameIntent() && remaining() <= ahead && buffer.hasMore(direction); attempt++) {
          const started = performance.now()
          const ready = await buffer.prefetch(direction)
          if (!ready || session.signal.aborted)
            return
          const page = await buffer.take(direction, session.signal)
          pageLatency = Math.max(1000, performance.now() - started)
          await appendPage(page, direction)
          if (loading.value || !sameIntent())
            return
        }
      })().catch(() => {}).finally(() => {
        background = undefined
        if (!session.signal.aborted) {
          updateControls()
          if (!sameIntent())
            prefetch()
        }
      })
    }

    function browseThumbnails(first: number, last: number, direction: -1 | 1, newGesture?: boolean) {
      if (thumbnailBrowse?.direction === direction && !newGesture) {
        thumbnailBrowse.first = first
        thumbnailBrowse.last = last
      }
      else {
        thumbnailBrowse = { first, last, direction }
      }
      prefetch()
    }

    async function downloadOriginal() {
      const item = items[index]
      if (!item || session.signal.aborted)
        return
      const id = getFilesItemId(item)
      if (downloads.get(id) === 'downloading')
        return
      downloads.set(id, 'downloading')
      message = ''
      updateControls()
      try {
        const result = originalResult ?? await loader.load(item, session.signal)
        const blob = await readOriginalDownload(item, result, session.signal)
        session.signal.throwIfAborted()
        const url = URL.createObjectURL(blob)
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        downloadBlobUrl(url, item.n)
        downloads.delete(id)
      }
      catch {
        if (session.signal.aborted)
          return
        downloads.set(id, 'failed')
      }
      updateControls()
    }

    async function loadOriginal(item: Share.Entity.FilesItem, signal: AbortSignal) {
      originalPreloader.select(items, index, browseDirection, preloadPolicy())
      prefetch()
      await waitForImageIdle(signal)
      signal.throwIfAborted()
      /** 先登记当前图，再让预取窗口复用在途下载。 */
      const current = loader.load(item, signal)
      originalPreloader.start()
      const result = await current
      signal.throwIfAborted()
      originalResult = result
      return result.original ? result.image ?? result.src : undefined
    }

    async function move(direction: -1 | 1) {
      if (session.signal.aborted)
        return
      thumbnailBrowse = undefined
      browseDirection = direction
      const now = performance.now()
      if (lastMoveAt)
        browseInterval = Math.max(100, Math.min(2000, now - lastMoveAt))
      lastMoveAt = now
      const next = index + direction
      if (next >= 0 && next < items.length) {
        navigation?.abort()
        navigation = undefined
        loading.value = false
        api?.goTo(next)
        return
      }
      if (loading.value || !buffer || (!buffer.hasMore(direction) && !pendingDirections.has(direction) && !background))
        return
      const request = new AbortController()
      navigation = request
      originalPreloader.pause()
      api?.cancelOriginal()
      loading.value = true
      message = ''
      errorMessage = ''
      updateControls()
      try {
        // 空图片页最多自动查找三页，长目录由用户继续，避免一次点击扫完整个列表。
        for (let attempt = 0; attempt < 3; attempt++) {
          await waitForNeighbor(pageInsertion, direction, request.signal)
          request.signal.throwIfAborted()
          const candidate = index + direction
          if ((candidate < 0 || candidate >= items.length) && background)
            await waitForNeighbor(background, direction, request.signal)
          request.signal.throwIfAborted()
          const available = index + direction
          if (available >= 0 && available < items.length) {
            loading.value = false
            api?.goTo(available)
            return
          }
          if (!buffer.hasMore(direction))
            break
          const page = await buffer.take(direction, request.signal)
          if (request.signal.aborted || session.signal.aborted)
            return
          await waitForNeighbor(appendPage(page, direction), direction, request.signal)
          request.signal.throwIfAborted()
          if (index + direction >= 0 && index + direction < items.length) {
            loading.value = false
            api?.goTo(index + direction)
            return
          }
          if (!page.hasMore)
            break
        }
        message = buffer.hasMore(direction)
          ? '相邻页没有图片，点击上一张或下一张继续查找'
          : direction === 1 ? '已到列表末尾' : '已到列表开头'
      }
      catch {
        if (!request.signal.aborted && !session.signal.aborted)
          errorMessage = '相邻页加载失败，请稍后点击上一张或下一张重试'
      }
      finally {
        if (!session.signal.aborted && navigation === request) {
          navigation = undefined
          loading.value = false
          updateControls()
          prefetch()
        }
      }
    }

    const cleanup = () => {
      if (session.signal.aborted)
        return
      session.abort()
      navigation?.abort()
      buffer?.dispose()
      source?.dispose()
      originalPreloader.dispose()
      thumbnailFallback.dispose()
      loader.dispose()
      isOpen.value = false
      loading.value = false
      if (dispose === cleanup)
        dispose = undefined
    }
    source?.signal.addEventListener('abort', () => api?.close(), { once: true, signal: session.signal })
    dispose = cleanup
    isOpen.value = true
    openViewer(slides(), {
      startIndex: index,
      download: downloadOriginal,
      move,
      status() {
        const item = items[index]!
        const itemId = getFilesItemId(item)
        const status = downloads.get(itemId)
        const count = source?.getImagePosition?.(itemId)
        const complete = !buffer?.hasMore(-1) && !buffer?.hasMore(1)
        const current = count?.index ?? (complete || !source ? index + 1 : '…')
        const total = count?.total ?? (complete || !source ? items.length : '…')
        return {
          itemId,
          name: item.n,
          position: `${current}/${total}`,
          originalStatus,
          loading: loading.value,
          errorMessage,
          message: message || (status === 'downloading' ? '正在下载原图' : status === 'failed' ? '原图下载失败，请稍后重试' : ''),
          previousDisabled: index === 0 && (loading.value || (!buffer?.hasMore(-1) && !pendingDirections.has(-1))),
          nextDisabled: index === items.length - 1 && (loading.value || (!buffer?.hasMore(1) && !pendingDirections.has(1))),
        }
      },
      resolveThumbnail(position, element) {
        const item = items[position]
        return item && thumbnailFallback.resolve(getFilesItemId(item), element)
      },
      onReady(readyApi) {
        api = readyApi
        instance = readyApi
        const refreshPositions = () => {
          if (!session.signal.aborted)
            updateControls()
        }
        void source?.prepareImagePositions?.().then(refreshPositions, refreshPositions)
      },
      onChange(active, previousIndex) {
        if (loading.value) {
          navigation?.abort()
          navigation = undefined
          loading.value = false
        }
        thumbnailBrowse = undefined
        index = active.index
        browseDirection = index > previousIndex ? 1 : -1
      },
      onOriginalChange(active, state, signal) {
        originalStatus = state.status
        switch (state.status) {
          case 'loading':
            originalResult = undefined
            errorMessage = ''
            message = ''
            break
          case 'preview':
            errorMessage = originalResult && !originalResult.original ? originalResult.reason || '原图暂不可用' : ''
            break
          case 'ready': {
            const item = items[active.index]
            if (item && active.image) {
              const preview = originalResult?.image && Utils115.getScaleThumbnail(item.u)
              void thumbnailFallback.reuse(getFilesItemId(item), () => active.getThumbnail(active.index), active.image.element, signal, preview)
            }
            break
          }
          case 'error':
            originalResult?.onDisplayFailure?.()
            errorMessage = state.error instanceof LightboxImagePerformanceError ? state.error.message : '原图暂不可用'
            break
        }
        updateControls()
      },
      onThumbnailBrowse: browseThumbnails,
      onClose: cleanup,
      onDestroy() {
        cleanup()
        instance = undefined
      },
    })
  }

  onScopeDispose(close)
  return { open, close, isOpen, loading }
}
