import type { SemanticSkin } from './beauty/index.js'
import type { SkinFrame, SkinResult } from './beauty/skin.worker.js'
import type {
  BeautyPassInput,
  CompiledColorGrade,
  VideoColorRenderer,
} from './engine/index.js'
import SkinWorker from './beauty/skin.worker.js?worker&inline'
import { createVideoColorRenderer, NEUTRAL_COLOR_GRADE } from './engine/index.js'
import { CONTEXT_LOSS_WINDOW_MS, IDLE_DISPOSE_DELAY_MS, MAX_CONTEXT_LOSSES_IN_WINDOW } from './pipeline.js'

export const MAX_PREVIEW_BEAUTY_CACHE = 24
const MAX_PREVIEW_ANALYSIS_DIMENSION = 480

export interface PreviewStylizerConfig {
  readonly colorGrade: CompiledColorGrade
  readonly disabledHDR: boolean
  readonly panelOpen: boolean
  readonly beauty: {
    readonly supported: boolean
    readonly smoothing: number
  }
}

export interface PreviewSkinWorkerLike {
  onmessage: ((event: MessageEvent<SkinResult>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  onmessageerror: ((event: MessageEvent) => void) | null
  postMessage: (message: SkinFrame, transfer: Transferable[]) => void
  terminate: () => void
}

export interface PreviewStylizerDependencies {
  readonly createRenderer?: (canvas: HTMLCanvasElement) => VideoColorRenderer
  readonly createSkinWorker?: () => PreviewSkinWorkerLike
  readonly createCanvas?: () => HTMLCanvasElement
  readonly scaleForSkin?: (image: ImageBitmap, maxDimension: number) => ImageBitmap | undefined
  readonly now?: () => number
}

export interface PreviewStylizerSinks {
  readonly onInvalidate?: () => void
  readonly logWarn?: (message: string, error?: unknown) => void
}

export interface PreviewStylizer {
  reconcile: (next: PreviewStylizerConfig) => void
  resetCache: () => void
  renderSource: (image: ImageBitmap) => CanvasImageSource
  dispose: () => void
}

interface PreviewSurface {
  readonly canvas: HTMLCanvasElement
  readonly renderer: VideoColorRenderer
  readonly onContextLost: (event: Event) => void
  readonly onContextRestored: () => void
  contextLost: boolean
  lastUploadedSkin: SemanticSkin | undefined
}

interface PreviewBeautyEntry {
  skin?: SemanticSkin | null
}

function isInvalidImageStateError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'InvalidStateError'
}

function createDefaultSkinScaler(): (image: ImageBitmap, maxDimension: number) => ImageBitmap | undefined {
  let canvas: OffscreenCanvas | undefined
  let context: OffscreenCanvasRenderingContext2D | null | undefined

  return (image, maxDimension) => {
    if (typeof OffscreenCanvas === 'undefined')
      return undefined
    if (image.width <= 0 || image.height <= 0)
      return undefined
    const scale = Math.min(1, maxDimension / Math.max(image.width, image.height))
    const width = Math.max(1, Math.round(image.width * scale))
    const height = Math.max(1, Math.round(image.height * scale))
    if (!canvas) {
      canvas = new OffscreenCanvas(width, height)
      context = canvas.getContext('2d', { alpha: false })
    }
    if (!context)
      return undefined
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    context.drawImage(image, 0, 0, width, height)
    return canvas.transferToImageBitmap()
  }
}

export function createPreviewStylizer(
  sinks: PreviewStylizerSinks = {},
  deps: PreviewStylizerDependencies = {},
): PreviewStylizer {
  const createRenderer = deps.createRenderer ?? createVideoColorRenderer
  const createSkin = deps.createSkinWorker ?? (() => new SkinWorker() as unknown as PreviewSkinWorkerLike)
  const createCanvas = deps.createCanvas ?? (() => document.createElement('canvas'))
  const scaleForSkin = deps.scaleForSkin ?? createDefaultSkinScaler()
  const getNow = deps.now ?? (() => performance.now())

  let disposed = false
  let desired: PreviewStylizerConfig = {
    colorGrade: NEUTRAL_COLOR_GRADE,
    disabledHDR: false,
    panelOpen: false,
    beauty: {
      supported: false,
      smoothing: 0,
    },
  }

  let surface: PreviewSurface | undefined
  let surfaceUnavailable = false
  let intentionallyDisposingSurface = false
  let contextLossTimestamps: number[] = []
  let idleDisposeTimer: ReturnType<typeof setTimeout> | undefined

  let cacheEpoch = 0
  const cache = new Map<ImageBitmap, PreviewBeautyEntry>()

  let skinWorker: PreviewSkinWorkerLike | undefined
  let skinFailed = false
  let skinInFlight: { readonly image: ImageBitmap, readonly epoch: number } | undefined
  let skinQueued: { readonly image: ImageBitmap, readonly epoch: number } | undefined

  function wantsBeauty(): boolean {
    return Boolean(
      desired.beauty.supported
      && desired.beauty.smoothing > 0
      && !skinFailed,
    )
  }

  function wantsWebGL(): boolean {
    return Boolean(desired.colorGrade.isEffective || desired.disabledHDR || wantsBeauty())
  }

  function clearIdleDisposeTimer() {
    if (idleDisposeTimer !== undefined) {
      globalThis.clearTimeout(idleDisposeTimer)
      idleDisposeTimer = undefined
    }
  }

  function disposeSurface() {
    clearIdleDisposeTimer()
    const current = surface
    if (!current)
      return
    surface = undefined
    intentionallyDisposingSurface = true
    try {
      current.canvas.removeEventListener('webglcontextlost', current.onContextLost)
      current.canvas.removeEventListener('webglcontextrestored', current.onContextRestored)
      current.renderer.dispose()
    }
    finally {
      intentionallyDisposingSurface = false
    }
  }

  function scheduleIdleDispose() {
    if (idleDisposeTimer !== undefined || !surface)
      return
    idleDisposeTimer = globalThis.setTimeout(() => {
      idleDisposeTimer = undefined
      if (disposed || skinInFlight)
        return
      // 主画面开启美颜不表示预览仍在使用，空闲时释放独立的模型和绘图资源。
      disposeSkinWorker()
      clearCacheEntries()
      disposeSurface()
    }, IDLE_DISPOSE_DELAY_MS)
  }

  function disposeSkinWorker() {
    skinQueued = undefined
    skinInFlight = undefined
    const active = skinWorker
    if (!active)
      return
    skinWorker = undefined
    active.onmessage = null
    active.onerror = null
    active.onmessageerror = null
    active.terminate()
  }

  function clearCacheEntries() {
    cacheEpoch += 1
    skinQueued = undefined
    for (const entry of cache.values())
      entry.skin?.mask.close()
    cache.clear()
    if (surface && !surface.contextLost && surface.lastUploadedSkin !== undefined) {
      surface.renderer.setSkin(undefined)
      surface.lastUploadedSkin = undefined
    }
  }

  function touchCacheEntry(image: ImageBitmap): PreviewBeautyEntry {
    const existing = cache.get(image)
    if (existing) {
      cache.delete(image)
      cache.set(image, existing)
      return existing
    }
    const created: PreviewBeautyEntry = {}
    cache.set(image, created)
    if (cache.size > MAX_PREVIEW_BEAUTY_CACHE) {
      for (const [key, value] of cache) {
        if (cache.size <= MAX_PREVIEW_BEAUTY_CACHE)
          break
        if (skinInFlight?.image === key)
          continue
        cache.delete(key)
        if (surface?.lastUploadedSkin && surface.lastUploadedSkin === value.skin) {
          if (!surface.contextLost)
            surface.renderer.setSkin(undefined)
          surface.lastUploadedSkin = undefined
        }
        value.skin?.mask.close()
      }
    }
    return created
  }

  function ensureSurface(): PreviewSurface | undefined {
    if (surface)
      return surface
    if (surfaceUnavailable)
      return undefined

    const canvas = createCanvas()
    let renderer: VideoColorRenderer
    try {
      renderer = createRenderer(canvas)
    }
    catch (error) {
      surfaceUnavailable = true
      sinks.logWarn?.('预览图色彩渲染初始化失败，已回退原图', error)
      return undefined
    }

    const onContextLost = (event: Event) => {
      if (disposed || intentionallyDisposingSurface || !surface || surface.canvas !== canvas)
        return
      const now = getNow()
      contextLossTimestamps = contextLossTimestamps.filter(ts => now - ts <= CONTEXT_LOSS_WINDOW_MS)
      contextLossTimestamps.push(now)
      if (contextLossTimestamps.length >= MAX_CONTEXT_LOSSES_IN_WINDOW) {
        surfaceUnavailable = true
        disposeSurface()
        sinks.onInvalidate?.()
        return
      }
      event.preventDefault()
      surface.contextLost = true
      surface.lastUploadedSkin = undefined
    }

    const onContextRestored = () => {
      if (disposed || !surface || surface.canvas !== canvas)
        return
      try {
        surface.renderer.restore()
      }
      catch (error) {
        surfaceUnavailable = true
        disposeSurface()
        sinks.logWarn?.('预览图色彩渲染恢复失败，已回退原图', error)
        sinks.onInvalidate?.()
        return
      }
      surface.contextLost = false
      surface.lastUploadedSkin = undefined
      if (!wantsWebGL()) {
        surface.renderer.trimMemory()
        if (!desired.panelOpen)
          scheduleIdleDispose()
        return
      }
      sinks.onInvalidate?.()
    }

    canvas.addEventListener('webglcontextlost', onContextLost)
    canvas.addEventListener('webglcontextrestored', onContextRestored)
    surface = {
      canvas,
      renderer,
      onContextLost,
      onContextRestored,
      contextLost: false,
      lastUploadedSkin: undefined,
    }
    return surface
  }

  function handleSkinFailure(error: unknown) {
    if (disposed || skinFailed)
      return
    skinFailed = true
    disposeSkinWorker()
    sinks.logWarn?.('预览图人像分割不可用，已保持色彩处理', error)
    sinks.onInvalidate?.()
  }

  function ensureSkinWorker(): PreviewSkinWorkerLike | undefined {
    if (skinWorker)
      return skinWorker
    try {
      const worker = createSkin()
      worker.onmessage = ({ data }: MessageEvent<SkinResult>) => {
        if (disposed) {
          if (data.kind === 'mask') {
            data.skin?.mask.close()
            data.segmentation?.mask.close()
            data.segmentation?.reference.close()
          }
          return
        }
        if (data.kind === 'delegate')
          return
        scheduleIdleDispose()
        const finished = skinInFlight
        skinInFlight = undefined
        if (data.kind === 'error') {
          handleSkinFailure(new Error(data.message))
          return
        }
        data.segmentation?.mask.close()
        data.segmentation?.reference.close()
        if (!finished || finished.epoch !== cacheEpoch || !wantsBeauty()) {
          data.skin?.mask.close()
          pumpSkin()
          return
        }
        const entry = touchCacheEntry(finished.image)
        entry.skin?.mask.close()
        entry.skin = data.skin ?? null
        if (data.skin)
          sinks.onInvalidate?.()
        pumpSkin()
      }
      worker.onerror = event => handleSkinFailure(new Error(event.message || '无法运行预览图分割 Worker'))
      worker.onmessageerror = () => handleSkinFailure(new Error('无法读取预览图分割结果'))
      skinWorker = worker
      return worker
    }
    catch (error) {
      handleSkinFailure(error)
      return undefined
    }
  }

  function pumpSkin() {
    if (disposed || skinInFlight || !skinQueued || !wantsBeauty())
      return
    const worker = ensureSkinWorker()
    if (!worker)
      return

    while (skinQueued && !skinInFlight) {
      const job = skinQueued
      skinQueued = undefined
      if (job.epoch !== cacheEpoch || job.image.width <= 0 || job.image.height <= 0)
        continue
      let scaled: ImageBitmap | undefined
      try {
        scaled = scaleForSkin(job.image, MAX_PREVIEW_ANALYSIS_DIMENSION)
        if (!scaled) {
          if (job.image.width <= 0 || job.image.height <= 0)
            continue
          handleSkinFailure(new Error('无法创建预览图分割输入画布'))
          return
        }
        skinInFlight = job
        worker.postMessage(
          {
            image: scaled,
            skin: true,
            debugSegmentation: false,
            measurePerformance: false,
          },
          [scaled],
        )
        scaled = undefined
      }
      catch (error) {
        scaled?.close()
        skinInFlight = undefined
        if (isInvalidImageStateError(error))
          continue
        handleSkinFailure(error)
        return
      }
    }
  }

  function scheduleSkin(image: ImageBitmap) {
    if (disposed || !wantsBeauty())
      return
    if (skinInFlight?.image === image)
      return
    skinQueued = { image, epoch: cacheEpoch }
    pumpSkin()
  }

  return {
    reconcile(next) {
      if (disposed)
        return
      const prev = desired
      if (next.beauty.smoothing <= 0 || !next.beauty.supported)
        skinFailed = false

      desired = next

      if (!wantsBeauty())
        disposeSkinWorker()

      if (!wantsWebGL()) {
        if (surface && !surface.contextLost) {
          if (surface.lastUploadedSkin !== undefined) {
            surface.renderer.setSkin(undefined)
            surface.lastUploadedSkin = undefined
          }
          surface.renderer.trimMemory()
        }
      }
      scheduleIdleDispose()

      const visualChanged = prev.colorGrade !== next.colorGrade
        || prev.disabledHDR !== next.disabledHDR
        || prev.beauty.supported !== next.beauty.supported
        || prev.beauty.smoothing !== next.beauty.smoothing
      if (visualChanged)
        sinks.onInvalidate?.()
    },

    resetCache() {
      if (disposed)
        return
      surfaceUnavailable = false
      contextLossTimestamps = []
      clearCacheEntries()
    },

    renderSource(image) {
      if (disposed || !wantsWebGL() || image.width <= 0 || image.height <= 0)
        return image

      const activeSurface = ensureSurface()
      if (!activeSurface || activeSurface.contextLost)
        return image

      clearIdleDisposeTimer()
      scheduleIdleDispose()
      let beautyPass: BeautyPassInput | undefined
      if (wantsBeauty()) {
        const entry = touchCacheEntry(image)
        if (entry.skin === undefined) {
          scheduleSkin(image)
        }
        else if (entry.skin) {
          if (activeSurface.lastUploadedSkin !== entry.skin) {
            activeSurface.renderer.setSkin(entry.skin)
            activeSurface.lastUploadedSkin = entry.skin
          }
          beautyPass = { kind: 'guided', strength: desired.beauty.smoothing }
        }
      }

      if (!beautyPass && activeSurface.lastUploadedSkin !== undefined) {
        activeSurface.renderer.setSkin(undefined)
        activeSurface.lastUploadedSkin = undefined
      }

      try {
        activeSurface.renderer.draw({
          source: image,
          width: image.width,
          height: image.height,
          colorGrade: desired.colorGrade,
          matchMacVideoOverlay: false,
          beauty: beautyPass,
        })
        return activeSurface.canvas
      }
      catch (error) {
        surfaceUnavailable = true
        disposeSurface()
        sinks.logWarn?.('预览图色彩渲染异常，已回退原图', error)
        return image
      }
    },

    dispose() {
      if (disposed)
        return
      disposed = true
      disposeSkinWorker()
      clearCacheEntries()
      disposeSurface()
    },
  }
}
