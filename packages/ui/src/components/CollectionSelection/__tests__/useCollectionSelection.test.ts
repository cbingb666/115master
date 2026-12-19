// @vitest-environment jsdom
import type { App } from 'vue'
import type { CollectionSelectionBatch, CollectionSelectionOptions } from '../useCollectionSelection'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref, shallowRef } from 'vue'
import { useCollectionSelection } from '../useCollectionSelection'

interface Item {
  id: string
}

const apps: App[] = []
const frames = new Map<number, FrameRequestCallback>()
let frame = 0

function bounds(left: number, top: number, right: number, bottom: number): DOMRect {
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
    x: left,
    y: top,
    toJSON: () => ({}),
  }
}

function pointer(type: string, options: MouseEventInit & { pointerType?: string } = {}) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, ...options })
  Object.defineProperty(event, 'pointerType', { value: options.pointerType ?? 'mouse' })
  return event
}

function setup(
  initial: Item[] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
  options: { queryKeysInRect?: CollectionSelectionOptions<Item>['queryKeysInRect'], batch?: boolean } = {},
) {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const items = ref(initial)
  const mounted = shallowRef<Set<string>>()
  const selected = shallowRef(new Set<string>())
  const container = ref<HTMLElement>()
  const activate = vi.fn()
  const batch = vi.fn(({ add, remove }: CollectionSelectionBatch<Item>) => {
    const next = new Set(selected.value)
    remove.forEach(item => next.delete(item.id))
    add.forEach(item => next.add(item.id))
    selected.value = next
  })
  let bind!: ReturnType<typeof useCollectionSelection<Item>>

  const app = createApp(defineComponent({
    setup() {
      bind = useCollectionSelection({
        items: () => items.value,
        key: item => item.id,
        selection: {
          has: item => selected.value.has(item.id),
          set: (item, on) => {
            const next = new Set(selected.value)
            if (on)
              next.add(item.id)
            else
              next.delete(item.id)
            selected.value = next
          },
          clear: () => selected.value = new Set(),
          size: () => selected.value.size,
          batch: options.batch ? batch : undefined,
        },
        container: () => container.value,
        onActivate: activate,
        queryKeysInRect: options.queryKeysInRect,
      })
      return () => h('div', { ref: container }, items.value.filter(item => !mounted.value || mounted.value.has(item.id)).map(item => h('div', {
        key: item.id,
        ...bind.itemProps(item),
        class: 'item',
      }, [h('span', item.id)])))
    },
  }))
  app.mount(root)
  apps.push(app)

  return {
    activate,
    app,
    batch,
    bind,
    container: () => container.value!,
    items,
    mounted,
    nodes: () => [...container.value!.querySelectorAll<HTMLElement>('.item')],
    selected,
  }
}

function runFrame() {
  for (const id of [...frames.keys()]) {
    const callback = frames.get(id)
    frames.delete(id)
    callback?.(performance.now())
  }
}

function mouse(target: EventTarget, type: string, y: number, x = 300) {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }))
}

beforeEach(() => {
  frame = 0
  frames.clear()
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
    frames.set(++frame, callback)
    return frame
  }))
  vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => frames.delete(id)))
})

afterEach(() => {
  vi.useRealTimers()
  apps.splice(0).forEach(app => app.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('useCollectionSelection', () => {
  it('activates a plain item and toggles items once selection is active', () => {
    const view = setup()
    const [a, b] = view.nodes()

    a.querySelector('span')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(view.activate).toHaveBeenCalledWith({ id: 'a' })
    expect(view.selected.value.size).toBe(0)

    view.bind.set(view.items.value[0], true)
    b.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    a.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect(view.selected.value).toEqual(new Set(['b']))
    expect(view.bind.active.value).toBe(true)
  })

  it('supports Shift ranges and Cmd/Ctrl toggles through one adapter', () => {
    const view = setup()
    const [a, , c] = view.nodes()

    a.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))
    c.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(view.selected.value).toEqual(new Set(['a', 'b', 'c']))

    c.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
    expect(view.selected.value).toEqual(new Set(['a', 'b']))
  })

  it('handles Cmd/Ctrl+A and Escape without stealing editable text shortcuts', async () => {
    const view = setup()
    view.selected.value = new Set(['hidden'])

    document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'a', metaKey: true }))
    expect(view.selected.value).toEqual(new Set(['a', 'b', 'c']))

    document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }))
    expect(view.selected.value.size).toBe(0)

    const input = document.createElement('input')
    view.container().appendChild(input)
    input.focus()
    input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'a', ctrlKey: true }))
    await nextTick()
    expect(view.selected.value.size).toBe(0)
  })

  it.each(['event', 'composition', 'keyCode'])('preserves selection during IME Escape using %s state', async (source) => {
    const view = setup()
    view.bind.set(view.items.value[0], true)
    const input = document.createElement('input')
    view.container().append(input)
    input.focus()
    await nextTick()
    if (source !== 'event')
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    if (source === 'keyCode')
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: source === 'event', keyCode: source === 'keyCode' ? 229 : 27 })
    input.dispatchEvent(escape)
    expect(view.selected.value).toEqual(new Set(['a']))
    expect(escape.defaultPrevented).toBe(false)
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(view.selected.value.size).toBe(0)
  })

  it('selects the context item, preserves an existing multi-selection and reports menu position', () => {
    const view = setup()
    const [a, , c] = view.nodes()

    a.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 21, clientY: 34 }))
    expect(view.selected.value).toEqual(new Set(['a']))
    expect(view.bind.menu.value).toEqual({ item: { id: 'a' }, x: 21, y: 34 })

    view.bind.set(view.items.value[1], true)
    c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 55, clientY: 89 }))
    expect(view.selected.value).toEqual(new Set(['a', 'b', 'c']))
    expect(view.bind.menu.value?.x).toBe(55)

    view.bind.closeMenu()
    expect(view.bind.menu.value).toBeNull()

    view.bind.clear()
    view.bind.openMenu(view.items.value[1], { x: 13, y: 21 })
    expect(view.selected.value).toEqual(new Set(['b']))
    expect(view.bind.menu.value).toEqual({ item: { id: 'b' }, x: 13, y: 21 })
  })

  it('long-presses an item through the adapter, swallows the synthetic click and cancels on movement', async () => {
    vi.useFakeTimers()
    const view = setup()
    const [a, b] = view.nodes()

    a.dispatchEvent(pointer('pointerdown', { clientX: 20, clientY: 20, pointerType: 'touch' }))
    await vi.advanceTimersByTimeAsync(200)
    a.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect(view.selected.value).toEqual(new Set(['a']))
    expect(view.activate).not.toHaveBeenCalled()

    view.bind.clear()
    b.dispatchEvent(pointer('pointerdown', { clientX: 20, clientY: 20, pointerType: 'touch' }))
    document.dispatchEvent(pointer('pointermove', { clientX: 31, clientY: 20, pointerType: 'touch' }))
    await vi.advanceTimersByTimeAsync(300)
    expect(view.selected.value.size).toBe(0)
  })

  it('marquee-selects by item geometry without finding or clicking checkboxes', async () => {
    const view = setup()
    await nextTick()
    const [a, b, c] = view.nodes()
    view.container().getBoundingClientRect = () => bounds(0, 100, 600, 500)
    a.getBoundingClientRect = () => bounds(0, 120, 600, 180)
    b.getBoundingClientRect = () => bounds(0, 220, 600, 280)
    c.getBoundingClientRect = () => bounds(0, 320, 600, 380)
    view.bind.set(view.items.value[2], true)

    view.container().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300, clientY: 110 }))
    view.container().dispatchEvent(new MouseEvent('mousemove', { bubbles: true, button: 0, clientX: 300, clientY: 290 }))

    expect(view.container().querySelector('input')).toBeNull()
    expect(view.selected.value).toEqual(new Set(['a', 'b']))

    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    a.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(view.selected.value).toEqual(new Set(['a', 'b']))
    a.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(view.selected.value).toEqual(new Set(['b']))
  })

  it('updates synchronously on external scroll, then reconciles mounted and unmounted rows', async () => {
    const view = setup()
    view.mounted.value = new Set(['a', 'c'])
    await nextTick()
    const container = view.container()
    container.style.overflowY = 'auto'
    Object.defineProperties(container, {
      scrollHeight: { value: 1000 },
      clientHeight: { value: 400 },
    })
    container.getBoundingClientRect = () => bounds(0, 100, 600, 500)
    const [a, c] = view.nodes()
    a.getBoundingClientRect = () => bounds(0, 160 - container.scrollTop, 600, 200 - container.scrollTop)
    c.getBoundingClientRect = () => bounds(0, 290 - container.scrollTop, 600, 330 - container.scrollTop)
    const box = container.querySelector<HTMLElement>('.ui-collection-selection-box')
    mouse(container, 'mousedown', 130)
    mouse(container, 'mousemove', 250)
    expect(view.selected.value).toEqual(new Set(['a']))
    expect(box?.style.height).toBe('120px')

    container.scrollTop = 100
    c.dispatchEvent(new Event('scroll'))
    expect(box?.style.height).toBe('120px')
    container.dispatchEvent(new Event('scroll'))
    expect(box?.style.height).toBe('220px')
    expect(view.selected.value).toEqual(new Set(['a', 'c']))

    container.dispatchEvent(new Event('scroll'))
    expect(frames.size).toBe(1)
    view.mounted.value = new Set(['b', 'c'])
    await nextTick()
    const [b] = view.nodes()
    b.getBoundingClientRect = () => bounds(0, 265 - container.scrollTop, 600, 285 - container.scrollTop)
    runFrame()
    expect(view.selected.value).toEqual(new Set(['a', 'b', 'c']))

    view.mounted.value = new Set(['c'])
    await nextTick()
    container.scrollTop = 0
    container.dispatchEvent(new Event('scroll'))
    expect(view.selected.value).toEqual(new Set(['a']))
    mouse(document, 'mouseup', 250)
    expect(frames.size).toBe(0)
    expect(box?.style.display).toBe('none')
  })

  it('coalesces window moves outside the container and flushes the final pending move on release', async () => {
    const view = setup()
    await nextTick()
    const container = view.container()
    container.getBoundingClientRect = () => bounds(0, 100, 600, 500)
    const [a, b, c] = view.nodes()
    a.getBoundingClientRect = () => bounds(0, 160, 600, 200)
    b.getBoundingClientRect = () => bounds(0, 220, 600, 280)
    c.getBoundingClientRect = () => bounds(0, 320, 600, 380)
    mouse(container, 'mousedown', 130)
    mouse(container, 'mousemove', 180)
    expect(view.selected.value).toEqual(new Set(['a']))

    mouse(window, 'mousemove', 200, 700)
    mouse(window, 'mousemove', 250, 700)
    expect(view.selected.value).toEqual(new Set(['a']))
    expect(frames.size).toBe(1)
    runFrame()
    expect(view.selected.value).toEqual(new Set(['a', 'b']))

    mouse(window, 'mousemove', 350, 700)
    mouse(document, 'mouseup', 350, 700)
    expect(view.selected.value).toEqual(new Set(['a', 'b', 'c']))
    expect(frames.size).toBe(0)
  })

  it('uses the complete geometry query on fast scroll and scroll-back without reading item nodes', async () => {
    let offset = 0
    const items = Array.from({ length: 10 }, (_, index) => ({ id: String(index) }))
    const query: NonNullable<CollectionSelectionOptions<Item>['queryKeysInRect']> = (rect) => {
      const matching = items.filter((_, index) => {
        const top = 150 + index * 100 - offset
        return top <= rect.bottom && top + 60 >= rect.top
      })
      return [...matching.map(item => item.id), 'removed']
    }
    const view = setup(items, { queryKeysInRect: query })
    view.mounted.value = new Set(['0'])
    await nextTick()
    const container = view.container()
    container.getBoundingClientRect = () => bounds(0, 100 - offset, 600, 1100 - offset)
    const domQuery = vi.spyOn(container, 'querySelectorAll')
    mouse(container, 'mousedown', 130)
    mouse(container, 'mousemove', 190)
    expect(view.selected.value).toEqual(new Set(['0']))

    offset = 450
    document.dispatchEvent(new Event('scroll'))
    expect(view.selected.value).toEqual(new Set(['0', '1', '2', '3', '4']))
    offset = 105
    document.documentElement.dispatchEvent(new Event('scroll'))
    expect(view.selected.value).toEqual(new Set(['0', '1']))
    expect(domQuery).not.toHaveBeenCalled()
  })

  it('batches additions and removals together per update and uses batch for select all', async () => {
    const view = setup(undefined, {
      batch: true,
      queryKeysInRect: rect => rect.top < 200 ? ['a'] : ['b', 'c'],
    })
    await nextTick()
    const container = view.container()
    container.getBoundingClientRect = () => bounds(0, 100, 600, 500)
    mouse(container, 'mousedown', 240)
    mouse(container, 'mousemove', 350)
    expect(view.batch.mock.calls).toEqual([[{ add: [{ id: 'b' }, { id: 'c' }], remove: [] }]])

    mouse(window, 'mousemove', 150)
    mouse(window, 'mousemove', 160)
    runFrame()
    expect(view.batch.mock.calls).toEqual([
      [{ add: [{ id: 'b' }, { id: 'c' }], remove: [] }],
      [{ add: [{ id: 'a' }], remove: [{ id: 'b' }, { id: 'c' }] }],
    ])
    mouse(window, 'mousemove', 170)
    runFrame()
    expect(view.batch).toHaveBeenCalledTimes(2)
    mouse(document, 'mouseup', 170)

    view.bind.selectAll()
    expect(view.batch).toHaveBeenLastCalledWith({ add: view.items.value, remove: [] })
    expect(view.selected.value).toEqual(new Set(['a', 'b', 'c']))
  })

  it('keeps modifier selections and absorbs newly mounted items while edge-scrolling', async () => {
    let offset = 0
    vi.stubGlobal('innerHeight', 500)
    vi.stubGlobal('scrollBy', vi.fn((_x: number, y: number) => offset += y))
    const view = setup([{ id: 'a' }, { id: 'b' }])
    await nextTick()
    view.container().getBoundingClientRect = () => bounds(0, 100 - offset, 600, 1100 - offset)
    const [a, b] = view.nodes()
    a.getBoundingClientRect = () => bounds(0, 200 - offset, 600, 260 - offset)
    b.getBoundingClientRect = () => bounds(0, 500 - offset, 600, 560 - offset)
    view.bind.set(view.items.value[1], true)

    view.container().dispatchEvent(new MouseEvent('mousedown', {
      bubbles: true,
      button: 0,
      clientX: 300,
      clientY: 150,
      ctrlKey: true,
    }))
    view.container().dispatchEvent(new MouseEvent('mousemove', {
      bubbles: true,
      button: 0,
      clientX: 300,
      clientY: 495,
      ctrlKey: true,
    }))
    runFrame()

    expect(offset).toBeGreaterThan(0)
    expect(view.selected.value).toEqual(new Set(['a', 'b']))

    view.items.value = [...view.items.value, { id: 'c' }]
    await nextTick()
    const c = view.nodes()[2]
    c.getBoundingClientRect = () => bounds(0, 505 - offset, 600, 565 - offset)
    runFrame()
    expect(view.selected.value).toEqual(new Set(['a', 'b', 'c']))

    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
  })

  it('clears selection on a short blank click but not on an interactive control', async () => {
    const view = setup()
    await nextTick()
    view.bind.set(view.items.value[0], true)

    const button = document.createElement('button')
    view.container().appendChild(button)
    button.dispatchEvent(pointer('pointerdown', { clientX: 10, clientY: 10 }))
    button.dispatchEvent(pointer('pointerup', { clientX: 10, clientY: 10 }))
    expect(view.selected.value).toEqual(new Set(['a']))

    view.container().dispatchEvent(pointer('pointerdown', { clientX: 10, clientY: 10 }))
    view.container().dispatchEvent(pointer('pointerup', { clientX: 10, clientY: 10 }))
    expect(view.selected.value.size).toBe(0)
  })

  it('defers scroll container getComputedStyle lookup until marquee selection begins', async () => {
    vi.useFakeTimers()
    const view = setup()
    await nextTick()
    const getComputedStyle = window.getComputedStyle
    const stylesAtLookup: string[] = []
    const computedStyle = vi.spyOn(window, 'getComputedStyle').mockImplementation((node, pseudo) => {
      stylesAtLookup.push(view.container().style.userSelect)
      return getComputedStyle(node, pseudo)
    })
    expect(computedStyle).not.toHaveBeenCalled()

    view.container().getBoundingClientRect = () => bounds(0, 100, 600, 500)
    view.container().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300, clientY: 110 }))
    view.container().dispatchEvent(new MouseEvent('mousemove', { bubbles: true, button: 0, clientX: 304, clientY: 114 }))
    expect(computedStyle).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(20)
    view.container().style.userSelect = 'text'
    view.container().dispatchEvent(new MouseEvent('mousemove', { bubbles: true, button: 0, clientX: 300, clientY: 200 }))
    expect(computedStyle).toHaveBeenCalled()
    expect(stylesAtLookup.every(style => style === 'text')).toBe(true)
    expect(view.container().style.userSelect).toBe('none')

    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    expect(view.container().style.userSelect).toBe('text')
  })

  it('starts edge auto-scroll on entry and stops scheduling frames outside the edge zone', async () => {
    vi.stubGlobal('innerHeight', 500)
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    const view = setup()
    await nextTick()
    const container = view.container()
    container.getBoundingClientRect = () => bounds(0, 100, 600, 500)
    mouse(container, 'mousedown', 130)
    mouse(container, 'mousemove', 250)
    expect(frames.size).toBe(0)

    mouse(window, 'mousemove', 495)
    runFrame()
    expect(scrollBy).toHaveBeenCalledTimes(1)
    mouse(window, 'mousemove', 250)
    runFrame()
    expect(scrollBy).toHaveBeenCalledTimes(1)
    expect(frames.size).toBe(0)
  })

  it('skips duplicate scroll sync for auto-scroll offset while still handling external scroll', async () => {
    vi.stubGlobal('innerHeight', 500)
    const scrollBox = document.createElement('div')
    document.body.appendChild(scrollBox)
    let scrollTop = 0
    Object.defineProperty(scrollBox, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value
      },
    })
    Object.defineProperty(scrollBox, 'scrollHeight', { configurable: true, value: 1200 })
    Object.defineProperty(scrollBox, 'clientHeight', { configurable: true, value: 400 })
    scrollBox.style.overflowY = 'auto'
    scrollBox.getBoundingClientRect = () => bounds(0, 0, 600, 400)
    scrollBox.scrollBy = vi.fn((options?: ScrollToOptions | number, y?: number) => {
      const delta = typeof options === 'number' ? (y ?? 0) : (options?.top ?? 0)
      scrollTop += delta
    })

    const query = vi.fn(() => ['a'])
    const view = setup(undefined, { queryKeysInRect: query })
    await nextTick()
    const container = view.container()
    scrollBox.appendChild(container)
    container.getBoundingClientRect = () => bounds(0, 100 - scrollTop, 600, 1100 - scrollTop)

    mouse(container, 'mousedown', 120)
    mouse(container, 'mousemove', 395)
    expect(query).toHaveBeenCalledTimes(1)

    query.mockClear()
    runFrame()
    expect(query).toHaveBeenCalledTimes(1)

    scrollBox.dispatchEvent(new Event('scroll'))
    expect(query).toHaveBeenCalledTimes(1)

    scrollTop += 200
    scrollBox.dispatchEvent(new Event('scroll'))
    expect(query).toHaveBeenCalledTimes(2)

    mouse(document, 'mouseup', 395)
  })

  it('clamps the marquee box within a scrolling container while continuing edge auto-scroll outside it', async () => {
    vi.stubGlobal('innerWidth', 1000)
    vi.stubGlobal('innerHeight', 900)
    const view = setup()
    await nextTick()
    const container = view.container()
    let scrollTop = 0
    container.style.overflowY = 'auto'
    Object.defineProperties(container, {
      scrollTop: {
        configurable: true,
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = Math.min(400, Math.max(0, value))
        },
      },
      scrollHeight: { configurable: true, value: 800 },
      scrollWidth: { configurable: true, value: 600 },
      clientHeight: { configurable: true, value: 400 },
      clientWidth: { configurable: true, value: 580 },
    })
    container.getBoundingClientRect = () => bounds(100, 100, 700, 500)
    container.scrollBy = vi.fn((options?: ScrollToOptions | number, y?: number) => {
      const delta = typeof options === 'number' ? (y ?? 0) : (options?.top ?? 0)
      scrollTop = Math.min(400, Math.max(0, scrollTop + delta))
    })
    const box = container.querySelector<HTMLElement>('.ui-collection-selection-box')!

    mouse(container, 'mousedown', 150, 200)
    mouse(window, 'mousemove', 750, 850)
    expect(box.style.left).toBe('100px')
    expect(box.style.top).toBe('50px')
    expect(box.style.width).toBe('480px')
    expect(box.style.height).toBe('350px')

    scrollTop = 400
    runFrame()
    expect(container.scrollBy).toHaveBeenCalled()
    expect(Number.parseFloat(box.style.top) + Number.parseFloat(box.style.height)).toBe(800)
    expect(Number.parseFloat(box.style.left) + Number.parseFloat(box.style.width)).toBe(580)

    mouse(document, 'mouseup', 750, 850)
  })

  it('reconciles rows mounted after external scroll when releasing before the next frame', async () => {
    const view = setup()
    view.mounted.value = new Set(['a'])
    await nextTick()
    const container = view.container()
    container.style.overflowY = 'auto'
    Object.defineProperties(container, {
      scrollHeight: { configurable: true, value: 1000 },
      clientHeight: { configurable: true, value: 400 },
    })
    container.getBoundingClientRect = () => bounds(0, 100, 600, 500)
    const [a] = view.nodes()
    a.getBoundingClientRect = () => bounds(0, 160 - container.scrollTop, 600, 200 - container.scrollTop)

    mouse(container, 'mousedown', 130)
    mouse(container, 'mousemove', 250)
    expect(view.selected.value).toEqual(new Set(['a']))

    container.scrollTop = 100
    container.dispatchEvent(new Event('scroll'))
    expect(frames.size).toBe(1)

    view.mounted.value = new Set(['a', 'b'])
    await nextTick()
    const [, b] = view.nodes()
    b.getBoundingClientRect = () => bounds(0, 265 - container.scrollTop, 600, 285 - container.scrollTop)

    mouse(document, 'mouseup', 250)
    expect(view.selected.value).toEqual(new Set(['a', 'b']))
    expect(frames.size).toBe(0)
  })
})

it('uses a single batch for a Shift range', () => {
  const view = setup(undefined, { batch: true })
  const [a, , c] = view.nodes()
  a.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))
  c.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
  expect(view.batch).toHaveBeenCalledExactlyOnceWith({ add: view.items.value, remove: [] })
})

it('布局按钮持焦时可以全选，Esc 先退菜单再退选区', () => {
  const view = setup()
  const button = document.createElement('button')
  view.container().appendChild(button)
  button.focus()
  button.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true }))
  expect(view.selected.value.size).toBe(3)
  view.bind.openMenu(view.items.value[1], { x: 10, y: 10 })
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  expect(view.bind.menu.value).toBeNull()
  expect(view.selected.value.size).toBe(3)
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  expect(view.selected.value.size).toBe(0)
})
