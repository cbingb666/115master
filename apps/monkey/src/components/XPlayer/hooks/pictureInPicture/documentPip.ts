import { unsafeWindow } from '$'

export type PipMode = 'document' | 'video'

export interface DocumentPictureInPicture {
  readonly window: Window | null
  requestWindow: (options?: {
    width?: number
    height?: number
    disallowReturnToOpener?: boolean
    preferInitialWindowPlacement?: boolean
  }) => Promise<Window>
  addEventListener?: EventTarget['addEventListener']
  removeEventListener?: EventTarget['removeEventListener']
}

export type PipCapability
  = | { kind: 'document', api: DocumentPictureInPicture }
    | { kind: 'video' }
    | { kind: 'unsupported', reason: string }

export type PipSession
  = | { kind: 'idle' }
    | { kind: 'opening', token: number }
    | { kind: 'video', video: HTMLVideoElement }
    | {
      kind: 'document'
      pipWindow: Window
      mediaHost: HTMLDivElement
      stageHost: HTMLDivElement
      overlayHost: HTMLDivElement
      subtitleHost: HTMLDivElement
      restoreParent: HTMLElement
      restoreAnchor: Comment
      cleanup: () => void
    }

type PipWindow = Window & { documentPictureInPicture?: DocumentPictureInPicture }

export function getDocumentPictureInPicture(hostWindow?: Window): DocumentPictureInPicture | undefined {
  const pageWindow: PipWindow | undefined = typeof unsafeWindow !== 'undefined' ? unsafeWindow : undefined
  const localWindow: PipWindow | undefined = hostWindow ?? (typeof window !== 'undefined' ? window : undefined)
  return pageWindow?.documentPictureInPicture ?? localWindow?.documentPictureInPicture
}

export function resolvePipCapability({
  hasCore,
  renderElement,
  mediaHost,
  documentPip,
  videoPipEnabled,
}: {
  hasCore: boolean
  renderElement: HTMLVideoElement | HTMLCanvasElement | null
  mediaHost: HTMLElement | null
  documentPip?: DocumentPictureInPicture
  videoPipEnabled: boolean
}): PipCapability {
  if (!hasCore || !renderElement)
    return { kind: 'unsupported', reason: '当前暂无可播放画面' }
  if (documentPip && typeof documentPip.requestWindow === 'function' && mediaHost)
    return { kind: 'document', api: documentPip }
  if (videoPipEnabled && renderElement instanceof HTMLVideoElement)
    return { kind: 'video' }
  return {
    kind: 'unsupported',
    reason: renderElement instanceof HTMLCanvasElement ? '当前浏览器不支持该播放方式画中画' : '当前浏览器不支持画中画',
  }
}

export function computePipWindowSize(videoWidth: number, videoHeight: number, rotate = 0): { width: number, height: number } {
  if (!(videoWidth > 0 && videoHeight > 0) || !Number.isFinite(videoWidth + videoHeight))
    return { width: 480, height: 270 }
  const ratio = Math.abs(rotate) % 180 === 90 ? videoHeight / videoWidth : videoWidth / videoHeight
  if (ratio >= 1)
    return { width: 480, height: Math.max(240, Math.round(480 / ratio)) }
  const width = Math.max(240, Math.min(320, Math.round(480 * ratio)))
  return { width, height: Math.min(480, Math.round(width / ratio)) }
}

export function syncStylesToPipWindow(sourceDoc: Document, pipDoc: Document): () => void {
  const styles = Array.from(sourceDoc.head.querySelectorAll('style, link[rel~="stylesheet"]'), (style) => {
    const copy = pipDoc.importNode(style, true)
    if (style instanceof HTMLLinkElement)
      copy.setAttribute('href', style.href)
    pipDoc.head.append(copy)
    return copy
  })

  const base = pipDoc.createElement('style')
  base.textContent = `
    html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #000; }
    [data-app-player-media-host]:has(> [data-avplayer-stage]) { container-type: size; }
  `
  pipDoc.head.append(base)

  const app = sourceDoc.querySelector('#my-app')
  const attributes = ['data-theme', 'data-ui-motion']
  function syncAttributes() {
    for (const name of attributes) {
      const value = app?.getAttribute(name) ?? sourceDoc.documentElement.getAttribute(name)
      if (value === null)
        pipDoc.documentElement.removeAttribute(name)
      else
        pipDoc.documentElement.setAttribute(name, value)
    }
  }

  syncAttributes()
  const observer = new MutationObserver(syncAttributes)
  const options = { attributeFilter: attributes }
  observer.observe(sourceDoc.documentElement, options)
  if (app)
    observer.observe(app, options)

  return () => {
    observer.disconnect()
    base.remove()
    styles.forEach(style => style.remove())
  }
}
