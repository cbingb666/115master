import type { PipMode, PipResizeAnchor, PipSession } from './pictureInPicture/documentPip'
import type { PlayerContext } from './usePlayerProvide'
import { useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { EVENTS } from '../events'
import {
  computeAspectFittedSize,
  computePipWindowSize,
  getDocumentPictureInPicture,
  hasAspectRatioMismatch,
  resolvePipCapability,
  resolvePipWindowBounds,
  resolveVideoAspectRatio,
  syncStylesToPipWindow,
} from './pictureInPicture/documentPip'

type Core = PlayerContext['playerCore']['value']
type DocumentSession = Extract<PipSession, { kind: 'document' }>

const RESIZE_SNAP_DELAY_MS = 160
const SELF_RESIZE_GUARD_MS = 280

function isUserActivationActive(targetWindow: Window): boolean {
  try {
    return targetWindow.navigator?.userActivation?.isActive === true
  }
  catch {
    return false
  }
}

export function usePictureInPicture(ctx: PlayerContext) {
  const { playerCore, eventMitt, refs: { playerElementRef } } = ctx
  const logger = ctx.logger.sub('usePictureInPicture')
  const session = shallowRef<PipSession>({ kind: 'idle' })
  const renderElement = shallowRef<HTMLVideoElement | HTMLCanvasElement | null>(null)
  const pipViewportSize = shallowRef<{ width: number, height: number } | null>(null)
  let openingToken = 0
  let pendingVideo: HTMLVideoElement | undefined
  let suppressAutoSnapUntil = 0
  let lastAutoSnapKey: string | undefined

  const documentPip = getDocumentPictureInPicture()
  const videoPipEnabled = document.pictureInPictureEnabled === true
  const isSupport = computed(() => typeof documentPip?.requestWindow === 'function' || videoPipEnabled)
  const capability = computed(() => resolvePipCapability({
    hasCore: !!playerCore.value,
    renderElement: renderElement.value,
    mediaHost: playerElementRef.value,
    documentPip,
    videoPipEnabled,
  }))
  const mode = computed<PipMode | null>(() => {
    const { kind } = session.value
    return kind === 'document' || kind === 'video' ? kind : null
  })
  const isPip = computed(() => mode.value !== null)
  const canToggle = computed(() => isPip.value || capability.value.kind !== 'unsupported')
  const unavailableReason = computed(() => capability.value.kind === 'unsupported' ? capability.value.reason : undefined)
  const overlayHost = computed(() => session.value.kind === 'document' ? session.value.overlayHost : null)
  const subtitleHost = computed(() => session.value.kind === 'document' ? session.value.subtitleHost : null)

  function resolveVideoDimensions() {
    const core = playerCore.value
    if (core && core.videoWidth > 0 && core.videoHeight > 0)
      return { width: core.videoWidth, height: core.videoHeight }
    const element = renderElement.value
    if (element && 'videoWidth' in element && element.videoWidth > 0 && element.videoHeight > 0)
      return { width: element.videoWidth, height: element.videoHeight }
    if (element && 'width' in element && element.width > 0 && element.height > 0)
      return { width: element.width, height: element.height }
    return { width: 0, height: 0 }
  }

  function getCurrentVideoAspectRatio() {
    const { width, height } = resolveVideoDimensions()
    return resolveVideoAspectRatio(width, height, ctx.transform?.rotate.value)
  }

  const videoAspectRatio = computed(getCurrentVideoAspectRatio)

  const aspectRatioMismatch = computed(() => {
    const viewport = pipViewportSize.value
    if (session.value.kind !== 'document' || !viewport)
      return false
    return hasAspectRatioMismatch(viewport.width, viewport.height, videoAspectRatio.value)
  })

  function readViewportSize(pipWindow: Window) {
    const width = pipWindow.innerWidth
    const height = pipWindow.innerHeight
    return width > 0 && height > 0 ? { width, height } : null
  }

  function resizeDocumentWindow(pipWindow: Window, target: { width: number, height: number }) {
    if (pipWindow.closed || typeof pipWindow.resizeTo !== 'function')
      return
    const current = readViewportSize(pipWindow)
    if (current && Math.abs(target.width - current.width) <= 2 && Math.abs(target.height - current.height) <= 2)
      return
    const chromeWidth = current && pipWindow.outerWidth > current.width ? pipWindow.outerWidth - current.width : 0
    const chromeHeight = current && pipWindow.outerHeight > current.height ? pipWindow.outerHeight - current.height : 0
    suppressAutoSnapUntil = Date.now() + SELF_RESIZE_GUARD_MS
    try {
      pipWindow.resizeTo(Math.round(target.width + chromeWidth), Math.round(target.height + chromeHeight))
    }
    catch {
      return
    }
    const next = readViewportSize(pipWindow)
    if (next)
      pipViewportSize.value = next
  }

  function snapDocumentAspectRatio(pipWindow: Window, anchor: PipResizeAnchor, requireActivation: boolean) {
    const ratio = getCurrentVideoAspectRatio()
    const current = readViewportSize(pipWindow)
    if (!ratio || !current || !hasAspectRatioMismatch(current.width, current.height, ratio))
      return
    if (requireActivation && !isUserActivationActive(pipWindow))
      return
    const snapKey = `${current.width}x${current.height}:${ratio.toFixed(3)}:${anchor}`
    if (requireActivation && lastAutoSnapKey === snapKey)
      return
    lastAutoSnapKey = snapKey
    const target = computeAspectFittedSize({
      innerWidth: current.width,
      innerHeight: current.height,
      ratio,
      anchor,
      bounds: resolvePipWindowBounds(window),
    })
    resizeDocumentWindow(pipWindow, target)
  }

  function fitAspectRatio() {
    const current = session.value
    if (current.kind !== 'document')
      return
    lastAutoSnapKey = undefined
    snapDocumentAspectRatio(current.pipWindow, 'contain', false)
  }

  function refreshRenderElement() {
    const core = playerCore.value
    const host = playerElementRef.value
    const element = core?.getRenderElement() ?? null
    renderElement.value = element && host?.contains(element) ? element : null

    const current = session.value
    if (current.kind === 'video' && !host?.contains(current.video))
      void close()
  }

  watch(
    [playerCore, () => playerCore.value?.loaded, () => playerCore.value?.canplay, () => playerCore.value?.manualStart, playerElementRef],
    ([, , , , host], _, onCleanup) => {
      refreshRenderElement()
      if (!host)
        return
      const observer = new MutationObserver(refreshRenderElement)
      observer.observe(host, { childList: true, subtree: true })
      onCleanup(() => observer.disconnect())
    },
    { immediate: true, flush: 'post' },
  )

  function preservePlayback(core: Core, host: HTMLElement, wasPlaying: boolean) {
    if (core && wasPlaying && host.querySelector('video')?.paused)
      void core.play().catch(error => logger.error('画中画切换后恢复播放失败', error))
  }

  function restoreDocument(current: DocumentSession) {
    if (session.value !== current)
      return
    const { mediaHost, restoreParent, restoreAnchor, cleanup } = current
    const core = playerCore.value
    const wasPlaying = core?.paused === false
    if (mediaHost.parentNode !== restoreParent)
      restoreParent.insertBefore(mediaHost, restoreAnchor.parentNode === restoreParent ? restoreAnchor : null)
    restoreAnchor.remove()
    cleanup()
    pipViewportSize.value = null
    lastAutoSnapKey = undefined
    session.value = { kind: 'idle' }
    eventMitt.emit(EVENTS.RENDER_HOST_CHANGE, window)
    preservePlayback(core, mediaHost, wasPlaying)
  }

  function mountDocument(pipWindow: Window, mediaHost: HTMLDivElement, restoreParent: HTMLElement, initialSize: { width: number, height: number }) {
    const pipDoc = pipWindow.document
    const restoreAnchor = mediaHost.ownerDocument.createComment('x-player-pip-anchor')
    const syncStylesCleanup = syncStylesToPipWindow(mediaHost.ownerDocument, pipDoc)
    const stageHost = pipDoc.createElement('div')
    const subtitleHost = pipDoc.createElement('div')
    const overlayHost = pipDoc.createElement('div')
    stageHost.className = 'absolute inset-0 overflow-hidden'
    subtitleHost.className = 'ui-z-raised pointer-events-none absolute inset-0'
    overlayHost.className = 'ui-z-elevated absolute inset-0'

    let previousViewport = readViewportSize(pipWindow)
    let snapTimer: number | undefined
    const timerHost = pipWindow ?? window

    const current: DocumentSession = {
      kind: 'document',
      pipWindow,
      mediaHost,
      stageHost,
      subtitleHost,
      overlayHost,
      restoreParent,
      restoreAnchor,
      cleanup: () => {
        timerHost.clearTimeout(snapTimer)
        pipWindow.removeEventListener('pagehide', handlePageHide)
        pipWindow.removeEventListener('resize', handleResize)
        syncStylesCleanup()
      },
    }
    function handlePageHide() {
      restoreDocument(current)
    }
    function handleResize() {
      const nextViewport = readViewportSize(pipWindow)
      pipViewportSize.value = nextViewport
      eventMitt.emit(EVENTS.RENDER_HOST_CHANGE, pipWindow)
      if (!nextViewport)
        return
      const prev = previousViewport
      previousViewport = nextViewport
      if (Date.now() < suppressAutoSnapUntil)
        return
      const ratio = videoAspectRatio.value
      if (!ratio || !hasAspectRatioMismatch(nextViewport.width, nextViewport.height, ratio)) {
        lastAutoSnapKey = undefined
        return
      }
      const anchor: PipResizeAnchor = prev && prev.width > 0 && prev.height > 0
        && Math.abs(nextViewport.height - prev.height) / prev.height > Math.abs(nextViewport.width - prev.width) / prev.width
        ? 'height'
        : 'width'
      timerHost.clearTimeout(snapTimer)
      snapTimer = timerHost.setTimeout(() => {
        if (session.value === current)
          snapDocumentAspectRatio(pipWindow, anchor, true)
      }, RESIZE_SNAP_DELAY_MS)
    }

    const core = playerCore.value
    const wasPlaying = core?.paused === false
    pipDoc.body.append(stageHost, subtitleHost, overlayHost)
    pipWindow.addEventListener('pagehide', handlePageHide)
    pipWindow.addEventListener('resize', handleResize)
    restoreParent.insertBefore(restoreAnchor, mediaHost)
    stageHost.append(mediaHost)
    session.value = current
    pipViewportSize.value = previousViewport
    if (previousViewport && hasAspectRatioMismatch(previousViewport.width, previousViewport.height, videoAspectRatio.value) && isUserActivationActive(pipWindow)) {
      resizeDocumentWindow(pipWindow, initialSize)
      previousViewport = readViewportSize(pipWindow)
    }
    eventMitt.emit(EVENTS.RENDER_HOST_CHANGE, pipWindow)
    preservePlayback(core, mediaHost, wasPlaying)
    if (wasPlaying && core?.isSuspended)
      void core.resumeSuspended().catch(error => logger.error('画中画恢复音频失败', error))
  }

  async function exitVideo(video: HTMLVideoElement) {
    if (document.pictureInPictureElement === video)
      await document.exitPictureInPicture()
  }

  async function close() {
    const current = session.value
    try {
      if (current.kind === 'document') {
        restoreDocument(current)
        current.pipWindow.close()
      }
      else if (current.kind !== 'idle') {
        session.value = { kind: 'idle' }
        if (current.kind === 'video')
          await exitVideo(current.video)
      }
    }
    catch (error) {
      logger.error('关闭画中画失败', error)
    }
  }

  function isOpening(token: number) {
    return session.value.kind === 'opening' && session.value.token === token
  }

  async function toggle() {
    if (session.value.kind !== 'idle')
      return close()

    refreshRenderElement()
    const resolved = capability.value
    if (resolved.kind === 'unsupported')
      return

    const core = playerCore.value
    const mediaHost = playerElementRef.value
    const video = renderElement.value
    if (resolved.kind === 'video' && pendingVideo)
      return

    const token = ++openingToken
    session.value = { kind: 'opening', token }
    try {
      if (resolved.kind === 'document' && core && mediaHost) {
        const dims = resolveVideoDimensions()
        const size = computePipWindowSize(dims.width, dims.height, ctx.transform?.rotate.value, resolvePipWindowBounds(window))
        const request = resolved.api.requestWindow(size)
        if (document.fullscreenElement)
          void document.exitFullscreen().catch(error => logger.error('画中画退出全屏失败', error))
        const pipWindow = await request
        const restoreParent = mediaHost.parentElement
        if (!isOpening(token) || playerElementRef.value !== mediaHost || !restoreParent || pipWindow.closed) {
          pipWindow.close()
          return
        }
        try {
          mountDocument(pipWindow, mediaHost, restoreParent, size)
        }
        catch (error) {
          if (mode.value === 'document')
            void close()
          else
            pipWindow.close()
          throw error
        }
      }
      else if (resolved.kind === 'video' && video instanceof HTMLVideoElement) {
        pendingVideo = video
        try {
          await video.requestPictureInPicture()
          if (isOpening(token) && playerElementRef.value?.contains(video) && document.pictureInPictureElement === video) {
            session.value = { kind: 'video', video }
            if (document.fullscreenElement)
              void document.exitFullscreen().catch(error => logger.error('画中画退出全屏失败', error))
          }
          else {
            await exitVideo(video)
          }
        }
        finally {
          pendingVideo = undefined
        }
      }
    }
    catch (error) {
      logger.error('切换画中画失败', error)
    }
    finally {
      if (isOpening(token))
        session.value = { kind: 'idle' }
    }
  }

  useEventListener(document, 'enterpictureinpicture', (event) => {
    const video = event.target
    if (session.value.kind === 'idle' && video instanceof HTMLVideoElement && video !== pendingVideo && video === renderElement.value)
      session.value = { kind: 'video', video }
  })
  useEventListener(document, 'leavepictureinpicture', (event) => {
    const current = session.value
    if (current.kind === 'video' && event.target === current.video && document.pictureInPictureElement !== current.video)
      session.value = { kind: 'idle' }
  })
  watch(videoAspectRatio, () => {
    const current = session.value
    if (current.kind !== 'document')
      return
    lastAutoSnapKey = undefined
    snapDocumentAspectRatio(current.pipWindow, 'contain', true)
  })

  onScopeDispose(() => {
    void close()
  })

  return {
    isSupport,
    canToggle,
    unavailableReason,
    isPip,
    mode,
    overlayHost,
    subtitleHost,
    videoAspectRatio,
    aspectRatioMismatch,
    fitAspectRatio,
    toggle,
    close,
  }
}
