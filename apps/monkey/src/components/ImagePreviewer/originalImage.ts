import type { Share } from '@115master/drive115'
import { drive115 } from '@/utils/drive115Instance'
import { GMRequestInstance } from '@/utils/request/gmRequest'
import { Utils115 } from '@/utils/utils115'
import { schedulePreviewRequest } from './previewRequests'

export interface OriginalImageResult {
  src: string
  image?: HTMLImageElement
  original: boolean
  reason?: string
  onDisplayFailure?: () => void
}

const API_COOLDOWN = 60_000
const CACHE_TTL = 60_000
/** 仅保留防止异常文件耗尽内存的硬上限；正常照片由实际显示性能决定。 */
const MAX_BYTES = 64 * 1024 * 1024
const MAX_PIXELS = 100_000_000
let pausedUntil = 0

function abortError(signal: AbortSignal) {
  return signal.reason ?? new DOMException('请求已取消', 'AbortError')
}

export async function readOriginalDownload(item: Share.Entity.FilesItem, result: OriginalImageResult, signal: AbortSignal) {
  signal.throwIfAborted()
  const size = Number(item.s)
  if (!result.original || !Number.isSafeInteger(size) || size <= 0 || size > MAX_BYTES || !/^[a-f0-9]{40}$/i.test(item.sha))
    throw new Error('原图或校验信息不可用')

  let response: Response
  if (result.image) {
    /**
     * 保留管理器默认重定向，避免 ScriptCat 1.5.2 因显式指定 redirect 切到 GM 的 fetch 路径。
     * anonymous: true 也会触发该路径，但仅对以下文件源允许非匿名请求。
     */
    const fileHost = ['https://dl.115cdn.net', 'https://cdnfhnfile.115cdn.net'].includes(new URL(result.src).origin)
    response = await GMRequestInstance.get(result.src, {
      signal,
      responseType: 'blob',
      credentials: fileHost ? 'include' : 'omit',
      managerRedirect: true,
      maxResponseBytes: size,
      timeout: 30000,
    })
  }
  else {
    response = await fetch(result.src, { signal })
  }
  if (!response.ok)
    throw new Error('原图下载失败')
  const blob = await response.blob()
  if (blob.size !== size)
    throw new Error('原图大小不匹配')
  const digest = await crypto.subtle.digest('SHA-1', await blob.arrayBuffer())
  const sha = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  if (sha !== item.sha.toLowerCase())
    throw new Error('原图校验失败')
  signal.throwIfAborted()
  return blob
}

function loadJPEG(src: string, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    function cleanup() {
      signal.removeEventListener('abort', fail)
      image.removeEventListener('error', fail)
      image.removeEventListener('load', loaded)
    }
    function fail() {
      cleanup()
      image.removeAttribute('src')
      reject(signal.reason ?? new Error('原图加载失败'))
    }
    function loaded() {
      cleanup()
      resolve(image)
    }
    signal.addEventListener('abort', fail, { once: true })
    image.addEventListener('error', fail)
    image.addEventListener('load', loaded)
    image.decoding = 'async'
    image.referrerPolicy = 'no-referrer'
    image.src = src
  })
}

function releaseOriginal(result: OriginalImageResult) {
  if (result.original && !result.image)
    URL.revokeObjectURL(result.src)
}

function imageMetadata(bytes: ArrayBuffer): { width: number, height: number, mime: string } | undefined {
  const data = new DataView(bytes)
  const text = (offset: number, length: number) => String.fromCharCode(...new Uint8Array(bytes, offset, length))
  if (data.byteLength >= 24 && data.getUint32(0) === 0x89504E47 && data.getUint32(4) === 0x0D0A1A0A && text(12, 4) === 'IHDR') {
    for (let offset = 8; offset + 12 <= data.byteLength;) {
      const length = data.getUint32(offset)
      if (text(offset + 4, 4) === 'acTL')
        return undefined
      offset += length + 12
    }
    return { width: data.getUint32(16), height: data.getUint32(20), mime: 'image/png' }
  }
  if (data.byteLength >= 4 && data.getUint16(0) === 0xFFD8) {
    let offset = 2
    while (offset + 4 <= data.byteLength) {
      if (data.getUint8(offset++) !== 0xFF)
        return undefined
      while (offset < data.byteLength && data.getUint8(offset) === 0xFF)
        offset++
      if (offset + 3 > data.byteLength)
        return undefined
      const marker = data.getUint8(offset++)
      if (marker === 0xDA || marker === 0xD9)
        return undefined
      const length = data.getUint16(offset)
      if (length < 2 || offset + length > data.byteLength)
        return undefined
      if ([0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF].includes(marker) && length >= 7)
        return { width: data.getUint16(offset + 5), height: data.getUint16(offset + 3), mime: 'image/jpeg' }
      offset += length
    }
  }
  if (data.byteLength >= 30 && text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') {
    const chunk = text(12, 4)
    if (chunk === 'VP8X') {
      if (data.getUint8(20) & 0x02)
        return undefined
      const uint24 = (offset: number) => data.getUint8(offset) + data.getUint8(offset + 1) * 256 + data.getUint8(offset + 2) * 65536
      return { width: uint24(24) + 1, height: uint24(27) + 1, mime: 'image/webp' }
    }
    if (chunk === 'VP8 ' && data.getUint8(23) === 0x9D && data.getUint8(24) === 0x01 && data.getUint8(25) === 0x2A)
      return { width: data.getUint16(26, true) & 0x3FFF, height: data.getUint16(28, true) & 0x3FFF, mime: 'image/webp' }
    if (chunk === 'VP8L' && data.getUint8(20) === 0x2F) {
      const bits = data.getUint32(21, true)
      return { width: (bits & 0x3FFF) + 1, height: ((bits >>> 14) & 0x3FFF) + 1, mime: 'image/webp' }
    }
  }
}

interface OriginalLoad {
  controller: AbortController
  request: Promise<OriginalImageResult>
  consumers: Set<{ foreground: boolean }>
  hadForeground: boolean
  settled: boolean
  estimatedBytes: number
}

interface ResolvedOriginal {
  result: OriginalImageResult
  bytes: number
  cacheable: boolean
}

/** 预览窗口共享原图缓存；预取只下载与校验，解码仍留给实际显示层。 */
export function createOriginalImageLoader(options: { maxCacheBytes?: number } = {}) {
  const defaultBudget = 96 * 1024 * 1024
  const budget = Number.isFinite(options.maxCacheBytes) && options.maxCacheBytes! > 0
    ? Math.min(defaultBudget, options.maxCacheBytes!)
    : defaultBudget
  const cache = new Map<string, { result: OriginalImageResult, expires: number, bytes: number }>()
  const pending = new Map<string, OriginalLoad>()
  const sizes = new Map<string, number>()
  const lifetime = new AbortController()
  let cachedBytes = 0
  let currentKey = ''
  let currentBytes = 0
  let paused = false

  function keyOf(item: Share.Entity.FilesItem) {
    return `${item.pc || (item.fc === 1 ? item.fid : item.cid)}:${item.sha}:${item.s}`
  }

  function fallback(item: Share.Entity.FilesItem, reason: string): OriginalImageResult {
    return { src: Utils115.getScaleThumbnail(item.u), original: false, reason }
  }

  function evict(key: string) {
    const entry = cache.get(key)
    if (!entry)
      return
    releaseOriginal(entry.result)
    cachedBytes -= entry.bytes
    cache.delete(key)
  }

  function expire() {
    for (const [key, entry] of cache) {
      // 正在显示的 URL 不能因为预取或 TTL 到期而被撤销。
      if ((key !== currentKey || !entry.result.original) && entry.expires <= Date.now())
        evict(key)
    }
  }

  function setCurrent(item: Share.Entity.FilesItem) {
    expire()
    currentKey = keyOf(item)
    currentBytes = sizes.get(currentKey) ?? (Number(item.s) || 0)
    for (const [key, request] of pending) {
      if (key !== currentKey && !request.consumers.size && !request.settled)
        request.controller.abort()
    }
    expire()
  }

  function hasBudget(key: string, bytes: number, declaredBytes: number) {
    if (key === currentKey)
      return true
    // 实际体积超出申报时，不为远邻挤掉已就绪的近邻；下次预取复用真实大小判断。
    if (bytes > declaredBytes && cachedBytes + bytes > budget)
      return false
    const protectedBytes = cache.get(currentKey)?.bytes ?? currentBytes
    let reserved = 0
    for (const [id, request] of pending) {
      if (id !== key && id !== currentKey && !request.controller.signal.aborted && !request.settled)
        reserved += request.estimatedBytes
    }
    return protectedBytes + reserved + bytes <= budget
  }

  function remember(key: string, item: Share.Entity.FilesItem, resolved: ResolvedOriginal) {
    const { result, bytes } = resolved
    if (!resolved.cacheable)
      return result
    expire()
    const limit = key === currentKey ? Math.max(budget, bytes) : budget
    for (const id of cache.keys()) {
      if (cache.size < 8 && cachedBytes + bytes <= limit)
        break
      if (id !== currentKey)
        evict(id)
    }
    if (cachedBytes + bytes > limit) {
      releaseOriginal(result)
      return fallback(item, '为限制内存占用，暂用预览图')
    }
    cache.set(key, { result, expires: Date.now() + CACHE_TTL, bytes })
    cachedBytes += bytes
    return result
  }

  async function resolve(item: Share.Entity.FilesItem, key: string, request: OriginalLoad): Promise<ResolvedOriginal> {
    const signal = request.controller.signal
    const preview = (reason: string, cacheable = true): ResolvedOriginal => ({ result: fallback(item, reason), bytes: 0, cacheable })
    signal.throwIfAborted()
    const extension = item.n.split('.').pop()?.toLowerCase()
    if (!extension || !['jpg', 'jpeg', 'png', 'webp'].includes(extension))
      return preview('当前格式使用兼容预览')
    const size = Number(item.s)
    if (!Number.isFinite(size) || size <= 0 || size > MAX_BYTES)
      return preview('原图较大')
    if (!hasBudget(key, request.estimatedBytes, size))
      return preview('为限制内存占用，暂用预览图', false)
    if (!item.pc || paused || Date.now() < pausedUntil)
      return preview('原图请求已暂停')
    let download
    try {
      download = await schedulePreviewRequest(
        requestSignal => drive115.video.webApiFilesDownload(item.pc, requestSignal),
        signal,
        { priority: () => key === currentKey || [...request.consumers].some(consumer => consumer.foreground) ? 'foreground' : 'background' },
      )
    }
    catch {
      if (signal.aborted)
        throw abortError(signal)
      paused = true
      return preview('原图暂不可用')
    }
    signal.throwIfAborted()
    if (!hasBudget(key, request.estimatedBytes, size))
      return preview('为限制内存占用，暂用预览图', false)
    let src: string | undefined
    try {
      const href = new URL(download.url.url)
      if (!['http:', 'https:'].includes(href.protocol))
        return preview('原图链接不可用')
      const transfer = AbortSignal.any([signal, AbortSignal.timeout(8000)])
      let response: Response
      try {
        /**
         * 优先用浏览器原生 fetch。115 浏览器 36.0.1 配 ScriptCat 1.5.2 时，GM_xmlhttpRequest
         * 的 fetch: true 路径中转大块响应可能栈溢出丢块，即使返回 200 且 JPEG 可解码也可能花屏。
         * 花屏反馈 https://github.com/cbingb666/115master/issues/538
         * 上游复现 https://github.com/scriptscat/scriptcat/issues/1914
         */
        response = await fetch(href, { signal: transfer, credentials: 'omit', referrerPolicy: 'no-referrer' })
      }
      catch {
        transfer.throwIfAborted()
        // 无 CORS 时浏览器仍能显示 JPEG。PNG 和 WebP 必须读取文件头排除动图。
        if (href.protocol === 'https:' && (extension === 'jpg' || extension === 'jpeg')) {
          const image = await loadJPEG(href.href, transfer)
          transfer.throwIfAborted()
          if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > MAX_PIXELS)
            return preview('原图尺寸超出安全范围')
          return { result: { src: href.href, image, original: true }, bytes: size, cacheable: true }
        }
        response = await GMRequestInstance.get(href.href, {
          signal: transfer,
          responseType: 'arraybuffer',
          redirect: 'follow',
          timeout: 8000,
        })
      }
      transfer.throwIfAborted()
      if (!response.ok) {
        paused = true
        pausedUntil = Date.now() + API_COOLDOWN
        return preview('原图暂不可用')
      }
      const bytes = await response.arrayBuffer()
      transfer.throwIfAborted()
      if (bytes.byteLength < size)
        return preview('原图数据不完整，使用预览图')
      sizes.delete(key)
      sizes.set(key, bytes.byteLength)
      if (sizes.size > 16)
        sizes.delete(sizes.keys().next().value!)
      request.estimatedBytes = bytes.byteLength
      if (key === currentKey)
        currentBytes = bytes.byteLength
      if (bytes.byteLength > MAX_BYTES)
        return preview('原图较大')
      const metadata = imageMetadata(bytes)
      if (!metadata)
        return preview('当前格式或动图使用兼容预览')
      if (!metadata.width || !metadata.height || metadata.width * metadata.height > MAX_PIXELS)
        return preview('原图尺寸超出安全范围')
      if (!hasBudget(key, bytes.byteLength, size))
        return preview('为限制内存占用，暂用预览图', false)
      src = URL.createObjectURL(new Blob([bytes], { type: metadata.mime }))
      return { result: { src, original: true }, bytes: bytes.byteLength, cacheable: true }
    }
    catch {
      if (src)
        URL.revokeObjectURL(src)
      if (signal.aborted)
        throw abortError(signal)
      if (!src) {
        paused = true
        pausedUntil = Date.now() + API_COOLDOWN
      }
      return preview('原图加载较慢或无法显示')
    }
  }

  function subscribe(key: string, request: OriginalLoad, signal: AbortSignal, foreground: boolean): Promise<OriginalImageResult> {
    signal.throwIfAborted()
    const consumer = { foreground }
    request.consumers.add(consumer)
    request.hadForeground ||= foreground
    return new Promise((resolve, reject) => {
      const release = () => {
        signal.removeEventListener('abort', abort)
        request.consumers.delete(consumer)
        // 选中的预取保活到前台 load 接管；已经取消的前台任务则按原行为中止。
        if (!request.settled && !request.consumers.size && (key !== currentKey || request.hadForeground))
          request.controller.abort()
      }
      function abort() {
        release()
        reject(abortError(signal))
      }
      signal.addEventListener('abort', abort, { once: true })
      request.request.then((result) => {
        release()
        if (signal.aborted)
          reject(abortError(signal))
        else
          resolve(result)
      }, (cause) => {
        release()
        reject(cause)
      })
    })
  }

  function get(item: Share.Entity.FilesItem, signal: AbortSignal, foreground: boolean): Promise<OriginalImageResult> {
    signal.throwIfAborted()
    lifetime.signal.throwIfAborted()
    if (foreground)
      setCurrent(item)
    expire()
    const key = keyOf(item)
    const entry = cache.get(key)
    if (entry?.result.image && !entry.result.image.src) {
      evict(key)
    }
    else if (entry) {
      cache.delete(key)
      cache.set(key, entry)
      return Promise.resolve(entry.result)
    }
    const existing = pending.get(key)
    if (existing && !existing.controller.signal.aborted)
      return subscribe(key, existing, signal, foreground)
    const controller = new AbortController()
    const abort = () => controller.abort()
    lifetime.signal.addEventListener('abort', abort, { once: true })
    let shared!: OriginalLoad
    const request = Promise.resolve().then(() => resolve(item, key, shared)).then((resolved) => {
      if (controller.signal.aborted) {
        releaseOriginal(resolved.result)
        throw abortError(controller.signal)
      }
      shared.settled = true
      const result = resolved.result
      if (result.original) {
        result.onDisplayFailure = () => {
          // 仅替换仍属于此次加载的缓存；过期回调不能撤销后来的原图。
          if (cache.get(key)?.result === result) {
            evict(key)
            remember(key, item, { result: fallback(item, '当前设备无法流畅显示原图'), bytes: 0, cacheable: true })
          }
        }
      }
      return remember(key, item, resolved)
    }).finally(() => {
      shared.settled = true
      if (pending.get(key) === shared)
        pending.delete(key)
      lifetime.signal.removeEventListener('abort', abort)
    })
    shared = { controller, request, consumers: new Set(), hadForeground: false, settled: false, estimatedBytes: sizes.get(key) ?? Math.max(0, Number(item.s) || 0) }
    pending.set(key, shared)
    return subscribe(key, shared, signal, foreground)
  }

  async function load(item: Share.Entity.FilesItem, signal: AbortSignal) {
    return get(item, signal, true)
  }

  async function prefetch(item: Share.Entity.FilesItem, signal: AbortSignal) {
    return get(item, signal, false)
  }

  function dispose() {
    lifetime.abort()
    for (const key of cache.keys())
      evict(key)
    sizes.clear()
  }

  return { load, prefetch, setCurrent, dispose }
}
