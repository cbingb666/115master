// @vitest-environment jsdom
import type { ToastService } from '@115master/ui'
import type { HostMediaLibrarySnapshot, LibraryScope } from '@/mediaLibrary'
import { ModalHost, PopupHost, toastServiceKey } from '@115master/ui'
import { findByRole, fireEvent } from '@testing-library/dom'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createLocalizedModalService } from '@/app/modal'
import { libraryUi } from '@/pages/library/state'
import { usePreferencesDialog, usePreferencesDialogState } from '../dialog'
import { PreferencesDialog } from '../PreferencesDialog'

const state = vi.hoisted(() => ({
  snapshotRef: null as HostMediaLibrarySnapshot | null,
  autoMatch: true,
  updateScope: vi.fn<(scope: LibraryScope) => Promise<void>>(),
  disable: vi.fn<() => Promise<void>>(),
  clearLibraryData: vi.fn<() => Promise<void>>(),
  closePanel: vi.fn(),
  listSubfolders: vi.fn(async (cid: string) => cid === '0'
    ? [{ cid: '100', parentId: '0', name: '视频与字幕' }]
    : []),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}))

function makeSnapshot(overrides: Partial<HostMediaLibrarySnapshot> = {}): HostMediaLibrarySnapshot {
  return {
    uid: '1001',
    enabled: true,
    backgroundPaused: false,
    scope: { mode: 'all', folders: [] },
    indexPhase: 'idle',
    syncing: false,
    totalKnown: true,
    counts: {
      totalFiles: 11,
      presentFiles: 11,
      missingFiles: 0,
      matched: 9,
      unmatched: 1,
      failed: 1,
      pending: 0,
      processed: 11,
      pendingRetry: 0,
      retrying: 0,
    },
    hasPendingWork: false,
    activeSources: [],
    policyVersion: 1,
    isLeader: true,
    lastSyncAt: Date.now(),
    ...overrides,
  }
}

vi.mock('$', () => ({
  GM_getValue: vi.fn(),
  GM_info: {
    script: {
      name: '115Master',
      version: '2.3.1',
    },
  },
}))

vi.mock('virtual:player-core-metadata', () => ({
  playerCoreMetadata: [],
}))

vi.mock('@/mediaLibrary', async () => {
  const { reactive } = await import('vue')
  const snapshot = reactive(makeSnapshot()) as HostMediaLibrarySnapshot
  state.snapshotRef = snapshot
  return {
    useMediaLibraryStore: () => ({
      snapshot,
      updateScope: state.updateScope,
      disable: state.disable,
      clearLibraryData: state.clearLibraryData,
      closePanel: state.closePanel,
      listSubfolders: state.listSubfolders,
    }),
  }
})

vi.mock('@/gallery/preferences', () => ({
  KEY_SOURCE_NAMES: ['TMDB', 'StashDB', 'ThePornDB'],
  useGallerySettings: () => ({
    available: ['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch', 'TVmaze', 'AniList', 'JavDB', 'JavBus']
      .map(name => ({ name })),
    onlineSourceCount: 9,
    categoryEnabled: {
      movie: ['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch'],
      tv_episode: ['Douban', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'JustWatch'],
      anime: ['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb'],
      jav_code: ['JavDB', 'JavBus'],
    },
    permission: { preferences: { nfo: true } },
  }),
}))

vi.mock('@/hooks/useBrowsingPreferences', async () => {
  const { computed } = await import('vue')
  return {
    useBrowsingPreferences: () => ({
      showPlayerMovieInfo: computed(() => false),
      autoResumeMatching: computed(() => true),
      autoMatchNewVideos: computed({
        get: () => state.autoMatch,
        set: (value: boolean) => {
          state.autoMatch = value
        },
      }),
    }),
  }
})

const apps: ReturnType<typeof createApp>[] = []
const dialogMethods = (['showModal', 'close'] as const).map(name => ({
  name,
  descriptor: Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name),
}))
let pinia: ReturnType<typeof createPinia>
let router: ReturnType<typeof createRouter>

function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function stubViewport(desktop: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: desktop && query.includes('min-width'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

function stubDialogMethods() {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
}

async function mountPreferencesDialog() {
  const root = document.createElement('div')
  document.body.append(root)
  const service = createLocalizedModalService()
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(ModalHost, { service }, {
        default: () => h(PreferencesDialog),
      }),
    }),
  })
  app.use(pinia)
  app.use(router)
  app.provide(toastServiceKey, state.toast as unknown as ToastService)
  app.mount(root)
  apps.push(app)
  await router.isReady()
  await vi.waitFor(() => expect(root.querySelector('dialog[data-ui-modal-state="open"]')).toBeTruthy())
  await nextTick()
  return root
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  libraryUi.onboardingPreview = false
  libraryUi.sidebarCollapsed = false
  state.autoMatch = true
  Object.assign(state.snapshotRef!, makeSnapshot())
  state.updateScope.mockImplementation(async (scope) => {
    state.snapshotRef!.scope = scope
  })
  state.disable.mockResolvedValue(undefined)
  state.clearLibraryData.mockResolvedValue(undefined)
  state.listSubfolders.mockImplementation(async (cid: string) => cid === '0'
    ? [{ cid: '100', parentId: '0', name: '视频与字幕' }]
    : [])
  pinia = createPinia()
  setActivePinia(pinia)
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { render: () => null } },
      { path: '/library', name: 'library', component: { render: () => null } },
    ],
  })
  stubDialogMethods()
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  disposePinia(pinia)
  document.body.replaceChildren()
  libraryUi.onboardingPreview = false
  libraryUi.sidebarCollapsed = false
  for (const { name, descriptor } of dialogMethods) {
    if (descriptor)
      Object.defineProperty(HTMLDialogElement.prototype, name, descriptor)
    else
      Reflect.deleteProperty(HTMLDialogElement.prototype, name)
  }
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('library scope subpage inside preferences dialog', () => {
  it('opens the scan range directly from the mobile preference search and focuses the page', async () => {
    stubViewport(false)
    usePreferencesDialog()()
    const root = await mountPreferencesDialog()
    const menu = await findByRole(root, 'dialog', { name: '偏好设置' })
    fireEvent.input(await findByRole(menu, 'searchbox', { name: '搜索偏好设置' }), { target: { value: '扫描范围' } })
    fireEvent.click(await findByRole(menu, 'button', { name: '扫描范围' }))

    const page = await findByRole(root, 'dialog', { name: '扫描范围' })
    await vi.waitFor(() => expect(document.activeElement).toBe(page.querySelector('[data-pref-page="library/scope"]')))
    expect(await findByRole(page, 'radio', { name: '整个网盘' })).toBeTruthy()

    fireEvent.click(await findByRole(page, 'button', { name: '返回影库' }))
    const overview = await findByRole(root, 'dialog', { name: '影库' })
    await vi.waitFor(() => expect(document.activeElement).toBe(overview.querySelector('[data-action="pref-scope-open"]')))
  })

  it('uses the mobile top back as the only cancel action and keeps preferences open', async () => {
    stubViewport(false)
    usePreferencesDialog()(['library'])
    const root = await mountPreferencesDialog()
    const dialog = await findByRole(root, 'dialog', { name: '影库' })
    const pane = dialog.querySelector<HTMLElement>('.ui-navigation-stack__content')!
    pane.scrollTop = 60
    dialog.querySelector<HTMLButtonElement>('[data-action="pref-scope-open"]')!.click()
    await nextTick()
    await nextTick()

    const scopeTitle = root.querySelector<HTMLElement>('[data-pref-page="library/scope"]')!
    expect(scopeTitle).toBeTruthy()
    expect(root.querySelector('[data-action="pref-scope-back"]')).toBeNull()
    const back = root.querySelector<HTMLButtonElement>('button[aria-label="返回影库"]')!
    expect(back).toBeTruthy()
    await vi.waitFor(() => expect([...root.querySelectorAll('.ui-navigation-stack__title')].some(el => el.textContent === '扫描范围')).toBe(true))
    await vi.waitFor(() => expect(document.activeElement).toBe(scopeTitle))

    root.querySelector<HTMLInputElement>('[data-pref-scope-mode] input[value="folders"]')!.click()
    await vi.waitFor(() => expect(root.querySelector('[data-ml-folder-checkbox="100"]')).toBeTruthy())
    root.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="100"]')!.click()
    await nextTick()
    expect(root.querySelector('[data-pref-scope-hint]')).toBeNull()

    pane.scrollTop = 400
    back.click()
    await nextTick()
    expect(usePreferencesDialogState().section.value?.[1] === 'scope').toBe(false)
    await vi.waitFor(() => expect(root.querySelector('[data-pref-library-scope-summary]')?.textContent).toBe('整个网盘'))
    expect(root.querySelector<HTMLDialogElement>('dialog[data-ui-modal-root]')?.open).toBe(true)
    await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('[data-action="pref-scope-open"]')))
    expect(pane.scrollTop).toBe(60)

    const open = root.querySelector<HTMLButtonElement>('[data-action="pref-scope-open"]')!
    open.click()
    await nextTick()
    await nextTick()
    expect(root.querySelector<HTMLInputElement>('[data-pref-scope-mode] input[value="all"]')!.checked).toBe(true)
    const reopenedTitle = root.querySelector<HTMLElement>('[data-pref-page="library/scope"]')!
    reopenedTitle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()
    await nextTick()
    expect(usePreferencesDialogState().section.value?.[1] === 'scope').toBe(false)
    await vi.waitFor(() => expect(root.querySelector('[data-pref-library-scope-summary]')?.textContent).toBe('整个网盘'))
    expect(root.querySelector<HTMLDialogElement>('dialog[data-ui-modal-root]')?.open).toBe(true)
    expect(state.updateScope).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('[data-action="pref-scope-open"]')))

    root.querySelector<HTMLButtonElement>('[data-action="pref-scope-open"]')!.click()
    await nextTick()
    await nextTick()
    root.querySelector<HTMLButtonElement>('[data-action="pref-scope-save"]')!.click()
    await vi.waitFor(() => expect(usePreferencesDialogState().section.value?.[1] === 'scope').toBe(false))
    await vi.waitFor(() => expect(root.querySelector('[data-pref-library-scope]')).toBeNull())
    expect(state.updateScope).toHaveBeenCalledTimes(1)
    expect(state.toast.success).toHaveBeenCalledWith('扫描范围已保存')
    await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('[data-action="pref-scope-open"]')))
  })

  it('uses the shared header on desktop and waits for save completion before closing and restoring focus', async () => {
    stubViewport(true)
    usePreferencesDialog()(['library'])
    const root = await mountPreferencesDialog()
    const dialog = await findByRole(root, 'dialog', { name: '偏好设置' })
    dialog.querySelector<HTMLButtonElement>('[data-action="pref-scope-open"]')!.click()
    await nextTick()
    await nextTick()
    const scopeTitle = root.querySelector<HTMLElement>('[data-pref-page="library/scope"]')!
    expect(scopeTitle).toBeTruthy()
    expect(root.querySelector('button[aria-label="返回影库"]')).toBeTruthy()
    expect(dialog.querySelector('header h2')?.textContent).toBe('扫描范围')
    await vi.waitFor(() => expect(document.activeElement).toBe(scopeTitle))

    const updating = createDeferred<void>()
    state.updateScope.mockImplementationOnce((scope) => {
      state.snapshotRef!.scope = scope
      return updating.promise
    })
    root.querySelector<HTMLInputElement>('[data-pref-scope-mode] input[value="folders"]')!.click()
    await vi.waitFor(() => expect(root.querySelector('[data-ml-folder-checkbox="100"]')).toBeTruthy())
    root.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="100"]')!.click()
    await nextTick()
    const pendingSave = root.querySelector<HTMLButtonElement>('[data-action="pref-scope-save"]')!
    pendingSave.click()
    await nextTick()
    expect(root.querySelector('[data-pref-library-scope]')).toBeTruthy()
    expect(usePreferencesDialogState().section.value?.[1] === 'scope').toBe(true)
    expect(pendingSave.disabled).toBe(true)
    expect(pendingSave.getAttribute('aria-busy')).toBe('true')
    expect(state.updateScope).toHaveBeenCalledTimes(1)
    pendingSave.click()
    await nextTick()
    expect(state.updateScope).toHaveBeenCalledTimes(1)
    expect(state.toast.success).not.toHaveBeenCalledWith('扫描范围已保存')
    updating.resolve()
    await vi.waitFor(() => expect(root.querySelector('[data-pref-library-scope]')).toBeNull())
    expect(usePreferencesDialogState().section.value?.[1] === 'scope').toBe(false)
    expect(state.toast.success).toHaveBeenCalledWith('扫描范围已保存')
    await vi.waitFor(() => expect(root.querySelector('[data-pref-library-scope-summary]')?.textContent).toBe('已选 1 个目录'))
    await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('[data-action="pref-scope-open"]')))

    root.querySelector<HTMLButtonElement>('[data-action="pref-scope-open"]')!.click()
    await nextTick()
    await nextTick()
    root.querySelector<HTMLButtonElement>('[data-action="pref-scope-cancel"]')!.click()
    await nextTick()
    await vi.waitFor(() => expect(root.querySelector('[data-pref-library-scope]')).toBeNull())
    await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('[data-action="pref-scope-open"]')))
  })

  it('keeps the draft on desktop when saving fails, allows retry and restores focus after success', async () => {
    stubViewport(true)
    usePreferencesDialog()(['library'])
    const root = await mountPreferencesDialog()
    const dialog = await findByRole(root, 'dialog', { name: '偏好设置' })
    dialog.querySelector<HTMLButtonElement>('[data-action="pref-scope-open"]')!.click()
    await nextTick()
    await nextTick()
    root.querySelector<HTMLInputElement>('[data-pref-scope-mode] input[value="folders"]')!.click()
    await vi.waitFor(() => expect(root.querySelector('[data-ml-folder-checkbox="100"]')).toBeTruthy())
    root.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="100"]')!.click()
    await nextTick()

    state.updateScope.mockRejectedValueOnce(new Error('保存扫描范围失败，请检查浏览器存储空间后重试'))
    root.querySelector<HTMLButtonElement>('[data-action="pref-scope-save"]')!.click()
    await vi.waitFor(() => expect(root.querySelector('[data-pref-scope-error]')?.textContent).toBe('保存扫描范围失败，请检查浏览器存储空间后重试'))
    expect(root.querySelector('[data-pref-library-scope]')).toBeTruthy()
    expect(usePreferencesDialogState().section.value?.[1] === 'scope').toBe(true)
    expect(root.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="100"]')!.checked).toBe(true)
    const retrySave = root.querySelector<HTMLButtonElement>('[data-action="pref-scope-save"]')!
    expect(retrySave.textContent).toContain('重试保存')
    expect(retrySave.disabled).toBe(false)
    expect(state.toast.error).toHaveBeenCalledWith('保存扫描范围失败，请检查浏览器存储空间后重试')
    expect(state.toast.success).not.toHaveBeenCalledWith('扫描范围已保存')

    state.updateScope.mockImplementationOnce((scope) => {
      state.snapshotRef!.scope = scope
      return Promise.resolve()
    })
    retrySave.click()
    await vi.waitFor(() => expect(root.querySelector('[data-pref-library-scope]')).toBeNull())
    expect(root.querySelector('[data-pref-library-scope-summary]')?.textContent).toBe('已选 1 个目录')
    await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('[data-action="pref-scope-open"]')))
    expect(state.toast.success).toHaveBeenCalledWith('扫描范围已保存')
    expect(state.toast.error).toHaveBeenCalledTimes(1)
  })

  it('keeps the newer section open when a scope save finishes during navigation', async () => {
    stubViewport(true)
    usePreferencesDialog()(['library', 'scope'])
    const root = await mountPreferencesDialog()
    const dialog = await findByRole(root, 'dialog', { name: '偏好设置' })
    const updating = createDeferred<void>()
    state.updateScope.mockReturnValueOnce(updating.promise)
    fireEvent.click(await findByRole(dialog, 'button', { name: '保存范围' }))
    const search = await findByRole(dialog, 'button', { name: '搜索' })

    updating.resolve()
    fireEvent.click(search)

    await vi.waitFor(() => expect(state.toast.success).toHaveBeenCalledWith('扫描范围已保存'))
    expect(usePreferencesDialogState().section.value).toEqual(['search'])
  })
})
