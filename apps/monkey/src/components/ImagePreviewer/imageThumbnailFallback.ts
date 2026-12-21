import { decodeImage } from '@115master/ui'

/** 94×76 的原生缩略条保留约 2–3 倍像素；不持有主图的大尺寸解码资源。 */
const THUMBNAIL_EDGE = 256
const MAX_THUMBNAILS = 32

interface LocalThumbnail {
  image: HTMLImageElement
  url: string
  remote: string
  onError: () => void
}

/** 只接收已经显示的原图，不拥有 loader，也不会请求或解码后台原图。 */
export function createImageThumbnailFallback() {
  let pending: AbortController | undefined
  let disposed = false
  const thumbnails = new Map<string, LocalThumbnail>()

  function evict(id: string, entry: LocalThumbnail) {
    const { image } = entry
    image.removeEventListener('error', entry.onError)
    if (image.getAttribute('src') === entry.url) {
      image.removeAttribute('src')
      image.classList.remove('is-lazyloaded', 'has-lazyerror')
      image.classList.add('is-lazyloading')
    }
    if (entry.url.startsWith('blob:'))
      URL.revokeObjectURL(entry.url)
    thumbnails.delete(id)
  }

  function makeRoom() {
    if (thumbnails.size < MAX_THUMBNAILS)
      return true
    // 只看至多 32 个本地小图，且不驱逐正在显示的图片，避免长列表扫描与闪烁。
    for (const [id, entry] of thumbnails) {
      if (!entry.image.isConnected) {
        evict(id, entry)
        return true
      }
    }
    return false
  }

  return {
    resolve(id: string, image: HTMLImageElement) {
      const entry = thumbnails.get(id)
      if (!entry)
        return
      entry.image.removeEventListener('error', entry.onError)
      entry.image = image
      image.addEventListener('error', entry.onError)
      return entry.url
    },
    async reuse(id: string, getThumbnail: () => HTMLImageElement | undefined, source: HTMLImageElement, signal: AbortSignal, preview?: string) {
      pending?.abort()
      const image = getThumbnail()
      if (disposed || signal.aborted || !image || thumbnails.has(id) || !source.complete || !source.naturalWidth) {
        return
      }
      const needsFallback = () => image.isConnected && !image.classList.contains('is-lazyloaded') && getThumbnail() === image
      if (!needsFallback() || !makeRoom())
        return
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
        // 跨域直连原图不能导出 Canvas，缺图时改用小尺寸预览。
        if (preview) {
          url = preview
        }
        else {
          canvas = document.createElement('canvas')
          const ratio = Math.min(1, THUMBNAIL_EDGE / Math.max(source.naturalWidth, source.naturalHeight))
          canvas.width = Math.max(1, Math.round(source.naturalWidth * ratio))
          canvas.height = Math.max(1, Math.round(source.naturalHeight * ratio))
          const context = canvas.getContext('2d')
          if (!context)
            return
          context.drawImage(source, 0, 0, canvas.width, canvas.height)
          const thumbnail = canvas
          const blob = await new Promise<Blob | null>(resolve => thumbnail.toBlob(resolve, 'image/webp', 0.85))
          controller.signal.throwIfAborted()
          if (!blob || !needsFallback())
            return
          url = URL.createObjectURL(blob)
          const decoded = new Image()
          decoded.src = url
          try {
            await decodeImage(decoded, controller.signal)
          }
          finally {
            decoded.src = ''
          }
        }
        controller.signal.throwIfAborted()
        // 缩略图在分页后可能改用不同索引，虚拟列表也可能已卸载这个节点。
        if (!needsFallback())
          return
        const entry: LocalThumbnail = {
          image,
          url,
          remote: image.src,
          onError: () => {
            // 原 CDN 请求迟到的 error 不能隐藏已经成功显示的小图。
            if (entry.image.src === entry.url && entry.image.complete && entry.image.naturalWidth)
              entry.image.classList.remove('has-lazyerror')
          },
        }
        thumbnails.set(id, entry)
        committed = entry
        image.addEventListener('error', entry.onError)
        image.src = url
        url = undefined // 所有权交给有界缓存，切图取消也不撤销已接入的小图。
        await image.decode()
        if (thumbnails.get(id) === entry && image.src === entry.url) {
          image.classList.remove('is-lazyloading', 'has-lazyerror')
          image.classList.add('is-lazyloaded')
        }
      }
      catch {
        // 小图生成失败不影响主图、CDN 原有加载，也不触发原图重试。
        if (committed?.image === image && thumbnails.get(id) === committed) {
          evict(id, committed)
          if (image.isConnected)
            image.src = committed.remote
        }
      }
      finally {
        if (url?.startsWith('blob:'))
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
      pending?.abort()
      for (const [id, entry] of thumbnails)
        evict(id, entry)
    },
  }
}
