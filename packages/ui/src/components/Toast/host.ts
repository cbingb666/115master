import type { HostToastHandle, HostToastOptions } from './types'
import { createApp, h } from 'vue'
import { bindMotionRoot } from '../../motion'
import { normalizeShadowCss } from '../../styles/shadow'
import { getDefaultToastService } from './service'
import { ToastHost } from './ToastHost'

const DEFAULT_HOST_ID = '115master-toast-host'

const mountedHosts = new Map<string, HostToastHandle>()
const sheetsByDocument = new WeakMap<Document, Map<string, CSSStyleSheet>>()

function applyHostStyles(shadowRoot: ShadowRoot, styles: string | undefined): void {
  if (!styles)
    return
  const normalized = normalizeShadowCss(styles)
  const doc = shadowRoot.ownerDocument
  const Sheet = doc.defaultView?.CSSStyleSheet
  if (Sheet?.prototype.replaceSync && 'adoptedStyleSheets' in shadowRoot) {
    try {
      let map = sheetsByDocument.get(doc)
      if (!map) {
        map = new Map()
        sheetsByDocument.set(doc, map)
      }
      let sheet = map.get(normalized)
      if (!sheet) {
        sheet = new Sheet()
        sheet.replaceSync(normalized)
        map.set(normalized, sheet)
      }
      shadowRoot.adoptedStyleSheets = [sheet]
      return
    }
    catch {
      // Constructable Stylesheets 在受限或被篡改的宿主环境失败时降级到 <style>
    }
  }
  const styleEl = doc.createElement('style')
  styleEl.textContent = normalized
  shadowRoot.append(styleEl)
}

function resolveThemeValue(theme: HostToastOptions['theme']): 'light' | 'dark' {
  if (typeof theme === 'function')
    return theme()
  if (theme === 'light' || theme === 'dark')
    return theme
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function')
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  return 'light'
}

/**
 * 惰性单例挂载器：在 115.com 宿主页面以 Shadow DOM + adoptedStyleSheets + popover="manual"
 * 隔离宿主 CSS 与高 z-index 弹窗，替代阻塞式 window.alert()。
 */
export function mountHostToast(options: HostToastOptions = {}): HostToastHandle {
  const id = options.id ?? DEFAULT_HOST_ID
  const existing = mountedHosts.get(id)
  if (existing && existing.host.isConnected)
    return existing

  if (existing) {
    existing.unmount()
    mountedHosts.delete(id)
  }

  const container = options.container ?? document.body
  const doc = container.ownerDocument
  const service = options.service ?? getDefaultToastService()

  const theme = resolveThemeValue(options.theme)
  const host = doc.createElement('div')
  host.id = id
  host.setAttribute('data-ui-toast-shadow-host', '')
  if (options.shadowMode === 'closed') {
    host.style.setProperty('all', 'initial', 'important')
    host.style.setProperty('position', 'fixed', 'important')
    host.style.setProperty('z-index', '2147483647', 'important')
    host.style.setProperty('top', '0', 'important')
    host.style.setProperty('left', '0', 'important')
    host.style.setProperty('width', '0', 'important')
    host.style.setProperty('height', '0', 'important')
    host.style.setProperty('overflow', 'visible', 'important')
    host.style.setProperty('display', 'block', 'important')
    host.style.setProperty('visibility', 'visible', 'important')
    host.style.setProperty('opacity', '1', 'important')
    host.style.setProperty('transform', 'none', 'important')
    host.style.setProperty('filter', 'none', 'important')
    host.style.setProperty('clip-path', 'none', 'important')
    host.style.setProperty('color-scheme', theme, 'important')
    host.style.setProperty('font-size', '16px', 'important')
    host.style.setProperty('line-height', '1.5', 'important')
    host.style.setProperty('letter-spacing', 'normal', 'important')
    host.style.setProperty('word-spacing', 'normal', 'important')
    host.style.setProperty('text-align', 'left', 'important')
    host.style.setProperty('text-transform', 'none', 'important')
    host.style.setProperty('font-weight', '400', 'important')
    host.style.setProperty('font-style', 'normal', 'important')
    host.style.setProperty('direction', 'ltr', 'important')
  }
  const shadowRoot = host.attachShadow({ mode: options.shadowMode ?? 'open' })
  applyHostStyles(shadowRoot, options.styles)

  const root = doc.createElement('div')
  root.setAttribute('data-theme', theme)
  shadowRoot.append(root)
  container.append(host)

  const disposeMotion = bindMotionRoot(root)
  const app = createApp({
    name: 'HostToastRoot',
    render: () => h(ToastHost, { service, hostIsolated: true }),
  })
  app.config.errorHandler = () => {}
  app.mount(root)

  let unmounted = false
  const handle: HostToastHandle = {
    service,
    host,
    shadowRoot,
    unmount: () => {
      if (unmounted)
        return
      unmounted = true
      try {
        disposeMotion()
      }
      finally {
        try {
          app.unmount()
        }
        finally {
          host.remove()
          if (mountedHosts.get(id) === handle)
            mountedHosts.delete(id)
        }
      }
    },
  }

  mountedHosts.set(id, handle)
  return handle
}
