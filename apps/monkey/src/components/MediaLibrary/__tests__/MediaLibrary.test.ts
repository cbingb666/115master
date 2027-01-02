// @vitest-environment jsdom
import type { AuditQuery, AuditQueryResult, AuditRow, MediaRecordRow } from '@115master/media-library'
import type { ToastService } from '@115master/ui'
import type { Router } from 'vue-router'
import type { HostMediaLibrarySnapshot, LibraryScope } from '@/mediaLibrary'
import { createFileUid, createSourceId } from '@115master/file-index'
import { createMediaKey } from '@115master/media-library'
import { toastServiceKey } from '@115master/ui'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { MediaLibraryPanel } from '../index'

const mockState = {
  snapshot: null as unknown as HostMediaLibrarySnapshot,
  auditResult: null as unknown as AuditQueryResult,
  subfolders: new Map<string, Array<{ cid: string, parentId: string, name: string }>>(),
  enable: vi.fn(async (_scope?: LibraryScope) => {}),
  disable: vi.fn(async () => {}),
  updateScope: vi.fn(async () => {}),
  pauseBackground: vi.fn(async () => {}),
  resumeBackground: vi.fn(async () => {}),
  triggerIncrementalSync: vi.fn(async () => {}),
  retryItems: vi.fn(async () => 1),
  retryAllFailed: vi.fn(async () => 1),
  correctMatch: vi.fn(async (_fileUid: string, _change: MediaRecordRow | 'ignore' | 'restore') => {}),
  findLibraryMatches: vi.fn(async (_title: string, _year?: number): Promise<MediaRecordRow[]> => []),
  previewMatch: vi.fn(async (_fileUid: string, _title: string, _year: number | undefined, _signal: AbortSignal, _category?: string): Promise<MediaRecordRow> => {
    throw new Error('未找到候选。')
  }),
  clearLibraryData: vi.fn(async () => {}),
  openPreferences: vi.fn(),
  queryAudit: vi.fn(async (query: AuditQuery): Promise<AuditQueryResult> => {
    const keyword = query.keyword?.trim().toLowerCase() ?? ''
    const filtered = mockState.auditResult.rows.filter((row) => {
      if (query.status && query.status !== 'all' && row.status !== query.status)
        return false
      if (query.queue === 'manual' && (row.pendingRetry || row.retryNotBeforeMs !== undefined))
        return false
      if (query.queue && row.status !== 'failed' && row.status !== 'unmatched')
        return false
      if (!keyword)
        return true
      const haystack = [
        row.fileName,
        row.path ?? '',
        row.parsedIdentity.title ?? '',
        row.parsedIdentity.javCode ?? '',
        row.matchedTitle ?? '',
        row.failureReason ?? '',
        row.edition ?? '',
      ].join(' ').toLowerCase()
      return haystack.includes(keyword)
    })
    const offset = Math.max(0, Math.floor(query.offset || 0))
    const limit = Math.max(1, Math.floor(query.limit || 50))
    return {
      rows: filtered.slice(offset, offset + limit),
      total: filtered.length,
      counts: mockState.auditResult.counts,
      retryableFailed: query.status === 'failed' && keyword
        ? filtered.filter(row => !row.pendingRetry && row.retryNotBeforeMs === undefined).length
        : undefined,
    }
  }),
  toastInfo: vi.fn(),
  toastError: vi.fn(),
}

function makeAuditRow(nativeId: string, overrides: Partial<AuditRow> = {}): AuditRow {
  const sourceId = createSourceId('115', '100000001')
  return {
    fileUid: createFileUid(sourceId, nativeId),
    sourceId,
    parentNativeId: '10',
    fileName: `示例.${nativeId}.mkv`,
    presence: 'present',
    parsedIdentity: { category: 'movie', title: '示例', qualityTags: [], confidence: 'high' },
    status: 'matched',
    matchedTitle: '示例',
    matchedSource: '豆瓣',
    elapsedMs: 1200,
    scrapedAtMs: Number(nativeId) || 0,
    retryCount: 0,
    ...overrides,
  }
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeCounts(overrides: Partial<HostMediaLibrarySnapshot['counts']> = {}): HostMediaLibrarySnapshot['counts'] {
  return {
    totalFiles: 0,
    presentFiles: 0,
    missingFiles: 0,
    matched: 0,
    unmatched: 0,
    failed: 0,
    pending: 0,
    processed: 0,
    pendingRetry: 0,
    retrying: 0,
    ...overrides,
  }
}

function makeSnapshot(overrides: Partial<HostMediaLibrarySnapshot> = {}): HostMediaLibrarySnapshot {
  return {
    uid: '100000001',
    enabled: false,
    backgroundPaused: false,
    scope: { mode: 'all', folders: [] },
    indexPhase: 'idle',
    syncing: false,
    totalKnown: false,
    counts: {
      totalFiles: 0,
      presentFiles: 0,
      missingFiles: 0,
      matched: 0,
      unmatched: 0,
      failed: 0,
      pending: 0,
      processed: 0,
      pendingRetry: 0,
      retrying: 0,
    },
    hasPendingWork: false,
    activeSources: [],
    policyVersion: 1,
    isLeader: true,
    ...overrides,
  }
}

vi.mock('@/components/Preferences/dialog', async () => {
  const { ref } = await import('vue')
  return {
    usePreferencesDialog: () => mockState.openPreferences,
    usePreferencesDialogState: () => ({
      visible: ref(false),
      section: ref(null),
      preferPreviousRelease: ref(false),
    }),
  }
})

vi.mock('@/mediaLibrary', async () => {
  const { computed, shallowRef } = await import('vue')
  const { computeMediaLibraryPercent, deriveMediaLibraryDisplayState } = await import('@115master/media-library')
  const { defineStore } = await import('pinia')

  const useMediaLibraryStore = defineStore('mediaLibrary', () => {
    const snapshot = shallowRef<HostMediaLibrarySnapshot>(mockState.snapshot)
    const panelOpen = shallowRef(false)
    const panelView = shallowRef<'home' | 'scope' | 'pick' | 'results'>('home')
    const enabling = shallowRef(false)
    const returnFocusTarget = shallowRef<HTMLElement | null>(null)
    const recordRevision = shallowRef(0)
    const matchEditor = shallowRef<{ fileUid: string, fileName: string, title?: string, year?: number, trigger: HTMLElement }>()

    const displayState = computed(() => deriveMediaLibraryDisplayState(snapshot.value))
    const percent = computed(() =>
      snapshot.value.indexPhase === 'scanning_full'
        ? undefined
        : computeMediaLibraryPercent(snapshot.value),
    )

    return {
      snapshot,
      panelOpen,
      enabling,
      panelView,
      returnFocusTarget,
      recordRevision,
      matchEditor,
      displayState,
      percent,
      isEnabled: computed(() => snapshot.value.enabled),
      openPanel(view: 'home' | 'scope' | 'pick' | 'results' = 'home', trigger?: HTMLElement | null) {
        if (trigger)
          returnFocusTarget.value = trigger
        panelView.value = view
        panelOpen.value = true
      },
      closePanel() {
        panelOpen.value = false
        panelView.value = 'home'
      },
      setPanelView(view: 'home' | 'scope' | 'pick' | 'results') {
        panelView.value = view
      },
      setScopeDraft: (scope: LibraryScope) => snapshot.value.scope = scope,
      enable: async (scope?: LibraryScope) => {
        enabling.value = true
        try {
          return await mockState.enable(scope)
        }
        finally {
          enabling.value = false
        }
      },
      disable: mockState.disable,
      updateScope: mockState.updateScope,
      pauseBackground: mockState.pauseBackground,
      resumeBackground: mockState.resumeBackground,
      triggerIncrementalSync: mockState.triggerIncrementalSync,
      retryItems: mockState.retryItems,
      retryAllFailed: mockState.retryAllFailed,
      correctMatch: mockState.correctMatch,
      findLibraryMatches: mockState.findLibraryMatches,
      getMatchFileContext: async () => undefined,
      previewMatchCandidates: async (...args: Parameters<typeof mockState.previewMatch>) => [await mockState.previewMatch(...args)],
      clearLibraryData: mockState.clearLibraryData,
      queryAudit: mockState.queryAudit,
      listSubfolders: vi.fn(async (cid: string) => mockState.subfolders.get(cid) ?? []),
    }
  })

  return { useMediaLibraryStore }
})

describe('mediaLibrary UI components', () => {
  let host: HTMLDivElement
  let pinia: ReturnType<typeof createPinia>
  let router: Router
  let unmount: (() => void) | undefined

  beforeEach(() => {
    vi.clearAllMocks()
    pinia = createPinia()
    setActivePinia(pinia)
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { render: () => null } },
        { path: '/drive/:area?/:cid?', name: 'drive', component: { render: () => null } },
        { path: '/library', name: 'library', component: { render: () => null } },
        { path: '/library/film/:mediaKey', name: 'library-film', component: { render: () => null } },
      ],
    })
    host = document.createElement('div')
    document.body.appendChild(host)
    mockState.snapshot = makeSnapshot()
    mockState.subfolders = new Map([
      ['0', [
        { cid: '10', parentId: '0', name: '电影' },
        { cid: '20', parentId: '0', name: '剧集' },
      ]],
      ['10', [
        { cid: '11', parentId: '10', name: '科幻' },
        { cid: '12', parentId: '10', name: '纪录片' },
      ]],
      ['20', []],
    ])
    const sourceId = createSourceId('115', '100000001')
    mockState.auditResult = {
      counts: { totalFiles: 3, presentFiles: 3, missingFiles: 0, matched: 1, unmatched: 1, failed: 1, pending: 0, processed: 3, pendingRetry: 0, retrying: 0 },
      total: 3,
      rows: [
        {
          fileUid: createFileUid(sourceId, '1'),
          sourceId,
          parentNativeId: '10',
          fileName: '庆余年.S01E02.1080P.mkv',
          presence: 'present',
          parsedIdentity: { category: 'tv_episode', title: '庆余年', season: 1, episode: 2, qualityTags: ['1080P'], confidence: 'high' },
          status: 'matched',
          matchedTitle: '庆余年',
          matchedSource: 'JustWatch',
          elapsedMs: 1200,
          scrapedAtMs: 300,
          retryCount: 0,
        },
        {
          fileUid: createFileUid(sourceId, '2'),
          sourceId,
          parentNativeId: '10',
          fileName: 'IMG_20250101.mp4',
          presence: 'present',
          parsedIdentity: { category: 'unknown', qualityTags: [], confidence: 'low' },
          status: 'unmatched',
          failureReason: '未识别出影片名称或番号',
          elapsedMs: 0,
          scrapedAtMs: 200,
          retryCount: 0,
        },
        {
          fileUid: createFileUid(sourceId, '3'),
          sourceId,
          parentNativeId: '10',
          fileName: '星际穿越.2014.4K.mkv',
          presence: 'present',
          parsedIdentity: { category: 'movie', title: '星际穿越', year: 2014, qualityTags: ['4K'], confidence: 'high' },
          status: 'failed',
          matchedSource: '豆瓣',
          failureReason: '豆瓣限流冷却中',
          elapsedMs: 2400,
          scrapedAtMs: 100,
          retryCount: 1,
        },
      ],
    }
  })

  afterEach(() => {
    unmount?.()
    host.remove()
    vi.unstubAllGlobals()
  })

  async function mountBoth(initialPath = '/') {
    const app = createApp({
      render: () => h('div', [h(MediaLibraryPanel)]),
    })
    app.use(pinia)
    app.use(router)
    app.provide(toastServiceKey, {
      info: mockState.toastInfo,
      error: mockState.toastError,
    } as unknown as ToastService)
    if (initialPath !== '/') {
      await router.push(initialPath)
      await router.isReady()
      app.mount(host)
    }
    else {
      app.mount(host)
      await router.push('/')
      await router.isReady()
    }
    unmount = () => app.unmount()
  }

  it('opens first-time onboarding from an unopened snapshot without auto-starting', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.openPanel('home')
    await nextTick()

    expect(mockState.enable).not.toHaveBeenCalled()
    expect(host.querySelector('[data-ml-view="first"]')?.textContent).toContain('开启影库')
    expect(host.querySelector('[data-ml-view="first"]')?.textContent).toContain('开启后会扫描网盘视频，自动匹配海报与简介')
    const illustration = host.querySelector('[data-ml-empty-art]')
    expect(illustration?.getAttribute('aria-hidden')).toBe('true')
    expect(illustration?.querySelector('svg')).toBeTruthy()
  })

  it('merges parent/child folders in folder picker, disables confirm when empty, and restores scope on back', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    useMediaLibraryStore().openPanel('home')
    await nextTick()

    const foldersRadio = host.querySelector<HTMLInputElement>('[data-ml-scope-choice] input[value="folders"]')!
    foldersRadio.click()
    await nextTick()
    await vi.waitFor(() => expect(host.querySelector('[data-ml-folder-row="10"]')).toBeTruthy())

    const confirmBtn = host.querySelector<HTMLButtonElement>('[data-ml-folder-confirm]')!
    expect(confirmBtn.disabled).toBe(true)

    const body = host.querySelector<HTMLElement>('.ml-body')!
    body.style.overflowY = 'auto'
    body.scrollTop = 360
    host.querySelector<HTMLButtonElement>('[data-ml-folder-enter="10"]')!.click()
    await vi.waitFor(() => expect(host.querySelector('[data-ml-folder-checkbox="11"]')).toBeTruthy())
    body.scrollTop = 15
    const sciFiCheckbox = host.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="11"]')!
    sciFiCheckbox.click()
    await nextTick()
    expect(host.querySelector('[data-ml-selected-count]')?.textContent).toBe('已选 1 个目录')

    host.querySelector<HTMLButtonElement>('[data-ml-folder-up]')!.click()
    await vi.waitFor(() => expect(host.querySelector('[data-ml-folder-checkbox="10"]')).toBeTruthy())
    expect(body.scrollTop).toBe(360)
    host.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="10"]')!.click()
    await nextTick()
    expect(host.querySelector('[data-ml-selected-count]')?.textContent).toBe('已选 1 个目录')

    host.querySelector<HTMLButtonElement>('[data-ml-folder-enter="10"]')!.click()
    await vi.waitFor(() => expect(host.querySelector('[data-ml-folder-checkbox="11"]')).toBeTruthy())
    const inheritedCheckbox = host.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="11"]')!
    expect(inheritedCheckbox.checked).toBe(true)
    expect(inheritedCheckbox.disabled).toBe(true)

    host.querySelector<HTMLButtonElement>('[data-ml-folder-confirm]')!.click()
    await nextTick()
    host.querySelector<HTMLButtonElement>('[data-ml-enable-btn]')!.click()
    await nextTick()
    expect(mockState.enable).toHaveBeenCalledWith({
      mode: 'folders',
      folders: [{ cid: '10', name: '电影', path: '电影', ancestorIds: [], pathSegments: ['电影'] }],
    })
  })

  it('shows loading while enabling and surfaces enable failures instead of silently ignoring the click', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    useMediaLibraryStore().openPanel('home')
    await nextTick()

    const pending = createDeferred<void>()
    mockState.enable.mockImplementationOnce(() => pending.promise)
    host.querySelector<HTMLButtonElement>('[data-ml-enable-btn]')!.click()
    await nextTick()

    expect(host.querySelector('[data-ml-view="enabling"]')?.textContent).toContain('正在开启影库')
    expect(host.querySelector('[data-ml-view="first"]')).toBeNull()

    pending.reject(new Error('账号信息尚未就绪，请稍后重试'))
    await vi.waitFor(() => expect(host.querySelector('[data-ml-enable-error]')?.textContent).toBe('账号信息尚未就绪，请稍后重试'))
    expect(host.querySelector('[data-ml-view="enabling"]')).toBeNull()
    expect(host.querySelector<HTMLButtonElement>('[data-ml-enable-btn]')!.disabled).toBe(false)

    // 切换扫描范围时清除旧错误；非中文技术错误以通用提示兜底
    host.querySelector<HTMLInputElement>('[data-ml-scope-choice] input[value="folders"]')!.click()
    await nextTick()
    expect(host.querySelector('[data-ml-enable-error]')).toBeNull()
    host.querySelector<HTMLButtonElement>('[data-ml-back-btn]')!.click()
    await nextTick()

    expect(host.querySelector<HTMLButtonElement>('[data-ml-enable-btn]')!.disabled).toBe(true)
    host.querySelector<HTMLInputElement>('[data-ml-scope-choice] input[value="all"]')!.click()
    await nextTick()
    mockState.enable.mockRejectedValueOnce(new Error('Failed to open IndexedDB'))
    host.querySelector<HTMLButtonElement>('[data-ml-enable-btn]')!.click()
    await vi.waitFor(() => expect(host.querySelector('[data-ml-enable-error]')?.textContent).toBe('开启影库失败，请稍后重试'))
  })

  it('displays 4-tab audit records and shows retry button only on failed tab', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: mockState.auditResult.counts,
      lastSyncAt: Date.now(),
    })
    store.openPanel('home')
    await nextTick()

    host.querySelector<HTMLButtonElement>('[data-ml-results-btn]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(3))

    expect(host.querySelector('[data-ml-retry-failed]')).toBeNull()
    expect(host.querySelector('[data-ml-audit-row="1"]')?.textContent).toContain('庆余年 S01E02')
    expect(host.querySelector('[data-ml-audit-row="1"]')?.textContent).toContain('剧集 · JustWatch')
    expect(host.querySelector('[data-ml-audit-row="2"]')?.textContent).toContain('未识别片名')
    expect(host.querySelector('[data-ml-audit-row="2"]')?.textContent).toContain('可在「更正匹配」中输入片名或番号。')
    expect(host.querySelector('[data-ml-audit-row="2"]')?.textContent).toContain('定位文件')

    host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="failed"]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(1))
    const retryBtn = host.querySelector<HTMLButtonElement>('[data-ml-retry-failed]')!
    expect(retryBtn).toBeTruthy()
    retryBtn.click()
    await vi.waitFor(() => expect(mockState.retryAllFailed).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(mockState.toastInfo).toHaveBeenCalledWith('已重新加入匹配队列 1 项'))
  })

  it('renders in-flight results during frequent updates but never shows a previous filter', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts })
    let finishFirst!: (result: AuditQueryResult) => void
    let finishRefresh!: (result: AuditQueryResult) => void
    mockState.queryAudit
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve }))
      .mockImplementationOnce(() => new Promise((resolve) => { finishRefresh = resolve }))
    vi.useFakeTimers()
    try {
      store.openPanel('results')
      await nextTick()
      for (let i = 0; i < 3; i++) {
        store.recordRevision++
        await nextTick()
        await vi.advanceTimersByTimeAsync(120)
      }
      expect(mockState.queryAudit).toHaveBeenCalledTimes(1)
      finishFirst(mockState.auditResult)
      await vi.advanceTimersByTimeAsync(0)
      expect(host.querySelectorAll('[data-ml-audit-row]')).toHaveLength(3)
      expect(mockState.queryAudit).toHaveBeenCalledTimes(2)
      host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="failed"]')!.click()
      await nextTick()
      expect(host.querySelectorAll('[data-ml-audit-row]')).toHaveLength(0)
      finishRefresh(mockState.auditResult)
      await vi.advanceTimersByTimeAsync(0)
      expect(host.querySelectorAll('[data-ml-audit-row]')).toHaveLength(1)
      expect(host.querySelector('[data-ml-audit-row="3"]')).toBeTruthy()
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('shows per-tab counts that include pending in 全部 and match the filtered rows', async () => {
    const rows = [
      makeAuditRow('1', { status: 'matched' }),
      makeAuditRow('2', { status: 'matched' }),
      makeAuditRow('3', { status: 'unmatched', parsedIdentity: { category: 'unknown', qualityTags: [], confidence: 'low' } }),
      makeAuditRow('4', { status: 'failed', failureReason: '豆瓣限流冷却中' }),
      makeAuditRow('5', { status: 'pending' }),
      makeAuditRow('6', { status: 'pending' }),
    ]
    mockState.auditResult = {
      rows,
      total: rows.length,
      counts: { totalFiles: 6, presentFiles: 6, missingFiles: 0, matched: 2, unmatched: 1, failed: 1, pending: 2, processed: 4, pendingRetry: 0, retrying: 0 },
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts, lastSyncAt: Date.now() })
    store.openPanel('home')
    await nextTick()
    host.querySelector<HTMLButtonElement>('[data-ml-results-btn]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(6))

    const tabs = [
      { value: 'all', label: '全部', count: 6 },
      { value: 'matched', label: '已匹配', count: 2 },
      { value: 'unmatched', label: '未匹配', count: 1 },
      { value: 'failed', label: '失败', count: 1 },
    ] as const
    for (const tab of tabs) {
      const input = host.querySelector<HTMLInputElement>(`[data-ml-audit-tabs] input[value="${tab.value}"]`)!
      expect(input.getAttribute('aria-label')).toContain(tab.label)
      const option = input.closest('label')!.querySelector('.ui-segmented__option')!
      expect(option.querySelector('.ml-audit-tab__label')?.textContent).toBe(tab.label)
      expect(host.querySelector(`[data-ml-audit-count="${tab.value}"]`)?.textContent).toBe(String(tab.count))
    }

    for (const tab of [...tabs.slice(1), tabs[0]!]) {
      host.querySelector<HTMLInputElement>(`[data-ml-audit-tabs] input[value="${tab.value}"]`)!.click()
      await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(tab.count))
    }
    expect(mockState.queryAudit).toHaveBeenCalledWith(expect.objectContaining({
      presence: 'present',
      status: 'all',
    }))
  })

  it('opens the located file directory on row click, Enter and Space', async () => {
    mockState.auditResult = {
      rows: [
        makeAuditRow('1', { parentNativeId: '10' }),
        makeAuditRow('2', { parentNativeId: '20' }),
        makeAuditRow('3', { parentNativeId: '30' }),
      ],
      total: 3,
      counts: { totalFiles: 3, presentFiles: 3, missingFiles: 0, matched: 3, unmatched: 0, failed: 0, pending: 0, processed: 3, pendingRetry: 0, retrying: 0 },
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts, lastSyncAt: Date.now() })
    store.openPanel('home')
    await nextTick()
    host.querySelector<HTMLButtonElement>('[data-ml-results-btn]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(3))

    const first = host.querySelector<HTMLElement>('[data-ml-audit-row="1"]')!
    expect(first.getAttribute('role')).toBe('button')
    expect(first.getAttribute('tabindex')).toBe('0')
    first.click()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/10'))
    expect(router.currentRoute.value.query.locate).toBe('1')
    expect(store.panelOpen).toBe(false)

    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelector('[data-ml-audit-row="2"]')).toBeTruthy())
    const second = host.querySelector<HTMLElement>('[data-ml-audit-row="2"]')!
    second.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/20'))
    expect(router.currentRoute.value.query.locate).toBe('2')
    expect(store.panelOpen).toBe(false)

    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelector('[data-ml-audit-row="3"]')).toBeTruthy())
    const third = host.querySelector<HTMLElement>('[data-ml-audit-row="3"]')!
    const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
    third.dispatchEvent(space)
    expect(space.defaultPrevented).toBe(true)
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/30'))
    expect(router.currentRoute.value.query.locate).toBe('3')
    expect(store.panelOpen).toBe(false)
  })

  it('keeps the filename selectable and skips navigation while text is selected', async () => {
    mockState.auditResult = {
      rows: [makeAuditRow('1')],
      total: 1,
      counts: { totalFiles: 1, presentFiles: 1, missingFiles: 0, matched: 1, unmatched: 0, failed: 0, pending: 0, processed: 1, pendingRetry: 0, retrying: 0 },
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts, lastSyncAt: Date.now() })
    store.openPanel('home')
    await nextTick()
    host.querySelector<HTMLButtonElement>('[data-ml-results-btn]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(1))

    const row = host.querySelector<HTMLElement>('[data-ml-audit-row="1"]')!
    const filename = row.querySelector('.select-text')!
    const selection = {
      isCollapsed: false,
      toString: () => filename.textContent ?? '',
      anchorNode: filename.firstChild,
    } as unknown as Selection
    const getSelection = vi.spyOn(window, 'getSelection').mockReturnValue(selection)
    const beforeUrl = router.currentRoute.value.fullPath
    row.click()
    await nextTick()
    expect(router.currentRoute.value.fullPath).toBe(beforeUrl)
    expect(store.panelOpen).toBe(true)
    getSelection.mockRestore()

    row.click()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/10'))
    expect(router.currentRoute.value.query.locate).toBe('1')
  })

  it('does not navigate and explains why when a row lacks a safe locate target', async () => {
    const sourceId = createSourceId('115', '100000001')
    const invalidUid = createFileUid(sourceId, 'abc')
    mockState.auditResult = {
      rows: [
        makeAuditRow('1', { parentNativeId: null, fileName: '无目录.mkv' }),
        makeAuditRow('2', { parentNativeId: 'not-a-dir', fileName: '异常目录.mkv' }),
        makeAuditRow('3', { presence: 'missing', fileName: '已删除.mkv' }),
        makeAuditRow('4', { fileUid: invalidUid, fileName: '异常文件.mkv' }),
      ],
      total: 4,
      counts: { totalFiles: 4, presentFiles: 3, missingFiles: 1, matched: 4, unmatched: 0, failed: 0, pending: 0, processed: 4, pendingRetry: 0, retrying: 0 },
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts, lastSyncAt: Date.now() })
    store.openPanel('home')
    await nextTick()
    host.querySelector<HTMLButtonElement>('[data-ml-results-btn]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(4))

    const row1 = host.querySelector<HTMLElement>('[data-ml-audit-row="1"]')!
    expect(row1.getAttribute('aria-disabled')).toBe('true')
    expect(row1.getAttribute('data-ml-audit-locatable')).toBe('false')
    expect(row1.querySelector('.select-text')?.textContent).toBe('无目录.mkv')
    expect(row1.querySelector('[data-ml-audit-locate-hint]')?.textContent).toBe('无法确认文件所在目录')
    expect(host.querySelector('[data-ml-audit-row="2"] [data-ml-audit-locate-hint]')?.textContent).toBe('无法确认文件所在目录')
    expect(host.querySelector('[data-ml-audit-row="3"] [data-ml-audit-locate-hint]')?.textContent).toBe('文件已不存在，无法定位')
    expect(host.querySelector(`[data-ml-audit-row="${invalidUid}"] [data-ml-audit-locate-hint]`)?.textContent).toBe('无法识别文件位置')

    const before = router.currentRoute.value.fullPath
    row1.click()
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    row1.dispatchEvent(enter)
    host.querySelector<HTMLElement>('[data-ml-audit-row="3"]')!.click()
    await nextTick()
    expect(enter.defaultPrevented).toBe(true)
    expect(router.currentRoute.value.fullPath).toBe(before)
    expect(store.panelOpen).toBe(true)
    expect(mockState.toastInfo).toHaveBeenCalledWith('无法确认文件所在目录')
    expect(mockState.toastInfo).toHaveBeenCalledWith('文件已不存在，无法定位')
  })

  it('ignores repeated pause and retry clicks while the action is pending', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    const buildingCounts = { totalFiles: 10, presentFiles: 10, missingFiles: 0, matched: 5, unmatched: 0, failed: 0, pending: 5, processed: 5, pendingRetry: 0, retrying: 0 }
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: buildingCounts,
      lastSyncAt: Date.now(),
    })
    store.openPanel('home')
    await nextTick()
    const pause = createDeferred<void>()
    mockState.pauseBackground.mockImplementationOnce(() => pause.promise)
    const pauseBtn = host.querySelector<HTMLButtonElement>('[data-ml-pause-btn]')!
    pauseBtn.click()
    pauseBtn.click()
    expect(mockState.pauseBackground).toHaveBeenCalledTimes(1)
    await nextTick()
    expect(pauseBtn.disabled).toBe(true)
    pause.resolve()
    await vi.waitFor(() => expect(pauseBtn.disabled).toBe(false))
    pauseBtn.click()
    await vi.waitFor(() => expect(mockState.pauseBackground).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(pauseBtn.disabled).toBe(false))

    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: buildingCounts,
      error: { kind: 'network', message: '网络异常' },
      lastSyncAt: Date.now(),
    })
    await nextTick()
    const resume = createDeferred<void>()
    mockState.resumeBackground.mockImplementationOnce(() => resume.promise)
    const retryBtn = host.querySelector<HTMLButtonElement>('[data-ml-retry-btn]')!
    retryBtn.click()
    retryBtn.click()
    expect(mockState.resumeBackground).toHaveBeenCalledTimes(1)
    resume.resolve()
    await vi.waitFor(() => expect(retryBtn.disabled).toBe(false))
  })

  it('opens ready actions for immediate sync and closing the panel', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    const counts = { totalFiles: 2, presentFiles: 2, missingFiles: 0, matched: 2, unmatched: 0, failed: 0, pending: 0, processed: 2, pendingRetry: 0, retrying: 0 }
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts, lastSyncAt: Date.now() })
    store.openPanel('home')
    await nextTick()

    const sync = createDeferred<void>()
    mockState.triggerIncrementalSync.mockImplementationOnce(() => sync.promise)
    const syncBtn = host.querySelector<HTMLButtonElement>('[data-ml-sync-now-btn]')!
    expect(syncBtn).toBeTruthy()
    expect(host.querySelector('[data-ml-close-btn]')).toBeTruthy()
    syncBtn.click()
    syncBtn.click()
    expect(mockState.triggerIncrementalSync).toHaveBeenCalledTimes(1)
    expect(mockState.triggerIncrementalSync).toHaveBeenCalledWith({ reason: 'manual' })
    expect(mockState.toastInfo).not.toHaveBeenCalled()
    await nextTick()
    expect(syncBtn.disabled).toBe(true)
    sync.resolve()
    await vi.waitFor(() => expect(syncBtn.disabled).toBe(false))

    host.querySelector<HTMLButtonElement>('[data-ml-close-btn]')!.click()
    expect(store.panelOpen).toBe(false)
  })

  it('syncs the scope draft back to preserved folders when a remote clear disables the library', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    const folderScope = { mode: 'folders' as const, folders: [{ cid: '10', name: '电影' }] }
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      scope: folderScope,
      counts: { totalFiles: 2, presentFiles: 2, missingFiles: 0, matched: 2, unmatched: 0, failed: 0, pending: 0, processed: 2, pendingRetry: 0, retrying: 0 },
      lastSyncAt: Date.now(),
    })
    store.openPanel('scope')
    await nextTick()
    host.querySelector<HTMLInputElement>('[data-ml-scope-choice] input[value="all"]')!.click()
    await nextTick()
    expect(host.querySelector<HTMLInputElement>('[data-ml-scope-choice] input[value="all"]')!.checked).toBe(true)

    store.snapshot = makeSnapshot({
      enabled: false,
      scope: folderScope,
      counts: { totalFiles: 0, presentFiles: 0, missingFiles: 0, matched: 0, unmatched: 0, failed: 0, pending: 0, processed: 0, pendingRetry: 0, retrying: 0 },
    })
    await nextTick()
    expect(host.querySelector<HTMLInputElement>('[data-ml-scope-choice] input[value="folders"]')!.checked).toBe(true)
    expect(host.querySelector('[data-ml-pick-folders]')?.textContent).toContain('电影')
  })

  it('leaves disable and clear to library preferences and links to them from the panel', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: { totalFiles: 2, presentFiles: 2, missingFiles: 0, matched: 2, unmatched: 0, failed: 0, pending: 0, processed: 2, pendingRetry: 0, retrying: 0 },
      lastSyncAt: Date.now(),
    })
    store.openPanel('scope')
    await nextTick()
    expect(host.querySelector('[data-ml-disable-btn]')).toBeNull()
    expect(host.querySelector('[data-ml-clear-btn]')).toBeNull()
    host.querySelector<HTMLButtonElement>('[data-ml-prefs-link]')!.click()
    expect(mockState.openPreferences).toHaveBeenCalledWith(['library'])
    expect(mockState.disable).not.toHaveBeenCalled()
    expect(mockState.clearLibraryData).not.toHaveBeenCalled()
  })

  it('retries a single failed row without opening its locate target', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: mockState.auditResult.counts,
      lastSyncAt: Date.now(),
    })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelector('[data-ml-audit-row="3"]')).toBeTruthy())
    const retryBtn = host.querySelector<HTMLButtonElement>('[data-ml-retry-row="3"]')!
    expect(retryBtn).toBeTruthy()
    retryBtn.click()
    await vi.waitFor(() => expect(mockState.retryItems).toHaveBeenCalledTimes(1))
    const sourceId = createSourceId('115', '100000001')
    expect(mockState.retryItems).toHaveBeenCalledWith([createFileUid(sourceId, '3')])
    await vi.waitFor(() => expect(mockState.toastInfo).toHaveBeenCalledWith('已重新加入匹配队列'))
    expect(router.currentRoute.value.path).toBe('/')
    expect(store.panelOpen).toBe(true)
  })

  it('opens matched rows in film detail and locates unmatched rows with a return path', async () => {
    mockState.auditResult = {
      rows: [
        makeAuditRow('1', { status: 'matched', mediaKey: 'douban:mock_interstellar' as AuditRow['mediaKey'] }),
        makeAuditRow('2', {
          status: 'unmatched',
          mediaKey: undefined,
          parsedIdentity: { category: 'unknown', qualityTags: [], confidence: 'low' },
          parentNativeId: '20',
        }),
      ],
      total: 2,
      counts: { totalFiles: 2, presentFiles: 2, missingFiles: 0, matched: 1, unmatched: 1, failed: 0, pending: 0, processed: 2, pendingRetry: 0, retrying: 0 },
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts, lastSyncAt: Date.now() })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(2))

    const matched = host.querySelector<HTMLElement>('[data-ml-audit-row="1"]')!
    expect(matched.getAttribute('data-ml-audit-action')).toBe('detail')
    matched.click()
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('library-film'))
    const params = router.currentRoute.value.params
    expect('mediaKey' in params ? params.mediaKey : undefined).toBe('douban:mock_interstellar')
    expect(store.panelOpen).toBe(false)

    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelector('[data-ml-audit-row="2"]')).toBeTruthy())
    const unmatched = host.querySelector<HTMLElement>('[data-ml-audit-row="2"]')!
    expect(unmatched.getAttribute('data-ml-audit-action')).toBe('locate')
    const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
    unmatched.dispatchEvent(space)
    expect(space.defaultPrevented).toBe(true)
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/20'))
    expect(router.currentRoute.value.query).toEqual({
      locate: '2',
      from: 'library',
      return: '/library/film/douban:mock_interstellar?from=/?panel=results&panel=results',
    })
    expect(store.panelOpen).toBe(false)
    await router.push(router.currentRoute.value.query.return as string)
    await vi.waitFor(() => expect(store.panelView).toBe('results'))
    expect(store.panelOpen).toBe(true)
  })

  it('shows the current film and original filename after manually matching an unrecognized file', async () => {
    mockState.auditResult = {
      rows: [makeAuditRow('2', {
        fileName: 'IMG_20250101.mp4',
        mediaKey: createMediaKey('tmdb:123'),
        matchedTitle: '星际穿越',
        matchedYear: 2014,
        parsedIdentity: { category: 'unknown', qualityTags: [], confidence: 'low' },
        overrideMode: 'pinned_media',
      })],
      total: 1,
      counts: makeCounts({ totalFiles: 1, presentFiles: 1, matched: 1, processed: 1 }),
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelector('[data-ml-audit-row="2"]')).toBeTruthy())

    const row = host.querySelector('[data-ml-audit-row="2"]')!
    expect(row.textContent).toContain('星际穿越 (2014)')
    expect(row.textContent).toContain('IMG_20250101.mp4')
    expect(row.textContent).toContain('打开影片详情')
    expect(row.textContent).not.toContain('未识别片名')
  })

  it('prefills an identified code and uses the replacement text for subsequent online queries', async () => {
    const row = makeAuditRow('2', {
      fileName: 'DEMO-001 影片信息演示.mp4',
      matchedTitle: '夜色信号',
      matchedYear: 2024,
      mediaKey: createMediaKey('jav:DEMO-001'),
      parsedIdentity: { category: 'jav_code', javCode: 'DEMO-001', qualityTags: [], confidence: 'high' },
    })
    mockState.auditResult = {
      rows: [row],
      total: 1,
      counts: makeCounts({ totalFiles: 1, presentFiles: 1, matched: 1, processed: 1 }),
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelector('[data-ml-correct="2"]')).toBeTruthy())
    host.querySelector<HTMLButtonElement>('[data-ml-correct="2"]')!.click()
    await nextTick()
    const editor = host.querySelector('[data-ml-editor]')!
    const title = editor.querySelector<HTMLInputElement>('[data-ml-edit-title]')!
    const submit = editor.querySelector<HTMLButtonElement>('[type="submit"]')!
    expect(title.value).toBe('DEMO-001')
    submit.click()
    await vi.waitFor(() => expect(editor.querySelector('[role="alert"]')?.textContent).toBe('未找到候选。'))
    expect(mockState.previewMatch).toHaveBeenLastCalledWith(row.fileUid, 'DEMO-001', 2024, expect.any(AbortSignal), undefined)

    title.value = '新片名'
    title.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(editor.querySelector('option:checked')?.textContent).toBe('自动（电影）')
    submit.click()
    expect(mockState.previewMatch).toHaveBeenLastCalledWith(row.fileUid, '新片名', 2024, expect.any(AbortSignal), undefined)
  })

  it('requires a choice among existing films and saves the selected film to the original file', async () => {
    const film: MediaRecordRow = {
      mediaKey: createMediaKey('tmdb:123'),
      mediaType: 'movie',
      title: '海上来信',
      year: 2006,
      aliases: [],
      ids: {},
      genres: [],
      tags: [],
      countries: [],
      languages: [],
      ratings: [],
      directors: [],
      actors: [],
      actorNames: [],
      stills: [],
      sources: ['TMDB'],
      schemaVersion: 1,
      scrapedAtMs: 0,
      updatedAtMs: 0,
    }
    const chosen: MediaRecordRow = { ...film, mediaKey: createMediaKey('tmdb:456'), mediaType: 'tv', year: 2024 }
    const coded: MediaRecordRow = { ...film, mediaKey: createMediaKey('jav:DEMO-007'), mediaType: 'jav', ids: { javCode: 'DEMO-007' } }
    const matches = [film, chosen, coded]
    mockState.findLibraryMatches.mockResolvedValueOnce(matches).mockResolvedValueOnce(matches)
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelector('[data-ml-correct="2"]')).toBeTruthy())
    const trigger = host.querySelector<HTMLButtonElement>('[data-ml-correct="2"]')!
    trigger.click()
    await nextTick()
    const editor = host.querySelector<HTMLElement>('[data-ml-editor]')!
    const findButton = (text: string) => Array.from(editor.querySelectorAll('button')).find(button => button.textContent?.trim() === text)!
    const title = editor.querySelector<HTMLInputElement>('[data-ml-edit-title]')!
    title.value = '海上来信'
    title.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    findButton('从影库选片').click()
    await vi.waitFor(() => expect(editor.querySelectorAll('[data-ml-candidate]')).toHaveLength(3))
    expect(editor.textContent).toContain('电影 · 2006')
    expect(editor.textContent).toContain('剧集 · 2024')
    expect(editor.textContent).toContain('番号 · DEMO-007')
    expect(document.activeElement?.textContent).toBe('选择影库影片')
    expect(findButton('保存匹配').disabled).toBe(true)
    findButton('修改查询').click()
    await nextTick()
    expect(document.activeElement).toBe(editor.querySelector('[data-ml-edit-title]'))
    expect(editor.querySelector<HTMLInputElement>('[data-ml-edit-title]')?.value).toBe('海上来信')

    findButton('从影库选片').click()
    await vi.waitFor(() => expect(editor.querySelectorAll('[data-ml-candidate]')).toHaveLength(3))
    const second = Array.from(editor.querySelectorAll('[data-ml-candidate]')).find(label => label.textContent?.includes('2024'))!
    second.querySelector('input')!.click()
    await nextTick()
    findButton('保存匹配').click()
    await vi.waitFor(() => expect(host.querySelector('[data-ml-editor]')).toBeNull())
    expect(mockState.correctMatch).toHaveBeenCalledExactlyOnceWith(mockState.auditResult.rows[1]!.fileUid, chosen)
    expect(document.activeElement).toBe(trigger)
  })

  it('re-queries and replaces stale audit rows when the active account changes', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    const firstSource = createSourceId('115', '100000001')
    mockState.auditResult = {
      rows: [makeAuditRow('1', { fileUid: createFileUid(firstSource, '1') })],
      total: 1,
      counts: { totalFiles: 1, presentFiles: 1, missingFiles: 0, matched: 1, unmatched: 0, failed: 0, pending: 0, processed: 1, pendingRetry: 0, retrying: 0 },
    }
    store.snapshot = makeSnapshot({
      uid: '100000001',
      enabled: true,
      totalKnown: true,
      counts: mockState.auditResult.counts,
      lastSyncAt: Date.now(),
    })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelector('[data-ml-audit-row="1"]')).toBeTruthy())

    const secondSource = createSourceId('115', '200000002')
    mockState.auditResult = {
      rows: [makeAuditRow('9', {
        fileUid: createFileUid(secondSource, '9'),
        sourceId: secondSource,
        fileName: '新账号.mkv',
      })],
      total: 1,
      counts: { totalFiles: 1, presentFiles: 1, missingFiles: 0, matched: 1, unmatched: 0, failed: 0, pending: 0, processed: 1, pendingRetry: 0, retrying: 0 },
    }
    store.snapshot = makeSnapshot({
      uid: '200000002',
      enabled: true,
      totalKnown: true,
      counts: mockState.auditResult.counts,
      lastSyncAt: Date.now(),
    })
    await vi.waitFor(() => expect(host.querySelector('[data-ml-audit-row="9"]')).toBeTruthy())
    expect(host.querySelector('[data-ml-audit-row="1"]')).toBeNull()
    expect(mockState.queryAudit.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('clears previous tab rows while the newly selected filter query is pending', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: mockState.auditResult.counts,
      lastSyncAt: Date.now(),
    })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(3))

    const filtered = createDeferred<AuditQueryResult>()
    mockState.queryAudit.mockImplementationOnce(() => filtered.promise)
    host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="failed"]')!.click()
    await nextTick()
    expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(0)

    const failedRows = mockState.auditResult.rows.filter(row => row.status === 'failed')
    filtered.resolve({ rows: failedRows, total: failedRows.length, counts: mockState.auditResult.counts })
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(1))
    expect(host.querySelector('[data-ml-audit-row="3"]')).toBeTruthy()
  })

  it('paginates audit rows across pages without dropping or repeating records', async () => {
    const total = 205
    const rows = Array.from({ length: total }, (_, index) => makeAuditRow(String(index + 1), {
      status: 'matched',
      scrapedAtMs: total - index,
    }))
    mockState.auditResult = {
      rows,
      total,
      counts: makeCounts({ totalFiles: total, presentFiles: total, matched: total, processed: total }),
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts, lastSyncAt: Date.now() })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(200))
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ panel: 'results' }))

    expect(host.querySelector('[data-ml-audit-count="all"]')?.textContent).toBe('205')
    expect(host.querySelector('[data-ml-audit-summary]')?.textContent).toBe('共 205 条')
    const firstPageIds = Array.from(host.querySelectorAll<HTMLElement>('[data-ml-audit-row]'))
      .map(element => element.dataset.mlAuditRow)
    expect(firstPageIds).toHaveLength(200)
    expect(firstPageIds[0]).toBe('1')
    expect(firstPageIds[199]).toBe('200')
    expect(mockState.queryAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'all',
      presence: 'present',
      offset: 0,
      limit: 200,
    }))

    host.querySelector<HTMLButtonElement>('nav[aria-label="匹配记录分页"] button[aria-label="下一页"]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(5))
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ panel: 'results', panelPage: '2' }))
    const secondPageIds = Array.from(host.querySelectorAll<HTMLElement>('[data-ml-audit-row]'))
      .map(element => element.dataset.mlAuditRow)
    expect(secondPageIds).toEqual(['201', '202', '203', '204', '205'])
    expect(new Set([...firstPageIds, ...secondPageIds]).size).toBe(total)
    expect(mockState.queryAudit).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 200, limit: 200 }))
    expect(host.querySelector<HTMLButtonElement>('nav[aria-label="匹配记录分页"] button[aria-label="下一页"]')?.disabled).toBe(true)

    host.querySelector<HTMLButtonElement>('nav[aria-label="匹配记录分页"] button[aria-label="上一页"]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(200))
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ panel: 'results' }))
    expect(host.querySelector<HTMLElement>('[data-ml-audit-row="1"]')).toBeTruthy()
    expect(mockState.queryAudit).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0, limit: 200 }))

    const pageSizeSelect = host.querySelector<HTMLSelectElement>('nav[aria-label="匹配记录分页"] select[aria-label="每页数量"]')!
    pageSizeSelect.value = '50'
    pageSizeSelect.dispatchEvent(new Event('change', { bubbles: true }))
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(50))
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ panel: 'results', panelSize: '50' }))
    expect(mockState.queryAudit).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0, limit: 50 }))
  })

  it('keeps audit pagination usable during a background refresh and honors a page change made before it finishes', async () => {
    const rows = Array.from({ length: 31 }, (_, index) => makeAuditRow(String(index + 1)))
    mockState.auditResult = {
      rows,
      total: rows.length,
      counts: makeCounts({ totalFiles: 31, presentFiles: 31, matched: 31, processed: 31 }),
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth('/library?panel=results&panelSize=30')
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]')).toHaveLength(30))
    const pager = host.querySelector('nav[aria-label="匹配记录分页"]')!
    const next = pager.querySelector<HTMLButtonElement>('button[aria-label="下一页"]')!
    const refresh = createDeferred<AuditQueryResult>()
    mockState.queryAudit.mockImplementationOnce(() => refresh.promise)
    vi.useFakeTimers()
    try {
      useMediaLibraryStore().recordRevision++
      await nextTick()
      await vi.advanceTimersByTimeAsync(120)
      expect(mockState.queryAudit).toHaveBeenCalledTimes(2)
      expect(pager.querySelector('input')?.disabled).toBe(false)
      expect(pager.querySelector('select')?.disabled).toBe(false)
      expect(next.disabled).toBe(false)

      next.click()
      await nextTick()
      expect(pager.querySelector('select')?.disabled).toBe(true)
      expect(host.querySelector('[data-ml-audit-row]')).toBeNull()
      refresh.resolve({ ...mockState.auditResult, rows: rows.slice(0, 30) })
      await vi.advanceTimersByTimeAsync(0)
      expect(host.querySelectorAll('[data-ml-audit-row]')).toHaveLength(1)
      expect(host.querySelector('[data-ml-audit-row="31"]')).toBeTruthy()
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('resets pagination on filter and search changes and searches filenames and matched titles', async () => {
    const matchedRows = Array.from({ length: 230 }, (_, index) => makeAuditRow(String(index + 1), {
      status: 'matched',
      fileName: index < 6 ? `沙丘.${index + 1}.mkv` : `普通影片-${index + 1}.mkv`,
      matchedTitle: index === 4 ? '沙丘' : index === 5 ? '独特片名' : `影片${index + 1}`,
    }))
    const failedRows = Array.from({ length: 40 }, (_, index) => makeAuditRow(String(300 + index), {
      status: 'failed',
      fileName: `失败影片-${index + 1}.mkv`,
      matchedTitle: `失败影片${index + 1}`,
      failureReason: '网络超时',
    }))
    const rows = [...matchedRows, ...failedRows]
    mockState.auditResult = {
      rows,
      total: rows.length,
      counts: makeCounts({ totalFiles: 270, presentFiles: 270, matched: 230, failed: 40, processed: 270 }),
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts, lastSyncAt: Date.now() })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(200))

    host.querySelector<HTMLButtonElement>('nav[aria-label="匹配记录分页"] button[aria-label="下一页"]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(70))
    expect(host.querySelector('[data-ml-audit-summary]')?.textContent).toBe('共 270 条')

    host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="failed"]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(40))
    expect(mockState.queryAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'failed',
      offset: 0,
      limit: 200,
    }))
    expect(host.querySelector('[data-ml-audit-summary]')?.textContent).toBe('共 40 条')
    expect(host.querySelector('[data-ml-audit-count="failed"]')?.textContent).toBe('40')

    host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="all"]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(200))
    host.querySelector<HTMLButtonElement>('nav[aria-label="匹配记录分页"] button[aria-label="下一页"]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(70))

    const search = host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!
    search.value = '沙丘'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(6))
    expect(mockState.queryAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'all',
      keyword: '沙丘',
      offset: 0,
      limit: 200,
    }))
    expect(host.querySelector('[data-ml-audit-summary]')?.textContent).toBe('共 6 条')

    search.value = '独特片名'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]')).toHaveLength(1))
    expect(host.querySelector('[data-ml-audit-row="6"]')).toBeTruthy()

    search.value = '不存在'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() => expect(host.querySelector('[data-ml-audit-empty] h2')?.textContent).toBe('没有找到匹配“不存在”的记录'))
    expect(host.querySelectorAll('[data-ml-audit-row]')).toHaveLength(0)
    expect(host.querySelector('[data-ml-audit-summary]')).toBeNull()

    host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="failed"]')!.click()
    await vi.waitFor(() => expect(mockState.queryAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'failed',
      keyword: '不存在',
      offset: 0,
    })))
    expect(host.querySelector('[data-ml-audit-empty] h2')?.textContent).toBe('没有找到匹配“不存在”的记录')

    host.querySelector<HTMLButtonElement>('[data-ml-audit-search-clear]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(40))
    expect(search.value).toBe('')
    expect(host.querySelector('[data-ml-audit-summary]')?.textContent).toBe('共 40 条')
    const lastQuery = mockState.queryAudit.mock.calls[mockState.queryAudit.mock.calls.length - 1]?.[0] as AuditQuery | undefined
    expect(lastQuery).toMatchObject({ status: 'failed', offset: 0, limit: 200 })
    expect(lastQuery?.keyword).toBeUndefined()
  })

  it('clamps back to the last available page when records shrink during a refresh', async () => {
    const rows = Array.from({ length: 205 }, (_, index) => makeAuditRow(String(index + 1), {
      status: 'matched',
      scrapedAtMs: 205 - index,
    }))
    mockState.auditResult = {
      rows,
      total: rows.length,
      counts: makeCounts({ totalFiles: 205, presentFiles: 205, matched: 205, processed: 205 }),
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts, lastSyncAt: Date.now() })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(200))

    host.querySelector<HTMLButtonElement>('nav[aria-label="匹配记录分页"] button[aria-label="下一页"]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(5))
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ panel: 'results', panelPage: '2' }))

    const remaining = rows.slice(0, 3)
    mockState.auditResult = {
      rows: remaining,
      total: remaining.length,
      counts: makeCounts({ totalFiles: 3, presentFiles: 3, matched: 3, processed: 3 }),
    }
    store.recordRevision++
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(3))
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ panel: 'results' }))
    expect(host.querySelector('[data-ml-audit-summary]')?.textContent).toBe('共 3 条')
    expect(host.querySelector<HTMLElement>('[data-ml-audit-row="1"]')).toBeTruthy()
    const offsets = mockState.queryAudit.mock.calls.map(call => (call[0] as AuditQuery).offset)
    expect(offsets).toContain(200)
    expect(offsets[offsets.length - 1]).toBe(0)
    expect(host.querySelector('nav[aria-label="匹配记录分页"]')).toBeNull()
  })

  it('syncs the scope draft when the stored scope resolves after the panel opened', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: { totalFiles: 2, presentFiles: 2, missingFiles: 0, matched: 2, unmatched: 0, failed: 0, pending: 0, processed: 2, pendingRetry: 0, retrying: 0 },
      lastSyncAt: Date.now(),
    })
    store.openPanel('scope')
    await nextTick()
    expect(host.querySelector('[data-ml-pick-folders]')).toBeNull()

    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      scope: { mode: 'folders', folders: [{ cid: '10', name: '电影', path: '电影' }] },
      counts: store.snapshot.counts,
      lastSyncAt: Date.now(),
    })
    await vi.waitFor(() => expect(host.querySelector('[data-ml-pick-folders]')?.textContent).toContain('电影'))
    expect(host.querySelector('[data-ml-pick-folders]')?.textContent).toContain('更改')
  })

  it('renders a dedicated scanning state without matching percent and shows monotonic frozen progress after reconcile', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      indexPhase: 'scanning_full',
      syncing: true,
      totalKnown: true,
      counts: { totalFiles: 5, presentFiles: 5, missingFiles: 0, matched: 5, unmatched: 0, failed: 0, pending: 0, processed: 5, pendingRetry: 0, retrying: 0 },
      scanProgress: { discoveredVideos: 5, totalHintVideos: 5 },
    })
    store.openPanel('home')
    await nextTick()

    const home = host.querySelector<HTMLElement>('[data-ml-view="building"]')!
    expect(home.getAttribute('data-ml-phase')).toBe('scanning')
    expect(host.querySelector('.sr-only[role="status"]')?.textContent).toBe('正在更新影库')
    expect(home.textContent).toContain('正在扫描网盘视频目录')
    expect(home.querySelector('[data-ml-scan-count]')?.textContent).toBe('已发现 5 / 5 个视频')
    expect(home.querySelector('[data-ml-progress-pct]')).toBeNull()
    expect(home.querySelector('[data-ml-progress-count]')).toBeNull()
    expect(home.querySelector('[data-ml-pause-btn]')).toBeNull()
    expect(home.querySelector('[role="progressbar"]')?.getAttribute('aria-label')).toBe('正在扫描网盘视频目录')

    store.snapshot = makeSnapshot({
      enabled: true,
      indexPhase: 'idle',
      syncing: true,
      totalKnown: true,
      progressTotal: 15765,
      counts: { totalFiles: 15765, presentFiles: 15765, missingFiles: 0, matched: 2813, unmatched: 0, failed: 0, pending: 12952, processed: 2813, pendingRetry: 0, retrying: 0 },
    })
    await nextTick()
    expect(home.textContent).toContain('正在匹配海报与简介')
    expect(home.querySelector('[data-ml-progress-count]')?.textContent).toBe('已处理 2,813 / 15,765 个视频')
    expect(home.querySelector('[data-ml-progress-pct]')?.textContent).toBe('17%')
    expect(home.querySelector('[data-ml-pause-btn]')).toBeTruthy()

    store.snapshot = makeSnapshot({
      ...store.snapshot,
      counts: { ...store.snapshot.counts, totalFiles: 15800, presentFiles: 15800 },
    })
    await nextTick()
    expect(home.querySelector('[data-ml-progress-count]')?.textContent).toBe('已处理 2,813 / 15,765 个视频')
    expect(home.querySelector('[data-ml-progress-pct]')?.textContent).toBe('17%')
  })

  it('hides pause while full scanning and lets pause run once matching starts even while enable is still submitting', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.openPanel('home')
    await nextTick()

    const enablePending = createDeferred<void>()
    mockState.enable.mockImplementationOnce(async () => {
      store.snapshot = makeSnapshot({
        enabled: true,
        indexPhase: 'scanning_full',
        syncing: true,
        totalKnown: false,
        scanProgress: { discoveredVideos: 5 },
      })
      await enablePending.promise
    })
    host.querySelector<HTMLButtonElement>('[data-ml-enable-btn]')!.click()
    await nextTick()
    await nextTick()
    expect(host.querySelector('[data-ml-phase="scanning"]')).toBeTruthy()
    expect(host.querySelector('[data-ml-pause-btn]')).toBeNull()

    store.snapshot = makeSnapshot({
      enabled: true,
      indexPhase: 'idle',
      syncing: true,
      totalKnown: true,
      progressTotal: 100,
      counts: { totalFiles: 100, presentFiles: 100, missingFiles: 0, matched: 10, unmatched: 0, failed: 0, pending: 90, processed: 10, pendingRetry: 0, retrying: 0 },
    })
    await nextTick()
    const pauseBtn = host.querySelector<HTMLButtonElement>('[data-ml-pause-btn]')!
    expect(pauseBtn).toBeTruthy()
    expect(pauseBtn.disabled).toBe(false)
    pauseBtn.click()
    await vi.waitFor(() => expect(mockState.pauseBackground).toHaveBeenCalledTimes(1))

    enablePending.resolve()
    await vi.waitFor(() => expect(mockState.pauseBackground).toHaveBeenCalledTimes(1))
  })

  it('retries a paused error with incremental sync instead of forcing a full scan', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      backgroundPaused: true,
      totalKnown: true,
      counts: { totalFiles: 10, presentFiles: 10, missingFiles: 0, matched: 5, unmatched: 0, failed: 0, pending: 5, processed: 5, pendingRetry: 0, retrying: 0 },
      error: { kind: 'network', message: '网盘请求被拦截 (405)' },
      lastSyncAt: Date.now(),
    })
    store.openPanel('home')
    await nextTick()

    host.querySelector<HTMLButtonElement>('[data-ml-retry-btn]')!.click()
    await vi.waitFor(() => expect(mockState.triggerIncrementalSync).toHaveBeenCalledTimes(1))
    expect(mockState.triggerIncrementalSync).toHaveBeenCalledWith({ reason: 'manual' })
    expect(mockState.resumeBackground).not.toHaveBeenCalled()
  })

  it('shows distinct titles, specific messages and matching actions for each sync error kind', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    const counts = { totalFiles: 10, presentFiles: 10, missingFiles: 0, matched: 5, unmatched: 0, failed: 0, pending: 5, processed: 5, pendingRetry: 0, retrying: 0 }
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts,
      lastSyncAt: Date.now(),
    })
    store.openPanel('home')
    await nextTick()

    const cases = [
      { kind: 'auth' as const, message: '登录状态已失效，请重新登录后重试。', title: '登录状态已失效', action: '重新登录' },
      { kind: 'captcha' as const, message: '请完成人机验证后重试。', title: '需要完成人机验证', action: '去验证' },
      { kind: 'rate_limit' as const, message: '网盘请求过于频繁，请稍后重试。', title: '网盘请求过于频繁', action: '稍后重试' },
      { kind: 'folder_unavailable' as const, message: '所选目录已不可用，请重新选择目录。', title: '所选目录已不可用', action: '重新选择' },
    ]
    for (const testCase of cases) {
      store.snapshot = makeSnapshot({
        enabled: true,
        totalKnown: true,
        counts,
        error: { kind: testCase.kind, message: testCase.message },
        lastSyncAt: Date.now(),
      })
      await nextTick()
      const errorView = host.querySelector('[data-ml-view="error"]')
      expect(errorView?.textContent).toContain(testCase.title)
      expect(errorView?.textContent).toContain(testCase.message)
      expect(host.querySelector<HTMLButtonElement>('[data-ml-retry-btn]')?.textContent).toContain(testCase.action)
    }

    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts,
      error: { kind: 'rate_limit', message: '网盘请求过于频繁，请稍后重试。' },
      lastSyncAt: Date.now(),
    })
    await nextTick()
    host.querySelector<HTMLButtonElement>('[data-ml-retry-btn]')!.click()
    await vi.waitFor(() => expect(mockState.resumeBackground).toHaveBeenCalledTimes(1))
  })

  it('shows the last cleanup summary in the audit view when GC removed stale rows', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: mockState.auditResult.counts,
      lastGcResult: { purgedBindings: 2, purgedOverrides: 0, markedOrphans: 1, purgedRecords: 1 },
      lastSyncAt: Date.now(),
    })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelector('[data-ml-audit-gc]')?.textContent).toBe('上次清理已移除 2 条失效记录、1 条孤立影片'))
  })

  it('shows waiting-for-auto-retry count on home and converges to fully ready when retrying clears', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: { totalFiles: 5, presentFiles: 5, missingFiles: 0, matched: 3, unmatched: 0, failed: 2, pending: 0, processed: 5, pendingRetry: 0, retrying: 2 },
      lastSyncAt: Date.now(),
    })
    store.openPanel('home')
    await nextTick()

    const retryingView = host.querySelector('[data-ml-view="retrying"]')
    expect(retryingView).toBeTruthy()
    expect(retryingView?.textContent).toContain('2 项等待来源')
    expect(retryingView?.textContent).toContain('预计重试时间')
    expect(retryingView?.textContent).not.toContain('影库已就绪')
    const retryingSummary = host.querySelector('[data-ml-retrying-summary]')?.textContent ?? ''
    expect(retryingSummary).toContain('共 5 个视频')
    expect(retryingSummary).toContain('已处理 5 个')
    expect(retryingSummary).not.toContain('失败')
    expect(host.querySelector('[data-ml-waiting-strip]')?.textContent).toContain('等待来源')
    expect(host.querySelector('[data-ml-progress-count]')).toBeNull()
    expect(host.querySelector('[data-ml-sync-now-btn]')).toBeTruthy()
    expect(host.querySelector('[data-ml-close-btn]')).toBeTruthy()
    host.querySelector<HTMLButtonElement>('[data-ml-close-btn]')!.click()
    expect(store.panelOpen).toBe(false)
    store.openPanel('home')
    await nextTick()

    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: { totalFiles: 5, presentFiles: 5, missingFiles: 0, matched: 3, unmatched: 0, failed: 2, pending: 0, processed: 5, pendingRetry: 0, retrying: 0 },
      lastSyncAt: Date.now(),
    })
    await nextTick()
    const readyView = host.querySelector('[data-ml-view="ready"]')
    expect(readyView).toBeTruthy()
    expect(readyView?.querySelector('h3')?.textContent).toBe('2 个视频需要确认')
    expect(readyView?.textContent).not.toContain('等待自动重试')
    const readySummary = host.querySelector('[data-ml-ready-summary]')?.textContent ?? ''
    expect(readySummary).toContain('共 5 个视频')
    expect(readySummary).toContain('已处理 5 个')
    expect(readySummary).not.toContain('失败')
    const issueStrip = host.querySelector<HTMLButtonElement>('[data-ml-issue-strip]')!
    expect(issueStrip.textContent).toContain('需要确认')
    issueStrip.click()
    await nextTick()
    expect(host.querySelector('[data-ml-view="first"]')).toBeNull()
    expect(host.querySelector('[data-ml-audit-tabs]')).toBeNull()
    host.querySelector<HTMLButtonElement>('[data-ml-queue="all"]')!.click()
    await nextTick()
    expect(host.querySelector('[data-ml-audit-tabs]')).toBeTruthy()
    store.closePanel()
    store.openPanel('home')
    await nextTick()

    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: { totalFiles: 5, presentFiles: 5, missingFiles: 0, matched: 2, unmatched: 0, failed: 0, pending: 0, processed: 3, pendingRetry: 0, retrying: 0 },
      lastSyncAt: Date.now(),
    })
    await nextTick()
    const driftedSummary = host.querySelector('[data-ml-ready-summary]')?.textContent ?? ''
    expect(driftedSummary).toContain('共 5 个视频')
    expect(driftedSummary).toContain('已处理 3 个')
    expect(driftedSummary).not.toContain('已处理 5 个')
  })
  it('restores panel and audit state from deep-link query parameters', async () => {
    const rows = Array.from({ length: 60 }, (_, index) => makeAuditRow(String(index + 1), {
      status: 'failed',
      fileName: `星际-${index + 1}.mkv`,
      matchedTitle: '星际',
      failureReason: '网络超时',
    }))
    mockState.auditResult = {
      rows,
      total: rows.length,
      counts: makeCounts({ totalFiles: 60, presentFiles: 60, failed: 60, processed: 60 }),
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth('/library?panel=results&panelTab=failed&panelQ=%E6%98%9F%E9%99%85&panelPage=2&panelSize=50&q=%E6%B2%99%E4%B8%98')
    const store = useMediaLibraryStore()
    expect(store.panelOpen).toBe(true)
    expect(store.panelView).toBe('results')
    expect(router.currentRoute.value.path).toBe('/library')
    expect(router.currentRoute.value.query).toMatchObject({
      panel: 'results',
      panelTab: 'failed',
      panelQ: '星际',
      panelPage: '2',
      panelSize: '50',
      q: '沙丘',
    })
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(10))
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="failed"]')!.checked).toBe(true)
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!.value).toBe('星际')
    expect(mockState.queryAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'failed',
      keyword: '星际',
      offset: 50,
      limit: 50,
    }))
  })

  it('writes panel and audit query keys from UI actions without defaults and preserves unrelated keys', async () => {
    const rows = Array.from({ length: 12 }, (_, index) => makeAuditRow(String(index + 1), {
      status: 'matched',
      fileName: `影片-${index + 1}.mkv`,
      matchedTitle: `影片${index + 1}`,
    }))
    mockState.auditResult = {
      rows,
      total: rows.length,
      counts: makeCounts({ totalFiles: 12, presentFiles: 12, matched: 12, processed: 12 }),
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    const unrelatedQuery = {
      q: '沙丘',
      cat: 'movie',
      genre: 'sci',
      tag: 't1',
      sort: 'rating',
      view: 'grid',
      _modal: 'foo',
      fb_cid: '5',
      locate: '9',
      from: 'library',
      return: '/library',
    }
    await mountBoth('/library?q=%E6%B2%99%E4%B8%98&cat=movie&genre=sci&tag=t1&sort=rating&view=grid&_modal=foo&fb_cid=5&locate=9&from=library&return=%2Flibrary')
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: mockState.auditResult.counts,
      lastSyncAt: Date.now(),
    })
    await nextTick()

    store.openPanel('home')
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ ...unrelatedQuery, panel: 'home' }))

    host.querySelector<HTMLButtonElement>('[data-ml-results-btn]')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ ...unrelatedQuery, panel: 'results' }))
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(12))

    host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="failed"]')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({
      ...unrelatedQuery,
      panel: 'results',
      panelTab: 'failed',
    }))

    const search = host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!
    search.value = '星际'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({
      ...unrelatedQuery,
      panel: 'results',
      panelTab: 'failed',
      panelQ: '星际',
    }))

    host.querySelector<HTMLButtonElement>('[data-ml-audit-search-clear]')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({
      ...unrelatedQuery,
      panel: 'results',
      panelTab: 'failed',
    }))
    expect(search.value).toBe('')
  })

  it('pushes history when opening, replaces on subview changes, steps Back to home, and then closes the panel', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth('/library?q=keep')
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: makeCounts({ totalFiles: 2, presentFiles: 2, matched: 2, processed: 2 }),
      lastSyncAt: Date.now(),
    })
    await nextTick()

    store.openPanel('home')
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ q: 'keep', panel: 'home' }))

    const body = host.querySelector<HTMLElement>('.ml-body')!
    body.scrollTop = 120
    host.querySelector<HTMLButtonElement>('[data-ml-results-btn]')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ q: 'keep', panel: 'results' }))
    body.scrollTop = 45

    router.back()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ q: 'keep', panel: 'home' }))
    await vi.waitFor(() => expect(store.panelView).toBe('home'))
    expect(store.panelOpen).toBe(true)
    expect(body.scrollTop).toBe(120)

    router.back()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ q: 'keep' }))
    await vi.waitFor(() => expect(store.panelOpen).toBe(false))
    expect(router.currentRoute.value.path).toBe('/library')
    expect(host.querySelector('[data-media-library-panel]')).toBeNull()
  })

  it.each(['/library?cat=movie', '/library/film/douban:1?from=/library'])('returns to the original entry for %s when closing its panel, but keeps a direct link', async (path) => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth(`${path}&panel=home`)
    const store = useMediaLibraryStore()
    const back = vi.spyOn(router, 'back')
    store.closePanel()
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(path))
    expect(back).not.toHaveBeenCalled()

    const history = router.options.history
    history.replace(path, { libraryFilmDetail: { fileUid: 'chosen' } })
    store.openPanel('home')
    await vi.waitFor(() => expect(router.currentRoute.value.query.panel).toBe('home'))
    // Memory history does not populate the browser's back pointer.
    history.replace(history.location, { back: path })
    store.closePanel()
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(path))
    expect(back).toHaveBeenCalledTimes(1)
    expect(history.state.libraryFilmDetail).toEqual({ fileUid: 'chosen' })
  })

  it.each(['/library?cat=movie', '/library/film/douban:1?from=/library'])('requests only one Back when closing filtered records over %s', async (path) => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth(path)
    const store = useMediaLibraryStore()
    store.openPanel('results')
    await vi.waitFor(() => expect(router.currentRoute.value.query.panel).toBe('results'))
    host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="failed"]')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.query.panelTab).toBe('failed'))
    const history = router.options.history
    history.replace(history.location, { back: path })
    /** 浏览器要等 popstate 才会切换历史条目，不能在同一轮更新里再次后退。 */
    const back = vi.spyOn(router, 'back').mockImplementation(() => {})
    host.querySelector<HTMLButtonElement>('[data-ml-close-btn]')!.click()
    await nextTick()
    expect(back).toHaveBeenCalledTimes(1)
    back.mockRestore()
    router.back()
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(path))
    store.openPanel('results')
    await vi.waitFor(() => expect(router.currentRoute.value.query.panel).toBe('results'))
    expect(router.currentRoute.value.query.panelTab).toBeUndefined()
  })

  it('closes the panel by replacing the URL with every panel key removed', async () => {
    const rows = Array.from({ length: 60 }, (_, index) => makeAuditRow(String(index + 1), {
      status: 'failed',
      fileName: `xx-${index + 1}.mkv`,
      matchedTitle: 'xx',
      failureReason: '网络超时',
    }))
    mockState.auditResult = {
      rows,
      total: rows.length,
      counts: makeCounts({ totalFiles: 60, presentFiles: 60, failed: 60, processed: 60 }),
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    await router.push('/library?panel=results&panelTab=failed&panelQ=xx&panelPage=2&panelSize=50&q=keep')
    const store = useMediaLibraryStore()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(10))
    expect(router.currentRoute.value.query).toEqual({
      panel: 'results',
      panelTab: 'failed',
      panelQ: 'xx',
      panelPage: '2',
      panelSize: '50',
      q: 'keep',
    })

    host.querySelector<HTMLButtonElement>('[data-ml-close-btn]')!.click()
    await vi.waitFor(() => expect(store.panelOpen).toBe(false))
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ q: 'keep' }))
    for (const key of ['panel', 'panelTab', 'panelQ', 'panelPage', 'panelSize'])
      expect(router.currentRoute.value.query[key]).toBeUndefined()

    router.back()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/'))
    expect(store.panelOpen).toBe(false)
    expect(router.currentRoute.value.query.panel).toBeUndefined()

    store.openPanel('results')
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ panel: 'results' }))
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="all"]')!.checked).toBe(true)
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!.value).toBe('')
  })

  it('keeps the panel closed for an unknown panel value and clears invalid keys when opening', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth('/library?panel=bogus&panelTab=failed&panelQ=xx&panelPage=0&panelSize=-5&q=keep')
    const store = useMediaLibraryStore()
    expect(store.panelOpen).toBe(false)
    expect(host.querySelector('[data-media-library-panel]')).toBeNull()

    store.openPanel('results')
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ panel: 'results', q: 'keep' }))
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(3))
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="all"]')!.checked).toBe(true)
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!.value).toBe('')
    const query = mockState.queryAudit.mock.calls[mockState.queryAudit.mock.calls.length - 1]?.[0] as AuditQuery
    expect(query).toMatchObject({ status: 'all', offset: 0, limit: 200 })
    expect(query.keyword).toBeUndefined()
  })

  it('falls back to default audit filters when deep-link values are invalid', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth('/library?panel=results&panelTab=bogus&panelQ=%20%20&panelPage=0&panelSize=abc')
    const store = useMediaLibraryStore()
    expect(store.panelOpen).toBe(true)
    expect(store.panelView).toBe('results')
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ panel: 'results' }))
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(3))
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="all"]')!.checked).toBe(true)
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!.value).toBe('')
    const query = mockState.queryAudit.mock.calls[mockState.queryAudit.mock.calls.length - 1]?.[0] as AuditQuery
    expect(query).toMatchObject({ status: 'all', offset: 0, limit: 200 })
    expect(query.keyword).toBeUndefined()
  })

  it('syncs tab, search, page and page size from browser Back and Forward and re-queries', async () => {
    const matchedRows = Array.from({ length: 12 }, (_, index) => makeAuditRow(String(index + 1), {
      status: 'matched',
      fileName: `影片-${index + 1}.mkv`,
      matchedTitle: '影片',
    }))
    const failedRows = Array.from({ length: 4 }, (_, index) => makeAuditRow(String(100 + index), {
      status: 'failed',
      fileName: `失败-${index + 1}.mkv`,
      matchedTitle: '失败',
      failureReason: '网络超时',
    }))
    const rows = [...matchedRows, ...failedRows]
    mockState.auditResult = {
      rows,
      total: rows.length,
      counts: makeCounts({ totalFiles: 16, presentFiles: 16, matched: 12, failed: 4, processed: 16 }),
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: mockState.auditResult.counts,
      lastSyncAt: Date.now(),
    })
    const firstUrl = '/library?panel=results&panelTab=matched&panelQ=%E5%BD%B1%E7%89%87&panelPage=2&panelSize=5&q=keep'
    const secondUrl = '/library?panel=results&panelTab=failed&panelQ=%E5%A4%B1%E8%B4%A5&panelPage=1&panelSize=10&q=keep'

    await router.push(firstUrl)
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(5))
    expect(host.querySelector('[data-ml-audit-summary]')?.textContent).toBe('共 12 条')
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="matched"]')!.checked).toBe(true)
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!.value).toBe('影片')
    expect(mockState.queryAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'matched',
      keyword: '影片',
      offset: 5,
      limit: 5,
    }))

    await router.push(secondUrl)
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(4))
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="failed"]')!.checked).toBe(true)
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!.value).toBe('失败')
    expect(mockState.queryAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'failed',
      keyword: '失败',
      offset: 0,
      limit: 10,
    }))

    router.back()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toMatchObject({
      panelTab: 'matched',
      panelQ: '影片',
      panelPage: '2',
      panelSize: '5',
    }))
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(5))
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="matched"]')!.checked).toBe(true)
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!.value).toBe('影片')
    expect(mockState.queryAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'matched',
      keyword: '影片',
      offset: 5,
      limit: 5,
    }))

    router.forward()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toMatchObject({
      panelTab: 'failed',
      panelQ: '失败',
      panelSize: '10',
    }))
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(4))
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="failed"]')!.checked).toBe(true)
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!.value).toBe('失败')
    expect(mockState.queryAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'failed',
      keyword: '失败',
      offset: 0,
      limit: 10,
    }))
  })

  it('leaves the prior panel URL restorable after navigating a matched row to film detail', async () => {
    mockState.auditResult = {
      rows: [
        makeAuditRow('1', {
          status: 'matched',
          mediaKey: 'douban:mock_interstellar' as AuditRow['mediaKey'],
          fileName: '影片-1.mkv',
          matchedTitle: '影片',
        }),
      ],
      total: 1,
      counts: makeCounts({ totalFiles: 1, presentFiles: 1, matched: 1, processed: 1 }),
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth('/library?q=keep&panel=results&panelTab=matched&panelQ=%E5%BD%B1%E7%89%87')
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: mockState.auditResult.counts,
      lastSyncAt: Date.now(),
    })
    await vi.waitFor(() => expect(host.querySelector('[data-ml-audit-row="1"]')).toBeTruthy())
    expect(store.panelOpen).toBe(true)

    host.querySelector<HTMLElement>('[data-ml-audit-row="1"]')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('library-film'))
    expect(store.panelOpen).toBe(false)

    router.back()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/library'))
    await vi.waitFor(() => expect(store.panelOpen).toBe(true))
    expect(store.panelView).toBe('results')
    expect(router.currentRoute.value.query).toMatchObject({
      panel: 'results',
      panelTab: 'matched',
      panelQ: '影片',
      q: 'keep',
    })
    await vi.waitFor(() => expect(host.querySelector('[data-ml-audit-row="1"]')).toBeTruthy())
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="matched"]')!.checked).toBe(true)
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!.value).toBe('影片')
    expect(mockState.queryAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'matched',
      keyword: '影片',
      offset: 0,
      limit: 200,
    }))
  })

  it('returns focus to the trigger after closing the panel', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const trigger = document.createElement('button')
    trigger.textContent = '扫描与匹配'
    document.body.appendChild(trigger)
    trigger.focus()
    const store = useMediaLibraryStore()

    store.openPanel('home', trigger)
    await vi.waitFor(() => expect(document.activeElement).toBe(host.querySelector('[data-media-library-panel]')))

    host.querySelector<HTMLButtonElement>('[data-ml-close-btn]')!.click()
    await nextTick()
    expect(store.panelOpen).toBe(false)
    expect(store.returnFocusTarget).toBeNull()
    expect(document.activeElement).toBe(trigger)
    trigger.remove()
  })

  it('applies a scope change immediately and passes through async update errors from home', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: makeCounts({ totalFiles: 2, presentFiles: 2, matched: 2, processed: 2 }),
      lastSyncAt: Date.now(),
    })
    const updating = createDeferred<void>()
    mockState.updateScope.mockImplementationOnce(() => updating.promise)
    store.openPanel('scope')
    await nextTick()

    host.querySelector<HTMLButtonElement>('[data-ml-apply-scope-btn]')!.click()
    await nextTick()
    expect(mockState.updateScope).toHaveBeenCalledWith({ mode: 'all', folders: [] })
    expect(store.panelView).toBe('home')
    expect(host.querySelector('[data-ml-view="scope"]')).toBeNull()
    expect(host.querySelector('[data-ml-view="ready"]')).toBeTruthy()

    updating.reject(new Error('所选目录已不可用，请重新选择目录。'))
    await vi.waitFor(() => expect(mockState.toastError).toHaveBeenCalledWith('所选目录已不可用，请重新选择目录。'))
  })

  it('drops unavailable folders from the draft when reopening the picker from a folder error', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      scope: {
        mode: 'folders',
        folders: [
          { cid: '10', name: '电影', path: '电影' },
          { cid: '20', name: '剧集', path: '剧集' },
        ],
      },
      counts: makeCounts({ totalFiles: 2, presentFiles: 2, processed: 2 }),
      lastSyncAt: Date.now(),
      error: { kind: 'folder_unavailable', message: '所选目录已不可用', unavailableFolderIds: ['10'] },
    })
    store.openPanel('home')
    await nextTick()
    expect(host.querySelector('[data-ml-view="error"]')?.textContent).toContain('所选目录已不可用')

    host.querySelector<HTMLButtonElement>('[data-ml-retry-btn]')!.click()
    await vi.waitFor(() => expect(host.querySelector('[data-media-library-folder-picker]')).toBeTruthy())
    expect(mockState.toastInfo).toHaveBeenCalledWith('已移除不可用目录：电影')
    expect(host.querySelector('[data-ml-selected-count]')?.textContent).toBe('已选 1 个目录')
    expect(host.querySelector('[data-ml-folder-chip="20"]')).toBeTruthy()
    expect(host.querySelector('[data-ml-folder-chip="10"]')).toBeNull()
  })

  it('keeps same-named folders in separate branches selectable and labels chips by full path', async () => {
    mockState.subfolders = new Map([
      ['0', [
        { cid: '10', parentId: '0', name: '电影' },
        { cid: '20', parentId: '0', name: '剧集' },
      ]],
      ['10', []],
      ['20', [{ cid: '21', parentId: '20', name: '电影' }]],
      ['21', []],
    ])
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    useMediaLibraryStore().openPanel('home')
    await nextTick()
    host.querySelector<HTMLInputElement>('[data-ml-scope-choice] input[value="folders"]')!.click()
    await vi.waitFor(() => expect(host.querySelector('[data-ml-folder-row="10"]')).toBeTruthy())

    host.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="10"]')!.click()
    await nextTick()
    expect(host.querySelector('[data-ml-selected-count]')?.textContent).toBe('已选 1 个目录')

    host.querySelector<HTMLButtonElement>('[data-ml-folder-enter="20"]')!.click()
    await vi.waitFor(() => expect(host.querySelector('[data-ml-folder-checkbox="21"]')).toBeTruthy())
    const sameName = host.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="21"]')!
    expect(sameName.disabled).toBe(false)
    expect(sameName.checked).toBe(false)
    sameName.click()
    await nextTick()
    expect(host.querySelector('[data-ml-selected-count]')?.textContent).toBe('已选 2 个目录')
    expect(host.querySelector('[data-ml-folder-chip="10"]')?.textContent).toContain('电影')
    expect(host.querySelector('[data-ml-folder-chip="21"]')?.textContent).toContain('剧集 / 电影')
  })

  it('keeps folder row selection and drilling as separate 44px touch targets', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    useMediaLibraryStore().openPanel('home')
    await nextTick()
    host.querySelector<HTMLInputElement>('[data-ml-scope-choice] input[value="folders"]')!.click()
    await vi.waitFor(() => expect(host.querySelector('[data-ml-folder-row="10"]')).toBeTruthy())

    const rowLabel = host.querySelector<HTMLElement>('[data-ml-folder-select="10"]')!
    const enter = host.querySelector<HTMLButtonElement>('[data-ml-folder-enter="10"]')!
    expect(rowLabel.className).toContain('min-h-11')
    expect(enter.className).toContain('min-h-11')
    expect(enter.className).toContain('min-w-11')
    expect(enter.getAttribute('aria-label')).toBe('进入 电影')

    rowLabel.click()
    await nextTick()
    expect(host.querySelector('[data-ml-selected-count]')?.textContent).toBe('已选 1 个目录')

    enter.click()
    await vi.waitFor(() => expect(host.querySelector('[data-ml-folder-row="11"]')).toBeTruthy())
    expect(host.querySelector('[data-ml-selected-count]')?.textContent).toBe('已选 1 个目录')
    expect(host.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="11"]')!.checked).toBe(true)
  })

  it('fills the folder picker draft from a deep link and restores it when going back', async () => {
    mockState.snapshot = makeSnapshot({
      enabled: false,
      scope: { mode: 'folders', folders: [{ cid: '10', name: '电影', path: '电影' }] },
    })
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth('/library?panel=pick')
    const store = useMediaLibraryStore()
    expect(store.panelView).toBe('pick')
    await vi.waitFor(() => expect(host.querySelector('[data-ml-folder-row="10"]')).toBeTruthy())
    expect(host.querySelector('[data-ml-selected-count]')?.textContent).toBe('已选 1 个目录')
    expect(host.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="10"]')!.checked).toBe(true)

    host.querySelector<HTMLButtonElement>('[data-ml-back-btn]')!.click()
    await nextTick()
    expect(store.panelView).toBe('home')
    expect(host.querySelector('[data-ml-pick-folders]')?.textContent).toContain('电影')
  })

  it('marks the panel as a modal dialog with inert background and trapped focus on narrow screens', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }))
    const app = createApp({
      render: () => h('div', [
        h('button', { id: 'background-action' }, '背景操作'),
        h(MediaLibraryPanel),
      ]),
    })
    app.use(pinia)
    app.use(router)
    app.provide(toastServiceKey, { info: mockState.toastInfo, error: mockState.toastError } as unknown as ToastService)
    app.mount(host)
    await router.push('/')
    await router.isReady()
    unmount = () => app.unmount()
    const store = (await import('@/mediaLibrary')).useMediaLibraryStore()

    const background = host.querySelector<HTMLElement>('#background-action')!
    const backgroundFocus = vi.fn(() => background.hasAttribute('inert'))
    background.addEventListener('focus', backgroundFocus)
    store.openPanel('home', background)
    await nextTick()
    await nextTick()
    const panel = host.querySelector<HTMLElement>('[data-media-library-panel]')!
    expect(panel.getAttribute('role')).toBe('dialog')
    expect(panel.getAttribute('aria-modal')).toBe('true')
    expect(panel.getAttribute('data-ml-modal')).toBe('true')
    expect(background.hasAttribute('inert')).toBe(true)

    const focusables = [...panel.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      .filter(element => !element.hasAttribute('inert'))
    expect(focusables.length).toBeGreaterThan(1)
    focusables[focusables.length - 1]!.focus()
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    window.dispatchEvent(tab)
    expect(tab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(focusables[0])

    focusables[0]!.focus()
    const shiftTab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    window.dispatchEvent(shiftTab)
    expect(shiftTab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(focusables[focusables.length - 1])

    store.closePanel()
    await nextTick()
    await nextTick()
    expect(background.hasAttribute('inert')).toBe(false)
    expect(backgroundFocus).toHaveReturnedWith(false)
    expect(document.activeElement).toBe(background)
  })

  it('moves focus to the panel heading and announces view changes', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: makeCounts({ totalFiles: 3, presentFiles: 3, matched: 1, unmatched: 1, failed: 1, processed: 3 }),
      lastSyncAt: Date.now(),
    })
    store.openPanel('home')
    await nextTick()

    host.querySelector<HTMLButtonElement>('[data-ml-results-btn]')!.click()
    await nextTick()
    const title = host.querySelector<HTMLElement>('#app-media-library-panel-title')!
    expect(title.textContent).toBe('匹配记录')
    expect(title.getAttribute('tabindex')).toBe('-1')
    await vi.waitFor(() => expect(document.activeElement).toBe(title))
    expect(host.querySelector('.sr-only[role="status"][aria-live="polite"]')?.textContent).toBe('匹配记录')

    host.querySelector<HTMLButtonElement>('[data-ml-back-btn]')!.click()
    await nextTick()
    expect(title.textContent).toBe('扫描与匹配')
    await vi.waitFor(() => expect(document.activeElement).toBe(title))
    expect(host.querySelector('.sr-only[role="status"][aria-live="polite"]')?.textContent).toBe('扫描与匹配')
  })

  it('treats backdrop and outside clicks as back on desktop and closes from home', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: makeCounts({ totalFiles: 3, presentFiles: 3, matched: 1, unmatched: 1, failed: 1, processed: 3 }),
      lastSyncAt: Date.now(),
    })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(3))

    const title = host.querySelector<HTMLElement>('#app-media-library-panel-title')!
    title.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    title.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(store.panelOpen).toBe(true)
    expect(store.panelView).toBe('results')

    host.querySelector<HTMLElement>('[data-ml-backdrop]')!.click()
    await nextTick()
    expect(store.panelView).toBe('home')
    expect(store.panelOpen).toBe(true)

    const outside = document.createElement('button')
    document.body.appendChild(outside)
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    outside.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(store.panelOpen).toBe(false)
    outside.remove()
  })

  it('applies a pending search when reopening the audit view before its debounce finished', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts, lastSyncAt: Date.now() })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]')).toHaveLength(3))
    const search = () => host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!
    search().value = '星际'
    search().dispatchEvent(new Event('input', { bubbles: true }))
    host.querySelector<HTMLButtonElement>('[data-ml-back-btn]')!.click()
    await nextTick()
    host.querySelector<HTMLButtonElement>('[data-ml-results-btn]')!.click()
    await nextTick()
    expect(search().value).toBe('星际')
    expect(mockState.queryAudit).toHaveBeenLastCalledWith(expect.objectContaining({ keyword: '星际', offset: 0 }))
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]')).toHaveLength(1))
    await vi.waitFor(() => expect(router.currentRoute.value.query.panelQ).toBe('星际'))
  })

  it('clears search with Escape without leaving the results view', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: makeCounts({ totalFiles: 3, presentFiles: 3, matched: 1, unmatched: 1, failed: 1, processed: 3 }),
      lastSyncAt: Date.now(),
    })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(3))
    const search = host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!
    search.value = '星际'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(1))

    for (const source of ['flag', 'keyCode', 'composition']) {
      if (source === 'composition')
        search.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      const composingEscape = new KeyboardEvent('keydown', {
        key: 'Escape',
        isComposing: source === 'flag',
        keyCode: source === 'keyCode' ? 229 : 27,
        bubbles: true,
        cancelable: true,
      })
      search.dispatchEvent(composingEscape)
      await nextTick()
      expect(composingEscape.defaultPrevented).toBe(false)
      expect(store.panelView).toBe('results')
      expect(search.value).toBe('星际')
      if (source === 'composition')
        search.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    }

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    search.dispatchEvent(escape)
    expect(escape.defaultPrevented).toBe(true)
    await vi.waitFor(() => expect(search.value).toBe(''))
    expect(store.panelView).toBe('results')
    expect(store.panelOpen).toBe(true)
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(3))
  })

  it('最后一次来源冷却期间说明手动处理时间，不承诺继续自动查询', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    mockState.auditResult = {
      rows: [makeAuditRow('1', {
        status: 'failed',
        waitingForSource: true,
        sourceWaitAttempts: 6,
        retryNotBeforeMs: Date.now() + 60_000,
      })],
      total: 1,
      counts: makeCounts({ totalFiles: 1, presentFiles: 1, failed: 1, processed: 1, retrying: 1 }),
    }
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelector('[data-ml-audit-row]')?.textContent).toContain('已达续配上限'))
    expect(host.querySelector('[data-ml-audit-row]')?.textContent).toContain('后可手动重试')
    expect(host.querySelector('[data-ml-retry-row], [data-ml-correct]')).toBeNull()
  })

  it('关闭自动续配后到期才允许手动重试，不需要切换页面', async () => {
    const { useBrowsingPreferences } = await import('@/hooks/useBrowsingPreferences')
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    const resume = useBrowsingPreferences().autoResumeMatching
    const previous = resume.value
    vi.useFakeTimers()
    try {
      resume.value = false
      mockState.auditResult = {
        rows: [makeAuditRow('1', { status: 'failed', waitingForSource: true, retryNotBeforeMs: Date.now() + 60_000 })],
        total: 1,
        counts: makeCounts({ totalFiles: 1, presentFiles: 1, failed: 1, processed: 1, retrying: 1 }),
      }
      await mountBoth()
      const store = useMediaLibraryStore()
      store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts })
      store.openPanel('results')
      await vi.advanceTimersByTimeAsync(1000)
      expect(host.querySelector('[data-ml-audit-row]')?.textContent).toContain('后可手动重试')
      expect(host.querySelector('[data-ml-retry-row], [data-ml-correct]')).toBeNull()
      await vi.advanceTimersByTimeAsync(59_000)
      expect(host.querySelector('[data-ml-correct]')).toBeTruthy()
      host.querySelector<HTMLButtonElement>('[data-ml-retry-row]')!.click()
      expect(mockState.retryItems).toHaveBeenCalledOnce()
    }
    finally {
      resume.value = previous
      vi.useRealTimers()
    }
  })

  it('distinguishes queued retries, scheduled auto retries and plain failures in audit rows', async () => {
    const now = new Date()
    const scheduledAt = new Date(now.getTime() + 5 * 60_000)
    const expectedTime = `${String(scheduledAt.getHours()).padStart(2, '0')}:${String(scheduledAt.getMinutes()).padStart(2, '0')}`
    mockState.auditResult = {
      rows: [
        makeAuditRow('1', { status: 'failed', fileName: '排队.mkv', pendingRetry: true, failureReason: '网络超时' }),
        makeAuditRow('2', { status: 'failed', fileName: '等待.mkv', retryNotBeforeMs: scheduledAt.getTime(), failureReason: '余额不足' }),
        makeAuditRow('3', { status: 'failed', fileName: '普通.mkv', failureReason: '站点维护' }),
      ],
      total: 3,
      counts: makeCounts({ totalFiles: 3, presentFiles: 3, failed: 3, processed: 3, pendingRetry: 1, retrying: 2 }),
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts, lastSyncAt: Date.now() })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(3))

    expect(host.querySelector('[data-ml-audit-row="1"]')?.textContent).toContain('已排队重试')
    expect(host.querySelector('[data-ml-audit-row="1"]')?.textContent).toContain('网络超时')
    expect(host.querySelector('[data-ml-audit-row="1"]')?.querySelector('[title]')?.getAttribute('title')).toBe('失败原因：网络超时')
    expect(host.querySelector('[data-ml-retry-row="1"]')).toBeNull()
    expect(host.querySelector('[data-ml-audit-row="2"]')?.textContent).toContain('等待自动重试')
    expect(host.querySelector('[data-ml-audit-row="2"]')?.textContent).toContain(`预计 ${expectedTime}`)
    expect(host.querySelector('[data-ml-retry-row="2"]')).toBeNull()
    expect(host.querySelector('[data-ml-audit-row="3"]')?.textContent).toContain('失败原因：站点维护')
    expect(host.querySelector('[data-ml-retry-row="3"]')?.textContent?.trim()).toBe('重试匹配')
    const retryingCount = host.querySelector('[data-ml-audit-retry-count]')!
    expect(retryingCount.textContent).toBe('· 2 重试中')
    expect(retryingCount.getAttribute('title')).toBe('其中 2 项等待自动重试')
  })

  it('shows a retryable error block instead of stale rows when loading audit records fails', async () => {
    mockState.queryAudit.mockRejectedValueOnce(new Error('读取匹配记录失败'))
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: makeCounts({ totalFiles: 3, presentFiles: 3, matched: 1, unmatched: 1, failed: 1, processed: 3 }),
      lastSyncAt: Date.now(),
    })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelector('[data-ml-audit-error]')?.textContent).toContain('读取匹配记录失败'))
    expect(host.querySelector('[data-ml-audit-error]')?.getAttribute('role')).toBe('alert')
    expect(host.querySelector('nav[aria-label="匹配记录分页"]')).toBeNull()
    expect(host.querySelectorAll('[data-ml-audit-row]')).toHaveLength(0)

    host.querySelector<HTMLButtonElement>('[data-ml-audit-retry-query]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(3))
    expect(host.querySelector('[data-ml-audit-error]')).toBeNull()
  })

  it('opens pending issues with all actionable rows, empty search and first page', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({
      enabled: true,
      totalKnown: true,
      counts: makeCounts({ totalFiles: 3, presentFiles: 3, matched: 1, unmatched: 1, failed: 1, processed: 3 }),
      lastSyncAt: Date.now(),
    })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(3))
    const search = host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!
    search.value = '庆余年'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(1))
    host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="matched"]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(1))

    store.setPanelView('home')
    await nextTick()
    host.querySelector<HTMLButtonElement>('[data-ml-issue-strip]')!.click()
    await nextTick()
    expect(store.panelView).toBe('results')
    expect(host.querySelector('[data-ml-queue="issues"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!.value).toBe('')
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(2))
    expect(host.querySelector('[data-ml-audit-row="3"]')).toBeTruthy()
    const lastQuery = mockState.queryAudit.mock.calls[mockState.queryAudit.mock.calls.length - 1]?.[0] as AuditQuery
    expect(host.querySelector('.ml-audit-group')?.textContent).toContain('人工处理')
    expect(host.querySelector('nav[aria-label="匹配记录分页"]')).toBeNull()
    expect(lastQuery).toMatchObject({ queue: 'manual', offset: 0 })
    expect(lastQuery.keyword).toBeUndefined()
  })

  it('retries only the failed rows matching the current search and reports failures', async () => {
    const failedRows = [
      makeAuditRow('3', { status: 'failed', fileName: '星际穿越.2014.4K.mkv', matchedTitle: '星际穿越', failureReason: '网络超时' }),
      makeAuditRow('4', { status: 'failed', fileName: '沙丘.2024.mkv', matchedTitle: '沙丘', failureReason: '网络超时' }),
    ]
    mockState.auditResult = {
      rows: failedRows,
      total: failedRows.length,
      counts: makeCounts({ totalFiles: 2, presentFiles: 2, failed: 2, processed: 2 }),
    }
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    await mountBoth()
    const store = useMediaLibraryStore()
    store.snapshot = makeSnapshot({ enabled: true, totalKnown: true, counts: mockState.auditResult.counts, lastSyncAt: Date.now() })
    store.openPanel('results')
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(2))
    host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="failed"]')!.click()
    await vi.waitFor(() => expect(host.querySelector('[data-ml-retry-failed]')?.textContent).toContain('重试失败项（2 项）'))
    const search = host.querySelector<HTMLInputElement>('[data-ml-audit-search]')!
    search.value = '星际'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    const pendingRetry = host.querySelector<HTMLButtonElement>('[data-ml-retry-failed]')!
    pendingRetry.click()
    expect(mockState.retryAllFailed).not.toHaveBeenCalled()
    expect(pendingRetry.disabled).toBe(true)
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(1))
    expect(host.querySelector('[data-ml-retry-failed]')?.textContent).toContain('重试失败项（1 项）')

    const retryBtn = host.querySelector<HTMLButtonElement>('[data-ml-retry-failed]')!
    retryBtn.click()
    await vi.waitFor(() => expect(mockState.retryItems).toHaveBeenCalledWith([failedRows[0]!.fileUid]))
    expect(mockState.retryAllFailed).not.toHaveBeenCalled()
    expect(mockState.queryAudit).toHaveBeenCalledWith(expect.objectContaining({
      status: 'failed',
      keyword: '星际',
      offset: 0,
      limit: 1,
    }))
    await vi.waitFor(() => expect(mockState.toastInfo).toHaveBeenCalledWith('已重新加入匹配队列 1 项'))

    await vi.waitFor(() => expect(retryBtn.disabled).toBe(false))
    mockState.retryItems.mockRejectedValueOnce(new Error('failed'))
    retryBtn.click()
    await vi.waitFor(() => expect(mockState.toastError).toHaveBeenCalledWith('重试失败，请稍后再试'))
    await vi.waitFor(() => expect(retryBtn.disabled).toBe(false))

    const nextSearch = createDeferred<AuditQueryResult>()
    mockState.queryAudit.mockImplementationOnce(() => nextSearch.promise)
    search.value = '沙丘'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await nextTick()
    const duringSearch = host.querySelector<HTMLButtonElement>('[data-ml-retry-failed]')
    expect(duringSearch?.disabled ?? true).toBe(true)
    nextSearch.resolve({ ...mockState.auditResult, rows: [failedRows[1]!], total: 1, retryableFailed: 1 })
    await vi.waitFor(() => expect(host.querySelector('[data-ml-audit-row="4"]')).toBeTruthy())
    host.querySelector<HTMLButtonElement>('[data-ml-retry-failed]')!.click()
    await vi.waitFor(() => expect(mockState.retryItems).toHaveBeenLastCalledWith([failedRows[1]!.fileUid]))
  })
})
