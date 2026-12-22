// @vitest-environment jsdom
import type { AuditQueryResult, RecentMatchedItem } from '@115master/media-library'
import type { HostMediaLibrarySnapshot } from '@/mediaLibrary'
import { createFileUid, createSourceId } from '@115master/file-index'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { MediaLibraryPanel, MediaLibrarySiderRow } from '../index'

const mockState = {
  snapshot: null as unknown as HostMediaLibrarySnapshot,
  recentMatched: [] as RecentMatchedItem[],
  auditResult: null as unknown as AuditQueryResult,
  subfolders: new Map<string, Array<{ cid: string, parentId: string, name: string }>>(),
  enable: vi.fn(async () => {}),
  disable: vi.fn(async () => {}),
  updateScope: vi.fn(async () => {}),
  pauseBackground: vi.fn(async () => {}),
  resumeBackground: vi.fn(async () => {}),
  triggerIncrementalSync: vi.fn(async () => {}),
  retryAllFailed: vi.fn(async () => {}),
  clearLibraryData: vi.fn(async () => {}),
  openPreferences: vi.fn(),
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
    const recentMatched = shallowRef<RecentMatchedItem[]>(mockState.recentMatched)
    const panelOpen = shallowRef(false)
    const panelView = shallowRef<'home' | 'scope' | 'pick' | 'results'>('home')
    const returnFocusTarget = shallowRef<HTMLElement | null>(null)
    const recordRevision = shallowRef(0)

    const displayState = computed(() => deriveMediaLibraryDisplayState(snapshot.value))
    const percent = computed(() => computeMediaLibraryPercent(snapshot.value))

    return {
      snapshot,
      recentMatched,
      panelOpen,
      panelView,
      returnFocusTarget,
      recordRevision,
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
      enable: mockState.enable,
      disable: mockState.disable,
      updateScope: mockState.updateScope,
      pauseBackground: mockState.pauseBackground,
      resumeBackground: mockState.resumeBackground,
      triggerIncrementalSync: mockState.triggerIncrementalSync,
      retryAllFailed: mockState.retryAllFailed,
      clearLibraryData: mockState.clearLibraryData,
      queryAudit: vi.fn(async ({ status }) => {
        const all = mockState.auditResult.rows
        const rows = !status || status === 'all' ? all : all.filter(r => r.status === status)
        return { rows, total: rows.length, counts: mockState.auditResult.counts }
      }),
      listSubfolders: vi.fn(async (cid: string) => mockState.subfolders.get(cid) ?? []),
    }
  })

  return { useMediaLibraryStore }
})

describe('mediaLibrary UI components', () => {
  let host: HTMLDivElement
  let pinia: ReturnType<typeof createPinia>
  let unmount: (() => void) | undefined

  beforeEach(() => {
    vi.clearAllMocks()
    pinia = createPinia()
    setActivePinia(pinia)
    host = document.createElement('div')
    document.body.appendChild(host)
    mockState.snapshot = makeSnapshot()
    mockState.recentMatched = []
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
      counts: { totalFiles: 3, presentFiles: 3, missingFiles: 0, matched: 1, unmatched: 1, failed: 1, pending: 0, processed: 3, pendingRetry: 0 },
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
  })

  function mountBoth() {
    const app = createApp({
      render: () => h('div', [h(MediaLibrarySiderRow), h(MediaLibraryPanel)]),
    })
    app.use(pinia)
    app.mount(host)
    unmount = () => app.unmount()
  }

  it('renders exact 5 sidebar states in priority order and opens first-time onboarding without auto-starting', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    mountBoth()
    const store = useMediaLibraryStore()

    const btn = host.querySelector<HTMLButtonElement>('[data-media-library-sider]')!
    expect(btn.textContent).toContain('影库')
    expect(btn.textContent).toContain('未开启')
    expect(btn.getAttribute('aria-label')).toBe('影库，未开启，打开管理面板')

    // Click opens onboarding panel without calling enable()
    btn.click()
    await nextTick()
    expect(mockState.enable).not.toHaveBeenCalled()
    expect(host.querySelector('[data-ml-view="first"]')?.textContent).toContain('开启影库')
    expect(host.querySelector('[data-ml-view="first"]')?.textContent).toContain('开启后会扫描网盘视频，自动匹配海报与简介，优先在长廊中展示。')

    // Building without totalKnown -> 扫描中
    store.snapshot = makeSnapshot({ enabled: true, indexPhase: 'scanning_full', syncing: true, totalKnown: false })
    await nextTick()
    expect(btn.querySelector('[data-media-library-sider-status]')?.textContent).toBe('扫描中')

    // Building with totalKnown -> 62%
    store.snapshot = makeSnapshot({
      enabled: true,
      indexPhase: 'idle',
      syncing: false,
      totalKnown: true,
      counts: { totalFiles: 100, presentFiles: 100, missingFiles: 0, matched: 60, unmatched: 2, failed: 0, pending: 38, processed: 62, pendingRetry: 0 },
    })
    await nextTick()
    expect(btn.querySelector('[data-media-library-sider-status]')?.textContent).toBe('62%')

    // Paused -> 已暂停
    store.snapshot = makeSnapshot({ ...store.snapshot, backgroundPaused: true })
    await nextTick()
    expect(btn.querySelector('[data-media-library-sider-status]')?.textContent).toBe('已暂停')

    // Error overrides Paused -> 需处理
    store.snapshot = makeSnapshot({ ...store.snapshot, error: { kind: 'network', message: '网络异常' } })
    await nextTick()
    expect(btn.querySelector('[data-media-library-sider-status]')?.textContent).toBe('需处理')

    // Ready -> empty right text, accessible aria-label says 已就绪
    store.snapshot = makeSnapshot({
      enabled: true,
      indexPhase: 'idle',
      syncing: false,
      totalKnown: true,
      counts: { totalFiles: 100, presentFiles: 100, missingFiles: 0, matched: 98, unmatched: 2, failed: 0, pending: 0, processed: 100, pendingRetry: 0 },
      lastSyncAt: Date.now(),
    })
    await nextTick()
    expect(btn.querySelector('[data-media-library-sider-status]')?.textContent).toBe('')
    expect(btn.getAttribute('aria-label')).toBe('影库，已就绪，打开管理面板')
  })

  it('merges parent/child folders in folder picker, disables confirm when empty, and restores scope on back', async () => {
    mountBoth()
    host.querySelector<HTMLButtonElement>('[data-media-library-sider]')!.click()
    await nextTick()

    /** Switch to 仅选定目录 -> enters folder picker */
    const foldersRadio = host.querySelector<HTMLInputElement>('[data-ml-scope-choice] input[value="folders"]')!
    foldersRadio.click()
    await nextTick()
    await vi.waitFor(() => expect(host.querySelector('[data-ml-folder-row="10"]')).toBeTruthy())

    /** Confirm button disabled when 0 selected */
    const confirmBtn = host.querySelector<HTMLButtonElement>('[data-ml-folder-confirm]')!
    expect(confirmBtn.disabled).toBe(true)

    // Drill into 电影 (10) and select 科幻 (11)
    host.querySelector<HTMLButtonElement>('[data-ml-folder-enter="10"]')!.click()
    await vi.waitFor(() => expect(host.querySelector('[data-ml-folder-checkbox="11"]')).toBeTruthy())
    const sciFiCheckbox = host.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="11"]')!
    sciFiCheckbox.click()
    await nextTick()
    expect(host.querySelector('[data-ml-selected-count]')?.textContent).toBe('已选 1 个目录')

    // Go up to 全部文件 and check parent 电影 (10) -> auto-merges 科幻 into 电影 (still 1 folder!)
    host.querySelector<HTMLButtonElement>('[data-ml-folder-up]')!.click()
    await vi.waitFor(() => expect(host.querySelector('[data-ml-folder-checkbox="10"]')).toBeTruthy())
    host.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="10"]')!.click()
    await nextTick()
    expect(host.querySelector('[data-ml-selected-count]')?.textContent).toBe('已选 1 个目录')

    // Re-enter 电影 -> 科幻 is checked AND disabled (inherited)
    host.querySelector<HTMLButtonElement>('[data-ml-folder-enter="10"]')!.click()
    await vi.waitFor(() => expect(host.querySelector('[data-ml-folder-checkbox="11"]')).toBeTruthy())
    const inheritedCheckbox = host.querySelector<HTMLInputElement>('[data-ml-folder-checkbox="11"]')!
    expect(inheritedCheckbox.checked).toBe(true)
    expect(inheritedCheckbox.disabled).toBe(true)

    // Confirm returns to onboarding with 电影 selected, then clicking 开启 passes folder scope
    host.querySelector<HTMLButtonElement>('[data-ml-folder-confirm]')!.click()
    await nextTick()
    host.querySelector<HTMLButtonElement>('[data-ml-enable-btn]')!.click()
    await nextTick()
    expect(mockState.enable).toHaveBeenCalledWith({
      mode: 'folders',
      folders: [{ cid: '10', name: '电影', path: '电影' }],
    })
  })

  it('displays 4-tab audit records and shows retry button only on failed tab', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    mountBoth()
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
    expect(host.querySelector('[data-ml-audit-row="1"]')?.textContent).toContain('剧集 · 庆余年 S01E02')
    expect(host.querySelector('[data-ml-audit-row="2"]')?.textContent).toContain('未识别片名')
    expect(host.querySelector('[data-ml-audit-row="2"]')?.textContent).toContain('无命中来源')

    // Switch to 失败 tab -> shows ONLY failed row + 重试失败项 button
    host.querySelector<HTMLInputElement>('[data-ml-audit-tabs] input[value="failed"]')!.click()
    await vi.waitFor(() => expect(host.querySelectorAll('[data-ml-audit-row]').length).toBe(1))
    const retryBtn = host.querySelector<HTMLButtonElement>('[data-ml-retry-failed]')!
    expect(retryBtn).toBeTruthy()
    retryBtn.click()
    await nextTick()
    expect(mockState.retryAllFailed).toHaveBeenCalledTimes(1)
  })
})
