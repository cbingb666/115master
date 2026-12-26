import type { ToastService } from '@115master/ui'
// @vitest-environment jsdom
import type { HostMediaLibrarySnapshot, LibraryScope } from '@/mediaLibrary'
import { ModalHost, PopupHost, toastServiceKey } from '@115master/ui'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createLocalizedModalService } from '@/app/modal'
import { libraryUi } from '@/pages/library/state'
import LibraryPreferences from '../LibraryPreferences'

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
  closePreferencesDialog: vi.fn(),
  selectPreferenceSection: vi.fn(),
  scopeSubpage: null as { value: boolean } | null,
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
  useGallerySettings: () => ({
    available: ['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch', 'TVmaze', 'AniList', 'JavDB', 'JavBus']
      .map(name => ({ name })),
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
      autoMatchNewVideos: computed({
        get: () => state.autoMatch,
        set: (value: boolean) => {
          state.autoMatch = value
        },
      }),
    }),
  }
})

vi.mock('@/components/Preferences/dialog', async () => {
  const { ref } = await import('vue')
  const scopeSubpage = ref(false)
  state.scopeSubpage = scopeSubpage
  return {
    closePreferencesDialog: state.closePreferencesDialog,
    selectPreferenceSection: state.selectPreferenceSection,
    useLibraryScopeSubpage: () => scopeSubpage,
    openLibraryScopeSubpage: () => { scopeSubpage.value = true },
    closeLibraryScopeSubpage: () => { scopeSubpage.value = false },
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

async function mountPreferences(props: { onOpenSources?: () => void } = {}) {
  const root = document.createElement('div')
  document.body.append(root)
  const service = createLocalizedModalService()
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(ModalHost, { service }, {
        default: () => h(LibraryPreferences, props),
      }),
    }),
  })
  app.use(pinia)
  app.use(router)
  app.provide(toastServiceKey, state.toast as unknown as ToastService)
  app.mount(root)
  apps.push(app)
  await router.isReady()
  await nextTick()
  return root
}

async function openPrefs(overrides: Partial<HostMediaLibrarySnapshot> = {}) {
  delete state.snapshotRef!.error
  Object.assign(state.snapshotRef!, makeSnapshot(overrides))
  const root = await mountPreferences()
  return root
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  libraryUi.onboardingPreview = false
  libraryUi.immersive = false
  state.autoMatch = true
  if (state.scopeSubpage)
    state.scopeSubpage.value = false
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
      { path: '/drive', name: 'drive', component: { render: () => null } },
      { path: '/library', name: 'library', component: { render: () => null } },
      { path: '/library/film/:mediaKey', name: 'library-film', component: { render: () => null } },
    ],
  })
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  disposePinia(pinia)
  document.body.replaceChildren()
  libraryUi.onboardingPreview = false
  libraryUi.immersive = false
  for (const { name, descriptor } of dialogMethods) {
    if (descriptor)
      Object.defineProperty(HTMLDialogElement.prototype, name, descriptor)
    else
      Reflect.deleteProperty(HTMLDialogElement.prototype, name)
  }
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('library preferences', () => {
  it('shows scope, auto-match, replay onboarding, source summary and pending reminder in one overview', async () => {
    const onOpenSources = vi.fn()
    Object.assign(state.snapshotRef!, makeSnapshot({
      scope: { mode: 'folders', folders: [{ cid: '100', name: '视频与字幕' }] },
    }))
    const root = document.createElement('div')
    document.body.append(root)
    const service = createLocalizedModalService()
    const app = createApp({
      render: () => h(PopupHost, null, {
        default: () => h(ModalHost, { service }, {
          default: () => h(LibraryPreferences, { onOpenSources }),
        }),
      }),
    })
    app.use(pinia)
    app.use(router)
    app.provide(toastServiceKey, state.toast as unknown as ToastService)
    app.mount(root)
    apps.push(app)
    await router.isReady()
    await nextTick()

    expect(root.querySelector('[data-pref-library-scope-summary]')?.textContent).toBe('已选 1 个目录')
    expect(root.querySelector('[data-pref-library-source-summary]')?.textContent).toBe('电影 5 · 剧集 6 · 动画 5 · 番号 2')
    expect(root.textContent).toContain('优先读取本地 NFO 已开启')
    expect(root.querySelector('[data-pref-library-pending]')?.textContent).toContain('当前有 2 项待处理')

    const autoMatch = root.querySelector<HTMLInputElement>('[data-pref-auto-match]')!
    expect(autoMatch.checked).toBe(true)
    autoMatch.click()
    await nextTick()
    expect(state.autoMatch).toBe(false)
    expect(state.toast.success).toHaveBeenCalledWith('已关闭自动匹配新视频')
    autoMatch.click()
    await nextTick()
    expect(state.autoMatch).toBe(true)
    expect(state.toast.success).toHaveBeenCalledWith('已开启自动匹配新视频')

    root.querySelector<HTMLButtonElement>('[data-action="pref-goto-sources"]')!.click()
    expect(onOpenSources).toHaveBeenCalledTimes(1)
    expect(state.selectPreferenceSection).not.toHaveBeenCalled()

    root.querySelector<HTMLButtonElement>('[data-action="replay-onboarding"]')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('library'))
    expect(state.closePreferencesDialog).toHaveBeenCalledTimes(1)
    expect(state.closePanel).toHaveBeenCalledTimes(1)
    expect(libraryUi.onboardingPreview).toBe(true)
  })

  it('disables replay onboarding when the library is off and explains pending items need re-enabling', async () => {
    const root = await openPrefs({ enabled: false, scope: { mode: 'all', folders: [] } })
    expect(root.querySelector<HTMLButtonElement>('[data-action="replay-onboarding"]')!.disabled).toBe(true)
    expect(root.querySelector('[data-pref-library-pending]')?.textContent).toBe('当前有 2 项待处理，重新开启影库后可处理。')
    root.querySelector<HTMLButtonElement>('[data-action="pref-goto-sources"]')!.click()
    expect(state.selectPreferenceSection).toHaveBeenCalledWith(['sources'])
  })

  it('opens the scope subpage, validates folder selection, saves range and cancels draft changes', async () => {
    const root = await openPrefs({ scope: { mode: 'all', folders: [] } })
    expect(root.querySelector('[data-pref-library-scope-summary]')?.textContent).toBe('整个网盘')
    root.querySelector<HTMLButtonElement>('[data-action="pref-scope-open"]')!.click()
    await nextTick()
    expect(root.querySelector('[data-pref-scope-title]')?.textContent).toBe('扫描范围')
    expect(root.querySelector('[data-pref-library-scope-summary]')).toBeNull()

    root.querySelector<HTMLInputElement>('[data-pref-scope-mode] input[value="folders"]')!.click()
    await nextTick()
    expect(root.querySelector('[data-pref-scope-hint]')?.textContent).toContain('至少选择一个目录')
    expect(root.querySelector<HTMLButtonElement>('[data-action="pref-scope-save"]')!.disabled).toBe(true)
    await vi.waitFor(() => expect(root.querySelector('[data-ml-folder-checkbox="100"]')).toBeTruthy())

    root.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="100"]')!.click()
    await nextTick()
    expect(root.querySelector('[data-pref-scope-hint]')).toBeNull()
    const save = root.querySelector<HTMLButtonElement>('[data-action="pref-scope-save"]')!
    expect(save.disabled).toBe(false)

    const updating = createDeferred<void>()
    state.updateScope.mockImplementationOnce((scope) => {
      state.snapshotRef!.scope = scope
      return updating.promise
    })
    save.click()
    await nextTick()
    expect(state.toast.success).not.toHaveBeenCalledWith('扫描范围已保存')
    expect(state.updateScope).toHaveBeenCalledWith({
      mode: 'folders',
      folders: [{ cid: '100', name: '视频与字幕', path: '视频与字幕', ancestorIds: [], pathSegments: ['视频与字幕'] }],
    })
    expect(root.querySelector('[data-pref-scope-title]')?.textContent).toBe('扫描范围')
    expect(state.scopeSubpage?.value).toBe(true)
    const pendingSave = root.querySelector<HTMLButtonElement>('[data-action="pref-scope-save"]')!
    expect(pendingSave.disabled).toBe(true)
    expect(pendingSave.getAttribute('aria-busy')).toBe('true')
    pendingSave.click()
    await nextTick()
    expect(state.updateScope).toHaveBeenCalledTimes(1)
    updating.resolve()
    await vi.waitFor(() => expect(state.toast.success).toHaveBeenCalledWith('扫描范围已保存'))
    await vi.waitFor(() => expect(root.querySelector('[data-pref-library-scope-summary]')?.textContent).toBe('已选 1 个目录'))
    expect(state.scopeSubpage?.value).toBe(false)
    await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('[data-action="pref-scope-open"]')))
    expect(state.toast.error).not.toHaveBeenCalled()

    root.querySelector<HTMLButtonElement>('[data-action="pref-scope-open"]')!.click()
    await nextTick()
    expect(root.querySelector<HTMLInputElement>('[data-pref-scope-mode] input[value="folders"]')!.checked).toBe(true)
    root.querySelector<HTMLInputElement>('[data-pref-scope-mode] input[value="all"]')!.click()
    await nextTick()
    root.querySelector<HTMLButtonElement>('[data-action="pref-scope-cancel"]')!.click()
    await nextTick()
    expect(root.querySelector('[data-pref-library-scope-summary]')?.textContent).toBe('已选 1 个目录')
    expect(state.updateScope).toHaveBeenCalledTimes(1)
  })

  it('confirms before disabling the library, describes keeping the entry and leaves the library onboarding page', async () => {
    await router.push('/library')
    const root = await openPrefs()
    root.querySelector<HTMLButtonElement>('[data-action="open-library-disable-modal"]')!.click()
    await vi.waitFor(() => expect(document.body.querySelector('[data-pref-confirm-body="disable"]')).toBeTruthy())
    const body = document.body.querySelector('[data-pref-confirm-body="disable"]')!.textContent ?? ''
    expect(body).toContain('保留')
    expect(body).toContain('已匹配的影片与海报')
    expect(body).toContain('停止')
    expect(body).toContain('扫描范围')
    expect(body).not.toContain('隐藏')
    document.body.querySelector<HTMLButtonElement>('[data-action="pref-modal-cancel"]')!.click()
    await nextTick()
    expect(state.disable).not.toHaveBeenCalled()
    expect(state.closePreferencesDialog).not.toHaveBeenCalled()

    root.querySelector<HTMLButtonElement>('[data-action="open-library-disable-modal"]')!.click()
    await vi.waitFor(() => expect(document.body.querySelector('[data-pref-confirm-body="disable"]')).toBeTruthy())
    document.body.querySelector<HTMLButtonElement>('[data-action="pref-modal-confirm"]')!.click()
    await vi.waitFor(() => expect(state.disable).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(state.toast.success).toHaveBeenCalledWith('影库已关闭，数据保留'))
    expect(state.closePreferencesDialog).toHaveBeenCalledTimes(1)
    expect(state.closePanel).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('drive'))
  })

  it('confirms before clearing library data, explains what is kept and resets to the library page', async () => {
    const root = await openPrefs()
    root.querySelector<HTMLButtonElement>('[data-action="open-library-clear-modal"]')!.click()
    await vi.waitFor(() => expect(document.body.querySelector('[data-pref-confirm-body="clear"]')).toBeTruthy())
    const body = document.body.querySelector('[data-pref-confirm-body="clear"]')!.textContent ?? ''
    expect(body).toContain('匹配记录 11 条')
    expect(body).toContain('扫描范围设置为默认')
    expect(body).toContain('不受影响')
    expect(body).toContain('115 网盘里的视频与字幕文件')
    document.body.querySelector<HTMLButtonElement>('[data-action="pref-modal-cancel"]')!.click()
    await nextTick()
    expect(state.clearLibraryData).not.toHaveBeenCalled()

    root.querySelector<HTMLButtonElement>('[data-action="open-library-clear-modal"]')!.click()
    await vi.waitFor(() => expect(document.body.querySelector('[data-pref-confirm-body="clear"]')).toBeTruthy())
    const clearing = createDeferred<void>()
    state.clearLibraryData.mockImplementationOnce(() => clearing.promise)
    document.body.querySelector<HTMLButtonElement>('[data-action="pref-modal-confirm"]')!.click()
    expect(state.clearLibraryData).toHaveBeenCalledTimes(1)
    clearing.resolve()
    await vi.waitFor(() => expect(state.toast.success).toHaveBeenCalledWith('影库数据已清空，网盘文件未受影响'))
    expect(state.closePreferencesDialog).toHaveBeenCalledTimes(1)
    expect(state.closePanel).toHaveBeenCalledTimes(1)
    expect(libraryUi.onboardingPreview).toBe(false)
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('library'))
  })

  it('reports failures when disabling or clearing fails and keeps the confirmation open for retry', async () => {
    const root = await openPrefs()
    state.disable.mockRejectedValueOnce(new Error('blocked'))
    root.querySelector<HTMLButtonElement>('[data-action="open-library-disable-modal"]')!.click()
    await vi.waitFor(() => expect(document.body.querySelector('[data-pref-confirm-body="disable"]')).toBeTruthy())
    document.body.querySelector<HTMLButtonElement>('[data-action="pref-modal-confirm"]')!.click()
    await vi.waitFor(() => expect(state.toast.error).toHaveBeenCalledWith('关闭影库失败，请重试'))
    expect(state.closePreferencesDialog).not.toHaveBeenCalled()
    expect(document.body.querySelector('[data-pref-confirm-body="disable"]')).toBeTruthy()

    document.body.querySelector<HTMLButtonElement>('[data-action="pref-modal-cancel"]')!.click()
    await nextTick()
    root.querySelector<HTMLButtonElement>('[data-action="open-library-disable-modal"]')!.click()
    await vi.waitFor(() => expect(document.body.querySelector('[data-pref-confirm-body="disable"]')).toBeTruthy())
    state.disable.mockRejectedValueOnce(new Error('账号信息尚未就绪，请稍后重试'))
    document.body.querySelector<HTMLButtonElement>('[data-action="pref-modal-confirm"]')!.click()
    await vi.waitFor(() => expect(state.toast.error).toHaveBeenCalledWith('账号信息尚未就绪，请稍后重试'))
    document.body.querySelector<HTMLButtonElement>('[data-action="pref-modal-cancel"]')!.click()
    await nextTick()

    root.querySelector<HTMLButtonElement>('[data-action="open-library-clear-modal"]')!.click()
    await vi.waitFor(() => expect(document.body.querySelector('[data-pref-confirm-body="clear"]')).toBeTruthy())
    state.clearLibraryData.mockRejectedValueOnce(new Error('blocked'))
    document.body.querySelector<HTMLButtonElement>('[data-action="pref-modal-confirm"]')!.click()
    await vi.waitFor(() => expect(state.toast.error).toHaveBeenCalledWith('清空影库数据失败，请重试'))
  })

  it('keeps the scope draft and shows a retryable error when saving the range fails', async () => {
    const root = await openPrefs({ scope: { mode: 'all', folders: [] } })
    root.querySelector<HTMLButtonElement>('[data-action="pref-scope-open"]')!.click()
    await nextTick()
    root.querySelector<HTMLInputElement>('[data-pref-scope-mode] input[value="folders"]')!.click()
    await nextTick()
    await vi.waitFor(() => expect(root.querySelector('[data-ml-folder-checkbox="100"]')).toBeTruthy())
    root.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="100"]')!.click()
    await nextTick()

    state.updateScope.mockRejectedValueOnce(new Error('所选目录已不可用，请重新选择目录。'))
    root.querySelector<HTMLButtonElement>('[data-action="pref-scope-save"]')!.click()
    await vi.waitFor(() => expect(root.querySelector('[data-pref-scope-error]')?.textContent).toBe('所选目录已不可用，请重新选择目录。'))
    expect(state.toast.error).toHaveBeenCalledWith('所选目录已不可用，请重新选择目录。')
    expect(root.querySelector('[data-pref-scope-title]')?.textContent).toBe('扫描范围')
    expect(root.querySelector('[data-pref-library-scope-summary]')).toBeNull()
    expect(root.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="100"]')!.checked).toBe(true)
    expect(root.querySelector<HTMLButtonElement>('[data-action="pref-scope-save"]')?.textContent).toContain('重试保存')

    state.updateScope.mockImplementationOnce((scope) => {
      state.snapshotRef!.scope = scope
      return Promise.resolve()
    })
    root.querySelector<HTMLButtonElement>('[data-action="pref-scope-save"]')!.click()
    await vi.waitFor(() => expect(root.querySelector('[data-pref-library-scope-summary]')?.textContent).toBe('已选 1 个目录'))
    expect(state.toast.success).toHaveBeenCalledWith('扫描范围已保存')
    expect(state.scopeSubpage?.value).toBe(false)
    await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('[data-action="pref-scope-open"]')))
  })

  it('keeps the saved scope and surfaces background rescan failures through the overview error path', async () => {
    const root = await openPrefs({ scope: { mode: 'all', folders: [] } })
    root.querySelector<HTMLButtonElement>('[data-action="pref-scope-open"]')!.click()
    await nextTick()
    root.querySelector<HTMLInputElement>('[data-pref-scope-mode] input[value="folders"]')!.click()
    await nextTick()
    await vi.waitFor(() => expect(root.querySelector('[data-ml-folder-checkbox="100"]')).toBeTruthy())
    root.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="100"]')!.click()
    await nextTick()

    const updating = createDeferred<void>()
    state.updateScope.mockImplementationOnce((scope) => {
      state.snapshotRef!.scope = scope
      return updating.promise
    })
    root.querySelector<HTMLButtonElement>('[data-action="pref-scope-save"]')!.click()
    await nextTick()
    expect(root.querySelector('[data-pref-library-scope]')).toBeTruthy()
    updating.resolve()
    await vi.waitFor(() => expect(root.querySelector('[data-pref-library-scope-summary]')?.textContent).toBe('已选 1 个目录'))
    expect(state.toast.success).toHaveBeenCalledWith('扫描范围已保存')

    state.snapshotRef!.error = { kind: 'network', message: '网盘暂时不可用，请稍后重试。' }
    state.snapshotRef!.indexPhase = 'error'
    await nextTick()
    expect(root.querySelector('[data-pref-scope-error]')).toBeNull()
    expect(root.querySelector('[data-pref-library-error]')?.textContent).toContain('网盘暂时不可用，请稍后重试。')
    expect(state.toast.error).not.toHaveBeenCalled()
    expect(state.snapshotRef!.scope).toEqual({
      mode: 'folders',
      folders: [{ cid: '100', name: '视频与字幕', path: '视频与字幕', ancestorIds: [], pathSegments: ['视频与字幕'] }],
    })
  })

  it('shows host sync errors in the overview with retry and scope adjustment actions', async () => {
    const root = await openPrefs({
      error: { kind: 'network', message: '暂时无法连接网盘，请稍后重试。' },
    })
    expect(root.querySelector('[data-pref-library-error]')?.textContent).toContain('暂时无法连接网盘，请稍后重试。')
    const retry = root.querySelector<HTMLButtonElement>('[data-action="pref-library-error-retry"]')!
    expect(retry.textContent).toContain('重试')
    retry.click()
    await vi.waitFor(() => expect(state.updateScope).toHaveBeenCalledWith({ mode: 'all', folders: [] }))
    await vi.waitFor(() => expect(state.toast.success).toHaveBeenCalledWith('已重新开始扫描'))

    state.snapshotRef!.error = { kind: 'folder_unavailable', message: '所选目录已不可用，请重新选择目录。' }
    await nextTick()
    const adjust = root.querySelector<HTMLButtonElement>('[data-action="pref-library-error-retry"]')!
    expect(adjust.textContent).toContain('调整范围')
    adjust.click()
    await nextTick()
    expect(root.querySelector('[data-pref-scope-title]')?.textContent).toBe('扫描范围')
    expect(state.updateScope).toHaveBeenCalledTimes(1)
  })

  it('tells the user an in-progress task continues when auto-match is turned off mid-run', async () => {
    const root = await openPrefs({ syncing: true, indexPhase: 'syncing_incremental' })
    root.querySelector<HTMLInputElement>('[data-pref-auto-match]')!.click()
    await nextTick()
    expect(state.autoMatch).toBe(false)
    expect(state.toast.success).toHaveBeenCalledWith('已关闭自动匹配新视频，当前任务会继续')
  })
})
