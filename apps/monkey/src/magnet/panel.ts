import type { ToastHandle } from '@115master/ui'
import { GM_setClipboard } from '$'
import { showReceipt, toast, trackStaticToast } from './feedback'
import { getNatives, isTrustedEvent } from './natives'
import panelCss from './panel.css?inline'
import { magnetService } from './service'
import { applyShadowStyles, isolateHostElement } from './styles'

export interface MagnetCandidate {
  raw: string
  inferred: boolean
  node: Node
}

export interface ActivePanel {
  host: HTMLElement
  close: () => void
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
  let selectingInPanel = false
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
      host.remove()
    }
    catch {}
  }

  try {
    isolateHostElement(host)
    const shadow = natives.call.call(natives.attachShadow, host, { mode: 'closed' }) as ShadowRoot
    applyShadowStyles(shadow, panelCss)

    const box = natives.call.call(natives.createElement, document, 'section') as HTMLElement

    const candidateEl = natives.call.call(natives.createElement, document, 'code') as HTMLElement
    candidateEl.textContent = raw
    candidateEl.id = 'candidate'

    let fallbackTextarea: HTMLTextAreaElement | undefined

    const actions = natives.call.call(natives.createElement, document, 'div') as HTMLDivElement
    if (inferred) {
      const caption = natives.call.call(natives.createElement, document, 'p') as HTMLParagraphElement
      caption.textContent = '可能不是磁力链接，请核对'
      box.append(caption)
    }
    box.append(candidateEl, actions)
    shadow.append(box)
    document.documentElement.append(host)

    // 在浮层内部划选文字或手动复制时标记状态，避免被外部 selectionchange 误关闭
    natives.call.call(natives.addEventListener, box, 'pointerdown', () => {
      selectingInPanel = true
    }, { signal })
    natives.windowAddEventListener('pointerup', () => {
      if (selectingInPanel && !fallbackTextarea)
        setTimeout(() => { selectingInPanel = false }, 0)
    }, { capture: true, signal })

    const route = location.href
    const current = () =>
      !closed
      && !signal.aborted
      && node.isConnected
      && location.href === route
      && host.parentNode === document.documentElement

    observer = new MutationObserver(close)
    observer.observe(node, { attributes: true, characterData: true, childList: true, subtree: true })
    checkTimer = setInterval(() => {
      if (!current())
        close()
    }, 150)

    for (const type of ['pagehide', 'popstate', 'hashchange', 'blur', 'resize'])
      natives.windowAddEventListener(type, close, { signal })

    natives.windowAddEventListener('scroll', (e: Event) => {
      if (e.target !== host)
        close()
    }, { capture: true, signal })
    natives.documentAddEventListener('visibilitychange', close, { signal })
    natives.documentAddEventListener('selectionchange', () => {
      if (selectingInPanel || shadow.activeElement || host.matches(':focus-within'))
        return
      if (!getSelection()?.isCollapsed)
        close()
    }, { signal })
    natives.windowAddEventListener('keydown', (e: Event) => {
      const ke = e as KeyboardEvent
      if (ke.key === 'Escape') {
        close()
        if (node instanceof HTMLElement)
          node.focus({ preventScroll: true })
      }
    }, { signal })

    const addAction = (label: string, run: () => void | Promise<void>) => {
      const button = natives.call.call(natives.createElement, document, 'button') as HTMLButtonElement
      button.textContent = label
      button.type = 'button'
      button.setAttribute('aria-describedby', candidateEl.id)
      actions.append(button)

      let down: PointerDownSnapshot | undefined
      let keyboard = false

      button.onpointerdown = (e) => {
        if (isTrustedEvent(e)) {
          down = {
            x: e.clientX,
            y: e.clientY,
            pointerType: e.pointerType,
            button: e.button,
            modified: isModified(e),
          }
          keyboard = false
        }
      }
      button.onpointercancel = () => {
        down = undefined
      }
      button.onkeydown = (e) => {
        keyboard = isTrustedEvent(e) && !isModified(e) && !e.repeat && (e.key === 'Enter' || e.key === ' ')
      }
      button.onclick = (e) => {
        if (!isTrustedEvent(e) || e.defaultPrevented || isModified(e) || !current() || !document.hasFocus())
          return
        if (!isButtonUsable(button, host, box, natives))
          return
        if (e.detail ? !down || !isPrimaryMouseClick(down, e) : !keyboard || shadow.activeElement !== button)
          return
        down = undefined
        keyboard = false
        try {
          const result = run()
          if (result && typeof (result as Promise<unknown>).catch === 'function') {
            void (result as Promise<unknown>).catch((err) => {
              hooks.onFault?.(err, false)
            })
          }
        }
        catch (err) {
          hooks.onFault?.(err, false)
        }
      }
      return button
    }

    const primary = addAction('一键下载', async () => {
      close()
      let progress: ToastHandle | undefined
      try {
        progress = toast().loading('正在提交…', { duration: 0, closable: false })
      }
      catch {}
      try {
        const receipt = await magnetService.quickDownload(raw)
        try {
          showReceipt(receipt, progress)
        }
        catch {}
      }
      catch {
        try {
          showReceipt('unknown', progress)
        }
        catch {}
      }
    })

    addAction('选择位置下载', () => {
      close()
      if (hooks.onChooseLocation) {
        hooks.onChooseLocation(raw)
        return
      }
      void import('./dialog')
        .then(m => m.openMagnetDialog(raw, { onFault: hooks.onFault }))
        .catch((err) => {
          try {
            trackStaticToast(toast().error('无法打开目录，请重试'))
          }
          catch {}
          hooks.onFault?.(err, false)
        })
    })

    const copyButton = addAction('复制链接', async () => {
      try {
        await navigator.clipboard.writeText(raw)
        if (current())
          copyButton.textContent = '已复制'
        return
      }
      catch {
        // 回退至 GM_setClipboard（在非安全上下文或受限权限页仍可用）
        if (typeof GM_setClipboard === 'function') {
          try {
            GM_setClipboard(raw, 'text')
            if (current())
              copyButton.textContent = '已复制'
            return
          }
          catch {}
        }
      }

      if (!current())
        return
      // Closed Shadow DOM 下避免对 <code> 调用 document.getSelection().addRange()，改用可选中只读文本框
      selectingInPanel = true
      if (!fallbackTextarea) {
        const ta = natives.call.call(natives.createElement, document, 'textarea') as HTMLTextAreaElement
        ta.className = 'copy-fallback'
        ta.readOnly = true
        ta.rows = 3
        ta.id = candidateEl.id
        ta.setAttribute('aria-label', '手动复制链接')
        ta.value = raw
        candidateEl.replaceWith(ta)
        fallbackTextarea = ta
      }
      fallbackTextarea.focus({ preventScroll: true })
      fallbackTextarea.select()
      try {
        trackStaticToast(toast().warning('请按 Ctrl+C 或 ⌘C 复制'))
      }
      catch {}
    })

    addAction('用默认应用打开', () => {
      close()
      location.assign(raw)
    })

    if (typeof box.showPopover === 'function') {
      box.popover = 'manual'
      // 事务化：若 showPopover 在宿主环境抛错，向上抛出以回滚并放行原生点击
      box.showPopover()
    }

    const keyboard = hooks.keyboard ?? event.detail === 0
    const rect = node instanceof Element ? node.getBoundingClientRect() : null
    const x = keyboard && rect ? rect.left : event.clientX
    const y = keyboard && rect ? rect.bottom : event.clientY
    const width = box.offsetWidth || 360
    const height = box.offsetHeight || 140
    box.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, x - width / 2))}px`
    box.style.top = `${Math.max(8, Math.min(innerHeight - height - 8, y + height + 20 > innerHeight ? y - height - 12 : y + 12))}px`

    // 同步验证浮层与全部操作按钮已挂载且可命中；视口过小或操作区被裁切时回退原生点击
    if (!isPanelUsable(host, box, actions, natives)) {
      close()
      return undefined
    }

    if (keyboard)
      primary.focus({ preventScroll: true })

    return { host, close }
  }
  catch (error) {
    close()
    throw error
  }
}
