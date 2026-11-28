import type { Share } from '@115master/drive115'
import type { CarouselInstance, FancyboxInstance } from '@fancyapps/ui/dist/fancybox/'
import type { ImagePreviewSource } from '@/hooks/useDriveList/imagePreviewSource'
import { PopupHost, Tooltip, useModalAdapter, useReducedMotion } from '@115master/ui'
import { Fancybox } from '@fancyapps/ui/dist/fancybox/'
import { h, onScopeDispose, render, shallowRef, watch } from 'vue'
import { renderFileNameToElement } from '@/utils/fileName'
import { getFilesItemId } from '@/utils/filesItem'
import { Utils115 } from '@/utils/utils115'
import { batchImageSlideUpdates, centerImageThumbnailSlides, optimizeImageCarousel } from './imageCarouselPerformance'
import { prepareImageLayout } from './imageLayout'
import { createImagePageBuffer, IMAGE_PAGE_PREFETCH_DISTANCE } from './imagePageBuffer'
import { ImagePerformanceError } from './imagePerformance'
import { createImageThumbnailFallback } from './imageThumbnailFallback'
import { createOriginalImageLoader } from './originalImage'
import { createOriginalImagePreloader } from './originalImagePreload'
import { transitionImage } from './transitionImage'
import '@fancyapps/ui/dist/fancybox/fancybox.css'
import './imagePreviewer.css'

const previewIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4-4a2 2 0 0 0-2.8 0L3 21"/></svg>'
const originalIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M3 7V5a2 2 0 0 1 2-2h2m10 0h2a2 2 0 0 1 2 2v2m0 10v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/></svg>'
const warningIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m10.3 3.9-8.1 14a2 2 0 0 0 1.7 3h16.2a2 2 0 0 0 1.7-3l-8.1-14a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 4h.01"/></svg>'
/** 固定图层只切换状态，避免切图时重建节点或让反馈参与宽度计算。 */
const imageStatusTemplate = `<div class="app-image-status" role="status" aria-live="polite">
  <span class="app-image-quality" data-app-image-quality data-state="preview" role="img" aria-label="预览图" title="预览图">
    <span class="app-image-quality-layer app-image-quality-preview" aria-hidden="true">${previewIcon}</span>
    <span class="app-image-quality-layer app-image-quality-sweep" aria-hidden="true">${previewIcon}</span>
    <span class="app-image-quality-layer app-image-quality-original" aria-hidden="true">${originalIcon}</span>
  </span>
  <div class="app-image-quality" data-app-image-warning hidden></div>
  <button type="button" class="app-image-name" data-app-image-name aria-expanded="false"></button>
  <div class="app-image-status-primary"><span data-app-image-position></span></div>
  <span class="app-image-status-detail" data-app-image-detail></span>
</div>`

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
  const modal = useModalAdapter()
  const reducedMotion = useReducedMotion()
  const isOpen = shallowRef(false)
  const loading = shallowRef(false)
  let instance: FancyboxInstance | undefined
  let dispose: (() => void) | undefined

  function close() {
    dispose?.()
    instance?.close()
  }

  function open(files: Share.Entity.FilesItem[], startItem: Share.Entity.FilesItem, source?: ImagePreviewSource) {
    close()
    instance?.destroy()
    let items = (source?.initial ?? files).filter(item => !!item.u)
    let index = items.findIndex(item => getFilesItemId(item) === getFilesItemId(startItem))
    if (index < 0) {
      source?.dispose()
      return
    }
    const device = navigator as Navigator & { deviceMemory?: number, connection?: { saveData?: boolean, effectiveType?: string } }
    const maxOriginalCacheBytes = (device.deviceMemory !== undefined && device.deviceMemory <= 4 ? 32 : 96) * 1024 * 1024
    const loader = options.createLoader?.() ?? createOriginalImageLoader({ maxCacheBytes: maxOriginalCacheBytes })
    const originalPreloader = createOriginalImagePreloader(loader)
    const thumbnailFallback = createImageThumbnailFallback()
    const session = new AbortController()
    let imageRequest: AbortController | undefined
    let navigation: AbortController | undefined
    let currentId = ''
    const buffer = source && createImagePageBuffer(source)
    let browseDirection: -1 | 1 = 1
    let thumbnailBrowse: { carousel: CarouselInstance, direction: -1 | 1, requestedEdge?: string } | undefined
    let disposeThumbnailNavigation: (() => void) | undefined
    let restoreThumbnailMotion: (() => void) | undefined
    let quality = '预览图'
    let originalLoading = false
    let message = ''
    let errorMessage = ''
    let warningMount: HTMLElement | undefined
    let nameExpanded = false
    let expandedNameId = ''
    let rebuilding = false
    let background: Promise<void> | undefined
    let pageInsertion = Promise.resolve(0)
    let pendingInsertions = 0
    const pendingDirections = new Map<-1 | 1, number>()
    const insertionListeners = new Set<() => void>()
    let lastMoveAt = 0
    let browseInterval = 1000
    let pageLatency = 2000
    const initialImageCount = items.length
    let api: FancyboxInstance | undefined
    let restoreCarousel: (() => void) | undefined

    function preloadPolicy() {
      return { browseInterval, deviceMemory: device.deviceMemory, saveData: device.connection?.saveData, effectiveType: device.connection?.effectiveType, maxCacheBytes: maxOriginalCacheBytes }
    }

    function updateControls() {
      const container = api?.getContainer()
      if (!container)
        return
      for (const element of container.querySelectorAll('.f-carousel__toolbar__column.is-left, .f-carousel__toolbar__column.is-right'))
        element.classList.add('ui-surface-overlay')
      const position = container.querySelector<HTMLElement>('[data-app-image-position]')
      const qualityIcon = container.querySelector<HTMLElement>('[data-app-image-quality]')
      const detail = container.querySelector<HTMLElement>('[data-app-image-detail]')
      if (qualityIcon) {
        qualityIcon.hidden = !!errorMessage
        const busy = originalLoading || loading.value
        const state = busy ? 'loading' : quality === '原图' ? 'original' : 'preview'
        const label = loading.value ? '正在加载相邻图片' : originalLoading ? '正在加载原图' : quality
        if (qualityIcon.dataset.state !== state)
          qualityIcon.dataset.state = state
        qualityIcon.setAttribute('aria-label', label)
        qualityIcon.title = label
      }
      const nextWarningMount = container.querySelector<HTMLElement>('[data-app-image-warning]') ?? undefined
      if (warningMount && warningMount !== nextWarningMount)
        render(null, warningMount)
      warningMount = nextWarningMount
      if (warningMount) {
        warningMount.hidden = !errorMessage
        // 独立挂载的 Vue 根需要自己的 PopupHost；提示留在 Fancybox 模态框内。
        render(errorMessage
          ? h(PopupHost, null, {
              default: () => h(Tooltip, { key: errorMessage, content: errorMessage, to: container }, {
                default: () => h('button', {
                  'type': 'button',
                  'class': 'f-button app-image-warning-button',
                  'aria-label': '查看图片加载错误',
                  'innerHTML': warningIcon,
                }),
              }),
            })
          : null, warningMount)
      }
      const item = items[index]
      const filename = container.querySelector<HTMLElement>('[data-app-image-name]')
      if (filename) {
        const itemId = item ? getFilesItemId(item) : ''
        if (itemId !== expandedNameId) {
          expandedNameId = itemId
          nameExpanded = false
        }
        if (filename.dataset.appImageNameBound !== 'true') {
          filename.dataset.appImageNameBound = 'true'
          filename.addEventListener('click', () => {
            const isTruncated = [filename, ...filename.children].some(el => el.scrollWidth > el.clientWidth)
            if (!nameExpanded && !isTruncated)
              return
            nameExpanded = !nameExpanded
            filename.dataset.expanded = nameExpanded ? 'true' : 'false'
            filename.setAttribute('aria-expanded', String(nameExpanded))
          }, { signal: session.signal })
        }
        const name = item?.n ?? ''
        if (filename.dataset.name !== name) {
          filename.dataset.name = name
          renderFileNameToElement(filename, name, { startClass: 'app-image-name-start' })
        }
        filename.dataset.expanded = nameExpanded ? 'true' : 'false'
        filename.setAttribute('aria-expanded', String(nameExpanded))
      }
      if (position) {
        const count = item && source?.getImagePosition?.(getFilesItemId(item))
        const complete = !buffer?.hasMore(-1) && !buffer?.hasMore(1)
        const current = count?.index ?? (complete || !source ? index + 1 : '…')
        const total = count?.total ?? (complete || !source ? items.length : '…')
        position.textContent = `${current}/${total}`
      }
      if (detail)
        detail.textContent = message
      const previous = container.querySelector<HTMLButtonElement>('[data-app-image-previous]')
      const next = container.querySelector<HTMLButtonElement>('[data-app-image-next]')
      if (previous)
        previous.disabled = index === 0 && (loading.value || (!buffer?.hasMore(-1) && !pendingDirections.has(-1)))
      if (next)
        next.disabled = index === items.length - 1 && (loading.value || (!buffer?.hasMore(1) && !pendingDirections.has(1)))
    }

    function slides(files = items) {
      return files.map(item => ({
        src: Utils115.getScaleThumbnail(item.u),
        type: 'image',
        thumbSrc: item.u,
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
        const carousel = api?.getCarousel()
        rebuilding = true
        try {
          if (direction === 1) {
            items = [...items, ...batch]
            if (carousel)
              batchImageSlideUpdates(carousel, () => carousel.add(slides(batch)), !!thumbnailBrowse)
          }
          else {
            items = [...batch, ...items]
            index += batch.length
            if (carousel)
              batchImageSlideUpdates(carousel, () => carousel.add(slides(batch), 0), !!thumbnailBrowse)
          }
          index = carousel?.getPageIndex() ?? index
        }
        finally {
          rebuilding = false
        }
        updateControls()
        originalPreloader.refresh(items, index, browseDirection, preloadPolicy())
        insertionListeners.forEach(notify => notify())
        // 限制每批图片的初始化耗时，并让出一帧响应输入。
        batchSize = Math.max(1, Math.min(16, Math.floor(batchSize * 8 / Math.max(1, performance.now() - started))))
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
        const visible = thumbnails.carousel.getVisibleSlides()
        if (!visible.length)
          return Infinity
        return direction === 1 ? items.length - visible[visible.length - 1]!.index - 1 : visible[0]!.index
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

    function installThumbnailNavigation(carousel: CarouselInstance) {
      disposeThumbnailNavigation?.()
      const thumbs = carousel.getPlugins().Thumbs?.getCarousel()
      const gestures = thumbs?.getGestures()
      if (thumbs)
        thumbnailFallback.connect(thumbs)
      if (!thumbs || !gestures)
        return
      let position = thumbs.getPosition()
      const panstart = (event: { axis: 'x' | 'y' | undefined, angle: number }) => {
        if (event.axis !== 'x')
          return
        thumbnailBrowse = {
          carousel: thumbs,
          // panstart 的位移已由手势库归零；angle 保留识别手势时的方向。
          direction: (event.angle > 90) !== thumbs.isRTL() ? 1 : -1,
        }
        position = thumbs.getPosition()
        prefetch()
      }
      const render = () => {
        const next = thumbs.getPosition()
        const delta = next - position
        position = next
        if (rebuilding || !thumbnailBrowse || thumbnailBrowse.carousel !== thumbs || Math.abs(delta) < 0.5)
          return
        // 手指离开后继续处理惯性，但不把边缘回弹误当作反向浏览。
        if (gestures.isPointerDown())
          thumbnailBrowse.direction = delta > 0 ? 1 : -1
        prefetch()
      }
      gestures.on('panstart', panstart)
      thumbs.on('render', render)
      disposeThumbnailNavigation = () => {
        gestures.off('panstart', panstart)
        thumbs.off('render', render)
        if (thumbnailBrowse?.carousel === thumbs)
          thumbnailBrowse = undefined
        disposeThumbnailNavigation = undefined
      }
    }

    function updateZoomControls() {
      const container = api?.getContainer()
      const panzoom = api?.getSlide()?.panzoomRef
      /** Panzoom 的 base 为 1；getScale('base') 仍会读布局，不应在每帧触发重排。 */
      const zoomed = !!panzoom && panzoom.getTransform().scale > 1.01
      if (container?.classList.contains('app-image-zoomed') === zoomed)
        return
      container?.classList.toggle('app-image-zoomed', zoomed)
      for (const control of container?.querySelectorAll<HTMLElement>('.f-carousel__toolbar, .app-image-arrow, .fancybox__thumbs, .f-caption') ?? [])
        control.inert = zoomed
    }

    function installNavigation() {
      const container = api?.getContainer()
      if (!container)
        return
      for (const direction of [-1, 1] as const) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'f-button app-image-arrow ui-surface-overlay'
        button.setAttribute(direction === -1 ? 'data-app-image-previous' : 'data-app-image-next', '')
        button.setAttribute('aria-label', direction === -1 ? '上一张' : '下一张')
        button.title = direction === -1 ? '上一张（← / ↑）' : '下一张（→ / ↓）'
        button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${direction === -1 ? 'm14 6-6 6 6 6' : 'm10 6 6 6-6 6'}" /></svg>`
        button.addEventListener('click', () => {
          void move(direction)
        })
        container.append(button)
      }
    }

    async function showOriginal() {
      const item = items[index]
      if (!item || session.signal.aborted)
        return
      const id = getFilesItemId(item)
      if (id === currentId && !imageRequest?.signal.aborted) {
        updateControls()
        return
      }
      currentId = id
      originalPreloader.select(items, index, browseDirection, preloadPolicy())
      imageRequest?.abort()
      const request = new AbortController()
      imageRequest = request
      quality = '预览图'
      originalLoading = true
      message = ''
      errorMessage = ''
      updateControls()
      try {
        prefetch()
        await waitForImageIdle(request.signal)
        /** 先登记当前图的高优先级请求，再启动后台窗口；两者可复用同一在途下载。 */
        const currentOriginal = loader.load(item, request.signal)
        originalPreloader.start()
        const result = await currentOriginal
        if (request.signal.aborted || session.signal.aborted || currentId !== id)
          return
        const slide = api?.getSlide()
        if (slide?.panzoomRef) {
          const updated = await transitionImage(slide.panzoomRef, result.src, request.signal, result)
          if (!updated || request.signal.aborted || session.signal.aborted || currentId !== id)
            return
          slide.src = result.src
          const content = slide.panzoomRef.getContent()
          if (result.original && content instanceof HTMLImageElement)
            void thumbnailFallback.reuse(slide, content, request.signal)
        }
        originalLoading = false
        quality = result.original ? '原图' : '预览图'
        errorMessage = result.original ? '' : result.reason || '原图暂不可用'
        updateControls()
      }
      catch (cause) {
        if (!request.signal.aborted && !session.signal.aborted) {
          originalLoading = false
          quality = '预览图'
          errorMessage = cause instanceof ImagePerformanceError ? cause.message : '原图暂不可用'
          updateControls()
        }
      }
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
        api?.getCarousel()?.goTo(next)
        return
      }
      if (loading.value || !buffer || (!buffer.hasMore(direction) && !pendingDirections.has(direction) && !background))
        return
      const request = new AbortController()
      navigation = request
      originalPreloader.pause()
      imageRequest?.abort()
      loading.value = true
      originalLoading = false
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
            api?.getCarousel()?.goTo(available)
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
            api?.getCarousel()?.goTo(index + direction)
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

    function keydown(event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLInputElement)
        return
      const direction = ['ArrowLeft', 'ArrowUp', 'PageUp'].includes(event.key) ? -1 : ['ArrowRight', 'ArrowDown', 'PageDown'].includes(event.key) ? 1 : 0
      if (!direction)
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      void move(direction)
    }

    const cleanup = () => {
      if (session.signal.aborted)
        return
      session.abort()
      if (warningMount)
        render(null, warningMount)
      imageRequest?.abort()
      navigation?.abort()
      buffer?.dispose()
      source?.dispose()
      originalPreloader.dispose()
      thumbnailFallback.dispose()
      loader.dispose()
      restoreCarousel?.()
      disposeThumbnailNavigation?.()
      restoreThumbnailMotion?.()
      document.removeEventListener('keydown', keydown, true)
      isOpen.value = false
      loading.value = false
      if (dispose === cleanup)
        dispose = undefined
    }
    source?.signal.addEventListener('abort', () => {
      if (!session.signal.aborted)
        api?.close()
    }, { once: true })
    dispose = cleanup
    isOpen.value = true
    function settleMotion() {
      if (!api)
        return
      const settings = api.getOptions()
      settings.zoomEffect = !reducedMotion.value
      settings.showClass = reducedMotion.value ? 'f-fadeIn' : 'f-zoomInUp'
      settings.hideClass = reducedMotion.value ? 'f-fadeOut' : 'f-zoomOutDown'
      const container = api.getContainer()
      container?.style.setProperty('--f-transition-duration', reducedMotion.value ? '120ms' : '')
      if (!reducedMotion.value)
        return
      const carousel = api.getCarousel()
      const thumbs = carousel?.getPlugins().Thumbs?.getCarousel()
      if (thumbs && !thumbs.getGestures()?.isPointerDown()) {
        thumbs.getTween()?.pause()
        thumbs.goTo(thumbs.getPageIndex(), { transition: false, tween: false })
      }
      for (const element of container?.querySelectorAll<HTMLElement>('.f-zoomInUp, .f-zoomOutDown') ?? [])
        element.getAnimations?.().forEach(animation => animation.finish())
    }
    function installThumbnailMotion(carousel: CarouselInstance) {
      restoreThumbnailMotion?.()
      const thumbs = carousel.getPlugins().Thumbs?.getCarousel()
      if (!thumbs)
        return
      const original = thumbs.goTo
      const goTo: typeof original = (index, args) => original(index, reducedMotion.value
        ? { ...args, transition: false, tween: false }
        : args)
      thumbs.goTo = goTo
      restoreThumbnailMotion = () => {
        if (thumbs.goTo === goTo)
          thumbs.goTo = original
      }
    }
    const stopMotionWatch = watch(reducedMotion, settleMotion, { flush: 'sync' })
    Fancybox.show(slides(), {
      startIndex: index,
      zoomEffect: !reducedMotion.value,
      showClass: reducedMotion.value ? 'f-fadeIn' : 'f-zoomInUp',
      hideClass: reducedMotion.value ? 'f-fadeOut' : 'f-zoomOutDown',
      // 支持数值属性插值时隔离缩略图的裁剪过渡；旧浏览器保留原生动画。
      mainClass: typeof CSS !== 'undefined' && typeof CSS.registerProperty === 'function'
        ? 'app-image-preview app-image-stable-thumbs'
        : 'app-image-preview',
      mainStyle: {
        '--fancybox-backdrop-bg': 'rgba(0, 0, 0, 0.98)',
        ...(reducedMotion.value && { '--f-transition-duration': '120ms' }),
      },
      Carousel: {
        infinite: false,
        transition: false,
        Arrows: false,
        // 固定尺寸的虚拟图片在追加时复用测量；resize/refresh 仍由原组件重新布局。
        reuseVirtualMeasurements: true,
        preserveSlideOnAdd: true,
        Thumbs: {
          type: 'modern',
          updateVisibleOnly: true,
          Carousel: {
            reuseVirtualMeasurements: true,
            preserveSlideOnAdd: true,
            deferVirtualContent: true,
            on: { init: centerImageThumbnailSlides },
          },
        },
        Zoomable: { deferPanzoom: true, deferImageContent: true, Panzoom: { cacheGeometry: true, on: { loaded: prepareImageLayout } } },
        // 原生 Lazyload 只预热相邻预览图；原图由独立的限流窗口负责。
        Lazyload: { preload: 1 },
        Toolbar: {
          enabled: true,
          display: {
            left: ['imageStatus'],
            middle: [],
            right: ['thumbs', 'download', 'fullscreen', 'close'],
          },
          items: {
            imageStatus: { tpl: imageStatusTemplate },
          },
        },
      },
      on: {
        'Carousel.initPlugins': (_api, carousel) => {
          restoreCarousel = optimizeImageCarousel(carousel)
        },
        'Carousel.thumbs:ready': (_api, carousel) => {
          installThumbnailMotion(carousel)
          installThumbnailNavigation(carousel)
        },
        'Carousel.thumbs:destroy': () => disposeThumbnailNavigation?.(),
        'ready': (readyApi) => {
          api = readyApi
          settleMotion()
          modal.open({ close: () => readyApi.close(), element: readyApi.getContainer() })
          installNavigation()
          const carousel = readyApi.getCarousel()
          if (carousel)
            installThumbnailNavigation(carousel)
          document.addEventListener('keydown', keydown, true)
          void source?.prepareImagePositions?.().then(() => {
            if (!session.signal.aborted)
              updateControls()
          }).catch(() => {
            // 计数失败保留已知序号；不把已加载图片数冒充总数，也不自动重试。
            if (!session.signal.aborted)
              updateControls()
          })
          void showOriginal()
        },
        'Carousel.panzoom:render': updateZoomControls,
        'Carousel.panzoom:ready': updateZoomControls,
        'Carousel.change': (_api, carousel) => {
          if (rebuilding)
            return
          if (!rebuilding && loading.value) {
            navigation?.abort()
            navigation = undefined
            loading.value = false
          }
          thumbnailBrowse = undefined
          const nextIndex = carousel.getPageIndex()
          if (!rebuilding && nextIndex !== index) {
            browseDirection = nextIndex > index ? 1 : -1
            const previousSlide = carousel.getSlides()[index]
            const previousItem = items[index]
            const content = previousSlide?.panzoomRef?.getContent()
            if (previousItem && content instanceof HTMLImageElement) {
              /** 离开的图片恢复轻量预览，避免图库长期持有每张原图的解码资源。 */
              const preview = Utils115.getScaleThumbnail(previousItem.u)
              // 首次原图仍在解码时，恢复预览也要接续加载，不能只使旧解码失效。
              if (!previousSlide!.panzoomRef!.setPendingImage(preview))
                content.src = preview
              previousSlide!.src = preview
            }
          }
          index = nextIndex
          updateZoomControls()
          if (!loading.value) {
            void showOriginal()
            prefetch()
          }
        },
        'close': cleanup,
        'destroy': () => {
          stopMotionWatch()
          cleanup()
          if (instance === api)
            instance = undefined
          modal.settle()
        },
      },
    })
    instance = api
  }

  onScopeDispose(close)
  return { open, close, isOpen, loading }
}

export type UseImagePreviewerReturn = ReturnType<typeof useImagePreviewer>
