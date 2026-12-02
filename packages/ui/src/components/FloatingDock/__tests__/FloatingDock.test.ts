// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { FloatingDock } from '../FloatingDock'

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('floatingDock', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
      unobserve() {}
    })
  })

  it('is hidden until content is selected', () => {
    const host = document.createElement('div')
    const app = createApp(FloatingDock)
    app.mount(host)
    apps.push(app)

    expect(host.querySelector('[data-ui-floating-dock]')).toBeNull()
  })

  it('keeps the default surface interactive', () => {
    const host = document.createElement('div')
    const app = createApp(FloatingDock, { contentKey: 'actions' })
    app.mount(host)
    apps.push(app)

    expect(host.querySelector('[data-ui-floating-dock]')?.classList.contains('pointer-events-auto')).toBe(true)
  })

  it('supports an overlay surface that passes pointer events through', () => {
    const host = document.createElement('div')
    const app = createApp(FloatingDock, {
      contentKey: 'volume',
      variant: 'overlay',
      interactive: false,
    })
    app.mount(host)
    apps.push(app)

    const surface = host.querySelector('[data-ui-floating-dock]')
    expect(surface?.classList.contains('ui-surface-overlay')).toBe(true)
    expect(surface?.classList.contains('pointer-events-none')).toBe(true)
    expect(surface?.classList.contains('pointer-events-auto')).toBe(false)
  })

  it('keeps one continuous surface while keyed content changes', async () => {
    const host = document.createElement('div')
    const key = ref<'actions' | 'pagination'>('actions')
    const app = createApp({
      setup: () => () => h(
        FloatingDock,
        { contentKey: key.value },
        { default: () => h('div', key.value) },
      ),
    })
    app.mount(host)
    apps.push(app)

    const surface = host.querySelector('[data-ui-floating-dock]')
    expect(host.querySelectorAll('[data-ui-floating-dock]')).toHaveLength(1)

    key.value = 'pagination'
    await nextTick()

    expect(host.querySelector('[data-ui-floating-dock]')).toBe(surface)
    expect(host.querySelectorAll('[data-ui-floating-dock]')).toHaveLength(1)
    expect(host.textContent).toContain('pagination')
  })

  it('can swap content immediately and animate the next change', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'setTimeout', 'clearTimeout'] })
    const host = document.createElement('div')
    const content = ref({ key: 'pagination', animate: true })
    const app = createApp({
      setup: () => () => h(
        FloatingDock,
        { contentKey: content.value.key, animateContent: content.value.animate },
        { default: () => h('div', content.value.key) },
      ),
    })
    app.mount(host)
    apps.push(app)

    content.value = { key: 'actions', animate: false }
    await nextTick()
    expect(host.textContent).toBe('actions')

    content.value = { key: 'pagination', animate: true }
    await nextTick()
    expect(host.textContent).toBe('actionspagination')
    await vi.runAllTimersAsync()
    expect(host.textContent).toBe('pagination')
  })

  it('measures content and starts each separate appearance at its natural size', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'setTimeout', 'clearTimeout'] })
    let callback: ResizeObserverCallback = () => {}
    let target: Element | undefined

    vi.stubGlobal('ResizeObserver', class {
      constructor(next: ResizeObserverCallback) {
        callback = next
      }

      observe(element: Element) {
        target = element
      }

      disconnect() {}
      unobserve() {}
    })

    const host = document.createElement('div')
    const key = ref<string | null>('actions')
    const app = createApp({
      setup: () => () => h(
        FloatingDock,
        { contentKey: key.value },
        { default: () => h('div', key.value ?? '') },
      ),
    })
    app.mount(host)
    apps.push(app)
    await nextTick()

    if (!target)
      throw new Error('FloatingDock did not observe its content')

    Object.defineProperties(target, {
      offsetHeight: { configurable: true, value: 48 },
      offsetWidth: { configurable: true, value: 120 },
    })
    callback(
      [{ target } as ResizeObserverEntry],
      {} as ResizeObserver,
    )
    await nextTick()

    expect(host.querySelector<HTMLElement>('[data-ui-floating-dock]')?.style.height).toBe('48px')
    expect(host.querySelector<HTMLElement>('[data-ui-floating-dock]')?.style.width).toBe('120px')

    key.value = null
    await nextTick()
    await vi.runAllTimersAsync()
    expect(host.querySelector('[data-ui-floating-dock]')).toBeNull()

    key.value = 'pagination'
    await nextTick()
    const surface = host.querySelector<HTMLElement>('[data-ui-floating-dock]')
    expect(surface?.textContent).toBe('pagination')
    expect(surface?.style.height).toBe('')
    expect(surface?.style.width).toBe('')
  })
})
