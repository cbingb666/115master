// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h } from 'vue'

vi.mock('@/icons', async (importOriginal) => {
  const icons = await importOriginal<typeof import('@/icons')>()

  return {
    ...icons,
    Icon: defineComponent({
      props: {
        name: {
          type: String,
          required: true,
        },
      },
      setup: props => () => h('i', { 'data-icon': props.name }),
    }),
  }
})

const { default: SortOptions } = await import('../SortOptions')

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
})

describe('sort options', () => {
  it('groups the directory-first toggle with the labelled sort section', () => {
    const host = document.createElement('div')
    const app = createApp(SortOptions, {
      order: 'user_ptime',
      asc: 1,
      fc_mix: 0,
      onSort: vi.fn(),
    })
    app.mount(host)
    apps.push(app)

    const section = host.querySelector('section[aria-labelledby]')
    const heading = host.querySelector('h3')
    const toggle = host.querySelector<HTMLInputElement>('input[type="checkbox"]')

    expect(heading?.textContent).toBe('排序')
    expect(section?.getAttribute('aria-labelledby')).toBe(heading?.id)
    expect(toggle?.labels?.[0]?.textContent).toContain('目录置顶')
    expect(toggle?.checked).toBe(true)
  })
})
