import type { SkinFrame, SkinResult } from './skin.worker.js'
import type { BeautyAnalysis, BeautyDelegate, BeautyFrame } from './types.js'
import SkinWorker from './skin.worker.js?worker&inline'
import { SKIN_MASK_LIFETIME_SEC } from './types.js'

const skinIntervalMs = 105
const maxGpuSkinIntervalMs = 340
const segmentationDeliveryMarginMs = 185

interface SkinJob extends BeautyFrame {
  generation: number
  observedAt: number
}

function send(message: BeautyAnalysis, transfer: Transferable[] = []) {
  globalThis.postMessage(message, { transfer })
}

function initialize() {
  let active: { id: number, width: number, height: number, skin: boolean, debugSegmentation: boolean } | undefined
  let generation = 0
  let skinWorker: Worker | undefined
  let skinDelegate: BeautyDelegate | undefined
  let lastMaskTime: number | undefined
  let gpuSkinMs = 0
  let lastSkinStart = -Infinity
  let latestSampleTime = -Infinity
  let skinTimer: { handle: ReturnType<typeof setTimeout>, startAt: number } | undefined
  let inFlight: SkinJob | undefined
  let queued: SkinJob | undefined

  function resetSkin() {
    clearTimeout(skinTimer?.handle)
    skinTimer = undefined
    lastSkinStart = -Infinity
    lastMaskTime = undefined
    generation++
    queued?.image.close()
    queued = undefined
  }

  function failSkin(error: unknown) {
    skinWorker?.terminate()
    skinWorker = undefined
    skinDelegate = undefined
    gpuSkinMs = 0
    inFlight = undefined
    resetSkin()
    reportError(error)
  }

  function getSkinWorker() {
    if (skinWorker)
      return skinWorker
    const worker = new SkinWorker()
    skinWorker = worker
    worker.addEventListener('message', onSkinResult)
    worker.addEventListener('error', event => failSkin(new Error(event.message || '无法运行皮肤分割 worker')))
    worker.addEventListener('messageerror', () => failSkin(new Error('无法读取皮肤分割结果')))
    return worker
  }

  function sendSkinFrame() {
    if (inFlight || !queued)
      return
    const now = performance.now()
    const interval = Math.min(maxGpuSkinIntervalMs, gpuSkinMs * 2)
    let deadline = now
    if (!queued.immediate && lastMaskTime !== undefined) {
      const age = (queued.maskPresentationTime ?? queued.mediaTime) - lastMaskTime
      const clockRate = queued.maskPresentationTime === undefined ? queued.playbackRate : 1
      const expiresAt = queued.observedAt + (SKIN_MASK_LIFETIME_SEC - age) * 1000 / clockRate
      deadline = expiresAt - gpuSkinMs - segmentationDeliveryMarginMs
    }
    const startAt = queued.immediate
      ? now
      : Math.max(lastSkinStart + skinIntervalMs, Math.min(lastSkinStart + interval, deadline))
    if (!queued.immediate && skinTimer && skinTimer.startAt <= startAt)
      return
    clearTimeout(skinTimer?.handle)
    skinTimer = undefined
    const delay = startAt - now
    if (delay > 0) {
      const handle = setTimeout(() => {
        skinTimer = undefined
        sendSkinFrame()
      }, delay)
      skinTimer = { handle, startAt }
      return
    }
    const job = queued
    queued = undefined
    try {
      const worker = getSkinWorker()
      const { image, skin, debugSegmentation, measurePerformance } = job
      worker.postMessage({ image, skin, debugSegmentation, measurePerformance } satisfies SkinFrame, [image])
      inFlight = job
      lastSkinStart = performance.now()
    }
    catch (error) {
      job.image.close()
      failSkin(error)
    }
  }

  function onSkinResult({ data }: MessageEvent<SkinResult>) {
    if (data.kind === 'delegate') {
      skinDelegate = data.delegate
      gpuSkinMs = 0
      send(data)
      return
    }
    const source = inFlight
    inFlight = undefined
    if (data.kind === 'error') {
      failSkin(data.message)
      return
    }
    if (skinDelegate === 'GPU' && Number.isFinite(lastSkinStart)) {
      const elapsed = Math.min(maxGpuSkinIntervalMs, performance.now() - lastSkinStart)
      gpuSkinMs = gpuSkinMs ? gpuSkinMs * 0.7 + elapsed * 0.3 : elapsed
    }

    const { segmentation, elapsedMs } = data
    let delivered = false
    let skin: typeof data.skin
    try {
      if (!source || source.generation !== generation)
        return
      const { id, sequence, mediaTime, maskPresentationTime } = source
      const sampleTime = maskPresentationTime ?? mediaTime
      if (source.skin && latestSampleTime - sampleTime <= SKIN_MASK_LIFETIME_SEC)
        skin = data.skin
      const transfer: ImageBitmap[] = []
      if (skin)
        transfer.push(skin.mask)
      if (segmentation)
        transfer.push(segmentation.mask, segmentation.reference)
      send({ kind: 'mask', id, sequence, mediaTime, maskPresentationTime, skin, segmentation, elapsedMs }, transfer)
      delivered = true
      lastMaskTime = skin ? sampleTime : undefined
    }
    catch (error) {
      lastMaskTime = undefined
      reportError(error)
    }
    finally {
      if (!delivered || !skin)
        data.skin?.mask.close()
      if (!delivered && segmentation) {
        segmentation.mask.close()
        segmentation.reference.close()
      }
      sendSkinFrame()
    }
  }

  globalThis.addEventListener('message', ({ data }: MessageEvent<BeautyFrame>) => {
    const { id, sequence, image, reset, skin, debugSegmentation, mediaTime } = data
    const { width, height } = image
    const options = { id, width, height, skin, debugSegmentation }
    if (reset || !active || active.id !== id || active.width !== width || active.height !== height
      || active.skin !== skin || active.debugSegmentation !== debugSegmentation) {
      resetSkin()
    }
    active = options
    latestSampleTime = data.maskPresentationTime ?? mediaTime
    queued?.image.close()
    queued = { ...data, generation, observedAt: performance.now() }
    send({ kind: 'accepted', sequence })
    sendSkinFrame()
  })
  send({ kind: 'ready' })
}

function reportError(error: unknown) {
  send({ kind: 'error', message: error instanceof Error ? error.message : String(error) })
}

try {
  initialize()
}
catch (error) {
  reportError(error)
}
