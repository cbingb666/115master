// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import { Button, createModalService, DndRoot, ModalHost, PopupHost, setMotionPreference } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import FilePath from '../FilePath'

const apps: ReturnType<typeof createApp>[] = []

function pathItem(cid: string, name: string, pid = '0'): Share.Entity.PathItem {
  return {
    cid,
    name,
    pid,
    aid: '1',
    p_cid: pid,
    isp: '',
    iss: '',
    fv: '',
    fvs: '',
  }
}

const SAMPLE_PATH: Share.Entity.PathItem[] = [
  pathItem('0', '全部文件', '0'),
  pathItem('10', '工作文档', '0'),
  pathItem('20', '季度汇报', '10'),
]

function stubMatchMedia(mobile = false) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: mobile
      ? query.includes('max-width')
      : query.includes('min-width'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

function stubPanelTransitionDuration(duration: string) {
  const original = window.getComputedStyle
  return vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
    const style = original.call(window, el, pseudo)
    if (!el.hasAttribute('data-ui-popup'))
      return style
    return new Proxy(style, {
      get(target, prop) {
        if (prop === 'transitionDuration')
          return duration
        if (prop === 'transitionDelay')
          return '0s'
        if (prop === 'animationDuration')
          return '0s'
        if (prop === 'animationDelay')
          return '0s'
        const value = Reflect.get(target, prop, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  })
}

function mountFilePath(options: {
  path?: Share.Entity.PathItem[]
  capsule?: boolean
  parent?: string
  dragging?: boolean
  mobile?: boolean
  withActions?: boolean
  withCurrentSlot?: boolean
  onNavigate?: (cid: string) => void
  onDragMove?: (cid: string, items: Share.Entity.FilesItem[]) => void
  onItemContextmenu?: (item: Share.Entity.PathItem, event: MouseEvent) => void
} = {}) {
  stubMatchMedia(options.mobile ?? false)
  const container = document.createElement('div')
  document.body.append(container)
  const path = ref<Share.Entity.PathItem[]>(options.path ?? [...SAMPLE_PATH])
  const dragging = ref(options.dragging ?? false)
  const onNavigate = options.onNavigate ?? vi.fn()
  const modal = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (cause) => { throw cause },
  })
  const slots: Record<string, (...args: unknown[]) => unknown> = {}
  if (options.withActions) {
    slots.actions = () => h(Button, { 'aria-label': '刷新', 'size': 'sm', 'shape': 'circle', 'variant': 'ghost' }, () => '刷新')
  }
  if (options.withCurrentSlot) {
    slots.current = (name: unknown) => h('span', { 'data-custom-current': '' }, `自定义:${String(name)}`)
  }
  const app = createApp({
    setup: () => () => h(DndRoot, null, {
      default: () => h(PopupHost, null, {
        default: () => h(ModalHost, { service: modal }, {
          default: () => h(FilePath, {
            path: path.value,
            capsule: options.capsule ?? true,
            parent: options.parent ?? '10',
            dragging: dragging.value,
            onNavigate,
            onDragMove: options.onDragMove,
            onItemContextmenu: options.onItemContextmenu,
          }, slots),
        }),
      }),
    }),
  })
  apps.push(app)
  app.mount(container)
  return { container, path, dragging, onNavigate }
}

beforeEach(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.setAttribute('open', '')
        this.open = true
      },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.removeAttribute('open')
        this.open = false
      },
    },
  })
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

describe('filePath', () => {
  it('expands and collapses via trigger and header button without duplicating labels or actions', async () => {
    const { container } = mountFilePath({ capsule: true, withActions: true })

    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="查看路径，当前：季度汇报"]')!
    const capsule = container.querySelector<HTMLElement>('[data-app-location-capsule]')!
    expect(trigger).not.toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    trigger.click()
    await vi.waitFor(() => expect(document.querySelector('nav[aria-label="目录层级"]')).not.toBeNull())

    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(capsule.classList.contains('app-file-path-origin--hidden')).toBe(true)
    expect(capsule.hasAttribute('inert')).toBe(true)
    expect(capsule.getAttribute('aria-hidden')).toBe('true')
    expect(document.querySelectorAll('[aria-label="查看路径，当前：季度汇报"]')).toHaveLength(1)
    expect(document.querySelectorAll('[aria-label="刷新"]')).toHaveLength(1)
    expect(document.querySelector('[data-ui-popup] h3')).toBeNull()

    const items = [...document.querySelectorAll('nav[aria-label="目录层级"] li')]
    expect(items).toHaveLength(3)
    expect(items[0]!.textContent).toBe('全部文件')
    expect(items[1]!.textContent).toBe('工作文档')
    expect(items[2]!.querySelector('[aria-current="location"]')).not.toBeNull()
    expect(items[2]!.textContent).toContain('季度汇报')
    expect(items[2]!.textContent).toContain('当前')

    const collapse = document.querySelector<HTMLButtonElement>('button[aria-label="收起路径"]')!
    expect(collapse).not.toBeNull()
    collapse.click()
    await vi.waitFor(() => expect(document.querySelector('nav[aria-label="目录层级"]')).toBeNull())

    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(capsule.classList.contains('app-file-path-origin--hidden')).toBe(false)
    expect(capsule.hasAttribute('inert')).toBe(false)
    expect(capsule.getAttribute('aria-hidden')).toBeNull()
  })

  it('defers ancestor navigation until afterLeave completes and keeps the leaving list frozen', async () => {
    const styleSpy = stubPanelTransitionDuration('0.2s')
    const onNavigate = vi.fn()
    const { container, path } = mountFilePath({ capsule: true, onNavigate })

    try {
      const capsule = container.querySelector<HTMLElement>('[data-app-location-capsule]')!
      const rectSpy = vi.spyOn(capsule, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(32, 16, 260, 42))

      const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="查看路径，当前：季度汇报"]')!
      trigger.click()
      await vi.waitFor(() => expect(document.querySelector('nav[aria-label="目录层级"]')).not.toBeNull())

      const popup = document.querySelector<HTMLElement>('[data-ui-popup]')!
      const positioner = document.querySelector<HTMLElement>('[data-ui-popup-positioner]')!
      expect(positioner.style.getPropertyValue('--app-file-path-collapsed-w')).toBe('260px')
      expect(positioner.style.getPropertyValue('--app-file-path-expanded-w')).toBe('352px')

      const ancestor = [...document.querySelectorAll<HTMLButtonElement>('nav[aria-label="目录层级"] button')]
        .find(button => button.textContent === '工作文档')!
      ancestor.click()
      await nextTick()

      expect(onNavigate).not.toHaveBeenCalled()
      expect(capsule.classList.contains('app-file-path-origin--hidden')).toBe(false)
      expect(capsule.hasAttribute('inert')).toBe(false)
      expect(positioner.hasAttribute('inert')).toBe(true)
      expect(document.querySelectorAll('nav[aria-label="目录层级"] li')).toHaveLength(3)

      rectSpy.mockReturnValue(new DOMRect(32, 16, 180, 42))
      path.value = SAMPLE_PATH.slice(0, 2)
      await nextTick()
      expect(document.querySelectorAll('nav[aria-label="目录层级"] li')).toHaveLength(3)
      expect(positioner.style.getPropertyValue('--app-file-path-collapsed-w')).toBe('180px')

      popup.dispatchEvent(new Event('transitionend'))
      await vi.waitFor(() => expect(document.querySelector('[data-ui-popup]')).toBeNull())
      expect(onNavigate).toHaveBeenCalledExactlyOnceWith('10')
    }
    finally {
      styleSpy.mockRestore()
    }
  })

  it('cancels pending ancestor navigation if the desktop panel reopens mid-leave', async () => {
    const styleSpy = stubPanelTransitionDuration('0.2s')
    const onNavigate = vi.fn()
    const { container } = mountFilePath({ capsule: true, onNavigate })

    try {
      const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="查看路径，当前：季度汇报"]')!
      trigger.click()
      await vi.waitFor(() => expect(document.querySelector('nav[aria-label="目录层级"]')).not.toBeNull())

      const ancestor = [...document.querySelectorAll<HTMLButtonElement>('nav[aria-label="目录层级"] button')]
        .find(button => button.textContent === '工作文档')!
      ancestor.click()
      await nextTick()
      expect(onNavigate).not.toHaveBeenCalled()

      trigger.click()
      await nextTick()

      const collapse = document.querySelector<HTMLButtonElement>('button[aria-label="收起路径"]')!
      collapse.click()
      await nextTick()
      const popup = document.querySelector<HTMLElement>('[data-ui-popup]')!
      popup.dispatchEvent(new Event('transitionend'))
      await vi.waitFor(() => expect(document.querySelector('[data-ui-popup]')).toBeNull())
      expect(onNavigate).not.toHaveBeenCalled()
    }
    finally {
      styleSpy.mockRestore()
    }
  })

  it('clears pending ancestor navigation when the back button is clicked mid-leave', async () => {
    const styleSpy = stubPanelTransitionDuration('0.2s')
    const onNavigate = vi.fn()
    const { container } = mountFilePath({ capsule: true, parent: '10', onNavigate })

    try {
      const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="查看路径，当前：季度汇报"]')!
      trigger.click()
      await vi.waitFor(() => expect(document.querySelector('nav[aria-label="目录层级"]')).not.toBeNull())

      const rootItem = [...document.querySelectorAll<HTMLButtonElement>('nav[aria-label="目录层级"] button')]
        .find(button => button.textContent === '全部文件')!
      rootItem.click()
      await nextTick()
      expect(onNavigate).not.toHaveBeenCalled()

      const backButton = container.querySelector<HTMLButtonElement>('button[aria-label="返回上级目录"]')!
      backButton.click()
      expect(onNavigate).toHaveBeenCalledExactlyOnceWith('10')

      const popup = document.querySelector<HTMLElement>('[data-ui-popup]')!
      popup.dispatchEvent(new Event('transitionend'))
      await vi.waitFor(() => expect(document.querySelector('[data-ui-popup]')).toBeNull())
      expect(onNavigate).toHaveBeenCalledExactlyOnceWith('10')
    }
    finally {
      styleSpy.mockRestore()
    }
  })

  it('navigates immediately on desktop ancestor click when reduced motion is active', async () => {
    const styleSpy = stubPanelTransitionDuration('0.2s')
    const onNavigate = vi.fn()
    setMotionPreference('reduce')
    const { container } = mountFilePath({ capsule: true, onNavigate })

    try {
      const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="查看路径，当前：季度汇报"]')!
      trigger.click()
      await vi.waitFor(() => expect(document.querySelector('nav[aria-label="目录层级"]')).not.toBeNull())

      const ancestor = [...document.querySelectorAll<HTMLButtonElement>('nav[aria-label="目录层级"] button')]
        .find(button => button.textContent === '工作文档')!
      ancestor.click()
      await vi.waitFor(() => expect(onNavigate).toHaveBeenCalledExactlyOnceWith('10'))
      expect(document.querySelector('[data-ui-popup]')).toBeNull()
    }
    finally {
      setMotionPreference('system')
      styleSpy.mockRestore()
    }
  })

  it('supports ArrowDown, ArrowUp, Home, End keyboard navigation and restores trigger focus on Escape', async () => {
    const { container } = mountFilePath({ capsule: true })

    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="查看路径，当前：季度汇报"]')!
    trigger.focus()
    trigger.click()
    await vi.waitFor(() => expect(document.querySelector('[data-ui-popup]')).not.toBeNull())

    const popup = document.querySelector<HTMLElement>('[data-ui-popup]')!
    const actions = [...popup.querySelectorAll<HTMLButtonElement>('[data-file-path-action]')]
    expect(actions).toHaveLength(3)
    expect(actions[0]!.getAttribute('aria-label')).toBe('收起路径')
    expect(actions[1]!.textContent).toBe('全部文件')
    expect(actions[2]!.textContent).toBe('工作文档')

    popup.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(actions[0])

    actions[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(actions[1])

    actions[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(actions[2])

    actions[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(actions[0])

    actions[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(actions[2])

    actions[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(actions[0])

    actions[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await vi.waitFor(() => expect(document.querySelector('[data-ui-popup]')).toBeNull())
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it('forwards contextmenu on header and ancestor items and closes only when defaultPrevented', async () => {
    const onItemContextmenu = vi.fn((item: Share.Entity.PathItem, event: MouseEvent) => {
      if (item.cid === '10' || item.cid === '20')
        event.preventDefault()
    })
    const { container } = mountFilePath({ capsule: true, onItemContextmenu })

    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="查看路径，当前：季度汇报"]')!
    trigger.click()
    await vi.waitFor(() => expect(document.querySelector('nav[aria-label="目录层级"]')).not.toBeNull())

    const rootItem = [...document.querySelectorAll('nav[aria-label="目录层级"] li')]
      .find(item => item.textContent === '全部文件')!
    rootItem.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await nextTick()
    expect(onItemContextmenu).toHaveBeenLastCalledWith(SAMPLE_PATH[0], expect.any(MouseEvent))
    expect(document.querySelector('nav[aria-label="目录层级"]')).not.toBeNull()

    const parentItem = [...document.querySelectorAll('nav[aria-label="目录层级"] li')]
      .find(item => item.textContent === '工作文档')!
    parentItem.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await vi.waitFor(() => expect(document.querySelector('nav[aria-label="目录层级"]')).toBeNull())
    expect(onItemContextmenu).toHaveBeenLastCalledWith(SAMPLE_PATH[1], expect.any(MouseEvent))

    trigger.click()
    await vi.waitFor(() => expect(document.querySelector('button[aria-label="收起路径"]')).not.toBeNull())
    const header = document.querySelector<HTMLButtonElement>('button[aria-label="收起路径"]')!
    header.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await vi.waitFor(() => expect(document.querySelector('nav[aria-label="目录层级"]')).toBeNull())
    expect(onItemContextmenu).toHaveBeenLastCalledWith(SAMPLE_PATH[2], expect.any(MouseEvent))
  })

  it('auto-opens on drag hover over the capsule and closes when dragging ends', async () => {
    const onDragMove = vi.fn()
    const { container, dragging } = mountFilePath({ capsule: true, dragging: true, onDragMove })

    const capsule = container.querySelector<HTMLElement>('[data-app-location-capsule]')!
    vi.spyOn(capsule, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 12, 220, 42))

    document.dispatchEvent(new PointerEvent('pointermove', { clientX: 120, clientY: 30, bubbles: true }))
    await vi.waitFor(() => expect(document.querySelector('nav[aria-label="目录层级"]')).not.toBeNull())

    dragging.value = false
    await vi.waitFor(() => expect(document.querySelector('nav[aria-label="目录层级"]')).toBeNull())
  })

  it('renders a non-expandable location indicator when only one path level exists', () => {
    const { container } = mountFilePath({
      capsule: true,
      path: [pathItem('0', '全部文件', '0')],
      parent: undefined,
    })

    expect(container.querySelector('[role="group"][aria-label="当前位置：全部文件"][aria-current="location"]')).not.toBeNull()
    expect(container.querySelector('button[aria-label^="查看路径"]')).toBeNull()
  })

  it('supports non-capsule plain mode with custom current slot', async () => {
    const onNavigate = vi.fn()
    const { container } = mountFilePath({
      capsule: false,
      withCurrentSlot: true,
      path: [
        pathItem('0', '示例归档.zip', '0'),
        pathItem('1', '设计稿', '0'),
      ],
      onNavigate,
    })

    expect(container.querySelector('[data-app-location-capsule]')).toBeNull()
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="查看路径，当前：设计稿"]')!
    expect(trigger.textContent).toContain('自定义:设计稿')

    trigger.click()
    await vi.waitFor(() => expect(document.querySelector('[data-ui-popup]')).not.toBeNull())

    const popup = document.querySelector<HTMLElement>('[data-ui-popup]')!
    expect(popup.classList.contains('app-file-path-panel--plain')).toBe(true)
    expect(popup.textContent).toContain('自定义:设计稿')

    const rootButton = [...popup.querySelectorAll<HTMLButtonElement>('nav[aria-label="目录层级"] button')]
      .find(button => button.textContent === '示例归档.zip')!
    rootButton.click()
    await vi.waitFor(() => expect(document.querySelector('[data-ui-popup]')).toBeNull())
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('0')
  })

  it('opens the mobile bottom drawer with heading and hierarchy list on small viewports', async () => {
    const onNavigate = vi.fn()
    const { container } = mountFilePath({ capsule: true, mobile: true, onNavigate })

    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="查看路径，当前：季度汇报"]')!
    trigger.click()
    await vi.waitFor(() => expect(document.querySelector('dialog[open]')).not.toBeNull())

    const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!
    const header = dialog.querySelector('header[data-ui-drawer-header]')!
    expect(header.querySelector('h2[data-ui-drawer-title]')?.textContent).toBe('路径')
    expect(document.querySelector('[data-ui-popup]')).toBeNull()

    const items = [...dialog.querySelectorAll('nav[aria-label="目录层级"] li')]
    expect(items).toHaveLength(3)
    expect(items[0]!.textContent).toBe('全部文件')
    expect(items[1]!.textContent).toBe('工作文档')

    const closeButton = header.querySelector<HTMLButtonElement>('button[aria-label="关闭路径"]')!
    closeButton.click()
    await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())
  })

  it('clamps desktop list max-height to remaining viewport space below the anchor', async () => {
    const originalHeight = window.innerHeight
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 400 })
    try {
      const { container } = mountFilePath({ capsule: true })
      const capsule = container.querySelector<HTMLElement>('[data-app-location-capsule]')!
      vi.spyOn(capsule, 'getBoundingClientRect').mockReturnValue(new DOMRect(32, 135, 260, 42))

      const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="查看路径，当前：季度汇报"]')!
      trigger.click()
      await vi.waitFor(() => expect(document.querySelector('[data-ui-popup-positioner]')).not.toBeNull())

      const positioner = document.querySelector<HTMLElement>('[data-ui-popup-positioner]')!
      expect(positioner.style.getPropertyValue('--app-file-path-list-max-h')).toBe('199px')
    }
    finally {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalHeight })
    }
  })

  it('uses distinct ids for desktop panel and mobile sheet when switching breakpoints mid-leave', async () => {
    const styleSpy = stubPanelTransitionDuration('0.2s')
    const listeners = new Set<{ mql: { matches: boolean }, listener: (event: MediaQueryListEvent) => void }>()
    let isMobile = false
    vi.stubGlobal('matchMedia', (query: string) => {
      const mql = {
        get matches() {
          return isMobile ? query.includes('max-width') : query.includes('min-width')
        },
        media: query,
        addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.add({ mql, listener }),
        removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
          for (const entry of listeners) {
            if (entry.listener === listener)
              listeners.delete(entry)
          }
        },
      }
      return mql
    })

    const container = document.createElement('div')
    document.body.append(container)
    const modal = createModalService({
      messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
      onError: (cause) => { throw cause },
    })
    const app = createApp({
      setup: () => () => h(DndRoot, null, {
        default: () => h(PopupHost, null, {
          default: () => h(ModalHost, { service: modal }, {
            default: () => h(FilePath, { path: [...SAMPLE_PATH], capsule: true, parent: '10', onNavigate: vi.fn() }),
          }),
        }),
      }),
    })
    apps.push(app)
    app.mount(container)

    try {
      const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="查看路径，当前：季度汇报"]')!
      trigger.click()
      await vi.waitFor(() => expect(document.querySelector('[data-ui-popup]')).not.toBeNull())
      const desktopId = trigger.getAttribute('aria-controls')!

      isMobile = true
      for (const { mql, listener } of listeners)
        listener({ matches: mql.matches } as MediaQueryListEvent)
      await nextTick()

      trigger.click()
      await vi.waitFor(() => expect(document.querySelector('dialog[open]')).not.toBeNull())
      const mobileId = trigger.getAttribute('aria-controls')!

      expect(mobileId).not.toBe(desktopId)
      expect(document.querySelectorAll(`[id="${desktopId}"]`)).toHaveLength(1)
      expect(document.querySelectorAll(`[id="${mobileId}"]`)).toHaveLength(1)

      document.querySelector<HTMLButtonElement>('dialog[open] button[aria-label="关闭路径"]')?.click()
      await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())
    }
    finally {
      styleSpy.mockRestore()
    }
  })
})
