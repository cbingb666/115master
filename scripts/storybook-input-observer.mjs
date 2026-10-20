/** 安装到每个新文档，必须保持自包含以供 Playwright 序列化执行。 */
export function installInputObserver() {
  globalThis.__storybookInertEvents = []
  const selector = 'button, a[href], form, input, select, textarea, [contenteditable="true"], [tabindex]:not([tabindex="-1"])'
  const signals = [
    'click',
    'gotpointercapture',
    'lostpointercapture',
    'pointercancel',
    'pointerdown',
    'pointerenter',
    'pointerleave',
    'pointermove',
    'pointerout',
    'pointerover',
    'pointerup',
    'keydown',
    'input',
    'change',
    'scroll',
    'submit',
    'focusin',
  ]

  signals.forEach((type) => {
    document.addEventListener(type, (event) => {
      if (!(event.target instanceof Element))
        return

      const target = type === 'scroll' ? event.target : event.target.closest(selector)

      if (!target)
        return

      globalThis.__storybookInertEvents.push({
        type,
        trusted: event.isTrusted,
        target: target.getAttribute('aria-label') || target.textContent?.trim().slice(0, 80) || event.target.nodeName,
      })
    }, true)
  })
}

/**
 * 原生边界通知也会由静止指针下的布局变化触发，不能单独作为输入证据。
 * 实际悬停移动仍由 pointermove 检出；脚本 dispatchEvent 的边界事件也保留。
 * https://www.w3.org/TR/pointerevents3/#boundary-events-caused-by-layout-changes
 */
export function inputEvents(events) {
  const boundaries = new Set(['pointerover', 'pointerenter', 'pointerout', 'pointerleave'])
  return events.filter(event => !event.trusted || !boundaries.has(event.type))
}
