import type { MagnetTheme } from './theme'
import { normalizeShadowCss } from '@115master/ui'
import { getNatives } from './natives'

const sheetCache = new WeakMap<Document, Map<string, CSSStyleSheet>>()

/** 优先使用 Constructable Stylesheets（绕过严格 style-src CSP），不支持或失败时降级为 <style>。 */
export function applyShadowStyles(shadow: ShadowRoot, cssInput: string | readonly string[]): void {
  const normalizedList = (typeof cssInput === 'string' ? [cssInput] : cssInput)
    .filter(Boolean)
    .map(cssText => normalizeShadowCss(cssText))
  if (!normalizedList.length)
    return

  const natives = getNatives()
  const doc = shadow.ownerDocument
  const Sheet = natives.CSSStyleSheet ?? doc.defaultView?.CSSStyleSheet
  const replaceSync = natives.replaceSync

  if (Sheet && typeof replaceSync === 'function' && 'adoptedStyleSheets' in shadow) {
    try {
      let map = sheetCache.get(doc)
      if (!map) {
        map = new Map()
        sheetCache.set(doc, map)
      }
      const sheets = normalizedList.map((normalized) => {
        let sheet = map.get(normalized)
        if (!sheet) {
          sheet = new Sheet()
          natives.call.call(replaceSync, sheet, normalized)
          map.set(normalized, sheet)
        }
        return sheet
      })
      shadow.adoptedStyleSheets = sheets
      return
    }
    catch {
      // 降级到 <style> 注入
    }
  }

  for (const normalized of normalizedList) {
    const styleEl = natives.call.call(natives.createElement, doc, 'style') as HTMLStyleElement
    styleEl.textContent = normalized
    shadow.append(styleEl)
  }
}

/** 对挂载在第三方页面的 Shadow Host 写入高优先级内联样式，隔离宿主 CSS（如全局隐藏 div、暗色滤镜、根字号与继承字体属性等）。 */
export function isolateHostElement(host: HTMLElement, theme: MagnetTheme = 'light'): void {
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
  style.setProperty('color-scheme', theme, 'important')
  style.setProperty('font-size', '16px', 'important')
  style.setProperty('line-height', '1.5', 'important')
  style.setProperty('letter-spacing', 'normal', 'important')
  style.setProperty('word-spacing', 'normal', 'important')
  style.setProperty('text-align', 'left', 'important')
  style.setProperty('text-transform', 'none', 'important')
  style.setProperty('font-weight', '400', 'important')
  style.setProperty('font-style', 'normal', 'important')
  style.setProperty('direction', 'ltr', 'important')
}
