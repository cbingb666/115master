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

export interface PipWindowBounds {
  minWidth: number
  minHeight: number
  maxWidth: number
  maxHeight: number
}

export type PipResizeAnchor = 'contain' | 'width' | 'height'

const DEFAULT_PIP_WIDTH = 480
const DEFAULT_PIP_HEIGHT = 270
const TARGET_PIP_AREA = DEFAULT_PIP_WIDTH * DEFAULT_PIP_HEIGHT
const MIN_PIP_WIDTH = 240
const MIN_PIP_HEIGHT = 135
const DEFAULT_MAX_PIP_WIDTH = 560
const DEFAULT_MAX_PIP_HEIGHT = 520
const MIN_ASPECT_RATIO = 1 / 3
const MAX_ASPECT_RATIO = 3.2
const DEFAULT_ASPECT_TOLERANCE = 0.04

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function resolvePipWindowBounds(hostWindow?: Window): PipWindowBounds {
  const screen = hostWindow?.screen
  const availWidth = screen?.availWidth ?? 0
  const availHeight = screen?.availHeight ?? 0
  return {
    minWidth: MIN_PIP_WIDTH,
    minHeight: MIN_PIP_HEIGHT,
    maxWidth: availWidth > 0 ? clamp(Math.round(availWidth * 0.42), DEFAULT_PIP_WIDTH, 640) : DEFAULT_MAX_PIP_WIDTH,
    maxHeight: availHeight > 0 ? clamp(Math.round(availHeight * 0.55), 420, 560) : DEFAULT_MAX_PIP_HEIGHT,
  }
}

export function resolveVideoAspectRatio(videoWidth: number, videoHeight: number, rotate = 0): number | null {
  if (!(videoWidth > 0 && videoHeight > 0) || !Number.isFinite(videoWidth + videoHeight))
    return null
  const raw = Math.abs(rotate) % 180 === 90 ? videoHeight / videoWidth : videoWidth / videoHeight
  return clamp(raw, MIN_ASPECT_RATIO, MAX_ASPECT_RATIO)
}

function fitSizeToBounds(width: number, height: number, bounds: PipWindowBounds): { width: number, height: number } {
  let nextWidth = width
  let nextHeight = height
  if (nextWidth < bounds.minWidth || nextHeight < bounds.minHeight) {
    const scale = Math.max(bounds.minWidth / nextWidth, bounds.minHeight / nextHeight)
    nextWidth *= scale
    nextHeight *= scale
  }
  if (nextWidth > bounds.maxWidth || nextHeight > bounds.maxHeight) {
    const scale = Math.min(bounds.maxWidth / nextWidth, bounds.maxHeight / nextHeight)
    nextWidth *= scale
    nextHeight *= scale
  }
  return {
    width: Math.round(clamp(nextWidth, bounds.minWidth, bounds.maxWidth)),
    height: Math.round(clamp(nextHeight, bounds.minHeight, bounds.maxHeight)),
  }
}

export function computePipWindowSize(
  videoWidth: number,
  videoHeight: number,
  rotate = 0,
  bounds?: Partial<PipWindowBounds>,
): { width: number, height: number } {
  const ratio = resolveVideoAspectRatio(videoWidth, videoHeight, rotate)
  if (!ratio)
    return { width: DEFAULT_PIP_WIDTH, height: DEFAULT_PIP_HEIGHT }
  const merged: PipWindowBounds = {
    minWidth: bounds?.minWidth ?? MIN_PIP_WIDTH,
    minHeight: bounds?.minHeight ?? MIN_PIP_HEIGHT,
    maxWidth: bounds?.maxWidth ?? DEFAULT_MAX_PIP_WIDTH,
    maxHeight: bounds?.maxHeight ?? DEFAULT_MAX_PIP_HEIGHT,
  }
  return fitSizeToBounds(Math.sqrt(TARGET_PIP_AREA * ratio), Math.sqrt(TARGET_PIP_AREA / ratio), merged)
}

export function computeAspectFittedSize({
  innerWidth,
  innerHeight,
  ratio,
  anchor = 'contain',
  bounds,
}: {
  innerWidth: number
  innerHeight: number
  ratio: number
  anchor?: PipResizeAnchor
  bounds?: Partial<PipWindowBounds>
}): { width: number, height: number } {
  const safeRatio = clamp(ratio, MIN_ASPECT_RATIO, MAX_ASPECT_RATIO)
  const merged: PipWindowBounds = {
    minWidth: bounds?.minWidth ?? MIN_PIP_WIDTH,
    minHeight: bounds?.minHeight ?? MIN_PIP_HEIGHT,
    maxWidth: bounds?.maxWidth ?? DEFAULT_MAX_PIP_WIDTH,
    maxHeight: bounds?.maxHeight ?? DEFAULT_MAX_PIP_HEIGHT,
  }
  if (!(innerWidth > 0 && innerHeight > 0))
    return fitSizeToBounds(Math.sqrt(TARGET_PIP_AREA * safeRatio), Math.sqrt(TARGET_PIP_AREA / safeRatio), merged)

  let width: number
  let height: number
  if (anchor === 'width') {
    width = innerWidth
    height = innerWidth / safeRatio
  }
  else if (anchor === 'height') {
    width = innerHeight * safeRatio
    height = innerHeight
  }
  else if (innerWidth / innerHeight > safeRatio) {
    width = innerHeight * safeRatio
    height = innerHeight
  }
  else {
    width = innerWidth
    height = innerWidth / safeRatio
  }
  return fitSizeToBounds(width, height, merged)
}

export function hasAspectRatioMismatch(
  innerWidth: number,
  innerHeight: number,
  ratio: number | null,
  tolerance = DEFAULT_ASPECT_TOLERANCE,
): boolean {
  if (!ratio || !(innerWidth > 0 && innerHeight > 0))
    return false
  return Math.abs((innerWidth / innerHeight) / ratio - 1) > tolerance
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
