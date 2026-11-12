import type { CarouselInstance, CarouselSlide } from '@fancyapps/ui/dist/fancybox/'
import { decodePreviewImage } from './imagePerformance'

/** 94×76 的原生缩略条保留约 2–3 倍像素；不持有主图的大尺寸解码资源。 */
const THUMBNAIL_EDGE = 256
const MAX_THUMBNAILS = 32

interface LocalThumbnail {
  url: string
  remote: string
  onError: () => void
}

/** 只接收已经显示的原图，不拥有 loader，也不会请求或解码后台原图。 */
export function createImageThumbnailFallback() {
  let carousel: CarouselInstance | undefined
  let pending: AbortController | undefined
  let disposed = false
  const thumbnails = new Map<HTMLImageElement, LocalThumbnail>()
  const restoreOnAttach = new WeakMap<HTMLImageElement, string>()

  function evict(image: HTMLImageElement, entry: LocalThumbnail) {
    image.removeEventListener('error', entry.onError)
    if (image.getAttribute('src') === entry.url) {
      image.removeAttribute('src')
      image.classList.remove('is-lazyloaded', 'has-lazyerror')
      image.classList.add('is-lazyloading')
      restoreOnAttach.set(image, entry.remote)
    }
    URL.revokeObjectURL(entry.url)
    thumbnails.delete(image)
  }

  function makeRoom() {
    if (thumbnails.size < MAX_THUMBNAILS)
      return true
    // 只看至多 32 个本地小图，且不驱逐正在显示的图片，避免长列表扫描与闪烁。
    for (const [image, entry] of thumbnails) {
      if (!image.isConnected) {
        evict(image, entry)
        return true
      }
    }
    return false
  }

  function attach(_carousel: CarouselInstance, slide: CarouselSlide) {
    const image = slide.el?.querySelector('img')
    const remote = image && restoreOnAttach.get(image)
    if (image && remote) {
      restoreOnAttach.delete(image)
      image.classList.remove('has-lazyerror')
      // 原 Lazyload 的监听仍在，复用它完成显示，不反复注册或重建图片节点。
      image.src = remote
    }
  }

  function release() {
    pending?.abort()
    carousel?.off('attachSlideEl', attach)
    for (const [image, entry] of thumbnails)
      evict(image, entry)
  }

  return {
    connect(next: CarouselInstance) {
      if (disposed || carousel === next)
        return
      release()
      carousel = next
      carousel.on('attachSlideEl', attach)
    },
    async reuse(slide: CarouselSlide, source: HTMLImageElement, signal: AbortSignal) {
      pending?.abort()
      const thumbs = carousel
      const target = thumbs?.getSlides()[slide.index]
      const image = target?.el?.querySelector('img')
      const needsFallback = () => image?.isConnected && !image.classList.contains('is-lazyloaded')
      if (disposed || signal.aborted || !thumbs || !image || !needsFallback() || thumbnails.has(image)
        || !image.classList.contains('f-lazyload') || !source.complete || !source.naturalWidth || !makeRoom()) {
        return
      }
      const controller = new AbortController()
      pending = controller
      const abort = () => controller.abort()
      signal.addEventListener('abort', abort, { once: true })
      const originalSrc = source.src
      let url: string | undefined
      let canvas: HTMLCanvasElement | undefined
      let committed: LocalThumbnail | undefined
      try {
        // 主图先完成绘制，小图生成让出当前任务；快速切走时不做无用缩放。
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            controller.signal.removeEventListener('abort', cancel)
            resolve()
          }, 0)
          function cancel() {
            clearTimeout(timer)
            reject(controller.signal.reason)
          }
          controller.signal.addEventListener('abort', cancel, { once: true })
        })
        controller.signal.throwIfAborted()
        if (source.src !== originalSrc || !needsFallback())
          return
        canvas = document.createElement('canvas')
        const ratio = Math.min(1, THUMBNAIL_EDGE / Math.max(source.naturalWidth, source.naturalHeight))
        canvas.width = Math.max(1, Math.round(source.naturalWidth * ratio))
        canvas.height = Math.max(1, Math.round(source.naturalHeight * ratio))
        const context = canvas.getContext('2d')
        if (!context)
          return
        context.drawImage(source, 0, 0, canvas.width, canvas.height)
        const blob = await new Promise<Blob | null>(resolve => canvas!.toBlob(resolve, 'image/webp', 0.85))
        controller.signal.throwIfAborted()
        if (!blob || !needsFallback())
          return
        url = URL.createObjectURL(blob)
        const decoded = new Image()
        decoded.src = url
        try {
          await decodePreviewImage(decoded, controller.signal)
        }
        finally {
          decoded.src = ''
        }
        controller.signal.throwIfAborted()
        // 分页前插会改变 index：按稳定 slide 对象复核，不沿用异步开始时的数字索引。
        if (carousel !== thumbs || thumbs.getSlides()[slide.index] !== target || !needsFallback())
          return
        const entry: LocalThumbnail = {
          url,
          remote: image.src,
          onError: () => {
            // 原 CDN 请求迟到的 error 不能隐藏已经成功显示的小图。
            if (image.src === entry.url && image.complete && image.naturalWidth)
              image.classList.remove('has-lazyerror')
          },
        }
        thumbnails.set(image, entry)
        committed = entry
        image.addEventListener('error', entry.onError)
        image.src = url
        url = undefined // 所有权交给有界缓存，切图取消也不撤销已接入的小图。
        await image.decode()
        if (thumbnails.get(image) === entry && image.src === entry.url) {
          image.classList.remove('is-lazyloading', 'has-lazyerror')
          image.classList.add('is-lazyloaded')
        }
      }
      catch {
        // 小图生成失败不影响主图、CDN 原有加载，也不触发原图重试。
        if (committed && thumbnails.get(image) === committed) {
          evict(image, committed)
          if (image.isConnected) {
            restoreOnAttach.delete(image)
            image.src = committed.remote
          }
        }
      }
      finally {
        if (url)
          URL.revokeObjectURL(url)
        if (canvas)
          canvas.width = canvas.height = 0
        signal.removeEventListener('abort', abort)
        if (pending === controller)
          pending = undefined
      }
    },
    dispose() {
      disposed = true
      release()
      carousel = undefined
    },
  }
}
