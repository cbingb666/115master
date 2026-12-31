import { createApp } from 'vue'
import dialogHostStyles from './dialog-host.css?inline'
import { getNatives, isTrustedEvent } from './natives'
import { registerOfflineMagnetIcons } from './offlineIcons'
import panelCss from './panel.css?inline'
import { createPanelContent } from './PanelContent'
import { applyShadowStyles, isolateHostElement } from './styles'
import { magnetTheme } from './theme'

export interface MagnetCandidate {
  raw: string
  inferred: boolean
  node: Node
}

export interface ActivePanel {
  host: HTMLElement
  close: () => void
  repeating?: (event: MouseEvent, hit?: MagnetCandidate) => boolean
}

export interface PanelHooks {
  onFault?: (error: unknown, fatal: boolean) => void
  onChooseLocation?: (raw: string) => void
  /** 由宿主根据事件特征判定的键盘激活标记（兼容 Firefox Enter 生成 detail=1 的 click）。 */
  keyboard?: boolean
}

interface PointerDownSnapshot {
  x: number
  y: number
  pointerType: string
  button: number
  modified: boolean
}

function isModified(e: MouseEvent | KeyboardEvent): boolean {
  return e.ctrlKey || e.altKey || e.metaKey || e.shiftKey
}

function isPrimaryMouseClick(down: PointerDownSnapshot, up: MouseEvent): boolean {
  const upType = up instanceof PointerEvent ? up.pointerType : 'mouse'
  return down.pointerType === 'mouse'
    && down.button === 0
    && !down.modified
    && upType === 'mouse'
    && up.button === 0
    && Math.hypot(up.clientX - down.x, up.clientY - down.y) <= 6
}

function isRectInsideViewport(rect: DOMRect): boolean {
  return rect.width > 0
    && rect.height > 0
    && rect.left >= 0
    && rect.top >= 0
    && rect.right <= innerWidth
    && rect.bottom <= innerHeight
}

function isButtonUsable(button: HTMLElement, host: HTMLElement, box: HTMLElement, natives: ReturnType<typeof getNatives>): boolean {
  const elementFromPoint = natives.elementFromPoint
  if (!elementFromPoint)
    return false
  const rect = button.getBoundingClientRect()
  if (!isRectInsideViewport(rect))
    return false
  const boxRect = box.getBoundingClientRect()
  if (rect.left < boxRect.left || rect.top < boxRect.top || rect.right > boxRect.right || rect.bottom > boxRect.bottom)
    return false
  return elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === host
}

function isPanelUsable(host: HTMLElement, box: HTMLElement, actions: HTMLElement, natives: ReturnType<typeof getNatives>): boolean {
  if (!host.isConnected || host.parentNode !== document.documentElement)
    return false
  if (!isRectInsideViewport(box.getBoundingClientRect()))
    return false
  if (!natives.elementFromPoint)
    return false
  const buttons = Array.from(actions.children) as HTMLElement[]
  if (!buttons.length)
    return false
  return buttons.every(button => isButtonUsable(button, host, box, natives))
}

/**
 * 构造并挂载预览浮层。任意关键步骤（attachShadow / showPopover / 挂载）抛错时
 * 会立即回滚清理所有残余 DOM 与监听器并向上抛出，由事务化点击处理器放行原生跳转。
 */
export function displayMagnetPanel(
  { raw, inferred, node }: MagnetCandidate,
  event: MouseEvent,
  hooks: PanelHooks = {},
): ActivePanel | undefined {
  const natives = getNatives()
  const host = natives.call.call(natives.createElement, document, 'div') as HTMLDivElement
  const controller = new natives.AbortController()
  const { signal } = controller
  let observer: MutationObserver | undefined
  let checkTimer: ReturnType<typeof setInterval> | undefined
  let app: ReturnType<typeof createApp> | undefined
  let closed = false

  const close = () => {
    if (closed)
      return
    closed = true
    controller.abort()
    try {
      observer?.disconnect()
    }
    catch {}
    if (checkTimer !== undefined) {
      clearInterval(checkTimer)
      checkTimer = undefined
    }
    try {
      app?.unmount()
    }
    catch {}
    try {
      host.remove()
    }
    catch {}
  }

  try {
    const theme = magnetTheme(node)
    registerOfflineMagnetIcons()
    isolateHostElement(host, theme)
    const shadow = natives.call.call(natives.attachShadow, host, { mode: 'closed' }) as ShadowRoot
    applyShadowStyles(shadow, [dialogHostStyles, panelCss])

    const box = natives.call.call(natives.createElement, document, 'section') as HTMLElement

    box.setAttribute('data-theme', theme)
    box.className = 'magnet-panel'
    box.setAttribute('aria-label', '115Master 磁力悬浮板')
    shadow.append(box)
    document.documentElement.append(host)

    const route = location.href
    const current = () =>
      !closed
      && !signal.aborted
      && node.isConnected
      && location.href === route
      && host.parentNode === document.documentElement

    const content = createPanelContent({ raw, inferred, theme, current, close, hooks })
    observer = new MutationObserver(close)
    observer.observe(node, { attributeFilter: ['href'], characterData: true, childList: true, subtree: true })
    checkTimer = setInterval(() => {
      if (!current())
        close()
    }, 150)

    for (const type of ['pagehide', 'popstate', 'hashchange', 'resize'])
      natives.windowAddEventListener(type, close, { signal })
    natives.documentAddEventListener('visibilitychange', close, { signal })
    natives.documentAddEventListener('selectionchange', () => {
      if (!content.choosing() && !shadow.activeElement && !host.matches(':focus-within') && !getSelection()?.isCollapsed)
        close()
    }, { signal })

    let down: PointerDownSnapshot | undefined
    let pressed: HTMLButtonElement | undefined
    let keyboardButton: HTMLButtonElement | undefined
    const target = (e: Event) => e.target instanceof Element ? e.target.closest('button') ?? undefined : undefined
    box.onpointerdown = (e) => {
      if (!isTrustedEvent(e))
        return
      keyboardButton = undefined
      pressed = target(e)
      down = { x: e.clientX, y: e.clientY, button: e.button, pointerType: e.pointerType, modified: isModified(e) }
    }
    box.onpointercancel = () => {
      down = undefined
    }
    box.onkeydown = (e) => {
      keyboardButton = isTrustedEvent(e) && !isModified(e) && !e.repeat && (e.key === 'Enter' || e.key === ' ') ? target(e) : undefined
    }
    box.addEventListener('click', (e) => {
      const button = target(e)
      const allowed = button && !button.disabled && isTrustedEvent(e) && !e.defaultPrevented && !isModified(e)
        && current() && document.hasFocus() && isButtonUsable(button, host, box, natives)
        && (e.detail ? pressed === button && down && isPrimaryMouseClick(down, e) : keyboardButton === button && shadow.activeElement === button)
      down = undefined
      keyboardButton = undefined
      if (!allowed)
        e.stopImmediatePropagation()
    }, true)

    app = createApp(content.component)
    app.config.errorHandler = (error) => {
      close()
      hooks.onFault?.(error, false)
    }
    app.mount(box)
    const actions = box.querySelector<HTMLElement>('.actions')
    if (!actions) {
      close()
      return
    }
    natives.windowAddEventListener('keydown', (e: Event) => {
      const key = e as KeyboardEvent
      if (key.key === 'Escape' && !key.isComposing && isTrustedEvent(key)) {
        if (!content.escape()) {
          close()
          if (node instanceof HTMLElement)
            node.focus({ preventScroll: true })
        }
      }
    }, { signal })
    if (typeof box.showPopover === 'function') {
      box.popover = 'manual'
      // 事务化：若 showPopover 在宿主环境抛错，向上抛出以回滚并放行原生点击
      box.showPopover()
    }

    const keyboard = hooks.keyboard ?? event.detail === 0
    const rect = node instanceof Element ? node.getBoundingClientRect() : null
    const x = keyboard && rect ? rect.left + rect.width / 2 : event.clientX
    const y = rect ? rect.bottom : event.clientY
    const place = () => {
      const width = box.offsetWidth || 360
      const height = box.offsetHeight || 140
      box.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, x - width / 2))}px`
      box.style.top = `${Math.max(8, Math.min(innerHeight - height - 8, y + height + 20 > innerHeight ? (rect?.top ?? y) - height - 12 : y + 12))}px`
    }
    place()
    if (typeof ResizeObserver !== 'undefined') {
      const resize = new ResizeObserver(place)
      resize.observe(box)
      signal.addEventListener('abort', () => resize.disconnect(), { once: true })
    }

    // 同步验证浮层与全部操作按钮已挂载且可命中；视口过小或操作区被裁切时回退原生点击
    if (!isPanelUsable(host, box, actions, natives)) {
      close()
      return undefined
    }

    if (keyboard)
      box.querySelector<HTMLElement>('.actions button')?.focus({ preventScroll: true })
    content.start()
    return {
      host,
      close,
      repeating: (e, hit) => current() && content.pending() && (hit
        ? hit.raw === raw
        : e.composedPath().includes(node) || (node instanceof Text && node.parentElement === e.target)
          || e.composedPath().some(item => item instanceof Element && item.getAttribute('href') === raw)),
    }
  }
  catch (error) {
    close()
    throw error
  }
}
