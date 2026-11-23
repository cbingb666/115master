import type { GanCorrection } from '../videoBeauty/ganInference'
import type { BeautyPerformanceStats } from '../videoBeauty/performanceStats'
import type { BeautyStrengths } from '../videoBeauty/renderBeauty'
import type { BeautyAnalysis, BeautyDelegate, BeautyFrame, RawSegmentation, SemanticSkin } from '../videoBeauty/types'
import type { PlayerContext } from './usePlayerProvide'
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import BeautyWorker from '../videoBeauty/analyze.worker?worker&inline'
import { createGanInference } from '../videoBeauty/ganInference'
import { monitorBeautyPerformance } from '../videoBeauty/performanceStats'
import { createBeautyRenderer } from '../videoBeauty/renderBeauty'
import { skinMaskLifetime } from '../videoBeauty/types'
import { PlayerCoreType } from './playerCore/types'

type BeautyStatus = 'off' | 'loading' | 'searching' | 'active' | 'unavailable'
type BeautySmoothingMode = 'guided' | 'gan'
type BeautyGanStatus = 'idle' | 'loading' | 'ready' | 'fallback'

interface DisplayedSkin {
  source: SemanticSkin
  mediaTime: number
  lossFadeAt?: number
  gain: number
  appearance?: { from: number, start?: number }
}

interface GanFrame {
  revision: number
  mediaTime: number
  skin: DisplayedSkin
}

interface GanPipeline {
  inference: ReturnType<typeof createGanInference>
  pending?: GanFrame
  cached?: GanFrame & { correction: GanCorrection }
}

const maskFadeDuration = 0.12
const maskLossGrace = 0.08
const initialMaskMinLifetime = 0.16
const seekAnalysisTimeoutMs = 10000

function maskFade(progress: number) {
  const t = Math.max(0, Math.min(1, progress))
  return t * t * (3 - 2 * t)
}

export function useVideoBeauty(ctx: PlayerContext) {
  const showSegmentation = ref(false)
  const segmentationCanvas = shallowRef<HTMLCanvasElement>()
  const segmentationInfo = shallowRef<{ mediaTime: number, elapsedMs?: number }>()
  const showPerformance = ref(false)
  const performanceStats = shallowRef<BeautyPerformanceStats>()
  const delegate = shallowRef<BeautyDelegate>()
  const enabled = ref(false)
  const status = ref<BeautyStatus>('off')
  const mode = ref<BeautySmoothingMode>('guided')
  const ganStatus = ref<BeautyGanStatus>('idle')
  const strengths = reactive<BeautyStrengths>({ smoothing: 0.5 })
  const wantsSkin = computed(() => enabled.value && strengths.smoothing > 0)
  const analysisRequested = computed(() => enabled.value || showSegmentation.value)
  const supported = computed(() => {
    const type = ctx.playerCore.value?.type
    return type === PlayerCoreType.Hls || type === PlayerCoreType.Mp4
  })
  const isMacChromium = /\bMacintosh\b/.test(navigator.userAgent) && /\bChrome\//.test(navigator.userAgent)
  const matchMacVideoOverlay = computed(() => isMacChromium
    && ctx.playerCore.value?.type === PlayerCoreType.Mp4
    && !ctx.videoEnhance.getFilterStyle.value.filter)
  const video = computed(() => {
    const core = ctx.playerCore.value
    if (core?.type === PlayerCoreType.Hls || core?.type === PlayerCoreType.Mp4)
      return core.renderElementRef
  })
  let prepareSeek: ((element: HTMLVideoElement, signal: AbortSignal) => Promise<void> | undefined) | undefined

  function prepareSeekFrame(element: HTMLVideoElement, signal: AbortSignal) {
    return prepareSeek?.(element, signal)
  }

  watch([analysisRequested, enabled, supported, video, ctx.refs.playerElementRef], ([requested, applyBeauty, compatible, element, host], _, onCleanup) => {
    status.value = 'off'
    ganStatus.value = 'idle'
    if (!requested || !compatible || !element || !host)
      return

    const canvas = document.createElement('canvas')
    canvas.className = 'pointer-events-none absolute inset-0 h-full w-full bg-black object-contain'
    canvas.setAttribute('aria-hidden', 'true')
    canvas.dataset.videoBeauty = ''
    canvas.hidden = true
    let renderer: ReturnType<typeof createBeautyRenderer> | undefined
    let monitor: ReturnType<typeof monitorBeautyPerformance> | undefined
    let worker: Worker | undefined
    let callback = 0
    let disposed = false
    let ready = false
    let sequence = 0
    let pendingSequence: number | undefined
    let sampledSkin: boolean | undefined
    let sampledSegmentation = false
    let revision = 0
    let reset = true
    let lastSample = -Infinity
    let seekCover: HTMLCanvasElement | undefined
    let displayedMediaTime: number | undefined
    let sampledMediaTime: number | undefined
    let lastSkinSequence = -1
    let seekFrame: { decoded: boolean, image?: VideoFrame, finish: () => void, timeout?: ReturnType<typeof setTimeout> } | undefined
    let skin: DisplayedSkin | undefined
    let gan: GanPipeline | undefined
    let presentedMediaTime = -Infinity
    const analysisCanvas = typeof OffscreenCanvas === 'undefined' ? undefined : new OffscreenCanvas(1, 1)
    const analysisContext = analysisCanvas?.getContext('2d', { alpha: false })
    const events = new AbortController()
    const stopPerformance = watch(showPerformance, (show) => {
      monitor?.dispose()
      monitor = show ? monitorBeautyPerformance(element, stats => performanceStats.value = stats) : undefined
      if (!show)
        performanceStats.value = undefined
    }, { immediate: true })
    const stopStrengths = watch([strengths, matchMacVideoOverlay], () => {
      if (element.paused) {
        presentPausedFrame()
        syncPausedAnalysis()
      }
    })
    const stopSegmentation = watch(showSegmentation, (show) => {
      sampledSegmentation = false
      if (show)
        syncPausedAnalysis()
      else
        segmentationInfo.value = undefined
    })
    let stopMode: (() => void) | undefined

    function disposeGan() {
      const pipeline = gan
      gan = undefined
      pipeline?.inference.dispose()
    }

    function replaceSkin(next?: DisplayedSkin) {
      if (skin !== gan?.pending?.skin)
        skin?.source.mask.close()
      skin = next
      if (gan)
        gan.cached = undefined
    }

    function fallBackToGuided(error: unknown) {
      disposeGan()
      ganStatus.value = 'fallback'
      ctx.logger.sub('videoBeauty').warn('GAN 磨皮不可用，已改用引导滤波', error)
      presentPausedFrame()
    }

    async function selectMode() {
      disposeGan()
      ganStatus.value = 'idle'
      monitor?.reset()
      if (mode.value === 'guided') {
        presentPausedFrame()
        return
      }
      ganStatus.value = 'loading'
      try {
        if (typeof VideoFrame === 'undefined')
          throw new Error('当前浏览器无法捕获视频帧')
        const pipeline = { inference: createGanInference() }
        gan = pipeline
        try {
          await pipeline.inference.load()
        }
        catch (error) {
          if (gan === pipeline)
            fallBackToGuided(error)
          return
        }
        if (gan === pipeline) {
          ganStatus.value = 'ready'
          presentPausedFrame()
        }
      }
      catch (error) {
        fallBackToGuided(error)
      }
    }

    function readVideoFrame() {
      if (typeof VideoFrame === 'undefined' || !element || element.seeking || element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA)
        return
      try {
        return new VideoFrame(element)
      }
      catch { /* Other browsers can draw the same video element directly. */ }
    }

    function syncPausedAnalysis(image?: CanvasImageSource) {
      if (!element?.paused || element.seeking || seekFrame?.decoded === false)
        return
      if (seekFrame && displayedMediaTime === undefined && element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        if (!ready || pendingSequence !== undefined)
          return
        const target = readVideoFrame()
        seekFrame.image = target
        displayedMediaTime = target ? target.timestamp / 1e6 : element.currentTime
        lastSample = -Infinity
        sample(performance.now(), displayedMediaTime, target)
        return
      }
      const mediaTime = displayedMediaTime ?? element.currentTime
      if (sampledMediaTime !== mediaTime || (wantsSkin.value && !sampledSkin)
        || (showSegmentation.value && !sampledSegmentation)) {
        lastSample = -Infinity
        sample(performance.now(), mediaTime, image)
      }
    }

    function dispose() {
      disposed = true
      prepareSeek = undefined
      seekFrame?.finish()
      if (callback)
        element?.cancelVideoFrameCallback(callback)
      stopMode?.()
      replaceSkin()
      disposeGan()
      stopStrengths()
      stopPerformance()
      monitor?.dispose()
      performanceStats.value = undefined
      delegate.value = undefined
      stopSegmentation()
      segmentationInfo.value = undefined
      canvas.removeEventListener('webglcontextlost', contextLost)
      events.abort()
      worker?.terminate()
      renderer?.dispose()
      canvas.remove()
    }

    function fail(error: unknown) {
      if (disposed)
        return
      ctx.logger.sub('videoBeauty').warn('已恢复原画，无法应用人像美颜', error)
      status.value = 'unavailable'
      dispose()
    }

    function contextLost() {
      fail(new Error('WebGL2 上下文丢失'))
    }

    function clearSkin() {
      revision++
      reset = true
      lastSample = -Infinity
      sampledMediaTime = undefined
      lastSkinSequence = -1
      replaceSkin()
      presentedMediaTime = -Infinity
      renderer?.setSkin()
      segmentationInfo.value = undefined
      if (!seekFrame)
        canvas.hidden = true
      canvas.dataset.beautyFace = 'false'
      if (ready)
        status.value = 'searching'
    }

    function invalidateDisplayedFrame() {
      displayedMediaTime = undefined
      if (seekFrame?.image) {
        seekFrame.image.close()
        seekFrame.image = undefined
      }
      clearSkin()
    }

    function discardSeekPicture() {
      seekFrame?.finish()
      invalidateDisplayedFrame()
    }

    function freezeSeekPicture(target: HTMLVideoElement) {
      if (!canvas.hidden || seekCover)
        return
      const cover = document.createElement('canvas')
      cover.className = 'pointer-events-none absolute inset-0 h-full w-full bg-black object-contain'
      cover.setAttribute('aria-hidden', 'true')
      cover.dataset.beautySeekCover = ''
      cover.width = target.videoWidth
      cover.height = target.videoHeight
      try {
        cover.getContext('2d', { alpha: false })?.drawImage(target, 0, 0, cover.width, cover.height)
      }
      catch { /* With no decoded frame yet, keep the picture covered until the target is ready. */ }
      canvas.before(cover)
      seekCover = cover
    }

    function beginSeek(target: HTMLVideoElement, signal: AbortSignal) {
      if (disposed || !renderer || target !== element || !wantsSkin.value)
        return
      // Keep the last complete picture visible while decoding the target.
      freezeSeekPicture(target)
      return new Promise<void>((resolve) => {
        const pending: NonNullable<typeof seekFrame> = { decoded: false, finish }
        function cancel() {
          if (seekFrame === pending)
            canvas.hidden = true
          finish()
        }
        function finish() {
          clearTimeout(pending.timeout)
          pending.image?.close()
          pending.image = undefined
          if (seekFrame === pending) {
            seekFrame = undefined
            seekCover?.remove()
            seekCover = undefined
          }
          signal.removeEventListener('abort', cancel)
          resolve()
        }
        seekFrame = pending
        signal.addEventListener('abort', cancel, { once: true })
        invalidateDisplayedFrame()
      })
    }

    function onSeeked() {
      if (element?.seeking)
        return
      const pending = seekFrame
      if (pending && !pending.decoded) {
        pending.decoded = true
        pending.timeout = setTimeout(() => {
          ctx.logger.sub('videoBeauty').warn('跳转后等待美颜首帧超时')
          showSeekTarget(pending)
        }, seekAnalysisTimeoutMs)
      }
      onCurrentData()
    }

    function onCurrentData() {
      presentPausedFrame()
      syncPausedAnalysis()
    }

    function presentPausedFrame() {
      if (!element?.paused)
        return
      const pending = seekFrame
      if (!pending) {
        const image = readVideoFrame()
        try {
          if (image)
            displayedMediaTime = image.timestamp / 1e6
          render(image)
        }
        finally {
          image?.close()
        }
        return
      }
      if (!pending.decoded || element.seeking || element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA)
        return
      if (wantsSkin.value
        && (displayedMediaTime === undefined || sampledMediaTime !== displayedMediaTime || !sampledSkin || lastSkinSequence !== sequence)) {
        return
      }
      showSeekTarget(pending)
    }

    function showSeekTarget(pending: NonNullable<typeof seekFrame>) {
      if (!render(pending.image, true))
        canvas.hidden = true
      pending.finish()
    }

    function currentSkinGain(presentTime: number, paused: boolean) {
      if (!skin)
        return 0
      const age = presentTime - skin.mediaTime
      if (age < -0.001)
        return 0
      if (paused) {
        skin.gain = Number(age <= 0.001 && skin.lossFadeAt === undefined)
        if (skin.gain)
          skin.appearance = undefined
        return skin.gain
      }

      const untilLoss = skin.lossFadeAt === undefined ? maskFadeDuration : skin.lossFadeAt + maskFadeDuration - presentTime
      const remaining = maskFade(Math.min(skinMaskLifetime - age, untilLoss) / maskFadeDuration)
      const appearance = skin.appearance
      if (!remaining || (appearance?.from === 0 && appearance.start === undefined && age > skinMaskLifetime - initialMaskMinLifetime)) {
        skin.gain = 0
        return 0
      }
      let gain = 1
      if (appearance) {
        appearance.start ??= presentTime
        gain = appearance.from + (1 - appearance.from) * maskFade((presentTime - appearance.start) / maskFadeDuration)
        if (gain === 1)
          skin.appearance = undefined
      }
      skin.gain = remaining * gain
      return skin.gain
    }

    function draw(image: CanvasImageSource, mediaTime: number, skinGain: number, correction?: GanCorrection, frameSkin = skin) {
      if (!renderer || !element)
        return
      try {
        const started = monitor ? performance.now() : 0
        if (frameSkin !== skin)
          renderer.setSkin(frameSkin?.source)
        try {
          renderer.draw(element, strengths, {
            image,
            matchMacVideoOverlay: matchMacVideoOverlay.value,
            skinGain,
            ganCorrection: correction,
          })
        }
        finally {
          if (frameSkin !== skin)
            renderer.setSkin(skin?.source)
        }
        monitor?.recordDuration('submissionMs', performance.now() - started)
        monitor?.recordDraw()
        presentedMediaTime = mediaTime
        canvas.dataset.beautySmoothing = correction ? 'gan' : 'guided'
        canvas.hidden = false
        if (skinGain > 0)
          status.value = 'active'
        else if (ready)
          status.value = 'searching'
        return true
      }
      catch (error) {
        if (correction)
          throw error
        fail(error)
      }
    }

    async function runGan(pipeline: GanPipeline, image: VideoFrame, frame: GanFrame, width: number, height: number, skinGain: number) {
      const started = performance.now()
      pipeline.pending = frame
      let refreshPaused = false
      try {
        const correction = await pipeline.inference.predict(image, width, height, frame.skin.source.bounds)
        if (disposed || gan !== pipeline || !element || element.seeking || !wantsSkin.value)
          return
        if (frame.revision !== revision) {
          refreshPaused = element.paused
          return
        }
        monitor?.recordDuration('ganInferenceMs', correction.inferenceMs)
        if (element.paused) {
          if (displayedMediaTime !== frame.mediaTime || skin !== frame.skin) {
            refreshPaused = true
            return
          }
          pipeline.cached = { ...frame, correction }
        }
        if (frame.mediaTime >= presentedMediaTime && draw(image, frame.mediaTime, skinGain, correction, frame.skin))
          monitor?.recordDuration('ganFrameMs', performance.now() - started)
      }
      catch (error) {
        if (!disposed && gan === pipeline)
          fallBackToGuided(error)
      }
      finally {
        pipeline.pending = undefined
        if (frame.skin !== skin)
          frame.skin.source.mask.close()
        image.close()
        if (refreshPaused && gan === pipeline)
          presentPausedFrame()
      }
    }

    function render(image?: VideoFrame, presentImmediately = false) {
      if (!renderer || !element || disposed || element.seeking || element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA)
        return
      if (!element.videoWidth || !element.videoHeight)
        return
      if (!wantsSkin.value) {
        canvas.hidden = true
        return
      }
      const mediaTime = displayedMediaTime ?? element.currentTime
      const skinGain = currentSkinGain(mediaTime, element.paused)
      if (gan && ganStatus.value === 'ready' && image && skin && skinGain > 0) {
        try {
          const cached = gan.cached
          if (element.paused && cached?.mediaTime === mediaTime && cached.skin === skin)
            return draw(image, mediaTime, skinGain, cached.correction)
          if (!gan.pending)
            void runGan(gan, image.clone(), { revision, mediaTime, skin }, element.videoWidth, element.videoHeight, skinGain)
          if (!presentImmediately)
            return
        }
        catch (error) {
          fallBackToGuided(error)
        }
      }
      return draw(image ?? element, mediaTime, skinGain)
    }

    function sample(now: number, mediaTime: number, source?: CanvasImageSource) {
      if (!element || !worker || !analysisCanvas || !analysisContext || disposed || !ready || pendingSequence !== undefined || element.seeking || now - lastSample < 30
        || element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !element.videoWidth || !element.videoHeight) {
        return
      }

      const debugSegmentation = showSegmentation.value
      const needsSkin = wantsSkin.value
      if (!needsSkin && !debugSegmentation)
        return

      sampledMediaTime = mediaTime
      lastSample = now
      pendingSequence = ++sequence
      const id = revision
      const scale = Math.min(1, 480 / Math.max(element.videoWidth, element.videoHeight))
      let image: ImageBitmap | undefined
      try {
        const width = Math.max(1, Math.round(element.videoWidth * scale))
        const height = Math.max(1, Math.round(element.videoHeight * scale))
        if (analysisCanvas.width !== width || analysisCanvas.height !== height) {
          analysisCanvas.width = width
          analysisCanvas.height = height
        }
        analysisContext.drawImage(source ?? element, 0, 0, width, height)
        image = analysisCanvas.transferToImageBitmap()
        sampledSegmentation = debugSegmentation
        sampledSkin = needsSkin
        const frame: BeautyFrame = {
          id,
          sequence: pendingSequence,
          image,
          playbackRate: Math.max(0.1, element.playbackRate),
          reset,
          skin: needsSkin,
          debugSegmentation,
          measurePerformance: monitor !== undefined || debugSegmentation,
          mediaTime,
        }
        worker.postMessage(frame, [image])
        image = undefined
        reset = false
      }
      catch (error) {
        if (id === revision)
          fail(error)
        pendingSequence = undefined
      }
      finally {
        image?.close()
      }
    }

    function onAnalysis({ data }: MessageEvent<BeautyAnalysis>) {
      if (data.kind === 'delegate') {
        if (!disposed)
          delegate.value = data.delegate
        return
      }
      if (data.kind === 'error') {
        fail(new Error(data.message))
        return
      }
      if (data.kind === 'ready') {
        ready = true
        status.value = 'searching'
        syncPausedAnalysis()
        return
      }

      if (data.kind === 'accepted') {
        if (!disposed && data.sequence === pendingSequence) {
          pendingSequence = undefined
          syncPausedAnalysis()
        }
        return
      }

      const { skin: mask, segmentation } = data
      try {
        if (disposed || data.id !== revision || data.sequence <= lastSkinSequence)
          return
        lastSkinSequence = data.sequence
        canvas.dataset.beautyFace = String(!!mask)
        if (element)
          installSkin(mask, data.mediaTime, element)
        if (data.elapsedMs !== undefined)
          monitor?.recordDuration('segmentationMs', data.elapsedMs)
        if (segmentation && showSegmentation.value)
          drawSegmentation(segmentation, data.mediaTime, data.elapsedMs)
        presentPausedFrame()
      }
      catch (error) {
        fail(error)
      }
      finally {
        if (skin?.source !== mask)
          mask?.mask.close()
        segmentation?.mask.close()
        segmentation?.reference.close()
      }
    }

    function installSkin(mask: SemanticSkin | undefined, mediaTime: number, element: HTMLVideoElement) {
      const presentTime = displayedMediaTime ?? element.currentTime
      if (presentTime - mediaTime > skinMaskLifetime)
        return
      if (!mask && !element.paused && skin) {
        const lossTime = Math.max(presentTime, element.currentTime)
        skin.lossFadeAt = skin.lossFadeAt === undefined ? lossTime + maskLossGrace : Math.min(lossTime, skin.lossFadeAt)
        return
      }

      renderer?.setSkin(mask)
      if (!mask) {
        replaceSkin()
        return
      }

      const previous = skin && mediaTime - skin.mediaTime <= skinMaskLifetime ? skin : undefined
      const gain = element.paused ? 1 : previous?.gain ?? 0
      const appearance = previous && previous.lossFadeAt === undefined && presentTime - previous.mediaTime <= skinMaskLifetime - maskFadeDuration
        ? previous.appearance
        : undefined
      replaceSkin({ source: mask, mediaTime, gain, appearance: gain === 1 ? undefined : appearance ?? { from: gain } })
    }

    function drawSegmentation({ mask, reference }: RawSegmentation, mediaTime: number, elapsedMs?: number) {
      const preview = segmentationCanvas.value
      const context = preview?.getContext('2d', { alpha: false })
      if (!preview || !context)
        return
      if (preview.width !== reference.width || preview.height !== reference.height) {
        preview.width = reference.width
        preview.height = reference.height
      }
      context.drawImage(reference, 0, 0)
      context.globalAlpha = 0.46
      context.drawImage(mask, 0, 0, preview.width, preview.height)
      context.globalAlpha = 1
      segmentationInfo.value = { mediaTime, elapsedMs }
    }

    function onFrame(now: number, metadata: VideoFrameCallbackMetadata) {
      if (disposed || !element)
        return
      let image: VideoFrame | undefined
      try {
        if (element.seeking)
          return
        if (seekFrame) {
          onCurrentData()
          return
        }
        image = readVideoFrame()
        /** A late callback can capture a newer video image than its original notification. */
        const mediaTime = image ? image.timestamp / 1e6 : metadata.mediaTime
        if (mediaTime < metadata.mediaTime - 0.001) {
          monitor?.recordFrame(metadata.presentedFrames)
          return
        }
        displayedMediaTime = mediaTime
        monitor?.recordFrame(metadata.presentedFrames)
        render(image)
        if (element.paused)
          syncPausedAnalysis(image)
        else
          sample(now, mediaTime, image)
      }
      finally {
        image?.close()
        if (!disposed)
          callback = element.requestVideoFrameCallback(onFrame)
      }
    }

    onCleanup(() => {
      if (!disposed)
        dispose()
    })

    status.value = 'loading'
    try {
      if (!element.requestVideoFrameCallback || !analysisContext)
        throw new Error('当前浏览器不支持逐帧处理')
      if (applyBeauty) {
        renderer = createBeautyRenderer(canvas)
        prepareSeek = beginSeek
        canvas.addEventListener('webglcontextlost', contextLost)
        host.append(canvas)
        stopMode = watch(mode, selectMode, { immediate: true })
      }
      worker = new BeautyWorker()
      worker.onmessage = onAnalysis
      worker.onerror = event => fail(new Error(event.message || '无法运行美颜 worker'))
      worker.onmessageerror = () => fail(new Error('无法读取面部分割结果'))
      for (const event of ['seeking', 'resize'])
        element.addEventListener(event, invalidateDisplayedFrame, { signal: events.signal })
      for (const event of ['emptied', 'error'])
        element.addEventListener(event, discardSeekPicture, { signal: events.signal })
      element.addEventListener('seeked', onSeeked, { signal: events.signal })
      for (const event of ['loadeddata', 'canplay'])
        element.addEventListener(event, onCurrentData, { signal: events.signal })
      element.addEventListener('pause', () => {
        presentPausedFrame()
        syncPausedAnalysis()
      }, { signal: events.signal })
      callback = element.requestVideoFrameCallback(onFrame)
    }
    catch (error) {
      fail(error)
    }
  }, { flush: 'post' })

  return { enabled, status, mode, ganStatus, strengths, supported, showSegmentation, segmentationCanvas, segmentationInfo, showPerformance, performanceStats, delegate, prepareSeekFrame }
}
