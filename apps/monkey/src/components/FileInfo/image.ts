import type { FileInfoTarget } from './types'
import { Utils115 } from '@/utils/utils115'

export function imageExtension(item: FileInfoTarget) {
  return (item.ico || /\.([^.]+)$/.exec(item.n)?.[1] || '').toLowerCase()
}

export function isImageTarget(item: FileInfoTarget) {
  return item.fc === 1 && item.iv !== 1 && (Utils115.isImage(imageExtension(item)) || Boolean(item.u))
}

/** 接口图片地址只用于加载媒体，不接受可执行协议。 */
export function imageUrl(value?: string) {
  if (!value)
    return undefined
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) ? url.href : undefined
  }
  catch {
    return undefined
  }
}

/** 只向此函数传入源文件或未压缩图片地址，缩略图不能用于推断原图尺寸。 */
export function readImageDimensions(url: string, signal: AbortSignal): Promise<{ width: number, height: number }> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const image = new Image()
    const timer = setTimeout(() => finish(new Error('读取图片超时，请重试')), 30_000)

    function finish(error?: Error) {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      image.onload = null
      image.onerror = null
      const { naturalWidth: width, naturalHeight: height } = image
      image.removeAttribute('src')
      if (error)
        reject(error)
      else
        resolve({ width, height })
    }

    function abort() {
      finish(new DOMException('图片读取已取消', 'AbortError'))
    }

    image.onload = () => {
      const dimensions = [image.naturalWidth, image.naturalHeight]
      finish(dimensions.every(value => Number.isFinite(value) && value > 0) ? undefined : new Error('无法读取图片尺寸，请重试'))
    }
    image.onerror = () => finish(new Error('无法读取原图，图片可能暂时不可用或浏览器不支持此格式'))
    signal.addEventListener('abort', abort, { once: true })
    image.src = url
  })
}
