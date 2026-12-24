// @vitest-environment jsdom
import type { LibraryScope } from '@/mediaLibrary'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import LibraryOnboarding from '../components/LibraryOnboarding'
import { libraryUi } from '../state'

const state = vi.hoisted(() => ({
  snapshot: {
    enabled: false,
    scope: { mode: 'all', folders: [] } as LibraryScope,
  },
  enable: vi.fn<(scope?: LibraryScope) => Promise<void>>(),
  openPanel: vi.fn(),
  closePanel: vi.fn(),
  listSubfolders: vi.fn(async (cid: string) => cid === '0'
    ? [{ cid: '100', parentId: '0', name: '视频与字幕' }]
    : []),
  openPreferences: vi.fn(),
}))

vi.mock('@/mediaLibrary', () => ({
  useMediaLibraryStore: () => ({
    snapshot: state.snapshot,
    enable: state.enable,
    openPanel: state.openPanel,
    closePanel: state.closePanel,
    listSubfolders: state.listSubfolders,
  }),
}))

vi.mock('@/gallery/preferences', () => ({
  useGallerySettings: () => ({
    available: ['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch', 'TVmaze', 'AniList', 'JavDB', 'JavBus']
      .map(name => ({ name })),
    categoryEnabled: {
      movie: ['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch'],
      tv_episode: ['Douban', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'JustWatch'],
      anime: ['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb'],
      jav_code: ['JavDB', 'JavBus'],
    },
  }),
}))

vi.mock('@/components/Preferences/dialog', () => ({
  usePreferencesDialog: () => state.openPreferences,
}))

const apps: ReturnType<typeof createApp>[] = []

function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function mountOnboarding(props: { preview?: boolean } = {}) {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(LibraryOnboarding, props) })
  app.mount(root)
  apps.push(app)
  return root
}

beforeEach(() => {
  vi.clearAllMocks()
  state.snapshot = { enabled: false, scope: { mode: 'all', folders: [] } }
  state.enable.mockResolvedValue(undefined)
  state.listSubfolders.mockImplementation(async (cid: string) => cid === '0'
    ? [{ cid: '100', parentId: '0', name: '视频与字幕' }]
    : [])
  libraryUi.onboardingPreview = false
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  libraryUi.onboardingPreview = false
})

describe('library onboarding', () => {
  it('renders the full hero, three mini cards, three points and four source chains with folder-scope validation', async () => {
    const root = mountOnboarding()
    expect(root.querySelectorAll('.lib-onb-mini')).toHaveLength(3)
    expect(root.querySelectorAll('.lib-onb-points li')).toHaveLength(3)
    expect(root.querySelector('[data-app-lib-onb-points]')?.textContent).toContain('不改动网盘')
    expect(root.querySelector('[data-app-lib-onb-points]')?.textContent).toContain('来源可调')
    expect(root.querySelector('[data-app-lib-onb-points]')?.textContent).toContain('随时可停')
    expect(root.querySelectorAll('[data-onb-src-cat]')).toHaveLength(4)
    expect(root.querySelector('[data-onb-src-cat="movie"]')?.textContent).toContain('豆瓣')
    expect(root.querySelector('[data-onb-src-cat="movie"]')?.textContent).toContain('JustWatch')
    expect(root.querySelector('[data-onb-src-cat="jav_code"]')?.textContent).toContain('JavDB')

    const enableBtn = root.querySelector<HTMLButtonElement>('[data-action="onb-enable"]')!
    expect(enableBtn.disabled).toBe(false)

    root.querySelector<HTMLInputElement>('[data-app-lib-onb-scope-choice] input[value="folders"]')!.click()
    await nextTick()
    expect(enableBtn.disabled).toBe(true)
    expect(root.querySelector('[data-app-lib-onb-selected]')?.textContent).toContain('至少选择一个目录')
    await vi.waitFor(() => expect(root.querySelector('[data-ml-folder-checkbox="100"]')).toBeTruthy())

    root.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="100"]')!.click()
    await nextTick()
    expect(enableBtn.disabled).toBe(false)
    expect(root.querySelector('[data-app-lib-onb-selected]')?.textContent).toBe('已选 1 个目录')

    const enabling = createDeferred<void>()
    state.enable.mockImplementationOnce(() => enabling.promise)
    enableBtn.click()
    expect(state.openPanel).toHaveBeenCalledWith('home')
    expect(state.enable).toHaveBeenCalledWith({
      mode: 'folders',
      folders: [{ cid: '100', name: '视频与字幕', path: '视频与字幕' }],
    })
    await nextTick()
    expect(enableBtn.disabled).toBe(true)
    enabling.resolve()
    await vi.waitFor(() => expect(enableBtn.disabled).toBe(false))
  })

  it('enables the whole drive by default and shows an inline error while closing the panel on failure', async () => {
    state.enable.mockRejectedValueOnce(new Error('Failed to open IndexedDB'))
    const root = mountOnboarding()
    root.querySelector<HTMLButtonElement>('[data-action="onb-enable"]')!.click()
    await vi.waitFor(() => expect(root.querySelector('[data-app-lib-onb-error]')?.textContent).toBe('开启影库失败，请稍后重试'))
    expect(state.enable).toHaveBeenCalledWith({ mode: 'all', folders: [] })
    expect(state.closePanel).toHaveBeenCalledTimes(1)
  })

  it('opens the sources preferences from the onboarding points', () => {
    const root = mountOnboarding()
    root.querySelector<HTMLButtonElement>('[data-action="onb-sources"]')!.click()
    expect(state.openPreferences).toHaveBeenCalledWith(['sources'])
  })

  it('shows a preview note and a return action without changing library state or enabling', async () => {
    libraryUi.onboardingPreview = true
    libraryUi.immersive = true
    const root = mountOnboarding({ preview: true })
    expect(root.querySelector('[data-app-lib-preview-note]')?.textContent).toContain('这是开启引导的预览')
    expect(root.querySelector('[data-action="onb-enable"]')).toBeNull()
    const back = root.querySelector<HTMLButtonElement>('[data-action="preview-return"]')!
    expect(back.textContent).toContain('返回影库')
    back.click()
    await nextTick()
    expect(libraryUi.onboardingPreview).toBe(false)
    expect(libraryUi.immersive).toBe(true)
    expect(state.enable).not.toHaveBeenCalled()
    expect(state.openPanel).not.toHaveBeenCalled()
  })
})
