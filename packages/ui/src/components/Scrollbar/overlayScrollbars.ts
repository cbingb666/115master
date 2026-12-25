const axes = ['x', 'y'] as const
type Axis = typeof axes[number]
const motionEvents = [
  'transitionrun',
  'transitionend',
  'transitioncancel',
  'animationstart',
  'animationend',
  'animationcancel',
] as const

interface ScrollTimelineOptions {
  source?: Element | null
  axis?: 'block' | 'inline' | 'x' | 'y'
}

interface ScrollTimelineConstructor {
  new (options?: ScrollTimelineOptions): AnimationTimeline
}

const thumbKeyframes: Record<Axis, Keyframe[]> = {
  x: [
    { transform: 'translateX(0)' },
    { transform: 'translateX(calc(var(--ui-scrollbar-direction) * (100cqw - 100%)))' },
  ],
  y: [
    { transform: 'translateY(0)' },
    { transform: 'translateY(calc(100cqh - 100%))' },
  ],
}

function getScrollTimeline(view: Window): ScrollTimelineConstructor | undefined {
  if (!('ScrollTimeline' in view))
    return undefined
  const ctor = (view as Window & { ScrollTimeline?: unknown }).ScrollTimeline
  return typeof ctor === 'function' ? ctor as ScrollTimelineConstructor : undefined
}

function scrollRange(target: HTMLElement, axis: Axis) {
  return axis === 'x'
    ? target.scrollWidth - target.clientWidth
    : target.scrollHeight - target.clientHeight
}

/** Keeps the native scrolling element and draws its scrollbar over the viewport. */
export function installOverlayScrollbars(doc: Document) {
  const view = doc.defaultView
  const root = doc.documentElement
  const overlay = doc.createElement('div')
  if (!view || !overlay.showPopover || root.hasAttribute('data-ui-overlay-scrollbars'))
    return () => {}

  const win = view
  const ScrollTimelineCtor = getScrollTimeline(win)
  const useTimeline = Boolean(ScrollTimelineCtor && typeof overlay.animate === 'function')
  const listeners = new AbortController()
  let active: HTMLElement | undefined
  let hovered: HTMLElement | undefined
  let drag: { axis: Axis, pointer: number, start: number, offset: number, ratio: number } | undefined
  let lastGeometry: { scrollWidth: number, scrollHeight: number, clientWidth: number, clientHeight: number } | undefined
  let frame = 0
  let hideTimer = 0

  overlay.popover = 'manual'
  overlay.dataset.uiScrollbarOverlay = ''
  overlay.setAttribute('aria-hidden', 'true')
  const tracks = axes.map((axis) => {
    const track = doc.createElement('div')
    const thumb = doc.createElement('div')
    track.dataset.uiScrollbarTrack = axis
    track.append(thumb)
    overlay.append(track)
    return { axis, track, thumb, animation: undefined as Animation | undefined }
  })
  const observedChildren = new Set<Element>()
  const resize = new ResizeObserver(scheduleUpdate)
  const mutations = new MutationObserver((records) => {
    if (!active)
      return
    if (!isTargetEligible(active)) {
      clear()
      return
    }
    if (records.some(record => record.type === 'childList' && record.target === active))
      syncObservedChildren(active)
    scheduleUpdate()
  })

  function isTargetEligible(target: HTMLElement) {
    return target.isConnected && !target.hasAttribute('data-ui-scrollbar-hidden') && !target.closest('[inert]')
  }

  function hasGeometryChanged(target: HTMLElement) {
    return !lastGeometry
      || target.scrollWidth !== lastGeometry.scrollWidth
      || target.scrollHeight !== lastGeometry.scrollHeight
      || target.clientWidth !== lastGeometry.clientWidth
      || target.clientHeight !== lastGeometry.clientHeight
  }

  function isSurface(node: HTMLElement) {
    return node.hasAttribute('data-ui-popup')
      || (node.tagName === 'DIALOG' && node.matches(':modal'))
      || (node.hasAttribute('popover') && node.matches(':popover-open'))
  }

  function syncObservedChildren(target: HTMLElement) {
    const next = new Set<Element>()
    for (const child of target.children) {
      if (child === overlay)
        continue
      next.add(child)
      if (!observedChildren.has(child)) {
        resize.observe(child)
        observedChildren.add(child)
      }
    }
    for (const child of observedChildren) {
      if (!next.has(child)) {
        resize.unobserve(child)
        observedChildren.delete(child)
      }
    }
  }

  function clear() {
    win.clearTimeout(hideTimer)
    win.cancelAnimationFrame(frame)
    frame = 0
    observedChildren.clear()
    resize.disconnect()
    mutations.disconnect()
    for (const item of tracks) {
      item.animation?.cancel()
      item.animation = undefined
    }
    if (hovered === active)
      hovered = undefined
    active?.removeAttribute('data-ui-scrollbar-active')
    active = undefined
    drag = undefined
    lastGeometry = undefined
    overlay.remove()
  }

  function hasRunningAncestorAnimation(target: HTMLElement) {
    if (!doc.timeline)
      return false
    for (let node: HTMLElement | null = target; node; node = node.parentElement) {
      if (typeof node.getAnimations !== 'function')
        continue
      for (const animation of node.getAnimations()) {
        if (animation.playState !== 'running' || animation.timeline !== doc.timeline)
          continue
        const activeDuration = animation.effect?.getComputedTiming().activeDuration
        if (typeof activeDuration === 'number' && Number.isFinite(activeDuration))
          return true
      }
    }
    return false
  }

  function scheduleUpdate() {
    if (active && !frame)
      frame = win.requestAnimationFrame(update)
  }

  function update() {
    frame = 0
    const target = active
    if (!target || !isTargetEligible(target) || !target.getClientRects().length) {
      clear()
      return
    }

    const style = getComputedStyle(target)
    if (style.visibility === 'hidden') {
      clear()
      return
    }
    const isRoot = target === root
    const rtl = style.direction === 'rtl'
    const rect = target.getBoundingClientRect()
    const scaleX = isRoot ? 1 : (rect.width / target.offsetWidth || 1)
    const scaleY = isRoot ? 1 : (rect.height / target.offsetHeight || 1)
    Object.assign(overlay.style, {
      left: `${isRoot ? 0 : rect.left + target.clientLeft * scaleX}px`,
      top: `${isRoot ? 0 : rect.top + target.clientTop * scaleY}px`,
      width: `${target.clientWidth * scaleX}px`,
      height: `${target.clientHeight * scaleY}px`,
      direction: style.direction,
      color: style.getPropertyValue('--color-base-content'),
    })
    overlay.style.setProperty('--ui-scrollbar-direction', rtl ? '-1' : '1')
    for (const name of ['size', 'track-inset-start', 'track-inset-end', 'min-thumb-size']) {
      const property = `--ui-scrollbar-${name}`
      overlay.style.setProperty(property, style.getPropertyValue(property))
    }

    lastGeometry = {
      scrollWidth: target.scrollWidth,
      scrollHeight: target.scrollHeight,
      clientWidth: target.clientWidth,
      clientHeight: target.clientHeight,
    }

    for (const { axis, track, thumb } of tracks) {
      const range = scrollRange(target, axis)
      const overflow = axis === 'x' ? style.overflowX : style.overflowY
      track.hidden = range <= 0 || !allowsScrollbars(overflow, isRoot)
      if (track.hidden)
        continue
      const size = axis === 'x' ? target.clientWidth : target.clientHeight
      thumb.style.setProperty('--ui-scrollbar-extent', `${size / (size + range) * 100}%`)
      if (!useTimeline) {
        const offset = axis === 'x' ? Math.abs(target.scrollLeft) : target.scrollTop
        thumb.style.setProperty('--ui-scrollbar-progress', String(Math.min(1, Math.max(0, offset / range))))
      }
    }

    if (hasRunningAncestorAnimation(target))
      scheduleUpdate()
  }

  function allowsScrollbars(overflow: string, isRoot: boolean) {
    return overflow === 'auto' || overflow === 'scroll' || (isRoot && overflow === 'visible')
  }

  function canShow(target: HTMLElement) {
    if (target.hasAttribute('data-ui-scrollbar-hidden') || target.closest('[inert]'))
      return false
    const isRoot = target === root
    const style = getComputedStyle(target)
    const allowX = allowsScrollbars(style.overflowX, isRoot)
    const allowY = allowsScrollbars(style.overflowY, isRoot)
    if (!allowX && !allowY)
      return false
    return (allowX && scrollRange(target, 'x') > 0)
      || (allowY && scrollRange(target, 'y') > 0)
  }

  function closestScroller(start: EventTarget | null) {
    for (let node = start instanceof Element ? start : null; node; node = node.parentElement) {
      if (active && node === active) {
        if (canShow(active))
          return active
        continue
      }
      if (node instanceof HTMLElement && canShow(node))
        return node
    }
  }

  function hideIfIdle() {
    win.clearTimeout(hideTimer)
    if (active && !drag && hovered !== active)
      hideTimer = win.setTimeout(clear, 750)
  }

  function reveal(target: HTMLElement) {
    if (!isTargetEligible(target) || !target.getClientRects().length) {
      clear()
      return
    }
    if (target !== active) {
      clear()
      active = target
      target.setAttribute('data-ui-scrollbar-active', '')
      /** Keep scrollbar gestures and inherited CSS custom properties inside the owning container. */
      const parent = target === root ? doc.body : isSurface(target) ? target : target.parentElement ?? doc.body
      parent.prepend(overlay)
      overlay.showPopover()
      if (ScrollTimelineCtor && useTimeline) {
        const source = target === root ? (doc.scrollingElement ?? root) : target
        for (const item of tracks) {
          item.animation = item.thumb.animate(thumbKeyframes[item.axis], {
            fill: 'both',
            timeline: new ScrollTimelineCtor({ source, axis: item.axis }),
          })
        }
      }
      resize.observe(target, { box: 'border-box' })
      syncObservedChildren(target)
      for (let node: HTMLElement | null = target; node; node = node === root ? null : node.parentElement) {
        mutations.observe(node, {
          childList: node === target,
          attributes: true,
          attributeFilter: node === target
            ? ['inert', 'class', 'style', 'hidden', 'data-ui-scrollbar-hidden']
            : ['inert', 'class', 'style', 'hidden', 'open'],
        })
      }
      update()
    }
    hideIfIdle()
  }

  function revealOnInteraction(event: PointerEvent | FocusEvent) {
    if (drag)
      return
    const target = closestScroller(event.target)
    const scrollOnly = target?.hasAttribute('data-ui-scrollbar-scroll-only')
    if (event.type === 'pointerover')
      hovered = scrollOnly ? undefined : target

    // Moving between items must not interrupt or extend a scroll-only thumb's idle timer.
    if (target && !scrollOnly)
      reveal(target)
    else if (target !== active)
      clear()
  }

  const capture = { capture: true, passive: true, signal: listeners.signal }
  doc.addEventListener('pointerover', (event) => {
    if (event.pointerType !== 'touch' && !event.composedPath().includes(overlay))
      revealOnInteraction(event)
  }, capture)
  doc.addEventListener('pointerout', (event) => {
    if (!drag && event.relatedTarget === null) {
      hovered = undefined
      clear()
    }
  }, capture)
  doc.addEventListener('focusin', revealOnInteraction, capture)
  doc.addEventListener('scroll', (event) => {
    const target = event.target === doc ? root : event.target
    if (!drag && target instanceof HTMLElement && target !== active && canShow(target))
      reveal(target)
    if (active && (!useTimeline || target !== active || hasGeometryChanged(active)))
      scheduleUpdate()
    hideIfIdle()
  }, capture)
  doc.addEventListener('input', (event) => {
    if (event.target === active)
      scheduleUpdate()
  }, capture)
  function syncAncestorMotion(event: Event) {
    if (active && event.target instanceof Node && event.target.contains(active))
      scheduleUpdate()
  }
  for (const type of motionEvents)
    doc.addEventListener(type, syncAncestorMotion, capture)
  win.addEventListener('resize', scheduleUpdate, capture)

  function endDrag(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId)
      return
    drag = undefined
    if (active)
      reveal(active)
  }

  for (const { axis, track, thumb } of tracks) {
    const coordinate = (event: PointerEvent) => axis === 'x' ? event.clientX : event.clientY
    thumb.addEventListener('pointerdown', (event) => {
      if (!active || drag || event.button !== 0)
        return
      const trackRect = track.getBoundingClientRect()
      const thumbRect = thumb.getBoundingClientRect()
      const travel = axis === 'x' ? trackRect.width - thumbRect.width : trackRect.height - thumbRect.height
      if (travel <= 0)
        return
      event.preventDefault()
      win.clearTimeout(hideTimer)
      thumb.setPointerCapture(event.pointerId)
      drag = {
        axis,
        pointer: event.pointerId,
        start: coordinate(event),
        offset: axis === 'x' ? active.scrollLeft : active.scrollTop,
        ratio: scrollRange(active, axis) / travel,
      }
    })
    thumb.addEventListener('pointermove', (event) => {
      if (!active || drag?.axis !== axis || drag.pointer !== event.pointerId)
        return
      const offset = drag.offset + (coordinate(event) - drag.start) * drag.ratio
      if (axis === 'x')
        active.scrollTo({ left: offset, behavior: 'instant' })
      else
        active.scrollTo({ top: offset, behavior: 'instant' })
    })
    thumb.addEventListener('lostpointercapture', endDrag)
  }

  overlay.addEventListener('wheel', (event) => {
    if (!active || event.ctrlKey)
      return
    event.preventDefault()
    const horizontal = event.shiftKey && event.deltaX === 0
    const deltaX = horizontal ? event.deltaY : event.deltaX
    const deltaY = horizontal ? 0 : event.deltaY
    const line = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1
    const page = event.deltaMode === WheelEvent.DOM_DELTA_PAGE
    active.scrollBy({
      left: deltaX * (page ? active.clientWidth : line),
      top: deltaY * (page ? active.clientHeight : line),
      behavior: 'instant',
    })
  }, { passive: false })

  root.setAttribute('data-ui-overlay-scrollbars', '')
  return () => {
    listeners.abort()
    clear()
    root.removeAttribute('data-ui-overlay-scrollbars')
  }
}
