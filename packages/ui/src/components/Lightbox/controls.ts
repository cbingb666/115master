import type { LightboxOptions } from './types'

const paths = {
  'Close': '<path d="M19.286 4.714 4.714 19.286m0-14.572 14.572 14.572"/>',
  'Previous': '<path d="m15 3-9 9 9 9"/>',
  'Next': '<path d="m9 3 9 9-9 9"/>',
  'Toggle thumbnails': '<rect x="3" y="3" width="18" height="14" rx="2"/><path d="M4 21h1m4 0h1m4 0h1m4 0h1"/>',
  'Download': '<path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2m-13-6 5 5 5-5M12 4v12"/>',
  'Toggle full-screen mode': '<path class="ui-lightbox__enter-fullscreen" d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3"/><path class="ui-lightbox__exit-fullscreen" d="M15 19v-2a2 2 0 0 1 2-2h2M15 5v2a2 2 0 0 0 2 2h2M5 15h2a2 2 0 0 1 2 2v2M5 9h2a2 2 0 0 0 2-2V5"/>',
}

const toolbarTitles: Partial<Record<keyof typeof paths, string>> = {
  'Close': '关闭',
  'Toggle thumbnails': '显示或隐藏导航栏',
  'Download': '下载',
  'Toggle full-screen mode': '切换全屏',
}

export function lightboxElement(parent: HTMLElement, className: string) {
  const element = document.createElement('div')
  element.className = className
  parent.append(element)
  return element
}

function button(parent: HTMLElement, label: keyof typeof paths, click: () => void, extraClass = '') {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = `ui-lightbox__button ${extraClass}`.trimEnd()
  button.title = toolbarTitles[label] ?? label
  button.setAttribute('aria-label', label)
  button.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">${paths[label]}</svg>`
  button.addEventListener('click', click)
  parent.append(button)
  return button
}

export function mountLightboxControls(root: HTMLElement, options: LightboxOptions, actions: {
  close: () => void
  move: (direction: -1 | 1) => void
  toggleThumbnails: () => boolean
  download: () => void
}) {
  const toolbar = lightboxElement(root, 'ui-lightbox__toolbar')
  const left = lightboxElement(toolbar, 'ui-lightbox__toolbar-group is-left')
  const right = lightboxElement(toolbar, 'ui-lightbox__toolbar-group is-right')
  let counter: HTMLElement | undefined
  let current: HTMLElement | undefined
  let total: HTMLElement | undefined
  if (options.toolbarStart) {
    options.toolbarStart(left)
  }
  else {
    counter = lightboxElement(left, 'ui-lightbox__counter')
    current = document.createElement('span')
    total = document.createElement('span')
    counter.append(current, '/', total)
  }
  const thumbs = options.thumbnails && button(right, 'Toggle thumbnails', () => {
    if (thumbs)
      thumbs.setAttribute('aria-pressed', String(actions.toggleThumbnails()))
  })
  if (thumbs)
    thumbs.setAttribute('aria-pressed', 'true')
  const download = options.download && button(right, 'Download', actions.download)
  const fullscreenDocument: Document & {
    webkitFullscreenEnabled?: boolean
    webkitFullscreenElement?: Element
    webkitExitFullscreen?: () => void
  } = document
  const fullscreenTarget: HTMLElement & { webkitRequestFullscreen?: () => void } = root
  if (options.fullscreen && (document.fullscreenEnabled || fullscreenDocument.webkitFullscreenEnabled)) {
    button(right, 'Toggle full-screen mode', () => {
      if (document.fullscreenEnabled) {
        const change = document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()
        void change.catch(() => {})
      }
      else if (fullscreenDocument.webkitFullscreenElement) {
        fullscreenDocument.webkitExitFullscreen?.()
      }
      else {
        fullscreenTarget.webkitRequestFullscreen?.()
      }
    })
  }
  button(right, 'Close', actions.close)
  const prev = options.navigation !== 'custom' && button(root, 'Previous', () => actions.move(-1), 'is-arrow is-prev')
  const next = options.navigation !== 'custom' && button(root, 'Next', () => actions.move(1), 'is-arrow is-next')

  return (index: number, count: number, image: boolean) => {
    if (current && total && counter) {
      current.textContent = String(index + 1)
      total.textContent = String(count)
      counter.hidden = count < 2
    }
    if (thumbs)
      thumbs.hidden = count < 2
    if (download)
      download.disabled = !image
    if (prev && next) {
      prev.hidden = next.hidden = count < 2
      prev.disabled = options.loop === false && index === 0
      next.disabled = options.loop === false && index === count - 1
    }
  }
}
