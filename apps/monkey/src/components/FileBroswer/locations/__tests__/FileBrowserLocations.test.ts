// @vitest-environment jsdom

import type { LocationGroup } from '../locationCatalog'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick } from 'vue'

vi.mock('@/icons', () => ({
  I: { ALL_FILE: 'all', FILE_FOLDER: 'folder', SHORTCUT: 'shortcut' },
  Icon: defineComponent({ setup: () => () => h('i') }),
}))

const { default: FileBrowserLocations } = await import('../FileBrowserLocations')

const groups: readonly LocationGroup[] = [
  {
    key: 'root',
    label: '位置',
    order: 10,
    state: 'ready',
    items: [{ key: 'root:0', label: '全部文件', cid: '0' }],
  },
  {
    key: 'shortcuts',
    label: '快捷入口',
    order: 20,
    state: 'ready',
    items: [{ key: 'shortcut:20', label: '电影', cid: '20' }],
  },
]

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => apps.splice(0).forEach(app => app.unmount()))

describe('file browser locations', () => {
  it('opens a location without exposing a submit action', () => {
    const open = vi.fn()
    const host = document.createElement('div')
    const app = createApp(FileBrowserLocations, {
      activeCid: '20',
      groups,
      variant: 'rail',
      onOpen: open,
    })
    app.mount(host)
    apps.push(app)

    const nav = host.querySelector<HTMLElement>('nav[aria-label="位置"]')
    const movie = [...host.querySelectorAll('button')]
      .find(button => button.textContent?.includes('电影'))
    if (!nav || !movie)
      throw new Error('位置导航未渲染')

    expect(movie.getAttribute('aria-current')).toBe('location')
    expect(host.textContent).not.toContain('移动到此目录')
    expect(host.textContent).not.toContain('保存到此目录')
    movie.click()
    expect(open).toHaveBeenCalledWith('20')
  })

  it('keeps the mobile location strip compact until the user expands it', async () => {
    const host = document.createElement('div')
    const app = createApp(FileBrowserLocations, {
      activeCid: '0',
      groups: [
        groups[0],
        {
          ...groups[1],
          items: [
            { key: 'shortcut:20', label: '电影', cid: '20' },
            { key: 'shortcut:30', label: '字幕', cid: '30' },
            { key: 'shortcut:40', label: '动画', cid: '40' },
            { key: 'shortcut:50', label: '归档', cid: '50' },
          ],
        },
      ],
      variant: 'strip',
      onOpen: vi.fn(),
    })
    app.mount(host)
    apps.push(app)

    const expand = [...host.querySelectorAll('button')]
      .find(button => button.textContent?.includes('全部位置'))
    if (!expand)
      throw new Error('全部位置按钮未渲染')

    expect(expand.getAttribute('aria-expanded')).toBe('false')
    expect(host.textContent).not.toContain('归档')
    expand.click()
    await nextTick()
    expect(expand.getAttribute('aria-expanded')).toBe('true')
    expect(host.textContent).toContain('归档')

    const archive = [...host.querySelectorAll('button')]
      .find(button => button.textContent?.includes('归档'))
    archive?.click()
    await nextTick()
    expect(expand.getAttribute('aria-expanded')).toBe('false')
    expect(host.textContent).not.toContain('归档')
  })

  it('offers an inline retry without replacing available locations', () => {
    const retry = vi.fn()
    const host = document.createElement('div')
    const app = createApp(FileBrowserLocations, {
      activeCid: '0',
      groups: [
        groups[0],
        {
          key: 'shortcuts',
          label: '快捷入口',
          order: 20,
          state: 'error',
          items: [],
          error: { message: '网络错误', retryable: true },
        },
      ],
      variant: 'rail',
      onOpen: vi.fn(),
      onRetry: retry,
    })
    app.mount(host)
    apps.push(app)

    const button = [...host.querySelectorAll('button')]
      .find(item => item.textContent?.includes('重新加载快捷入口'))
    if (!button)
      throw new Error('快捷入口重试按钮未渲染')

    expect(host.textContent).toContain('全部文件')
    expect(host.textContent).toContain('网络错误')
    button.click()
    expect(retry).toHaveBeenCalledWith('shortcuts')
  })

  it('keeps stale shortcuts navigable while offering a refresh retry', () => {
    const host = document.createElement('div')
    const app = createApp(FileBrowserLocations, {
      activeCid: '0',
      groups: [{
        ...groups[1],
        state: 'stale',
        error: { message: '刷新失败', retryable: true },
      }],
      variant: 'rail',
      onOpen: vi.fn(),
      onRetry: vi.fn(),
    })
    app.mount(host)
    apps.push(app)

    expect(host.textContent).toContain('电影')
    expect(host.textContent).toContain('刷新失败')
    expect(host.textContent).toContain('重新加载快捷入口')
  })

  it('highlights only the first matching group item when the same cid appears in multiple groups while keeping all entries clickable', () => {
    const open = vi.fn()
    const host = document.createElement('div')
    const app = createApp(FileBrowserLocations, {
      activeCid: '202',
      groups: [
        groups[0],
        {
          key: 'default',
          label: '默认目录',
          order: 15,
          state: 'ready',
          items: [{ key: 'default:202', label: '云下载', cid: '202' }],
        },
        {
          key: 'recent',
          label: '最近保存',
          order: 30,
          state: 'ready',
          items: [{ key: 'recent:202', label: '云下载', cid: '202' }],
        },
      ],
      variant: 'rail',
      onOpen: open,
    })
    app.mount(host)
    apps.push(app)

    const defaultBtn = host.querySelector<HTMLButtonElement>('button[aria-label="默认目录：云下载"]')!
    const recentBtn = host.querySelector<HTMLButtonElement>('button[aria-label="最近保存：云下载"]')!
    expect(defaultBtn.getAttribute('aria-current')).toBe('location')
    expect(recentBtn.getAttribute('aria-current')).toBeNull()
    expect(host.querySelectorAll('button[aria-current="location"]')).toHaveLength(1)

    recentBtn.click()
    expect(open).toHaveBeenCalledWith('202')
  })
})
