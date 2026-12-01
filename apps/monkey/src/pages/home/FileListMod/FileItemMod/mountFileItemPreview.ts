import type { App } from 'vue'
import { bindMotionRoot } from '@115master/ui'
import mainStyles from '@/styles/main.css?inline'

const stylesByDocument = new WeakMap<Document, CSSStyleSheet>()

function stylePreview(root: ShadowRoot) {
  const doc = root.ownerDocument
  const Sheet = doc.defaultView?.CSSStyleSheet
  if (Sheet?.prototype.replaceSync && 'adoptedStyleSheets' in root) {
    let sheet = stylesByDocument.get(doc)
    if (!sheet) {
      sheet = new Sheet()
      sheet.replaceSync(mainStyles)
      stylesByDocument.set(doc, sheet)
    }
    root.adoptedStyleSheets = [sheet]
  }
  else {
    const style = doc.createElement('style')
    style.textContent = mainStyles
    root.append(style)
  }
}

export function mountFileItemPreview({
  itemNode,
  itemClassName,
  rootClassName,
  createVueApp,
}: {
  itemNode: HTMLElement
  itemClassName: string
  rootClassName: string
  createVueApp: () => App
}): () => void {
  const container = document.createElement('div')
  let disposeMotion: (() => void) | undefined
  let mountedApp: App | undefined
  let disposed = false

  function dispose() {
    if (disposed)
      return
    disposed = true

    try {
      disposeMotion?.()
    }
    finally {
      try {
        mountedApp?.unmount()
      }
      finally {
        container.remove()
        itemNode.classList.remove(itemClassName)
      }
    }
  }

  try {
    itemNode.classList.add(itemClassName)
    container.style.width = '100%'
    itemNode.append(container)

    const shadowRoot = container.attachShadow({ mode: 'open' })
    stylePreview(shadowRoot)

    const root = document.createElement('div')
    root.className = rootClassName
    const appRoot = document.getElementById('my-app')
    root.setAttribute('data-theme', appRoot?.getAttribute('data-theme') || 'dark')
    disposeMotion = bindMotionRoot(root)
    shadowRoot.append(root)

    const app = createVueApp()
    app.mount(root)
    mountedApp = app
    return dispose
  }
  catch (error) {
    dispose()
    throw error
  }
}
