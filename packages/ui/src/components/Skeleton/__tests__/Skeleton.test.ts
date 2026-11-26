// @vitest-environment jsdom

import type { SkeletonProps } from '../Skeleton'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h } from 'vue'
import { Skeleton } from '../Skeleton'

const apps: ReturnType<typeof createApp>[] = []

function mount(props: SkeletonProps & Record<string, unknown> = {}) {
  const host = document.createElement('div')
  const app = createApp({
    setup: () => () => h(Skeleton, props),
  })
  app.mount(host)
  apps.push(app)
  return host.firstElementChild as HTMLElement
}

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
})

describe('skeleton', () => {
  it('renders a decorative phrasing placeholder with shape metadata', () => {
    const root = mount()

    expect(root.tagName).toBe('SPAN')
    expect(root.getAttribute('aria-hidden')).toBe('true')
    expect(root.classList).toContain('skeleton')
    expect(root.classList).toContain('ui-skeleton')
    expect(root.getAttribute('data-shape')).toBe('block')
  })

  it.each(['line', 'circle'] as const)('exposes the %s shape attribute', (shape) => {
    const root = mount({ shape })

    expect(root.getAttribute('data-shape')).toBe(shape)
    expect(root.classList).toContain('ui-skeleton')
  })

  it('forwards caller sizing and attributes', () => {
    const root = mount({ 'class': 'h-4 w-24', 'data-testid': 'title' })

    expect(root.getAttribute('data-testid')).toBe('title')
    expect(root.classList).toContain('h-4')
    expect(root.classList).toContain('skeleton')
  })
})
