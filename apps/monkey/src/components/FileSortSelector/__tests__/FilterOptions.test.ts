// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h } from 'vue'

vi.mock('@/icons', async (importOriginal) => {
  const icons = await importOriginal<typeof import('@/icons')>()

  return {
    ...icons,
    Icon: defineComponent({ setup: () => () => h('i') }),
  }
})

const { default: FilterOptions } = await import('../FilterOptions')

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
})

describe('filter options', () => {
  it('uses a compact four-column matrix with a quiet selected state', () => {
    const host = document.createElement('div')
    const app = createApp(FilterOptions, {
      value: '',
      onFilter: vi.fn(),
    })
    app.mount(host)
    apps.push(app)

    const group = host.querySelector('[role="radiogroup"]')
    const options = [...host.querySelectorAll<HTMLElement>('[role="radio"]')]
    const selected = host.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
    const archive = host.querySelector<HTMLElement>('[role="radio"][aria-label="压缩包"]')

    expect(group?.classList).toContain('grid-cols-4')
    expect(options).toHaveLength(8)
    expect(options.every(option => option.classList.contains('min-h-11'))).toBe(true)
    expect(selected?.classList).toContain('bg-primary/10')
    expect(selected?.classList).toContain('text-primary')
    expect(selected?.classList).not.toContain('bg-primary')
    expect(archive?.classList).toContain('gap-1')
    expect(archive?.classList).toContain('px-1.5')
    expect(archive?.querySelector('i')?.classList).toContain('w-4')
  })
})
