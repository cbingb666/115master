import type { EventMitt, MediaEvents, PlaybackCore } from '@115master/player-session'
import type { Ref } from 'vue'
import type { PipMode, PipSession } from './pictureInPicture/documentPip.js'
import { EVENTS, xPlayerLogger } from '@115master/player-session'
import { useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import {
  computePipWindowSize,
  getDocumentPictureInPicture,
  resolvePipCapability,
  resolvePipWindowBounds,
  resolveVideoAspectRatio,
  syncStylesToPipWindow,
} from './pictureInPicture/documentPip.js'

type Core = Pick<PlaybackCore, 'loaded' | 'canplay' | 'manualStart' | 'paused' | 'isSuspended' | 'play' | 'resumeSuspended' | 'videoWidth' | 'videoHeight' | 'getRenderElement'>
type DocumentSession = Extract<PipSession, { kind: 'document' }>

export interface PictureInPictureOptions {
  playerCore: Readonly<Ref<Core | undefined>>
  eventMitt: Pick<EventMitt<MediaEvents>, 'emit'>
  playerElementRef: Readonly<Ref<HTMLDivElement | null>>
  getRotation?: () => number | undefined
  hostWindow?: Window
  themeElement?: () => Element | null | undefined
  logger?: Pick<typeof xPlayerLogger, 'sub'>
}

export function usePictureInPicture({ playerCore, eventMitt, playerElementRef, getRotation, hostWindow, themeElement, logger: parentLogger = xPlayerLogger }: PictureInPictureOptions) {
  const logger = parentLogger.sub('usePictureInPicture')
  const session = shallowRef<PipSession>({ kind: 'idle' })
  const renderElement = shallowRef<HTMLVideoElement | HTMLCanvasElement | null>(null)
  let openingToken = 0
  let pendingVideo: HTMLVideoElement | undefined

  const documentPip = getDocumentPictureInPicture(hostWindow)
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

  const videoAspectRatio = computed(() => {
    const { width, height } = resolveVideoDimensions()
    return resolveVideoAspectRatio(width, height, getRotation?.())
  })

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

  function preservePlayback(core: Core | undefined, host: HTMLElement, wasPlaying: boolean) {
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
    session.value = { kind: 'idle' }
    eventMitt.emit(EVENTS.RENDER_HOST_CHANGE, window)
    preservePlayback(core, mediaHost, wasPlaying)
  }

  function mountDocument(pipWindow: Window, mediaHost: HTMLDivElement, restoreParent: HTMLElement) {
    const pipDoc = pipWindow.document
    const restoreAnchor = mediaHost.ownerDocument.createComment('x-player-pip-anchor')
    const syncStylesCleanup = syncStylesToPipWindow(mediaHost.ownerDocument, pipDoc, themeElement?.())
    const stageHost = pipDoc.createElement('div')
    const subtitleHost = pipDoc.createElement('div')
    const overlayHost = pipDoc.createElement('div')
    stageHost.className = 'absolute inset-0 overflow-hidden'
    subtitleHost.className = 'ui-z-raised pointer-events-none absolute inset-0'
    overlayHost.className = 'ui-z-elevated absolute inset-0'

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
        pipWindow.removeEventListener('pagehide', handlePageHide)
        pipWindow.removeEventListener('resize', handleResize)
        syncStylesCleanup()
      },
    }
    function handlePageHide() {
      restoreDocument(current)
    }
    function handleResize() {
      eventMitt.emit(EVENTS.RENDER_HOST_CHANGE, pipWindow)
    }

    const core = playerCore.value
    const wasPlaying = core?.paused === false
    pipDoc.body.append(stageHost, subtitleHost, overlayHost)
    pipWindow.addEventListener('pagehide', handlePageHide)
    pipWindow.addEventListener('resize', handleResize)
    restoreParent.insertBefore(restoreAnchor, mediaHost)
    stageHost.append(mediaHost)
    session.value = current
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
        const size = computePipWindowSize(dims.width, dims.height, getRotation?.(), resolvePipWindowBounds(window))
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
          mountDocument(pipWindow, mediaHost, restoreParent)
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
    toggle,
    close,
  }
}
