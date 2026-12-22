import { getNatives } from './natives'

const sheetCache = new WeakMap<Document, Map<string, CSSStyleSheet>>()

/** 优先使用 Constructable Stylesheets（绕过严格 style-src CSP），不支持或失败时降级为 <style>。 */
export function applyShadowStyles(shadow: ShadowRoot, cssText: string): void {
  const natives = getNatives()
  const doc = shadow.ownerDocument
  const Sheet = natives.CSSStyleSheet ?? doc.defaultView?.CSSStyleSheet

  if (Sheet && typeof natives.replaceSync === 'function' && 'adoptedStyleSheets' in shadow) {
    try {
      let map = sheetCache.get(doc)
      if (!map) {
        map = new Map()
        sheetCache.set(doc, map)
      }
      let sheet = map.get(cssText)
      if (!sheet) {
        sheet = new Sheet()
        natives.call.call(natives.replaceSync, sheet, cssText)
        map.set(cssText, sheet)
      }
      shadow.adoptedStyleSheets = [sheet]
      return
    }
    catch {
      // 降级到 <style> 注入
    }
  }

  const styleEl = natives.call.call(natives.createElement, doc, 'style') as HTMLStyleElement
  styleEl.textContent = cssText
  shadow.append(styleEl)
}

/** 对挂载在第三方页面的 Shadow Host 写入高优先级内联样式，隔离宿主 CSS（如全局隐藏 div、暗色滤镜等）。 */
export function isolateHostElement(host: HTMLElement): void {
  const { style } = host
  style.setProperty('all', 'initial', 'important')
  style.setProperty('position', 'fixed', 'important')
  style.setProperty('z-index', '2147483647', 'important')
  style.setProperty('top', '0', 'important')
  style.setProperty('left', '0', 'important')
  style.setProperty('width', '0', 'important')
  style.setProperty('height', '0', 'important')
  style.setProperty('overflow', 'visible', 'important')
  style.setProperty('display', 'block', 'important')
  style.setProperty('visibility', 'visible', 'important')
  style.setProperty('opacity', '1', 'important')
  style.setProperty('transform', 'none', 'important')
  style.setProperty('filter', 'none', 'important')
  style.setProperty('clip-path', 'none', 'important')
  style.setProperty('color-scheme', 'light', 'important')
}
