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
  it('presents ascending and descending options as readable row pairs', () => {
    const host = document.createElement('div')
    const app = createApp(SortOptions, {
      order: 'user_ptime',
      asc: 1,
      fc_mix: 1,
      onSort: vi.fn(),
    })
    app.mount(host)
    apps.push(app)

    const group = host.querySelector('[role="radiogroup"]')
    const options = [...host.querySelectorAll<HTMLLabelElement>('[role="radiogroup"] > label')]
    const labels = [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
      .map(radio => radio.getAttribute('aria-label'))
    const icons = [...group!.querySelectorAll<HTMLElement>('[data-icon]')]
      .map(icon => icon.dataset.icon)

    expect(group?.classList).toContain('grid-cols-2')
    expect(options.every(option => option.classList.contains('min-h-11'))).toBe(true)
    expect(options.every(option => option.classList.contains('rounded-lg'))).toBe(true)
    expect(options.find(option => option.querySelector('input:checked'))?.classList).toContain('border-transparent')
    expect(options.find(option => option.querySelector('input:checked'))?.classList).not.toContain('border-primary/20')
    expect([...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
      .every(radio => radio.classList.contains('size-[1.125rem]'))).toBe(true)
    expect(labels).toEqual([
      '最早创建',
      '最近创建',
      '最早修改',
      '最近修改',
      '最早打开',
      '最近打开',
      '名称 A–Z',
      '名称 Z–A',
      '最小优先',
      '最大优先',
    ])
    expect(Array.from({ length: 5 }, (_, i) => labels.slice(i * 2, i * 2 + 2))).toEqual([
      ['最早创建', '最近创建'],
      ['最早修改', '最近修改'],
      ['最早打开', '最近打开'],
      ['名称 A–Z', '名称 Z–A'],
      ['最小优先', '最大优先'],
    ])
    expect(Array.from({ length: 5 }, (_, i) => icons.slice(i * 2, i * 2 + 2)))
      .toEqual([
        ['custom:sort-created', 'custom:sort-created'],
        ['custom:sort-updated', 'custom:sort-updated'],
        ['custom:sort-opened', 'custom:sort-opened'],
        ['custom:sort-name', 'custom:sort-name'],
        ['custom:sort-size', 'custom:sort-size'],
      ])
  })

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
    expect(heading?.parentElement).toBe(toggle?.labels?.[0]?.parentElement)
    expect(toggle?.checked).toBe(true)
    expect(toggle?.classList).toContain('h-5')
    expect(toggle?.classList).toContain('w-9')
  })
})
