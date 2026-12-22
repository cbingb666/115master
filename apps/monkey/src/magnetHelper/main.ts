import { anchorLink, candidates } from './candidate'
import { encoder } from './channel'
import { chooseLocation } from './download'
import { toast } from './feedback'
import style from './panel.css?inline'
import { listen, send } from './transfer'

const exclude = 'input,textarea,button,select,option,pre,code,kbd,samp,script,style,[role="textbox"],[contenteditable]'
interface Candidate {
  raw: string
  inferred: boolean
  node: Node
}

function identify(event: MouseEvent): Candidate | undefined {
  const path = event.composedPath().filter(item => item instanceof Element)
  const el = path[0]
  if (!el || path.some(item => item.matches(exclude)) || document.designMode === 'on')
    return
  const link = path.find(item => item.matches('a'))
  if (link) {
    const raw = anchorLink(link.getAttribute('href') ?? '')
    return raw ? { raw, inferred: false, node: link } : undefined
  }
  if (event.detail === 0)
    return
  const { clientX: x, clientY: y } = event
  const caret = document.caretPositionFromPoint?.(x, y)
  const node = caret?.offsetNode ?? document.caretRangeFromPoint?.(x, y)?.startContainer
  if (!(node instanceof Text) || !el.contains(node) || node.parentElement?.closest(`a,${exclude}`))
    return
  const range = new Range()
  for (const { raw, inferred, start, end } of candidates(node.data)) {
    range.setStart(node, start)
    range.setEnd(node, end)
    if (Array.from(range.getClientRects()).some(r => x >= r.left && x < r.right && y >= r.top && y < r.bottom))
      return { node, raw, inferred }
  }
}

function modified(e: MouseEvent | KeyboardEvent) {
  return e.ctrlKey || e.altKey || e.metaKey || e.shiftKey
}

function mouse(e: MouseEvent) {
  return e instanceof PointerEvent && e.pointerType === 'mouse' && !e.button
}

function trackClick(start: MouseEvent, end: MouseEvent) {
  return mouse(start) && mouse(end) && !modified(start) && Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) <= 6
}

let active: { host: HTMLElement, close: () => void } | undefined

function display({ raw, inferred, node }: Candidate, event: MouseEvent) {
  const host = document.createElement('div')
  const shadow = host.attachShadow({ mode: 'closed' })
  const css = document.createElement('style')
  css.textContent = style
  const box = document.createElement('section')
  const caption = document.createElement('p')
  caption.textContent = inferred
    ? '裸哈希候选 · 可能是 Git SHA，请核对'
    : `${/^ed2k:/i.test(raw) ? 'ED2K' : 'Magnet'} · ${encoder.encode(raw).length} B`
  const candidate = document.createElement('code')
  candidate.textContent = raw
  candidate.id = 'candidate'
  const actions = document.createElement('div')
  box.append(caption, candidate, actions)
  shadow.append(css, box)
  document.documentElement.append(host)
  const route = location.href
  const controller = new AbortController()
  const { signal } = controller
  function close() {
    if (active?.host !== host)
      return
    active = undefined
    controller.abort()
    host.remove()
  }
  const observer = new MutationObserver(close)
  observer.observe(node, { attributes: true, characterData: true, childList: true, subtree: true })
  function current() {
    return !signal.aborted && node.isConnected && location.href === route && host.parentNode === document.documentElement
  }
  const check = setInterval(() => {
    if (!current())
      close()
  }, 150)
  signal.addEventListener('abort', () => {
    observer.disconnect()
    clearInterval(check)
  })
  active = { host, close }
  for (const type of ['pagehide', 'popstate', 'hashchange', 'blur', 'resize'])
    window.addEventListener(type, close, { signal })
  window.addEventListener('scroll', (e) => {
    if (e.target !== host)
      close()
  }, { capture: true, signal })
  document.addEventListener('visibilitychange', close, { signal })
  document.addEventListener('selectionchange', () => {
    if (!getSelection()?.isCollapsed && !shadow.activeElement)
      close()
  }, { signal })
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      close()
      if (node instanceof HTMLElement)
        node.focus({ preventScroll: true })
    }
  }, { signal })

  function action(label: string, run: () => void) {
    const button = document.createElement('button')
    button.textContent = label
    button.type = 'button'
    button.setAttribute('aria-describedby', candidate.id)
    actions.append(button)
    let down: PointerEvent | undefined
    let keyboard = false
    button.onpointerdown = (e) => {
      if (e.isTrusted) {
        down = e
        keyboard = false
      }
    }
    button.onkeydown = (e) => {
      keyboard = e.isTrusted && !modified(e) && !e.repeat && (e.key === 'Enter' || e.key === ' ')
    }
    button.onclick = (e) => {
      if (!e.isTrusted || e.defaultPrevented || modified(e) || !current() || !document.hasFocus())
        return
      const rect = button.getBoundingClientRect()
      if (document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) !== host)
        return
      if (e.detail ? !down || !trackClick(down, e) : !keyboard || shadow.activeElement !== button)
        return
      down = undefined
      keyboard = false
      run()
    }
    return button
  }

  const primary = action('一键下载', () => {
    close()
    send(raw)
  })
  action('选择位置下载', () => {
    close()
    chooseLocation(raw)
  })
  const copy = action('复制链接', async () => {
    try {
      await navigator.clipboard.writeText(raw)
      if (current())
        copy.textContent = '已复制'
    }
    catch {
      if (!current())
        return
      toast().warning('无法写入剪贴板，请手动复制已选链接')
      const range = new Range()
      range.selectNodeContents(candidate)
      getSelection()?.removeAllRanges()
      getSelection()?.addRange(range)
    }
  })
  action('原生打开', () => {
    close()
    location.assign(raw)
  })
  if (typeof box.showPopover === 'function') {
    box.popover = 'manual'
    try {
      box.showPopover()
    }
    catch {
      box.removeAttribute('popover')
    }
  }
  const keyboard = event.detail === 0
  const rect = node instanceof Element ? node.getBoundingClientRect() : null
  const x = keyboard && rect ? rect.left : event.clientX
  const y = keyboard && rect ? rect.bottom : event.clientY
  const width = box.offsetWidth
  const height = box.offsetHeight
  box.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, x - width / 2))}px`
  box.style.top = `${Math.max(8, Math.min(innerHeight - height - 8, y + height + 20 > innerHeight ? y - height - 12 : y + 12))}px`
  if (keyboard)
    primary.focus({ preventScroll: true })
  requestAnimationFrame(() => {
    if (current() && Array.from(actions.children).some((button) => {
      const r = button.getBoundingClientRect()
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) !== host
    })) {
      close()
      toast().warning('操作区被遮挡，请手动复制链接。')
    }
  })
}

function install() {
  let down: PointerEvent | undefined
  window.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted)
      return
    down = e
    if (active && e.target !== active.host && mouse(e))
      active.close()
  }, true)
  window.addEventListener('pointermove', (e) => {
    if (down && e.isTrusted && Math.hypot(down.clientX - e.clientX, down.clientY - e.clientY) > 6)
      down = undefined
  }, true)
  function handleClick(e: MouseEvent, table = false) {
    if (!e.isTrusted || e.target === active?.host || !e.cancelable || e.defaultPrevented || e.button || modified(e))
      return
    if ((e instanceof PointerEvent && e.pointerType === 'touch') || (e as MouseEvent & { sourceCapabilities?: { firesTouchEvents: boolean } }).sourceCapabilities?.firesTouchEvents)
      return
    if (!getSelection()?.isCollapsed || (e.detail && (!down || !trackClick(down, e))))
      return
    const hit = identify(e)
    if (!hit)
      return
    if (hit.node instanceof Element) {
      e.preventDefault()
      if (table)
        e.stopPropagation()
    }
    active?.close()
    if (e.detail === 0 || e.detail === 1)
      display(hit, e)
  }

  // 专用磁力表格可在行事件内自行打开协议或截断冒泡。仅提前接管明确命中的锚点。
  document.addEventListener('click', (e) => {
    if (e.target instanceof Element && e.target.closest(':is(#magnet-table, #magnet-links) a[href]'))
      handleClick(e, true)
  }, true)
  window.addEventListener('click', e => handleClick(e))
}

listen()
if (window === window.top && /^https?:$/.test(location.protocol)) {
  install()
}
