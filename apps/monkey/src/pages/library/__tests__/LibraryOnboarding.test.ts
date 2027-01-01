// @vitest-environment jsdom
import type { LibraryScope } from '@/mediaLibrary'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { userSettings } from '@/utils/userSettings'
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
}))

vi.mock('@/mediaLibrary', () => ({
  useMediaLibraryStore: () => ({
    snapshot: state.snapshot,
    setScopeDraft: (scope: LibraryScope) => state.snapshot.scope = scope,
    enable: state.enable,
    openPanel: state.openPanel,
    closePanel: state.closePanel,
    listSubfolders: state.listSubfolders,
  }),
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
  it('renders the v4 hero, three steps, read-only note and three fan posters without source chains', () => {
    const root = mountOnboarding()
    expect(root.querySelector('.lib-onb-eyebrow')?.textContent).toBe('影库 · 第一次开启')
    expect(root.querySelector('h1')?.getAttribute('aria-label')).toBe('网盘里的视频，自动变成一座影库')
    const steps = [...root.querySelectorAll<HTMLElement>('.lib-onb-steps li')]
    expect(steps).toHaveLength(3)
    expect(steps.map(item => item.textContent?.replace(/\s+/g, ''))).toEqual([
      '01扫描网盘里的视频',
      '02匹配海报、评分与简介',
      '03在影库里看到它们',
    ])
    expect(root.querySelector('.lib-onb-note')?.textContent).toContain('只读取文件，不移动、不重命名。')
    expect(root.querySelectorAll('.lib-onb-fan')).toHaveLength(3)
    expect(root.querySelector('.lib-onb-mini')).toBeNull()
    expect(root.querySelector('[data-onb-src-cat]')).toBeNull()
    expect(root.querySelector('[data-action="onb-sources"]')).toBeNull()
    expect(root.querySelector('[data-ml-sources-btn]')).toBeNull()
  })

  it('validates folder scope before enabling and submits the selected folders', async () => {
    const root = mountOnboarding()
    const revealScope = vi.fn()
    root.querySelector<HTMLElement>('[data-app-lib-onb-scope]')!.scrollIntoView = revealScope
    const enableBtn = root.querySelector<HTMLButtonElement>('[data-action="onb-enable"]')!
    expect(enableBtn.disabled).toBe(false)
    expect(root.querySelector('[data-app-lib-onb-scope-hint]')?.textContent).toContain('偏好设置 → 影库')

    root.querySelector<HTMLInputElement>('[data-app-lib-onb-scope-choice] input[value="folders"]')!.click()
    await nextTick()
    expect(enableBtn.disabled).toBe(true)
    expect(revealScope).toHaveBeenCalledWith({ block: 'start' })
    expect(root.querySelector('[data-app-lib-onb-selected]')?.textContent).toContain('至少选择一个目录')
    await vi.waitFor(() => expect(root.querySelector('[data-ml-folder-checkbox="100"]')).toBeTruthy())

    root.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="100"]')!.click()
    await nextTick()
    expect(enableBtn.disabled).toBe(false)
    expect(root.querySelector('[data-app-lib-onb-selected][role="status"]')?.textContent).toBe('已选 1 个目录')
    expect(root.querySelector('[data-ml-folder-confirm]')).toBeNull()

    const enabling = createDeferred<void>()
    state.enable.mockImplementationOnce(() => enabling.promise)
    enableBtn.click()
    expect(state.openPanel).not.toHaveBeenCalled()
    expect(state.enable).toHaveBeenCalledWith({
      mode: 'folders',
      folders: [{ cid: '100', name: '视频与字幕', path: '视频与字幕', ancestorIds: [], pathSegments: ['视频与字幕'] }],
    })
    await nextTick()
    expect(enableBtn.disabled).toBe(true)
    enabling.resolve()
    await vi.waitFor(() => expect(enableBtn.disabled).toBe(false))
  })

  it('keeps selection across folder searches and remounts and names the scan scope', async () => {
    let root = mountOnboarding()
    root.querySelector<HTMLInputElement>('input[value="folders"]')!.click()
    await vi.waitFor(() => expect(root.querySelector('[data-ml-folder-checkbox="100"]')).toBeTruthy())
    root.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="100"]')!.click()
    const input = root.querySelector<HTMLInputElement>('input[type="search"]')!
    input.value = '不存在'
    input.dispatchEvent(new Event('input'))
    await nextTick()
    expect(root.textContent).toContain('没有符合搜索条件')
    expect(root.querySelector('[data-ml-folder-chip="100"]')).toBeTruthy()
    apps.pop()!.unmount()
    root = mountOnboarding()
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="100"]')?.checked).toBe(true))
    expect(root.querySelector('[data-action="onb-enable"]')!.textContent).toContain('扫描 1 个目录')
    expect(state.listSubfolders).toHaveBeenCalledTimes(2)
  })

  it('restores the directory list position without moving the onboarding page on return', async () => {
    const root = mountOnboarding()
    root.style.overflowY = 'auto'
    root.querySelector<HTMLInputElement>('[data-app-lib-onb-scope-choice] input[value="folders"]')!.click()
    await vi.waitFor(() => expect(root.querySelector('[data-ml-folder-enter="100"]')).toBeTruthy())
    const list = root.querySelector<HTMLElement>('[data-media-library-folder-picker] .ml-group')!
    list.style.overflowY = 'auto'
    list.scrollTop = 210
    root.scrollTop = 120
    const enter = () => root.querySelector<HTMLButtonElement>('[data-ml-folder-enter="100"]')!
    enter().focus()
    enter().click()
    await vi.waitFor(() => expect(list.scrollTop).toBe(0))
    expect(root.scrollTop).toBe(120)
    const up = root.querySelector<HTMLButtonElement>('[data-ml-folder-up]')!
    expect(document.activeElement).toBe(up)
    up.click()
    await vi.waitFor(() => expect(list.scrollTop).toBe(210))
    expect(root.scrollTop).toBe(120)
    expect(document.activeElement).toBe(enter())
  })

  it('does not move focus back to a folder if the user moved on while loading its parent', async () => {
    const root = mountOnboarding()
    const scope = root.querySelector<HTMLInputElement>('[data-app-lib-onb-scope-choice] input[value="folders"]')!
    scope.click()
    const enter = () => root.querySelector<HTMLButtonElement>('[data-ml-folder-enter="100"]')
    await vi.waitFor(() => expect(enter()).toBeTruthy())
    enter()!.focus()
    enter()!.click()
    const up = () => root.querySelector<HTMLButtonElement>('[data-ml-folder-up]')
    await vi.waitFor(() => expect(document.activeElement).toBe(up()))
    const parent = createDeferred<Awaited<ReturnType<typeof state.listSubfolders>>>()
    state.listSubfolders.mockReturnValueOnce(parent.promise)
    up()!.click()
    await nextTick()
    scope.focus()
    parent.resolve([{ cid: '100', parentId: '0', name: '视频与字幕' }])
    await vi.waitFor(() => expect(enter()).toBeTruthy())
    expect(document.activeElement).toBe(scope)
  })

  it('keeps keyboard focus on a remaining folder or its checkbox when removing selections', async () => {
    state.snapshot.scope = {
      mode: 'folders',
      folders: ['100', '101', '102'].map(cid => ({ cid, name: `目录${cid}` })),
    }
    const root = mountOnboarding()
    const checkbox = () => root.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="100"]')
    await vi.waitFor(() => expect(checkbox()?.checked).toBe(true))
    const chip = (cid: string) => root.querySelector<HTMLButtonElement>(`[data-ml-folder-chip="${cid}"]`)!
    chip('101').focus()
    chip('101').click()
    await nextTick()
    expect(document.activeElement).toBe(chip('102'))
    chip('102').click()
    await nextTick()
    expect(document.activeElement).toBe(chip('100'))
    chip('100').click()
    await nextTick()
    expect(document.activeElement).toBe(checkbox())
    expect(checkbox()?.checked).toBe(false)
    expect(root.querySelector<HTMLButtonElement>('[data-action="onb-enable"]')!.disabled).toBe(true)
  })

  it('keeps the full path for same-named folders when compacting long selection labels', async () => {
    state.snapshot.scope = {
      mode: 'folders',
      folders: ['2025', '2026'].map(year => ({
        cid: year,
        name: '电影',
        path: `归档 / ${year} / 电影`,
        pathSegments: ['归档', year, '电影'],
      })),
    }
    const root = mountOnboarding()
    await nextTick()
    for (const year of ['2025', '2026']) {
      const chip = root.querySelector(`[data-ml-folder-chip="${year}"]`)!
      const path = `归档 / ${year} / 电影`
      expect(chip.textContent).toContain(path)
      expect(chip.getAttribute('aria-label')).toBe(`移除 ${path}`)
      expect(chip.querySelector('[title]')?.getAttribute('title')).toBe(path)
    }
  })

  it('enables the whole drive by default and shows an inline error without opening a panel on failure', async () => {
    state.enable.mockRejectedValueOnce(new Error('Failed to open IndexedDB'))
    const root = mountOnboarding()
    root.querySelector<HTMLButtonElement>('[data-action="onb-enable"]')!.click()
    await vi.waitFor(() => expect(root.querySelector('[data-app-lib-onb-error]')?.textContent).toBe('开启影库失败，请稍后重试'))
    expect(state.enable).toHaveBeenCalledWith({ mode: 'all', folders: [] })
    expect(state.closePanel).not.toHaveBeenCalled()
    expect(root.querySelector('[data-app-lib-onb-error]')?.getAttribute('role')).toBe('alert')
  })

  it('shows a read-only scope summary and returns without enabling in preview mode', async () => {
    libraryUi.onboardingPreview = true
    libraryUi.sidebarCollapsed = true
    state.snapshot = {
      enabled: true,
      scope: { mode: 'folders', folders: [{ cid: '100', name: '视频与字幕' }, { cid: '101', name: '电影' }] },
    }
    const root = mountOnboarding({ preview: true })
    expect(root.querySelector('[data-app-library-onboarding]')?.getAttribute('data-preview')).toBe('true')
    expect(root.querySelector('[data-app-lib-onb-scope]')?.getAttribute('data-readonly')).toBe('true')
    expect(root.querySelector('[data-app-lib-onb-scope-choice]')).toBeNull()
    expect(root.querySelector('[data-ml-folder-picker]')).toBeNull()
    expect(root.querySelector('[data-ml-folder-checkbox]')).toBeNull()
    expect(root.querySelector('[data-app-lib-onb-scope-summary]')?.textContent).toBe('当前范围：已选 2 个目录')
    await nextTick()
    expect(state.listSubfolders).not.toHaveBeenCalled()
    expect(root.querySelector('[data-action="onb-enable"]')).toBeNull()
    expect(root.querySelector('[data-app-lib-onb-error]')).toBeNull()
    const back = root.querySelector<HTMLButtonElement>('[data-action="preview-return"]')!
    expect(back.textContent).toContain('返回影库')
    back.click()
    await nextTick()
    expect(libraryUi.onboardingPreview).toBe(false)
    expect(libraryUi.sidebarCollapsed).toBe(true)
    expect(state.enable).not.toHaveBeenCalled()
    expect(state.openPanel).not.toHaveBeenCalled()
  })

  it('explains auto-match state in the enable hint', () => {
    const previous = userSettings.value.autoMatchNewVideos
    try {
      userSettings.value.autoMatchNewVideos = false
      let root = mountOnboarding()
      expect(root.textContent).toContain('自动匹配已关闭，可在扫描与匹配中手动同步')
      apps.splice(0).forEach(app => app.unmount())
      document.body.replaceChildren()
      userSettings.value.autoMatchNewVideos = true
      root = mountOnboarding()
      expect(root.textContent).toContain('后台扫描并自动匹配，可在扫描与匹配中暂停')
    }
    finally {
      userSettings.value.autoMatchNewVideos = previous
    }
  })
})
