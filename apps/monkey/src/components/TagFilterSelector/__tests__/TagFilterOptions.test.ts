// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick } from 'vue'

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

const { default: TagFilterOptions } = await import('../TagFilterOptions')

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  vi.clearAllMocks()
})

describe('tag filter options', () => {
  it('keeps checkbox changes as a draft until the user applies them', async () => {
    setActivePinia(createPinia())
    getLabels.mockResolvedValue({
      state: true,
      data: {
        total: 2,
        list: [
          { id: '1', name: '电影', color: '#FF4B30' },
          { id: '2', name: '4K', color: '#2670FC' },
        ],
      },
    })
    const apply = vi.fn()
    const host = document.createElement('div')
    const app = createApp(TagFilterOptions, {
      value: ['2'],
      onApply: apply,
    })
    app.mount(host)
    apps.push(app)

    await vi.waitFor(() => expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(2))
    expect(host.textContent).not.toContain('结果需同时包含所有已选标签')
    const movie = [...host.querySelectorAll('label')]
      .find(label => label.textContent?.includes('电影'))
    const checkbox = movie?.querySelector<HTMLInputElement>('input')
    if (!checkbox)
      throw new Error('电影标签复选框未渲染')
    checkbox.checked = true
    checkbox.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()

    expect(apply).not.toHaveBeenCalled()
    host.querySelector<HTMLButtonElement>('button[data-apply-tags]')?.click()
    expect(apply).toHaveBeenCalledOnce()
    expect(apply).toHaveBeenCalledWith(['1', '2'])
  })

  it('cancels the draft without applying it', async () => {
    setActivePinia(createPinia())
    getLabels.mockResolvedValue({
      state: true,
      data: { total: 1, list: [{ id: '1', name: '电影', color: '#FF4B30' }] },
    })
    const apply = vi.fn()
    const cancel = vi.fn()
    const host = document.createElement('div')
    const app = createApp(TagFilterOptions, {
      value: [],
      onApply: apply,
      onCancel: cancel,
    })
    app.mount(host)
    apps.push(app)

    await vi.waitFor(() => expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(1))
    host.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click()
    host.querySelector<HTMLButtonElement>('button[data-cancel-tags]')?.click()

    expect(cancel).toHaveBeenCalledOnce()
    expect(apply).not.toHaveBeenCalled()
  })
})
