// @vitest-environment jsdom

import type { Share } from '@115master/drive115'
import type { useDataPlaylist } from '@/pages/video/data/useDataPlaylist'
import { queryByRole } from '@testing-library/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import Playlist from '../index'

vi.mock('@/hooks/useVideoCover', () => ({
  useSmartVideoCover: () => ({
    retry: vi.fn(),
    videoCover: reactive({
      isReady: false,
      isLoading: false,
      error: null,
      state: [],
    }),
  }),
}))

type PlaylistData = ReturnType<typeof useDataPlaylist>

const apps: ReturnType<typeof createApp>[] = []

function makeItems(codes: string[]): Share.Entity.FilesItem[] {
  return codes.map(pc => ({
    pc,
    fid: pc,
    n: `${pc}.mp4`,
    s: '1024',
    play_long: 120,
    current_time: 0,
    sha: pc,
    m: 0,
  }) as unknown as Share.Entity.FilesItem)
}

function makePlaylist(
  items: Share.Entity.FilesItem[],
  overrides: Partial<Pick<PlaylistData, 'isReady' | 'isLoading' | 'error'>> = {},
): PlaylistData {
  return reactive({
    isReady: true,
    isLoading: false,
    error: null,
    ...overrides,
    state: {
      path: [{ cid: '42', name: '视频' }],
      data: items,
    },
    execute: vi.fn(),
    updateItemTime: vi.fn(),
    updateItemMark: vi.fn(),
    updateItemTop: vi.fn(),
    updateItemName: vi.fn(),
  }) as unknown as PlaylistData
}

async function mountPlaylist(options: {
  items: Share.Entity.FilesItem[]
  playlist?: PlaylistData
  pickCode?: string
  onClose?: () => void
}) {
  const root = document.createElement('div')
  document.body.append(root)
  const playlist = options.playlist ?? makePlaylist(options.items)
  const app = createApp({
    render: () => h(Playlist, {
      playlist,
      pickCode: options.pickCode,
      onClose: options.onClose,
    }),
  })
  apps.push(app)
  app.mount(root)
  await nextTick()
  return root
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(480)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400)
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('playlist header', () => {
  it('renders semantic header and heading without a leading decorative icon', async () => {
    const root = await mountPlaylist({
      items: makeItems(['A', 'B', 'C']),
      pickCode: 'B',
    })

    const header = root.querySelector('header[data-app-playlist-header]')
    expect(header).not.toBeNull()

    const heading = header?.querySelector('h2')
    expect(heading?.textContent).toBe('播放列表')
    expect(heading?.previousElementSibling).toBeNull()
    expect(heading?.parentElement?.querySelector('svg')).toBeNull()
  })

  it('shows current index over total when pickCode matches, total only when unmatched, and omits counter when empty', async () => {
    const matched = await mountPlaylist({
      items: makeItems(['A', 'B', 'C']),
      pickCode: 'B',
    })
    const matchedPill = matched.querySelector('header .ui-pill')
    expect(matchedPill?.textContent?.trim()).toBe('2 / 3')
    expect(matchedPill?.getAttribute('aria-label')).toBe('第 2 项，共 3 项')

    const unmatched = await mountPlaylist({
      items: makeItems(['A', 'B', 'C']),
      pickCode: 'Z',
    })
    const unmatchedPill = unmatched.querySelector('header .ui-pill')
    expect(unmatchedPill?.textContent?.trim()).toBe('3')
    expect(unmatchedPill?.getAttribute('aria-label')).toBe('共 3 项')

    const empty = await mountPlaylist({
      items: [],
      pickCode: 'A',
    })
    expect(empty.querySelector('header .ui-pill')).toBeNull()
  })

  it('emits close when clicking the close button', async () => {
    const onClose = vi.fn()
    const root = await mountPlaylist({
      items: makeItems(['A']),
      pickCode: 'A',
      onClose,
    })

    const closeButton = root.querySelector<HTMLButtonElement>('button[aria-label="关闭播放列表"]')
    expect(closeButton).not.toBeNull()
    closeButton!.click()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('ramps top fade opacity with scrollTop from 0 to 16px', async () => {
    const root = await mountPlaylist({
      items: makeItems(['A', 'B', 'C']),
      pickCode: 'A',
    })

    const fade = root.querySelector<HTMLElement>('[data-app-playlist-fade]')
    const region = root.querySelector<HTMLElement>('[role="region"][aria-label="播放列表内容"]')
    expect(fade).not.toBeNull()
    expect(region).not.toBeNull()

    expect(fade!.style.opacity).toBe('0')

    region!.scrollTop = 8
    region!.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(fade!.style.opacity).toBe('0.5')

    region!.scrollTop = 16
    region!.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(fade!.style.opacity).toBe('1')

    region!.scrollTop = 48
    region!.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(fade!.style.opacity).toBe('1')

    region!.scrollTop = 0
    region!.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(fade!.style.opacity).toBe('0')
  })
})

it.each([
  { mark: 0, expected: false },
  { mark: '0', expected: false },
  { mark: 1, expected: true },
  { mark: '1', expected: true },
] as const)('封面按收藏状态显示书签，m=$mark', async ({ mark, expected }) => {
  const items = makeItems(['A'])
  items[0]!.m = mark
  const root = await mountPlaylist({ items, pickCode: 'A' })
  expect(root.querySelector('a')).not.toBeNull()
  expect(!!queryByRole(root, 'img', { name: '已收藏' })).toBe(expected)
})

describe('playlist loading skeleton', () => {
  it.each([
    { label: 'isLoading is true', isLoading: true, isReady: true },
    { label: 'isReady is false', isLoading: false, isReady: false },
    { label: 'isLoading is true and isReady is false', isLoading: true, isReady: false },
  ])('renders 6 structured skeleton rows when $label and removes them once ready', async ({ isLoading, isReady }) => {
    const playlist = makePlaylist([], { isLoading, isReady })
    const root = await mountPlaylist({
      items: [],
      playlist,
      pickCode: 'A',
    })

    const status = root.querySelector('[role="status"]')
    expect(status).not.toBeNull()
    expect(status!.querySelector('.sr-only')?.textContent).toBe('正在加载播放列表…')

    const rows = [...status!.children].filter(el => el.getAttribute('aria-hidden') === 'true')
    expect(rows).toHaveLength(6)
    for (const row of rows) {
      expect(row.querySelectorAll('[data-ui-skeleton][data-shape="block"].aspect-video')).toHaveLength(1)
      expect(row.querySelectorAll('[data-ui-skeleton][data-shape="line"]')).toHaveLength(3)
      const rowSkeletons = [...row.querySelectorAll('[data-ui-skeleton]')]
      expect(rowSkeletons.every(node => node.getAttribute('aria-hidden') === 'true')).toBe(true)
    }
    expect(status!.querySelectorAll('[data-ui-skeleton]')).toHaveLength(24)
    expect(root.querySelector('[role="region"][aria-label="播放列表内容"]')).toBeNull()

    playlist.state!.data = makeItems(['A', 'B'])
    playlist.isLoading = false
    playlist.isReady = true
    await nextTick()

    expect(root.querySelector('[role="status"]')).toBeNull()
    expect(root.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
    expect(root.querySelector('[role="region"][aria-label="播放列表内容"]')).not.toBeNull()
  })
})
