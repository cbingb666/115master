import type { ImageLoader, ImageResource } from '@115master/ui'
import { image as imageUtil } from '@115master/utils'
import { IMAGE_CACHE_NAMESPACES, IMAGE_CACHE_TTL_MS, imageCache } from '@/utils/cache'
import { GMRequest } from '@/utils/request/gmRequest'

interface TransformOptions {
  maxWidth?: number
  maxHeight?: number
  quality?: number
  type?: string
}

interface GMImageLoaderOptions {
  referer: string
  cache?: boolean
  maxAge?: number
  transform?: TransformOptions | false
  missingSrc?: string
  confirmMissing?: (url: string, status: number, signal: AbortSignal) => Promise<boolean>
}

const CACHE_VERSION = 1
const DEFAULT_MAX_AGE = IMAGE_CACHE_TTL_MS
const DEFAULT_TRANSFORM: TransformOptions = {
  maxWidth: 720,
  maxHeight: 720,
  quality: 0.8,
  type: 'image/webp',
}
const gm = new GMRequest()

function abort(signal: AbortSignal) {
  if (signal.aborted)
    throw signal.reason ?? new DOMException('请求已取消', 'AbortError')
}

function resource(blob: Blob): ImageResource {
  const src = URL.createObjectURL(blob)
  return {
    src,
    dispose: () => URL.revokeObjectURL(src),
  }
}

export function createGMImageLoader(options: GMImageLoaderOptions): ImageLoader {
  const cache = options.cache ?? true
  const maxAge = options.maxAge ?? DEFAULT_MAX_AGE
  const transform = options.transform === false ? false : { ...DEFAULT_TRANSFORM, ...options.transform }
  const { confirmMissing, missingSrc, referer } = options
  const cacheOptions = JSON.stringify([CACHE_VERSION, referer, cache, maxAge, transform])

  return {
    key: missingSrc ? JSON.stringify([cacheOptions, missingSrc, Boolean(confirmMissing)]) : cacheOptions,
    async load(url, signal) {
      const cacheKey = `gm-image:${JSON.stringify([cacheOptions, url])}`
      if (cache) {
        const hit = await imageCache.get(IMAGE_CACHE_NAMESPACES.remote, cacheKey)
        abort(signal)
        if (hit)
          return resource(hit.blob)
      }

      const response = await gm.get(url, {
        headers: referer ? { Referer: referer } : {},
        responseType: 'blob',
        signal,
      })
      if (!response.ok) {
        if (missingSrc && (response.status === 404 || response.status === 410 || await confirmMissing?.(url, response.status, signal)))
          return { src: missingSrc }
        throw new Error(`图片请求失败: HTTP ${response.status}`)
      }

      const original = await response.blob()
      abort(signal)
      if (original.type && !original.type.startsWith('image/'))
        throw new Error(`图片响应类型无效: ${original.type}`)

      const blob = transform ? await imageUtil.compress(original, transform) : original
      abort(signal)
      if (cache)
        await imageCache.set(IMAGE_CACHE_NAMESPACES.remote, cacheKey, blob, { ttlMs: maxAge })
      abort(signal)
      return resource(blob)
    },
  }
}
