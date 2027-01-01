// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { mobileNavigationKey } from '@/components/Sider/mobileNavigation'
import LibrarySortMenu from '../components/LibrarySortMenu'
import LibraryToolbar from '../components/LibraryToolbar'
import { libraryUi } from '../state'

const mocks = vi.hoisted(() => ({
  mediaStore: {
    snapshot: {
      enabled: true,
      syncing: false,
      indexPhase: 'idle',
      counts: { presentFiles: 10, processed: 10, unmatched: 0, failed: 0 },
    },
    percent: undefined as number | undefined,
    displayState: 'ready',
    openPanel: vi.fn(),
    panelOpen: false,
    matchingRun: undefined as { startedAt: number, offered: boolean } | undefined,
  },
  openPreferences: vi.fn(),
}))

vi.mock('@/mediaLibrary', async () => {
  const { reactive } = await import('vue')
  return { useMediaLibraryStore: () => reactive(mocks.mediaStore) }
})

vi.mock('@/components/Preferences/dialog', () => ({
  usePreferencesDialog: () => mocks.openPreferences,
}))

async function settle() {
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
}

async function mountToolbar(
  props: { mode?: 'home' | 'detail' | 'onboarding', title?: string } = {},
  query: Record<string, string> = {},
  withListSort = false,
) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/library', name: 'library', component: { render: () => null } },
      { path: '/library/film/:mediaKey', name: 'library-film', component: { render: () => null } },
    ],
  })
  await router.push({ path: '/library', query })
  await router.isReady()
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => [
      h(LibraryToolbar, props),
      withListSort && h('div', { 'data-app-library-scroll': '' }, [h(LibrarySortMenu)]),
    ],
  })
  const navigation = ref(false)
  app.provide(mobileNavigationKey, navigation)
  app.use(router)
  app.mount(root)
  await settle()
  return {
    root,
    router,
    navigation,
    dispose: () => {
      app.unmount()
      root.remove()
    },
  }
}

function mockMoreMenu(root: HTMLElement) {
  const trigger = root.querySelector<HTMLButtonElement>('.lib-detail-more > button')!
  const dialog = root.querySelector<HTMLDialogElement>('.lib-detail-more dialog')!
  dialog.showModal = () => {
    dialog.open = true
  }
  dialog.close = () => {
    dialog.open = false
  }
  return { trigger, dialog }
}

describe('library toolbar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(libraryUi, {
      sidebarCollapsed: false,
      onboardingPreview: false,
    })
    mocks.mediaStore.snapshot = {
      enabled: true,
      syncing: false,
      indexPhase: 'idle',
      counts: { presentFiles: 10, processed: 10, unmatched: 0, failed: 0 },
    }
    mocks.mediaStore.matchingRun = undefined
    mocks.mediaStore.percent = undefined
    mocks.mediaStore.displayState = 'ready'
    document.body.replaceChildren()
  })

  it('keeps one sidebar toggle before the location and search before more', async () => {
    const view = await mountToolbar()
    const toolbar = view.root.querySelector<HTMLElement>('[data-app-library-toolbar]')!
    expect(toolbar.getAttribute('data-mode')).toBe('home')
    expect(toolbar.querySelector('[data-app-location-capsule] h1')?.textContent).toBe('影库')
    const search = toolbar.querySelector<HTMLInputElement>('#libSearchInput')!
    expect(search.getAttribute('aria-label')).toBe('搜索影库')
    expect(toolbar.querySelector('[data-action="lib-sort-menu"]')).toBeNull()
    expect(toolbar.querySelectorAll('[data-library-menu]')).toHaveLength(1)
    const menu = toolbar.querySelector<HTMLButtonElement>('[data-library-menu]')!
    expect(toolbar.firstElementChild).toBe(menu)
    expect(menu.getAttribute('aria-expanded')).toBe('true')
    expect(toolbar.textContent).not.toContain('沉浸')
    expect(toolbar.querySelector('.lib-home-header__search + .lib-detail-more')).toBeTruthy()
    menu.click()
    await nextTick()
    expect(menu.getAttribute('aria-label')).toBe('展开侧栏')
    expect(menu.getAttribute('aria-expanded')).toBe('false')
    expect(view.navigation.value).toBe(false)
    menu.click()
    expect(libraryUi.sidebarCollapsed).toBe(false)
    view.dispose()
  })

  it('does not move focus from a popup menu to the search field on slash', async () => {
    const view = await mountToolbar({ mode: 'detail' })
    const popup = document.createElement('div')
    popup.setAttribute('data-ui-popup', '')
    const item = document.createElement('button')
    popup.append(item)
    document.body.append(popup)
    item.focus()
    item.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }))
    await nextTick()
    expect(document.activeElement).toBe(item)
    expect(view.root.querySelector('[data-library-cancel-search]')).toBeNull()
    popup.remove()
    view.dispose()
  })

  it('leaves search shortcuts to the foreground panel while the library is inert', async () => {
    const view = await mountToolbar({}, { q: '星际' })
    const press = (key: string) => {
      const event = new KeyboardEvent('keydown', { key, cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    view.root.setAttribute('inert', '')
    expect(press('/')).toBe(false)
    expect(press('Escape')).toBe(false)
    await settle()
    expect(view.router.currentRoute.value.query.q).toBe('星际')

    view.root.removeAttribute('inert')
    expect(press('/')).toBe(true)
    await nextTick()
    expect(document.activeElement).toBe(view.root.querySelector('#libSearchInput'))
    expect(press('Escape')).toBe(true)
    await settle()
    expect(view.router.currentRoute.value.query.q).toBeUndefined()
    view.dispose()
  })

  it('updates search and shows a clear button only when a query exists', async () => {
    const view = await mountToolbar()
    const input = view.root.querySelector<HTMLInputElement>('#libSearchInput')!
    input.value = '星际'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(view.router.currentRoute.value.query.q).toBe('星际')
    const clear = view.root.querySelector<HTMLButtonElement>('.lib-search__clear')!
    expect(clear.getAttribute('aria-label')).toBe('清除搜索')
    clear.click()
    await settle()
    expect(view.router.currentRoute.value.query.q).toBeUndefined()
    expect(view.root.querySelector('.lib-search__clear')).toBeNull()
    view.dispose()
  })

  it('restores search and sort from the route query and preserves unrelated keys', async () => {
    const view = await mountToolbar({}, { q: '星际', sort: 'rating', panel: 'library', panelPage: '2', _modal: 'lib' }, true)
    const input = view.root.querySelector<HTMLInputElement>('#libSearchInput')!
    expect(input.value).toBe('星际')
    expect(view.root.querySelector('[data-action="lib-sort-menu"]')?.getAttribute('aria-label')).toBe('排序：评分最高')
    const replace = vi.spyOn(view.router, 'replace')
    const push = vi.spyOn(view.router, 'push')

    input.value = '潮汐'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(replace).toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
    expect(view.router.currentRoute.value.query.q).toBe('潮汐')
    expect(view.router.currentRoute.value.query.sort).toBe('rating')
    expect(view.router.currentRoute.value.query.panel).toBe('library')
    expect(view.router.currentRoute.value.query.panelPage).toBe('2')
    expect(view.router.currentRoute.value.query._modal).toBe('lib')

    view.root.querySelector<HTMLButtonElement>('.lib-search__clear')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.q).toBeUndefined()
    expect(view.router.currentRoute.value.query.sort).toBe('rating')
    expect(view.router.currentRoute.value.query.panel).toBe('library')

    replace.mockClear()
    push.mockClear()
    view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort-menu"]')!.click()
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort"][data-val="title"]')!.click()
    await settle()
    expect(push).toHaveBeenCalledTimes(1)
    expect(replace).not.toHaveBeenCalled()
    expect(view.router.currentRoute.value.query.sort).toBe('title')
    expect(view.router.currentRoute.value.query.panel).toBe('library')
    expect(view.router.currentRoute.value.query.panelPage).toBe('2')
    expect(view.router.currentRoute.value.query._modal).toBe('lib')

    view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort-menu"]')!.click()
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort"][data-val="added"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.sort).toBeUndefined()
    expect(view.router.currentRoute.value.query.panel).toBe('library')
    view.dispose()
  })

  it('opens the sort listbox, marks the current option, applies a choice and closes on Escape or outside click', async () => {
    const view = await mountToolbar({}, {}, true)
    const sortButton = view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort-menu"]')!
    sortButton.click()
    await settle()
    const pop = view.root.querySelector<HTMLElement>('[role="listbox"][aria-label="排序"]')!
    expect(pop).toBeTruthy()
    expect([...pop.querySelectorAll('[role="option"]')].map(option => option.textContent?.replace(/\s+/g, ''))).toEqual([
      '最近加入',
      '评分最高',
      '年份最新',
      '标题',
    ])
    expect(pop.querySelector('[data-val="added"]')?.classList.contains('is-on')).toBe(true)
    expect(pop.querySelector('[data-val="added"]')?.getAttribute('aria-selected')).toBe('true')

    pop.querySelector<HTMLButtonElement>('[data-val="year"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.sort).toBe('year')
    expect(view.root.querySelector('[role="listbox"]')).toBeNull()
    expect(sortButton.getAttribute('aria-label')).toBe('排序：年份最新')

    sortButton.click()
    await settle()
    expect(view.root.querySelector('.lib-flt-opt.is-on')?.textContent).toContain('年份最新')
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle()
    expect(view.root.querySelector('[role="listbox"]')).toBeNull()

    sortButton.click()
    await settle()
    expect(view.root.querySelector('[role="listbox"]')).toBeTruthy()
    document.body.click()
    await settle()
    expect(view.root.querySelector('[role="listbox"]')).toBeNull()
    view.dispose()
  })

  it('shows pending state and opens the management panel from its labeled button', async () => {
    mocks.mediaStore.snapshot.counts.unmatched = 1
    mocks.mediaStore.snapshot.counts.failed = 2
    const view = await mountToolbar()
    const scan = view.root.querySelector<HTMLButtonElement>('[data-action="open-panel"]')!
    expect(scan.textContent).toBe('扫描与匹配')
    expect(scan.getAttribute('aria-description')).toBe('3 个视频待处理')
    scan.click()
    await nextTick()
    const actions = view.root.querySelectorAll<HTMLButtonElement>('.lib-film-menu button')
    expect(actions[0]?.textContent).toBe('查看进度')
    expect(actions[1]?.textContent).toBe('扫描管理')
    actions[1]!.click()
    expect(mocks.mediaStore.openPanel).toHaveBeenCalledWith('home', view.root.querySelector('.lib-detail-more > button'))
    view.dispose()
  })

  it.each([
    [1, 2, '有 3 个视频待处理'],
    [1, 0, '有 1 部未匹配'],
    [0, 2, '有 2 部匹配失败'],
  ] as const)('distinguishes %i unmatched videos from %i failures in match progress', async (unmatched, failed, title) => {
    Object.assign(mocks.mediaStore.snapshot.counts, { unmatched, failed, matched: 10 - unmatched - failed })
    const view = await mountToolbar()
    const trigger = view.root.querySelector<HTMLButtonElement>('.lib-detail-more > button')!
    expect(trigger.getAttribute('aria-description')).toBe(title)
    view.root.querySelector<HTMLButtonElement>('[data-action="open-panel"]')!.click()
    await nextTick()
    view.root.querySelector<HTMLButtonElement>('.lib-film-menu button')!.click()
    await nextTick()
    const popup = view.root.querySelector('.lib-match-progress')!
    expect(popup.querySelector('[role="status"]')?.textContent).toBe(title)
    const stats = [...popup.querySelectorAll('span')].map(el => el.textContent)
    expect(stats).toContain(`成功 ${10 - unmatched - failed}`)
    if (unmatched)
      expect(stats).toContain(`未匹配 ${unmatched}`)
    expect(stats).toContain(`失败 ${failed}`)
    view.dispose()
  })

  it('keeps progress open for its own actions and closes it when focus moves to search', async () => {
    Object.assign(mocks.mediaStore.snapshot.counts, { unmatched: 1, matched: 9 })
    const view = await mountToolbar({}, { q: '星际' })
    view.root.querySelector<HTMLButtonElement>('[data-action="open-panel"]')!.click()
    await nextTick()
    view.root.querySelector<HTMLButtonElement>('.lib-film-menu button')!.click()
    await settle()
    const popup = view.root.querySelector<HTMLElement>('.lib-match-progress')!
    expect(document.activeElement).toBe(popup)
    const action = popup.querySelector<HTMLButtonElement>('button')!
    action.focus()
    await nextTick()
    expect(document.activeElement).toBe(action)
    action.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }))
    await settle()
    expect(document.activeElement).toBe(view.root.querySelector('#libSearchInput'))
    expect(view.root.querySelector('.lib-match-progress')).toBeNull()
    expect(view.router.currentRoute.value.query.q).toBe('星际')
    view.dispose()
  })

  it('returns focus to scan and match after leaving its submenu', async () => {
    mocks.mediaStore.snapshot.counts.unmatched = 1
    const view = await mountToolbar()
    const { trigger, dialog } = mockMoreMenu(view.root)
    const scan = () => dialog.querySelector<HTMLButtonElement>('[data-action="open-panel"]')!
    trigger.click()
    await settle()
    for (const method of ['click', 'keyboard']) {
      scan().click()
      await settle()
      expect(document.activeElement?.textContent).toBe('查看进度')
      if (method === 'click')
        dialog.querySelector<HTMLButtonElement>('[aria-label="返回更多"]')!.click()
      else
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
      await settle()
      expect(document.activeElement).toBe(scan())
    }
    view.dispose()
  })

  it('exposes scan progress in the menu tooltip and accessible description', async () => {
    mocks.mediaStore.snapshot.syncing = true
    mocks.mediaStore.snapshot.counts.unmatched = 2
    mocks.mediaStore.percent = 42
    const view = await mountToolbar()
    const scan = view.root.querySelector<HTMLButtonElement>('[data-action="open-panel"]')!
    expect(scan.getAttribute('aria-description')).toBe('匹配中 42%')
    expect(scan.getAttribute('title')).toBe('匹配中 42%')
    view.dispose()
  })

  it('keeps search composition intact when Escape is pressed during a matching notification', async ({ onTestFinished }) => {
    const view = await mountToolbar({}, { q: '星际' })
    vi.useFakeTimers()
    onTestFinished(() => {
      view.dispose()
      vi.useRealTimers()
    })
    const field = view.root.querySelector<HTMLInputElement>('#libSearchInput')!
    field.focus()
    const media = reactive(mocks.mediaStore)
    media.displayState = 'building'
    media.matchingRun = { startedAt: Date.now(), offered: false }
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)
    expect(view.root.querySelector('.lib-match-brief')).toBeTruthy()
    for (const source of [{ isComposing: true }, { keyCode: 229 }]) {
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...source })
      field.dispatchEvent(event)
      await nextTick()
      expect(event.defaultPrevented).toBe(false)
      expect(document.activeElement).toBe(field)
      expect(view.router.currentRoute.value.query.q).toBe('星际')
    }
    await vi.advanceTimersByTimeAsync(3000)
    expect(view.root.querySelector('.lib-match-brief')).toBeNull()
    expect(document.activeElement).toBe(field)
  })

  it('匹配超过半秒只自动提示一次，三秒收为环，手动展开保持至成功后两秒', async ({ onTestFinished }) => {
    const view = await mountToolbar()
    vi.useFakeTimers()
    onTestFinished(() => {
      view.dispose()
      vi.useRealTimers()
    })
    const media = reactive(mocks.mediaStore)
    media.displayState = 'building'
    media.matchingRun = { startedAt: Date.now(), offered: false }
    await nextTick()
    const popup = () => view.root.querySelector<HTMLButtonElement>('.lib-match-popup')
    await vi.advanceTimersByTimeAsync(499)
    expect(popup()).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(popup()?.textContent).toBe('正在匹配10')
    expect(media.matchingRun.offered).toBe(true)
    await vi.advanceTimersByTimeAsync(3000)
    expect(popup()).toBeNull()
    expect(view.root.querySelector('.lib-detail-more > .lib-match-ring')).toBeTruthy()
    view.root.querySelector<HTMLButtonElement>('[data-action="open-panel"]')!.click()
    await nextTick()
    view.root.querySelector<HTMLButtonElement>('.lib-film-menu button')!.click()
    await vi.advanceTimersByTimeAsync(5000)
    expect(popup()?.textContent).toContain('已处理 10')
    media.displayState = 'ready'
    media.matchingRun = undefined
    await vi.advanceTimersByTimeAsync(1999)
    expect(popup()?.textContent).toContain('匹配完成')
    await vi.advanceTimersByTimeAsync(1)
    expect(view.root.querySelector('.lib-match-popup, .lib-match-ring, .lib-match-dot')).toBeNull()
  })

  it('hides search, sort and scan before the library is enabled', async () => {
    mocks.mediaStore.snapshot.enabled = false
    const view = await mountToolbar()
    expect(view.root.querySelector('#libSearchInput')).toBeNull()
    expect(view.root.querySelector('[data-action="lib-sort-menu"]')).toBeNull()
    expect(view.root.querySelector('[data-action="open-panel"]')).toBeNull()
    expect(view.root.querySelector('[data-library-menu]')).toBeTruthy()
    view.dispose()
  })

  it.each([false, true])('keeps library preferences in more with collapsed=%s', async (collapsed) => {
    libraryUi.sidebarCollapsed = collapsed
    const view = await mountToolbar()
    const gear = view.root.querySelector<HTMLButtonElement>('[data-action="open-prefs"]')!
    expect(gear.textContent).toBe('影库设置')
    gear.click()
    expect(mocks.openPreferences).toHaveBeenCalledWith(['library'])
    expect(view.root.querySelector('[data-action="toggle-immersive"]')).toBeNull()
    view.dispose()
  })

  it('renders the detail breadcrumb pill and returns home from it', async () => {
    const view = await mountToolbar({ mode: 'detail', title: '星际远航' })
    const back = view.root.querySelector<HTMLButtonElement>('[data-action="back-home"]')!
    expect(back.getAttribute('aria-label')).toBe('返回影库')
    expect(back.textContent).toContain('影库')
    expect(view.root.querySelector('.lib-pill__title')?.textContent).toBe('星际远航')
    expect(view.root.querySelector('[data-action="lib-sort-menu"]')).toBeNull()
    back.click()
    await settle()
    expect(view.router.currentRoute.value.name).toBe('library')
    view.dispose()
  })

  it('dismisses detail options outside, on Escape and when opening a panel', async ({ onTestFinished }) => {
    vi.stubGlobal('matchMedia', (media: string) => ({
      media,
      matches: media.includes('56rem'),
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    const view = await mountToolbar({ mode: 'detail', title: '星际远航' })
    const { trigger, dialog } = mockMoreMenu(view.root)
    const option = (label: string) => [...dialog.querySelectorAll('button')].find(button => button.textContent === label)!
    trigger.click()
    await settle()
    expect(dialog.open).toBe(true)
    // The native modal sends backdrop clicks to the dialog itself.
    dialog.dispatchEvent(new MouseEvent('click', { clientX: -1, clientY: -1 }))
    await nextTick()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    trigger.click()
    await nextTick()
    option('影库设置').focus()
    option('影库设置').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)

    expect(option('导航菜单')).toBeUndefined()
    view.root.querySelector<HTMLButtonElement>('[data-library-menu]')!.click()
    await nextTick()
    expect(view.navigation.value).toBe(true)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    trigger.click()
    await nextTick()
    option('扫描与匹配').click()
    await nextTick()
    expect(mocks.mediaStore.openPanel).toHaveBeenCalledWith('home', trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    trigger.click()
    await settle()
    libraryUi.sidebarCollapsed = true
    await nextTick()
    expect(dialog.open).toBe(false)
    trigger.click()
    await settle()
    await view.router.push('/library/film/another')
    await nextTick()
    expect(dialog.open).toBe(false)
    view.dispose()
  })

  it('shows the preview note in the onboarding toolbar only during preview', async () => {
    mocks.mediaStore.snapshot.enabled = true
    libraryUi.onboardingPreview = true
    const view = await mountToolbar({ mode: 'onboarding' })
    const note = view.root.querySelector('[data-app-lib-preview-note]')
    expect(note?.textContent).toContain('正在预览开启引导 · 不会改动影库状态')
    expect(view.root.querySelector('[data-library-menu]')).toBeTruthy()
    expect(view.root.querySelector('.lib-detail-more')).toBeTruthy()
    expect(view.root.querySelector('#libSearchInput')).toBeNull()
    expect(view.root.querySelector('[data-action="open-panel"]')).toBeNull()
    expect(view.root.querySelector('[data-action="open-prefs"]')).toBeNull()
    view.dispose()
  })

  it('returns detail pages to their saved library path with filters intact', async () => {
    const view = await mountToolbar({ mode: 'detail', title: '星际远航' })
    await view.router.push({
      path: '/library/film/douban%3A1',
      query: { from: '/library?cat=movie&genre=%E7%A7%91%E5%B9%BB&sort=year' },
    })
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-action="back-home"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.path).toBe('/library')
    expect(view.router.currentRoute.value.query).toEqual({ cat: 'movie', genre: '科幻', sort: 'year' })
    view.dispose()
  })

  it.each(['cw', 'top', 'all'])('leaves sorting to the list for %s', async (view) => {
    const mounted = await mountToolbar({}, { view })
    expect(mounted.root.querySelector('[data-action="lib-sort-menu"]')).toBeNull()
    mounted.dispose()
  })

  it('closes sorting when the search shortcut moves focus out of its listbox', async () => {
    const view = await mountToolbar({}, { q: '星际', sort: 'year' }, true)
    const sortButton = view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort-menu"]')!
    sortButton.focus()
    sortButton.click()
    await settle()
    expect(document.activeElement?.getAttribute('data-val')).toBe('year')
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }))
    await settle()
    expect(document.activeElement).toBe(view.root.querySelector('#libSearchInput'))
    expect(sortButton.getAttribute('aria-expanded')).toBe('false')
    expect(view.root.querySelector('[data-listbox-menu]')).toBeNull()
    expect(view.router.currentRoute.value.query).toEqual({ q: '星际', sort: 'year' })
    view.dispose()
  })

  it('moves focus into the sort listbox and returns it on selection and Escape', async () => {
    const view = await mountToolbar({}, { sort: 'rating' }, true)
    const sortButton = view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort-menu"]')!
    sortButton.focus()
    sortButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    await settle()
    const menu = view.root.querySelector<HTMLElement>('[data-listbox-menu]')!
    expect(menu).toBeTruthy()
    expect(document.activeElement?.getAttribute('data-val')).toBe('rating')

    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    expect(document.activeElement?.getAttribute('data-val')).toBe('year')
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }))
    expect(document.activeElement?.getAttribute('data-val')).toBe('title')
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }))
    expect(document.activeElement?.getAttribute('data-val')).toBe('added')
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    expect(document.activeElement?.getAttribute('data-val')).toBe('title')
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle()
    expect(view.router.currentRoute.value.query.sort).toBe('title')
    expect(view.root.querySelector('[data-listbox-menu]')).toBeNull()
    expect(document.activeElement).toBe(view.root.querySelector('[data-action="lib-sort-menu"]'))

    const reopened = view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort-menu"]')!
    reopened.click()
    await settle()
    expect(document.activeElement?.getAttribute('data-val')).toBe('title')
    view.root.querySelector<HTMLElement>('[data-listbox-menu]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(view.root.querySelector('[data-listbox-menu]')).toBeNull()
    expect(document.activeElement).toBe(reopened)
    view.dispose()
  })
})
