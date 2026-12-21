// @vitest-environment jsdom
import type { App } from 'vue'
import type { DndFeedback } from '../useDnd'
import { DndMonitor, DndRoot, DndSource, DndTarget } from '@115master/ui'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'

interface FixtureOptions {
  accept?: (payload: unknown) => boolean
  disabled?: (event: PointerEvent) => boolean
  drop?: (payload: unknown) => void
  feedback?: DndFeedback
  payload?: () => unknown
  targetKey?: () => number
}

const apps: App[] = []

/** jsdom 无 PointerEvent 构造器；用 MouseEvent 注入 pointerType。 */
function pointer(type: string, x: number, y: number, pointerType = 'mouse') {
  const event = new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true })
  Object.defineProperty(event, 'pointerType', { value: pointerType })
  return event
}

function rect(el: Element, value: { left: number, top: number, right: number, bottom: number }) {
  el.getBoundingClientRect = () => ({
    ...value,
    width: value.right - value.left,
    height: value.bottom - value.top,
    x: value.left,
    y: value.top,
    toJSON: () => ({}),
  })
}

function mount(options: FixtureOptions = {}) {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp(defineComponent({
    setup: () => () => h(DndRoot, null, {
      default: () => [
        h(DndSource, {
          payload: options.payload ?? (() => ['a']),
          disabled: options.disabled ?? (() => false),
          feedback: options.feedback,
          offset: { x: 36, y: 36 },
        }, {
          default: ({ sourceProps }: { sourceProps: Record<string, unknown> }) => h('div', { id: 'source', ...sourceProps }),
          ghost: ({ payload }: { payload: unknown }) => h('div', { id: 'ghost' }, JSON.stringify(payload)),
        }),
        h(DndTarget, {
          accept: options.accept ?? (() => true),
          onDrop: options.drop ?? (() => {}),
        }, {
          default: ({ targetProps, hovering }: { targetProps: Record<string, unknown>, hovering: boolean }) => h('div', {
            'key': options.targetKey?.(),
            'id': 'target',
            ...targetProps,
            'data-hovering': hovering,
          }),
        }),
        h(DndMonitor, null, {
          default: ({ active }: { active: boolean }) => h('span', { 'id': 'monitor', 'data-active': active }),
        }),
      ],
    }),
  }))
  app.mount(root)
  apps.push(app)
  rect(root.querySelector('#target')!, { left: 100, top: 100, right: 200, bottom: 200 })
  return root
}

function start(root: Element, x = 50, y = 50, pointerType = 'mouse') {
  root.querySelector('#source')!.dispatchEvent(pointer('pointerdown', x, y, pointerType))
}

beforeAll(() => {
  globalThis.requestAnimationFrame = callback => setTimeout(callback, 16) as unknown as number
  globalThis.cancelAnimationFrame = id => clearTimeout(id as unknown as ReturnType<typeof setTimeout>)
})

/** jsdom 不做布局与绘制；仅模拟浏览器的坐标命中边界。 */
beforeEach(() => {
  Object.defineProperty(document, 'elementsFromPoint', {
    configurable: true,
    value: (x: number, y: number) => Array.from(document.querySelectorAll('#target')).filter((el) => {
      const bounds = el.getBoundingClientRect()
      return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom
    }),
  })
})

afterEach(() => {
  document.dispatchEvent(pointer('pointercancel', 0, 0))
  vi.unstubAllGlobals()
  apps.splice(0).forEach(app => app.unmount())
  document.body.innerHTML = ''
})

describe('dndSource', () => {
  it('超过鼠标阈值后才惰性求值 payload，并通过 Root 渲染 ghost', async () => {
    const payload = vi.fn(() => ['a'])
    const root = mount({ payload })
    start(root, 100, 100)

    document.dispatchEvent(pointer('pointermove', 103, 103))
    await nextTick()
    expect(payload).not.toHaveBeenCalled()
    expect(root.querySelector('#monitor')?.getAttribute('data-active')).toBe('false')

    document.dispatchEvent(pointer('pointermove', 110, 100))
    await nextTick()
    expect(payload).toHaveBeenCalledTimes(1)
    expect(root.querySelector('#monitor')?.getAttribute('data-active')).toBe('true')
    expect(root.querySelector('#ghost')?.textContent).toBe('["a"]')
  })

  it('disabled 时不启动', async () => {
    const root = mount({ disabled: () => true })
    start(root, 100, 100)
    document.dispatchEvent(pointer('pointermove', 200, 200))
    await nextTick()
    expect(root.querySelector('#monitor')?.getAttribute('data-active')).toBe('false')
  })

  it('触摸阈值为 10px', async () => {
    const root = mount()
    start(root, 100, 100, 'touch')
    document.dispatchEvent(pointer('pointermove', 109, 100, 'touch'))
    await nextTick()
    expect(root.querySelector('#monitor')?.getAttribute('data-active')).toBe('false')

    document.dispatchEvent(pointer('pointermove', 110, 100, 'touch'))
    await nextTick()
    expect(root.querySelector('#monitor')?.getAttribute('data-active')).toBe('true')
  })

  it('未过阈值抬起仍是普通点击', async () => {
    const root = mount()
    start(root, 100, 100)
    document.dispatchEvent(pointer('pointerup', 101, 101))
    await nextTick()
    expect(root.querySelector('#monitor')?.getAttribute('data-active')).toBe('false')
  })

  it('拖拽激活时在根节点标记 data-ui-dnd-active，并在释放、取消和卸载时移除', async () => {
    const root = mount()
    expect(document.documentElement.hasAttribute('data-ui-dnd-active')).toBe(false)

    start(root, 100, 100)
    document.dispatchEvent(pointer('pointermove', 103, 100))
    expect(document.documentElement.hasAttribute('data-ui-dnd-active')).toBe(false)

    document.dispatchEvent(pointer('pointermove', 150, 150))
    await nextTick()
    expect(document.documentElement.hasAttribute('data-ui-dnd-active')).toBe(true)

    document.dispatchEvent(pointer('pointerup', 150, 150))
    await nextTick()
    expect(document.documentElement.hasAttribute('data-ui-dnd-active')).toBe(false)

    start(root, 100, 100)
    document.dispatchEvent(pointer('pointermove', 150, 150))
    await nextTick()
    expect(document.documentElement.hasAttribute('data-ui-dnd-active')).toBe(true)

    document.dispatchEvent(pointer('pointercancel', 150, 150))
    await nextTick()
    expect(document.documentElement.hasAttribute('data-ui-dnd-active')).toBe(false)

    start(root, 100, 100)
    document.dispatchEvent(pointer('pointermove', 150, 150))
    await nextTick()
    expect(document.documentElement.hasAttribute('data-ui-dnd-active')).toBe(true)

    apps.pop()?.unmount()
    expect(document.documentElement.hasAttribute('data-ui-dnd-active')).toBe(false)
  })

  it('pointer 模式只改变指针下的光标，并在移动和取消后恢复原光标', async () => {
    const root = mount({ feedback: 'pointer' })
    const source = root.querySelector<HTMLElement>('#source')!
    const target = root.querySelector<HTMLElement>('#target')!
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    target.appendChild(icon)
    source.style.setProperty('cursor', 'move', 'important')
    icon.style.cursor = 'pointer'
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: (x: number) => x < 100 ? [source] : [icon, target],
    })
    const select = () => new Event('selectstart', { bubbles: true, cancelable: true })
    const rootStyle = document.documentElement.style
    rootStyle.userSelect = 'text'
    try {
      start(root)
      const before = select()
      source.dispatchEvent(before)
      expect(before.defaultPrevented).toBe(false)

      source.dispatchEvent(pointer('pointermove', 80, 80))
      expect(source.style.cursor).toBe('grabbing')
      expect(source.style.getPropertyPriority('cursor')).toBe('important')
      expect(rootStyle.userSelect).toBe('text')
      expect(document.documentElement.hasAttribute('data-ui-dnd-active')).toBe(false)
      const during = select()
      source.dispatchEvent(during)
      expect(during.defaultPrevented).toBe(true)

      icon.dispatchEvent(pointer('pointermove', 150, 150))
      await nextTick()
      expect(source.style.cursor).toBe('move')
      expect(source.style.getPropertyPriority('cursor')).toBe('important')
      expect(icon.style.cursor).toBe('grabbing')
      expect(target.style.cursor).toBe('')
      expect(target.getAttribute('data-hovering')).toBe('true')
      expect(root.querySelector<HTMLElement>('#ghost')?.parentElement?.style.transform).toBe('translate3d(114px,114px,0)')

      icon.dispatchEvent(pointer('pointercancel', 150, 150))
      await nextTick()
      expect(root.querySelector('#ghost')).toBeNull()
      expect(icon.style.cursor).toBe('pointer')
      expect(icon.style.getPropertyPriority('cursor')).toBe('')
      expect(rootStyle.userSelect).toBe('text')
      const after = select()
      source.dispatchEvent(after)
      expect(after.defaultPrevented).toBe(false)
    }
    finally {
      rootStyle.userSelect = ''
    }
  })
})

describe('dndTarget', () => {
  it.each(['pointerup', 'pointercancel'])('浮层拦截 %s 时仍结束拖拽，只有释放会投放且能再次拖拽', async (type) => {
    const drop = vi.fn()
    const root = mount({ drop })
    const intercept = (event: Event) => event.stopImmediatePropagation()
    document.addEventListener(type, intercept, true)
    try {
      start(root)
      document.dispatchEvent(pointer('pointermove', 150, 150))
      await nextTick()
      expect(root.querySelector('#ghost')).not.toBeNull()
      root.querySelector('[data-ui-dnd-cursor]')!.dispatchEvent(pointer(type, 150, 150))
      await nextTick()
      expect(root.querySelector('#monitor')?.getAttribute('data-active')).toBe('false')
      expect(root.querySelector('#target')?.getAttribute('data-hovering')).toBe('false')
      expect(root.querySelector('#ghost')).toBeNull()
      expect(root.querySelector('[data-ui-dnd-cursor]')).toBeNull()
      expect(drop).toHaveBeenCalledTimes(type === 'pointerup' ? 1 : 0)

      start(root)
      document.dispatchEvent(pointer('pointermove', 150, 150))
      document.dispatchEvent(pointer('pointerup', 150, 150))
      await nextTick()
      expect(drop).toHaveBeenCalledTimes(type === 'pointerup' ? 2 : 1)
      expect(drop).toHaveBeenLastCalledWith(['a'])
      expect(root.querySelector('#monitor')?.getAttribute('data-active')).toBe('false')
    }
    finally {
      document.removeEventListener(type, intercept, true)
    }
  })

  it('跨 realm 元素仍可作为投放目标', async () => {
    const frame = document.createElement('iframe')
    document.body.appendChild(frame)
    vi.stubGlobal('HTMLElement', (frame.contentWindow as Window & typeof globalThis).HTMLElement)
    const drop = vi.fn()
    const root = mount({ drop })

    start(root)
    document.dispatchEvent(pointer('pointermove', 150, 150))
    await nextTick()
    expect(root.querySelector('#target')?.getAttribute('data-hovering')).toBe('true')

    document.dispatchEvent(pointer('pointerup', 150, 150))
    expect(drop).toHaveBeenCalledWith(['a'])
  })

  it('命中目标会公开 hovering，并在释放时触发 drop', async () => {
    const drop = vi.fn()
    const root = mount({ drop })
    start(root)
    document.dispatchEvent(pointer('pointermove', 150, 150))
    await nextTick()
    expect(root.querySelector('#target')?.getAttribute('data-hovering')).toBe('true')

    document.dispatchEvent(pointer('pointerup', 150, 150))
    await nextTick()
    expect(drop).toHaveBeenCalledWith(['a'])
    expect(root.querySelector('#monitor')?.getAttribute('data-active')).toBe('false')
  })

  it('accept 拒绝时不命中', async () => {
    const drop = vi.fn()
    const root = mount({ accept: () => false, drop })
    start(root)
    document.dispatchEvent(pointer('pointermove', 150, 150))
    await nextTick()
    expect(root.querySelector('#target')?.getAttribute('data-hovering')).toBe('false')

    document.dispatchEvent(pointer('pointerup', 150, 150))
    expect(drop).not.toHaveBeenCalled()
  })

  it('目标外释放不触发 drop', () => {
    const drop = vi.fn()
    const root = mount({ drop })
    start(root)
    document.dispatchEvent(pointer('pointermove', 300, 300))
    document.dispatchEvent(pointer('pointerup', 300, 300))
    expect(drop).not.toHaveBeenCalled()
  })

  it('pointercancel 清理会话且不 drop', async () => {
    const drop = vi.fn()
    const root = mount({ drop })
    start(root)
    document.dispatchEvent(pointer('pointermove', 150, 150))
    document.dispatchEvent(pointer('pointercancel', 150, 150))
    await nextTick()
    expect(root.querySelector('#monitor')?.getAttribute('data-active')).toBe('false')
    expect(drop).not.toHaveBeenCalled()
  })

  it('滚动后鼠标不动也更新投放目标', async () => {
    const drop = vi.fn()
    const root = mount({ drop })
    start(root)
    document.dispatchEvent(pointer('pointermove', 150, 150))
    await nextTick()
    expect(root.querySelector('#target')?.getAttribute('data-hovering')).toBe('true')

    rect(root.querySelector('#target')!, { left: 100, top: 0, right: 200, bottom: 100 })
    root.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(root.querySelector('#target')?.getAttribute('data-hovering')).toBe('false')
    document.dispatchEvent(pointer('pointerup', 150, 150))
    expect(drop).not.toHaveBeenCalled()
  })

  it('目标节点被替换后仍能投放到新节点', async () => {
    const drop = vi.fn()
    const targetKey = ref(1)
    const root = mount({ drop, targetKey: () => targetKey.value })
    start(root)
    const original = root.querySelector('#target')!
    document.dispatchEvent(pointer('pointermove', 150, 150))
    await nextTick()
    expect(original.getAttribute('data-hovering')).toBe('true')

    targetKey.value++
    await nextTick()
    const replacement = root.querySelector('#target')!
    expect(replacement).not.toBe(original)
    rect(replacement, { left: 250, top: 250, right: 350, bottom: 350 })
    document.dispatchEvent(pointer('pointermove', 300, 300))
    await nextTick()
    expect(replacement.getAttribute('data-hovering')).toBe('true')
    document.dispatchEvent(pointer('pointerup', 300, 300))
    expect(drop).toHaveBeenCalledWith(['a'])
  })

  it('pointer 模式在自动滚动后立即释放时重新命中目标', async () => {
    const drop = vi.fn()
    const root = mount({ drop, feedback: 'pointer' })
    const target = root.querySelector('#target')!
    const frame = vi.fn((_callback: FrameRequestCallback) => 1)
    vi.stubGlobal('requestAnimationFrame', frame)
    const scroll = vi.spyOn(window, 'scrollBy').mockImplementation(() => {
      rect(target, { left: 100, top: 100, right: 200, bottom: 200 })
    })
    try {
      rect(target, { left: 100, top: 0, right: 200, bottom: 80 })
      start(root)
      document.dispatchEvent(pointer('pointermove', 150, 4))
      await nextTick()
      expect(target.getAttribute('data-hovering')).toBe('true')

      frame.mock.calls[0]![0](0)
      document.dispatchEvent(pointer('pointerup', 150, 4))
      expect(scroll).toHaveBeenCalled()
      expect(drop).not.toHaveBeenCalled()
    }
    finally {
      scroll.mockRestore()
    }
  })

  it('拖到视口边缘触发自动滚动', async () => {
    window.scrollBy = vi.fn()
    const root = mount()
    start(root)
    document.dispatchEvent(pointer('pointermove', 150, 4))
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(window.scrollBy).toHaveBeenCalled()
    expect((window.scrollBy as ReturnType<typeof vi.fn>).mock.calls[0][1]).toBeLessThan(0)
  })
})

it('esc 撤销正在进行的拖动，随后释放指针不提交', async () => {
  const drop = vi.fn()
  const root = mount({ drop })
  start(root)
  document.dispatchEvent(pointer('pointermove', 150, 150))
  await nextTick()
  expect(root.querySelector('#monitor')?.getAttribute('data-active')).toBe('true')
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  document.dispatchEvent(escape)
  expect(escape.defaultPrevented).toBe(true)
  document.dispatchEvent(pointer('pointerup', 150, 150))
  await nextTick()
  expect(drop).not.toHaveBeenCalled()
  expect(root.querySelector('#monitor')?.getAttribute('data-active')).toBe('false')
})
