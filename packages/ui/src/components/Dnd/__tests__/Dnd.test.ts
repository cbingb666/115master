// @vitest-environment jsdom
import type { App } from 'vue'
import { DndMonitor, DndRoot, DndSource, DndTarget } from '@115master/ui'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick } from 'vue'

interface FixtureOptions {
  accept?: (payload: unknown) => boolean
  disabled?: (event: PointerEvent) => boolean
  drop?: (payload: unknown) => void
  payload?: () => unknown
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
        }, {
          default: ({ sourceProps }: { sourceProps: Record<string, unknown> }) => h('div', { id: 'source', ...sourceProps }),
          ghost: ({ payload }: { payload: unknown }) => h('div', { id: 'ghost' }, JSON.stringify(payload)),
        }),
        h(DndTarget, {
          accept: options.accept ?? (() => true),
          onDrop: options.drop ?? (() => {}),
        }, {
          default: ({ targetProps, hovering }: { targetProps: Record<string, unknown>, hovering: boolean }) => h('div', {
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
