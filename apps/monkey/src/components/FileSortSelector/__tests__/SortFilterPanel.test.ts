// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h } from 'vue'

const getLabels = vi.hoisted(() => vi.fn())

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    tag: { getLabels },
  },
}))

vi.mock('@/icons', async (importOriginal) => {
  const icons = await importOriginal<typeof import('@/icons')>()
  return {
    ...icons,
    Icon: defineComponent({ setup: () => () => h('i') }),
  }
})

const { default: SortFilterPanel } = await import('../SortFilterPanel')

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  vi.clearAllMocks()
})

describe('sort filter panel', () => {
  it('includes the multi-tag filter in the combined panel', async () => {
    setActivePinia(createPinia())
    getLabels.mockResolvedValue({
      state: true,
      data: { total: 1, list: [{ id: '1', name: '电影', color: '#FF4B30' }] },
    })
    const host = document.createElement('div')
    const app = createApp(SortFilterPanel, {
      value: '',
      tags: [],
      order: 'user_ptime',
      asc: 0,
      fc_mix: 0,
      onFilter: vi.fn(),
      onTags: vi.fn(),
      onSort: vi.fn(),
    })
    app.mount(host)
    apps.push(app)

    await vi.waitFor(() => expect(host.textContent).toContain('电影'))
    expect([...host.querySelectorAll('h3')].map(heading => heading.textContent))
      .toEqual(['筛选', '标签', '排序'])
  })
})
