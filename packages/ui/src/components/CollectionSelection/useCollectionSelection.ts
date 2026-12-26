import type { ComputedRef, ShallowRef } from 'vue'
import { useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { useImeComposition } from '../useImeComposition'

const ATTRIBUTE = 'data-ui-collection-selection-key'
const EDGE = 80
const SPEED = 12
const DISTANCE = 10
const LONG_PRESS = 200
const INTERACTIVE = 'input, textarea, select, button, label, [contenteditable]'

interface Point {
  x: number
  y: number
}

export interface CollectionSelectionRect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface CollectionSelectionBatch<T> {
  add: readonly T[]
  remove: readonly T[]
}

export interface CollectionSelectionAdapter<T> {
  has: (item: T) => boolean
  set: (item: T, selected: boolean) => void
  clear: () => void
  size: () => number
  batch?: (changes: CollectionSelectionBatch<T>) => void
}

export interface CollectionSelectionOptions<T> {
  items: () => readonly T[]
  key: (item: T) => string
  selection: CollectionSelectionAdapter<T>
  container: () => HTMLElement | undefined
  onActivate: (item: T) => void
  keyboard?: boolean
  /** The complete set of keys intersecting a viewport-space rectangle, or undefined to use mounted DOM geometry. */
  queryKeysInRect?: (rect: CollectionSelectionRect) => readonly string[] | undefined
}

export interface CollectionSelectionMenu<T> extends Point {
  item: T
}

export interface CollectionSelectionBind<T> {
  active: ComputedRef<boolean>
  allSelected: ComputedRef<boolean>
  menu: ShallowRef<CollectionSelectionMenu<T> | null>
  itemProps: (item: T) => {
    'data-ui-collection-selection-key': string
    'onClick': (event: MouseEvent) => void
    'onContextmenu': (event: MouseEvent) => void
    'onPointerdown': (event: PointerEvent) => void
  }
  set: (item: T, selected: boolean) => void
  clear: () => void
  selectAll: () => void
  openMenu: (item: T, point: { x: number, y: number }) => void
  closeMenu: () => void
}

function element(target: EventTarget | null) {
  const value = target as Element | null
  if (!value || typeof value.matches !== 'function' || typeof value.closest !== 'function')
    return undefined
  return value
}

function editable(target: EventTarget | null) {
  const value = element(target)
  return Boolean(value?.matches(INTERACTIVE) || value?.closest(INTERACTIVE))
}

function scroller(container: HTMLElement): HTMLElement | Window {
  let current: HTMLElement | null = container
  while (current) {
    const style = getComputedStyle(current)
    if (/auto|scroll/.test(style.overflowY) && current.scrollHeight > current.clientHeight)
      return current
    current = current.parentElement
  }
  return window
}

function intersects(a: CollectionSelectionRect, b: CollectionSelectionRect) {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top
}

function translate(rect: CollectionSelectionRect, x: number, y: number): CollectionSelectionRect {
  return { left: rect.left + x, top: rect.top + y, right: rect.right + x, bottom: rect.bottom + y }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

interface HostMetrics {
  origin: Point
  scrollLeft: number
  scrollTop: number
  maxX: number
  maxY: number
}

function hostMetrics(container: HTMLElement): HostMetrics {
  const bounds = container.getBoundingClientRect()
  const width = container.clientWidth || bounds.width
  const height = container.clientHeight || bounds.height
  const scrollLeft = container.scrollLeft
  const scrollTop = container.scrollTop
  return {
    origin: {
      x: bounds.left + container.clientLeft - scrollLeft,
      y: bounds.top + container.clientTop - scrollTop,
    },
    scrollLeft,
    scrollTop,
    maxX: container.scrollWidth ? Math.min(scrollLeft + width, container.scrollWidth) : scrollLeft + width,
    maxY: container.scrollHeight ? Math.min(scrollTop + height, container.scrollHeight) : scrollTop + height,
  }
}

function clampPoint(value: Point, metrics: HostMetrics): Point {
  return {
    x: clamp(value.x, metrics.scrollLeft, Math.max(metrics.scrollLeft, metrics.maxX)),
    y: clamp(value.y, metrics.scrollTop, Math.max(metrics.scrollTop, metrics.maxY)),
  }
}

function visibleRect(target: HTMLElement | Window): CollectionSelectionRect {
  const viewportWidth = document.documentElement.clientWidth
    ? Math.min(document.documentElement.clientWidth, window.innerWidth)
    : window.innerWidth
  const viewportHeight = document.documentElement.clientHeight
    ? Math.min(document.documentElement.clientHeight, window.innerHeight)
    : window.innerHeight
  if (target instanceof HTMLElement) {
    const bounds = target.getBoundingClientRect()
    const rawLeft = bounds.left + target.clientLeft
    const rawTop = bounds.top + target.clientTop
    const width = target.clientWidth || bounds.width
    const height = target.clientHeight || bounds.height
    const left = clamp(rawLeft, 0, viewportWidth)
    const top = clamp(rawTop, 0, viewportHeight)
    return {
      left,
      top,
      right: clamp(rawLeft + width, left, viewportWidth),
      bottom: clamp(rawTop + height, top, viewportHeight),
    }
  }
  return { left: 0, top: 0, right: viewportWidth, bottom: viewportHeight }
}

/**
 * Collection selection interaction module.
 *
 * Selection state stays with the caller through one adapter; every pointer,
 * keyboard and marquee path writes through that same seam.
 */
export function useCollectionSelection<T>(options: CollectionSelectionOptions<T>): CollectionSelectionBind<T> {
  const isComposing = useImeComposition()
  const active = computed(() => options.selection.size() > 0)
  const allSelected = computed(() => {
    const items = options.items()
    return items.length > 0 && options.selection.size() >= items.length && items.every(item => options.selection.has(item))
  })
  const itemMap = computed(() => new Map<string, T>(options.items().map(item => [options.key(item), item])))
  const menu = shallowRef<CollectionSelectionMenu<T> | null>(null)
  const pointer: Point = { x: 0, y: 0 }
  const base = new Set<string>()
  const seenRects = new Map<string, CollectionSelectionRect>()
  let hits = new Set<string>()
  let start: Point = { x: 0, y: 0 }
  let selecting = false
  let box: HTMLElement | undefined
  let boxRect: CollectionSelectionRect | undefined
  let host: HTMLElement | undefined
  let scroll: HTMLElement | Window | undefined
  let scrollBounds: CollectionSelectionRect | undefined
  let anchor: string | undefined
  let pressed = false
  let additive = false
  let frame: number | undefined
  let moveFrame: number | undefined
  let reconcileFrame: number | undefined
  let syncedScrollY: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let press: { item: T, point: Point, tolerance: number } | undefined
  let suppressed: { key: string, until: number } | undefined
  let swallow: ((event: MouseEvent) => void) | undefined
  let swallowTimer: ReturnType<typeof setTimeout> | undefined
  let down: Point = { x: 0, y: 0 }
  let userSelect = ''

  function set(value: T, selected: boolean) {
    options.selection.set(value, selected)
    if (selected)
      anchor = options.key(value)
  }

  function closeMenu() {
    menu.value = null
  }

  function clear() {
    options.selection.clear()
    anchor = undefined
    closeMenu()
  }

  function selectAll() {
    options.selection.clear()
    if (options.selection.batch)
      options.selection.batch({ add: options.items(), remove: [] })
    else
      options.items().forEach(value => options.selection.set(value, true))
  }

  function openMenu(value: T, point: Point) {
    const key = options.key(value)
    if (!options.selection.has(value)) {
      if (options.selection.size() <= 1)
        options.selection.clear()
      set(value, true)
    }
    else {
      anchor = key
    }
    menu.value = { item: value, ...point }
  }

  function click(value: T, event: MouseEvent) {
    if (editable(event.target))
      return
    event.preventDefault()
    const key = options.key(value)
    if (suppressed?.key === key && performance.now() <= suppressed.until) {
      suppressed = undefined
      return
    }
    suppressed = undefined

    const items = options.items()
    const index = items.findIndex(candidate => options.key(candidate) === key)
    if (index < 0)
      return

    if (event.shiftKey) {
      const origin = anchor === undefined
        ? -1
        : items.findIndex(candidate => options.key(candidate) === anchor)
      if (origin < 0) {
        set(value, true)
        return
      }
      const from = Math.min(origin, index)
      const to = Math.max(origin, index)
      const add = items.slice(from, to + 1)
      if (options.selection.batch)
        options.selection.batch({ add, remove: [] })
      else
        add.forEach(candidate => options.selection.set(candidate, true))
      return
    }

    if (event.metaKey || event.ctrlKey) {
      set(value, !options.selection.has(value))
      return
    }

    if (active.value) {
      set(value, !options.selection.has(value))
      return
    }

    options.onActivate(value)
  }

  function contextmenu(value: T, event: MouseEvent) {
    event.preventDefault()
    const key = options.key(value)
    if (suppressed?.key === key && performance.now() <= suppressed.until)
      return
    if (editable(event.target))
      return

    openMenu(value, { x: event.clientX, y: event.clientY })
  }

  function clearPress() {
    if (timer !== undefined)
      clearTimeout(timer)
    timer = undefined
    press = undefined
  }

  function pointerdown(value: T, event: PointerEvent) {
    if ((event.pointerType === 'mouse' && event.button !== 0) || active.value || editable(event.target))
      return
    clearPress()
    press = {
      item: value,
      point: { x: event.clientX, y: event.clientY },
      tolerance: event.pointerType === 'mouse' ? 6 : 10,
    }
    timer = setTimeout(() => {
      if (!press || active.value)
        return
      const key = options.key(press.item)
      if (!options.selection.has(press.item))
        set(press.item, true)
      suppressed = { key, until: performance.now() + 1000 }
      clearPress()
    }, LONG_PRESS)
  }

  function point(origin: Point): Point {
    return { x: pointer.x - origin.x, y: pointer.y - origin.y }
  }

  function updateBox(rect: CollectionSelectionRect) {
    if (!box)
      return
    const { style } = box
    if (!boxRect)
      style.display = 'block'
    if (rect.left !== boxRect?.left)
      style.left = `${rect.left}px`
    if (rect.top !== boxRect?.top)
      style.top = `${rect.top}px`
    const width = rect.right - rect.left
    const height = rect.bottom - rect.top
    if (!boxRect || width !== boxRect.right - boxRect.left)
      style.width = `${width}px`
    if (!boxRect || height !== boxRect.bottom - boxRect.top)
      style.height = `${height}px`
    boxRect = rect
  }

  function domHits(container: HTMLElement, rect: CollectionSelectionRect, viewportRect: CollectionSelectionRect, origin: Point) {
    const mounted = new Set<string>()
    const current = new Set<string>()
    container.querySelectorAll<HTMLElement>(`[${ATTRIBUTE}]`).forEach((node) => {
      const key = node.getAttribute(ATTRIBUTE)
      if (key === null || !itemMap.value.has(key))
        return
      mounted.add(key)
      const bounds = node.getBoundingClientRect()
      seenRects.set(key, translate(bounds, -origin.x, -origin.y))
      if (intersects(bounds, viewportRect))
        current.add(key)
    })
    hits.forEach((key) => {
      const bounds = seenRects.get(key)
      if (!mounted.has(key) && itemMap.value.has(key) && (!bounds || intersects(bounds, rect)))
        current.add(key)
    })
    return current
  }

  function updateSelection(container: HTMLElement, rect: CollectionSelectionRect, viewportRect: CollectionSelectionRect, origin: Point) {
    const values = itemMap.value
    const keys = options.queryKeysInRect?.(viewportRect)
    const current = keys === undefined
      ? domHits(container, rect, viewportRect, origin)
      : new Set(keys.filter(key => values.has(key)))
    const add: T[] = []
    const remove: T[] = []
    hits.forEach((key) => {
      if (current.has(key) || base.has(key))
        return
      const item = values.get(key)
      if (item !== undefined)
        remove.push(item)
    })
    current.forEach((key) => {
      const item = values.get(key)
      if (item !== undefined && !options.selection.has(item))
        add.push(item)
    })
    if (add.length || remove.length) {
      if (options.selection.batch) {
        options.selection.batch({ add, remove })
      }
      else {
        remove.forEach(item => options.selection.set(item, false))
        add.forEach(item => options.selection.set(item, true))
      }
    }
    hits = current
  }

  function update(metrics?: HostMetrics) {
    if (!host || !selecting)
      return
    metrics ??= hostMetrics(host)
    const viewportPoint = scrollBounds
      ? {
          x: clamp(pointer.x, scrollBounds.left, scrollBounds.right),
          y: clamp(pointer.y, scrollBounds.top, scrollBounds.bottom),
        }
      : pointer
    const end = clampPoint({
      x: viewportPoint.x - metrics.origin.x,
      y: viewportPoint.y - metrics.origin.y,
    }, metrics)
    const rect = {
      left: Math.min(start.x, end.x),
      top: Math.min(start.y, end.y),
      right: Math.max(start.x, end.x),
      bottom: Math.max(start.y, end.y),
    }
    updateSelection(host, rect, translate(rect, metrics.origin.x, metrics.origin.y), metrics.origin)
    updateBox(rect)
  }

  function syncFromScroll() {
    if (moveFrame !== undefined) {
      cancelAnimationFrame(moveFrame)
      moveFrame = undefined
    }
    update()
  }

  function scheduleReconcile() {
    if (frame !== undefined || reconcileFrame !== undefined)
      return
    reconcileFrame = requestAnimationFrame(() => {
      reconcileFrame = undefined
      syncFromScroll()
    })
  }

  function onScroll(event: Event) {
    if (!selecting || !scroll)
      return
    if (event.target !== scroll && !(scroll === window && (event.target === document || event.target === document.documentElement)))
      return
    const currentY = scroll instanceof HTMLElement ? scroll.scrollTop : scroll.scrollY
    if (syncedScrollY !== undefined && currentY === syncedScrollY) {
      syncedScrollY = undefined
      scheduleReconcile()
      return
    }
    syncedScrollY = undefined
    syncFromScroll()
    scheduleReconcile()
  }

  function beginSelection(metrics: HostMetrics) {
    if (!host)
      return
    selecting = true
    hits.clear()
    base.clear()
    seenRects.clear()
    if (additive) {
      options.items()
        .filter(options.selection.has)
        .forEach(value => base.add(options.key(value)))
    }
    else {
      options.selection.clear()
    }
    scroll = scroller(host)
    scrollBounds = visibleRect(scroll)
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    userSelect = host.style.userSelect
    update(metrics)
    host.style.userSelect = 'none'
    updateAutoScroll()
  }

  function clearSwallow() {
    if (swallow)
      document.removeEventListener('click', swallow, true)
    if (swallowTimer !== undefined)
      clearTimeout(swallowTimer)
    swallow = undefined
    swallowTimer = undefined
  }

  function swallowClick() {
    clearSwallow()
    swallow = (event) => {
      event.preventDefault()
      event.stopPropagation()
      clearSwallow()
    }
    document.addEventListener('click', swallow, true)
    swallowTimer = setTimeout(clearSwallow, 0)
  }

  function resetDrag() {
    pressed = false
    if (!selecting)
      return
    selecting = false
    document.removeEventListener('scroll', onScroll, true)
    if (moveFrame !== undefined)
      cancelAnimationFrame(moveFrame)
    if (reconcileFrame !== undefined)
      cancelAnimationFrame(reconcileFrame)
    if (frame !== undefined)
      cancelAnimationFrame(frame)
    moveFrame = reconcileFrame = frame = undefined
    scroll = scrollBounds = syncedScrollY = undefined
    hits.clear()
    base.clear()
    seenRects.clear()
    boxRect = undefined
    if (host)
      host.style.userSelect = userSelect
    if (box)
      box.style.display = 'none'
  }

  function endSelection() {
    if (!selecting) {
      pressed = false
      return
    }
    if (moveFrame !== undefined || reconcileFrame !== undefined || frame !== undefined)
      syncFromScroll()
    resetDrag()
    swallowClick()
  }

  function scrollDistance() {
    if (!scrollBounds || scrollBounds.bottom <= scrollBounds.top)
      return 0
    const above = scrollBounds.top + EDGE - pointer.y
    const below = pointer.y - (scrollBounds.bottom - EDGE)
    if (above > 0)
      return -Math.ceil(SPEED * Math.min(1, above / EDGE))
    return below > 0 ? Math.ceil(SPEED * Math.min(1, below / EDGE)) : 0
  }

  function updateAutoScroll() {
    if (selecting && scrollDistance()) {
      frame ??= requestAnimationFrame(autoScroll)
    }
    else if (frame !== undefined) {
      cancelAnimationFrame(frame)
      frame = undefined
    }
  }

  function autoScroll() {
    frame = undefined
    const distance = scrollDistance()
    if (!selecting || !scroll || !distance)
      return
    if (reconcileFrame !== undefined) {
      cancelAnimationFrame(reconcileFrame)
      reconcileFrame = undefined
    }
    const before = scroll instanceof HTMLElement ? scroll.scrollTop : scroll.scrollY
    if (scroll instanceof HTMLElement)
      scroll.scrollBy({ behavior: 'auto', top: distance })
    else
      scroll.scrollBy(0, distance)
    const after = scroll instanceof HTMLElement ? scroll.scrollTop : scroll.scrollY
    syncedScrollY = after !== before ? after : undefined
    syncFromScroll()
    updateAutoScroll()
  }

  function mousedown(event: MouseEvent) {
    if (!host || event.button !== 0 || editable(event.target))
      return
    pointer.x = event.clientX
    pointer.y = event.clientY
    pressed = true
    additive = event.shiftKey || event.metaKey || event.ctrlKey
    const metrics = hostMetrics(host)
    start = clampPoint(point(metrics.origin), metrics)
  }

  function mousemove(event: MouseEvent) {
    if (!pressed || !host)
      return
    pointer.x = event.clientX
    pointer.y = event.clientY
    if (!selecting) {
      const metrics = hostMetrics(host)
      const end = point(metrics.origin)
      if (Math.abs(start.x - end.x) >= DISTANCE || Math.abs(start.y - end.y) >= DISTANCE)
        beginSelection(metrics)
      return
    }
    updateAutoScroll()
    moveFrame ??= requestAnimationFrame(() => {
      moveFrame = undefined
      update()
    })
  }

  function pointermove(event: PointerEvent) {
    if (!press)
      return
    if (Math.hypot(event.clientX - press.point.x, event.clientY - press.point.y) >= press.tolerance)
      clearPress()
  }

  function containerPointerdown(event: PointerEvent) {
    down = { x: event.clientX, y: event.clientY }
  }

  function containerPointerup(event: PointerEvent) {
    if (!active.value || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5)
      return
    const target = element(event.target)
    if (!target || target.closest(`[${ATTRIBUTE}]`) || editable(target))
      return
    clear()
  }

  function keydown(event: KeyboardEvent) {
    if (event.defaultPrevented || !options.container()?.isConnected || isComposing(event))
      return
    if (event.key === 'Escape' && menu.value) {
      event.preventDefault()
      closeMenu()
      return
    }
    if (event.key === 'Escape' && active.value) {
      event.preventDefault()
      clear()
      return
    }
    if (event.key.toLowerCase() !== 'a' || (!event.metaKey && !event.ctrlKey) || element(event.target)?.closest('input, textarea, select, [contenteditable]'))
      return
    event.preventDefault()
    selectAll()
  }

  function itemProps(value: T): ReturnType<CollectionSelectionBind<T>['itemProps']> {
    return {
      [ATTRIBUTE]: options.key(value),
      onClick: (event: MouseEvent) => click(value, event),
      onContextmenu: (event: MouseEvent) => contextmenu(value, event),
      onPointerdown: (event: PointerEvent) => pointerdown(value, event),
    }
  }

  watch(() => options.selection.size(), (size) => {
    if (size === 0)
      anchor = undefined
  })
  watch(itemMap, (items) => {
    if (anchor !== undefined && !items.has(anchor))
      anchor = undefined
    if (menu.value && !items.has(options.key(menu.value.item)))
      closeMenu()
  })

  watch(options.container, (container) => {
    resetDrag()
    host = container
    if (!container)
      return
    if (!box) {
      box = document.createElement('div')
      box.className = 'ui-collection-selection-box'
    }
    if (!container.contains(box))
      container.appendChild(box)
  }, { immediate: true, flush: 'post' })

  useEventListener(options.container, 'mousedown', mousedown)
  useEventListener(window, 'mousemove', mousemove)
  useEventListener(options.container, 'pointerdown', containerPointerdown)
  useEventListener(options.container, 'pointerup', containerPointerup)
  useEventListener(document, 'mouseup', endSelection)
  useEventListener(document, 'pointermove', pointermove)
  useEventListener(document, 'pointerup', clearPress)
  useEventListener(document, 'pointercancel', clearPress)
  if (options.keyboard !== false)
    useEventListener(document, 'keydown', keydown)

  onScopeDispose(() => {
    clearPress()
    clearSwallow()
    resetDrag()
    box?.remove()
  })

  return { active, allSelected, menu, itemProps, set, clear, selectAll, openMenu, closeMenu }
}
