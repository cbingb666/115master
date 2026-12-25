// @vitest-environment jsdom
import type { LibraryFilm, LibraryVersion } from '../model'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import LibraryHome, { LIBRARY_GRID_PAGE_SIZE, LIBRARY_RAIL_PREVIEW_LIMIT } from '../LibraryHome'
import { libraryUi } from '../state'

function makeVersion(overrides: Partial<LibraryVersion> = {}): LibraryVersion {
  return {
    fileUid: 'uid-a',
    fid: '100',
    sourceId: '115:1',
    fileName: '星际远航.2024.mkv',
    extension: 'mkv',
    formatLabel: 'MKV',
    sizeBytes: 2_000_000_000,
    parentNativeId: '10',
    pickCode: 'pick-a',
    durationSec: 7200,
    qualityTags: ['4K'],
    presence: 'present',
    ...overrides,
  }
}

function makeManyFilms(count: number, overrides: Partial<LibraryFilm> = {}): LibraryFilm[] {
  return Array.from({ length: count }, (_, index) => {
    const version = makeVersion({
      fileUid: `uid-${index}`,
      fid: `fid-${index}`,
      fileName: `影片${index}.mkv`,
      pickCode: `pick-${index}`,
      parentNativeId: String(10 + index),
    })
    return makeFilm({
      mediaKey: `douban:many-${index}`,
      title: `影片${index}`,
      year: 2024,
      rating: 8.6,
      ratingSource: '豆瓣',
      genres: ['科幻'],
      directors: [],
      actors: [],
      versions: [version],
      defaultVersion: version,
      labelIds: [],
      addedAtMs: index + 1,
      ...overrides,
    })
  })
}

function makeFilm(overrides: Partial<LibraryFilm> = {}): LibraryFilm {
  const version = overrides.versions?.[0] ?? makeVersion()
  return {
    mediaKey: 'douban:1',
    title: '星际远航',
    aliases: [],
    year: 2024,
    mediaType: 'movie',
    categoryLabel: '电影',
    rating: 8.6,
    ratingSource: '豆瓣',
    genres: ['科幻', '冒险'],
    recordTags: [],
    plot: '一艘飞船驶向未知星系。',
    posterUrl: 'https://example.invalid/poster-a.jpg',
    backdropUrl: 'https://example.invalid/backdrop-a.jpg',
    directors: ['导演甲'],
    actors: [{ name: '演员甲' }],
    versions: [version],
    defaultVersion: version,
    labelIds: ['1'],
    addedAtMs: 100,
    durationSec: 7200,
    ...overrides,
  }
}

const versionA = makeVersion()
const versionB = makeVersion({
  fileUid: 'uid-b',
  fid: '200',
  fileName: '潮汐来信.2023.mkv',
  pickCode: 'pick-b',
})
const filmA = makeFilm({
  mediaKey: 'douban:1',
  title: '星际远航',
  rating: 8.6,
  versions: [versionA],
  defaultVersion: versionA,
  progress: {
    percent: 42,
    seconds: 2520,
    duration: 7200,
    recent: {} as never,
    version: versionA,
  },
})
const filmB = makeFilm({
  mediaKey: 'douban:2',
  title: '潮汐来信',
  year: 2023,
  rating: 7.6,
  genres: ['剧情'],
  versions: [versionB],
  defaultVersion: versionB,
  labelIds: ['2'],
  addedAtMs: 200,
})

const mocks = vi.hoisted(() => ({
  media: {
    snapshot: {
      enabled: true,
      syncing: false,
      indexPhase: 'idle',
      progressTotal: 0,
      scanProgress: undefined as { discoveredVideos?: number, totalHintVideos?: number } | undefined,
      scope: { mode: 'all', folders: [] } as { mode: 'all' | 'folders', folders: Array<{ cid: string, name: string, path?: string }> },
      counts: { presentFiles: 2, processed: 2, unmatched: 0, failed: 0 },
    },
    displayState: 'ready',
    percent: undefined as number | undefined,
    openPanel: vi.fn(),
    closePanel: vi.fn(),
    enable: vi.fn(async () => {}),
    listSubfolders: vi.fn(async () => []),
  },
  data: {
    initialized: true,
    loading: false,
    films: [] as LibraryFilm[],
    audits: [] as unknown[],
    tagsById: {
      1: { id: '1', name: '科幻收藏', color: '#2670FC' },
      2: { id: '2', name: '剧情精选', color: '#F78C26' },
    } as Record<string, { id: string, name: string, color: string }>,
    labelsByFid: {} as Record<string, unknown[]>,
    folderNames: { 10: '科幻片' } as Record<string, string>,
    ensureLoaded: vi.fn(async () => {}),
    ensureFolderNames: vi.fn(async () => {}),
    ensureFolderLabels: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    reloadFolderLabels: vi.fn(async () => {}),
    findFilm: vi.fn(),
    loadFilm: vi.fn(async () => undefined),
    ensureFilmLabels: vi.fn(async () => {}),
  },
}))

vi.mock('@/mediaLibrary', async () => {
  const { reactive } = await import('vue')
  return { useMediaLibraryStore: () => reactive(mocks.media) }
})

vi.mock('@/pages/library/store', async () => {
  const { reactive } = await import('vue')
  return { useLibraryDataStore: () => reactive(mocks.data) }
})

async function settle() {
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
}

async function mountHome() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/library', name: 'library', component: { render: () => null } },
      { path: '/library/film/:mediaKey', name: 'library-film', component: { render: () => null } },
      { path: '/video/:pickCode', name: 'video', component: { render: () => null } },
      { path: '/drive', name: 'drive', component: { render: () => null } },
      { path: '/drive/:cid', component: { render: () => null } },
    ],
  })
  await router.push('/library')
  await router.isReady()
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(LibraryHome) })
  app.use(router)
  app.mount(root)
  await settle()
  return {
    root,
    router,
    dispose: () => {
      app.unmount()
      root.remove()
    },
  }
}

function setInput(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function resetState() {
  mocks.media.snapshot = {
    enabled: true,
    syncing: false,
    indexPhase: 'idle',
    progressTotal: 0,
    scanProgress: undefined,
    scope: { mode: 'all', folders: [] },
    counts: { presentFiles: 2, processed: 2, unmatched: 0, failed: 0 },
  }
  mocks.media.displayState = 'ready'
  mocks.media.percent = undefined
  mocks.data.films = [filmA, filmB]
  mocks.data.initialized = true
  mocks.data.loading = false
  Object.assign(libraryUi, {
    immersive: false,
    query: '',
    category: 'all',
    genre: 'all',
    tag: 'all',
    sort: 'added',
    heroId: undefined,
    onboardingPreview: false,
  })
}

describe('library home', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetState()
    document.body.replaceChildren()
  })

  it('renders the hero, poster and landscape cards without star icons and deduplicates subtitles', async () => {
    const view = await mountHome()
    const hero = view.root.querySelector<HTMLElement>('[data-app-lib-hero]')!
    expect(hero).toBeTruthy()
    expect(hero.querySelector('h1')?.textContent).toBe('星际远航')
    expect(hero.querySelector('.lib-hero__rate')?.textContent).toBe('8.6 分')
    expect(hero.textContent).not.toContain('★')

    const cw = view.root.querySelector<HTMLElement>('[data-rail-sec="cw"]')!
    expect(cw.textContent).toContain('继续观看')
    expect(cw.textContent).not.toContain('接着上次的进度')
    expect(cw.querySelector('.lib-cwcard__meta')?.textContent).toContain('已看 42%')
    expect(cw.querySelector('.lib-cwcard__meta')?.textContent).toContain('还剩 78 分钟')
    expect(cw.querySelector('.lib-card-play')?.getAttribute('aria-label')).toBe('播放 星际远航')

    const all = view.root.querySelector<HTMLElement>('[data-rail-sec="all"]')!
    expect(all.textContent).toContain('最近加入')
    expect(all.textContent).not.toContain('新加入的排在前面')
    expect([...all.querySelectorAll('.lib-pcard__meta')].map(meta => meta.textContent)).toContain('2024 · 科幻 · 8.6 分')
    expect(all.textContent).not.toContain('★')
    expect(view.root.querySelector('[data-rail-sec="top"]')?.textContent).toContain('8 分以上')
    expect(view.root.querySelector('[data-app-lib-scan-banner]')).toBeNull()
    expect(view.root.textContent).not.toContain('待处理')
    view.dispose()
  })

  it('opens film detail from the card and hands playback to the existing player with progress', async () => {
    const view = await mountHome()
    view.root.querySelector<HTMLElement>('.lib-cwcard')!.click()
    await settle()
    expect(view.router.currentRoute.value.name).toBe('library-film')
    expect((view.router.currentRoute.value.params as { mediaKey?: string }).mediaKey).toBe('douban:1')

    await view.router.push('/library')
    await settle()
    view.root.querySelector<HTMLButtonElement>('.lib-cwcard .lib-card-play')!.click()
    await settle()
    expect(view.router.currentRoute.value.name).toBe('video')
    expect((view.router.currentRoute.value.params as { pickCode?: string }).pickCode).toBe('pick-a')
    expect(view.router.currentRoute.value.query.t).toBe('2520')
    view.dispose()
  })

  it('supports keyboard activation of cards while play button keeps its own action', async () => {
    const view = await mountHome()
    const poster = view.root.querySelector<HTMLElement>('.lib-pcard[data-film="douban:1"]')!
    poster.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle()
    expect(view.router.currentRoute.value.name).toBe('library-film')
    expect((view.router.currentRoute.value.params as { mediaKey?: string }).mediaKey).toBe('douban:1')

    await view.router.push('/library')
    await settle()
    view.root.querySelector<HTMLButtonElement>('.lib-pcard[data-film="douban:1"] .lib-card-play')!.click()
    await settle()
    expect(view.router.currentRoute.value.name).toBe('video')
    expect(view.router.currentRoute.value.query.t).toBe('2520')
    view.dispose()
  })

  it('opens category, genre and tag dropdowns with counts, current checks and a clear action', async () => {
    const view = await mountHome()
    const categoryButton = view.root.querySelector<HTMLButtonElement>('[data-action="lib-filter-menu"][data-menu="cat"]')!
    expect(categoryButton.textContent).toContain('分类')
    expect(categoryButton.textContent).toContain('全部')
    categoryButton.click()
    await settle()
    const pop = view.root.querySelector<HTMLElement>('section.lib-filters [role="listbox"][aria-label="按分类筛选"]')!
    expect(pop).toBeTruthy()
    expect([...pop.querySelectorAll('[role="option"]')].map(option => option.textContent?.replace(/\s+/g, ''))).toEqual([
      '全部2',
      '电影2',
      '剧集0',
      '动画0',
      '番号0',
    ])
    expect(pop.querySelector('[data-val="all"]')?.classList.contains('is-on')).toBe(true)
    pop.querySelector<HTMLButtonElement>('[data-val="tv"]')!.click()
    await settle()
    expect(libraryUi.category).toBe('tv')
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeNull()
    expect(view.root.querySelector('.lib-results')?.textContent).toContain('没有符合条件的影片。')
    expect(view.root.querySelector('.lib-flt-clear')).toBeTruthy()

    view.root.querySelector<HTMLButtonElement>('.lib-flt-clear')!.click()
    await settle()
    expect(libraryUi.category).toBe('all')
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeTruthy()

    view.root.querySelector<HTMLButtonElement>('[data-action="lib-filter-menu"][data-menu="genre"]')!.click()
    await settle()
    const genrePop = view.root.querySelector<HTMLElement>('section.lib-filters [role="listbox"][aria-label="按类型筛选"]')!
    expect(genrePop.querySelectorAll('[role="option"]').length).toBeGreaterThan(10)
    expect(genrePop.querySelector('[data-val="科幻"]')?.textContent).toContain('1')
    expect(genrePop.querySelector('[data-val="悬疑"]')?.textContent).toContain('0')
    genrePop.querySelector<HTMLButtonElement>('[data-val="剧情"]')!.click()
    await settle()
    expect(libraryUi.genre).toBe('剧情')
    expect(view.root.querySelectorAll('.lib-pcard')).toHaveLength(1)
    expect(view.root.querySelector('.lib-result-head')?.textContent).toContain('1 部')

    view.root.querySelector<HTMLButtonElement>('[data-action="lib-filter-menu"][data-menu="tag"]')!.click()
    await settle()
    const tagPop = view.root.querySelector<HTMLElement>('section.lib-filters [role="listbox"][aria-label="按 115 标签筛选"]')!
    expect(tagPop.querySelector('[data-val="1"]')?.textContent).toContain('科幻收藏')
    expect(tagPop.querySelector('[data-val="1"]')?.textContent).toContain('1')
    expect(tagPop.querySelector('[data-val="2"]')?.textContent).toContain('剧情精选')
    tagPop.querySelector<HTMLButtonElement>('[data-val="1"]')!.click()
    await settle()
    expect(libraryUi.tag).toBe('1')
    expect(view.root.querySelector('section.lib-filters .lib-flt-btn.is-set')).toBeTruthy()
    view.dispose()
  })

  it('closes filter menus on Escape and outside click and collapses the hero when searching', async () => {
    const view = await mountHome()
    const categoryButton = view.root.querySelector<HTMLButtonElement>('[data-action="lib-filter-menu"][data-menu="cat"]')!
    categoryButton.click()
    await settle()
    expect(view.root.querySelector('[role="listbox"][aria-label="按分类筛选"]')).toBeTruthy()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle()
    expect(view.root.querySelector('[role="listbox"][aria-label="按分类筛选"]')).toBeNull()

    categoryButton.click()
    await settle()
    expect(view.root.querySelector('[role="listbox"][aria-label="按分类筛选"]')).toBeTruthy()
    document.body.click()
    await settle()
    expect(view.root.querySelector('[role="listbox"][aria-label="按分类筛选"]')).toBeNull()

    const input = view.root.querySelector<HTMLInputElement>('#libSearchInput')!
    setInput(input, '潮汐')
    await settle()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeNull()
    expect(view.root.querySelector('.lib-results')?.textContent).toContain('搜索「潮汐」')
    expect(view.root.querySelectorAll('.lib-pcard')).toHaveLength(1)
    expect(view.root.querySelector('.lib-pcard__title')?.textContent).toBe('潮汐来信')
    view.root.querySelector<HTMLButtonElement>('.lib-search__clear')!.click()
    await settle()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeTruthy()
    view.dispose()
  })

  it('shows the scan banner with progress and opens the scan panel from 查看进度', async () => {
    mocks.media.snapshot.syncing = true
    mocks.media.snapshot.progressTotal = 100
    mocks.media.snapshot.counts = { presentFiles: 100, processed: 25, unmatched: 0, failed: 0 }
    mocks.media.percent = 25
    const view = await mountHome()
    const banner = view.root.querySelector<HTMLElement>('[data-app-lib-scan-banner]')!
    expect(banner).toBeTruthy()
    expect(banner.textContent).toContain('正在匹配海报与简介')
    expect(banner.textContent).toContain('已处理 25 / 100 个视频')
    expect(banner.querySelector('.lib-banner__bar i')?.getAttribute('style')).toContain('width: 25%')
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeNull()
    banner.querySelector<HTMLButtonElement>('.lib-banner__btn')!.click()
    expect(mocks.media.openPanel).toHaveBeenCalledWith('home')
    view.dispose()
  })

  it('windows filtered poster grids in pages and keeps rendered cards mounted when loading more', async () => {
    const films = makeManyFilms(LIBRARY_GRID_PAGE_SIZE + 7)
    mocks.data.films = films
    libraryUi.query = '影片'
    const view = await mountHome()
    const initialCards = view.root.querySelectorAll<HTMLElement>('.lib-poster-grid .lib-pcard')
    expect(initialCards).toHaveLength(LIBRARY_GRID_PAGE_SIZE)
    const firstCard = initialCards[0]
    const more = view.root.querySelector<HTMLButtonElement>('[data-action="load-more-results"]')!
    expect(more.textContent).toContain(`剩余 7 部`)
    more.click()
    await settle()
    const allCards = view.root.querySelectorAll<HTMLElement>('.lib-poster-grid .lib-pcard')
    expect(allCards).toHaveLength(films.length)
    expect(allCards[0]).toBe(firstCard)
    expect(view.root.querySelector('[data-action="load-more-results"]')).toBeNull()
    view.dispose()
  })

  it('caps rail previews, offers view all and returns to the rails', async () => {
    mocks.data.films = makeManyFilms(LIBRARY_RAIL_PREVIEW_LIMIT + 5)
    const view = await mountHome()
    expect(view.root.querySelectorAll('#rail-all .lib-pcard')).toHaveLength(LIBRARY_RAIL_PREVIEW_LIMIT)
    expect(view.root.querySelectorAll('#rail-top .lib-pcard')).toHaveLength(LIBRARY_RAIL_PREVIEW_LIMIT)
    const viewAll = view.root.querySelector<HTMLButtonElement>('[data-action="rail-view-all"][data-rail="all"]')!
    expect(viewAll.textContent).toContain('查看全部')
    viewAll.click()
    await settle()
    const section = view.root.querySelector<HTMLElement>('[data-app-lib-view-all="all"]')!
    expect(section).toBeTruthy()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeNull()
    expect(section.querySelector('.lib-result-head h2')?.textContent).toBe('最近加入')
    expect(section.querySelectorAll('.lib-poster-grid .lib-pcard')).toHaveLength(LIBRARY_RAIL_PREVIEW_LIMIT + 5)
    section.querySelector<HTMLButtonElement>('[data-action="back-home"]')!.click()
    await settle()
    expect(view.root.querySelector('[data-app-lib-view-all]')).toBeNull()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeTruthy()
    expect(view.root.querySelectorAll('#rail-all .lib-pcard')).toHaveLength(LIBRARY_RAIL_PREVIEW_LIMIT)
    view.dispose()
  })

  it('loads folder names and labels only for the visible folder cards', async () => {
    const films = makeManyFilms(8)
    mocks.data.films = films
    mocks.data.audits = films.map((film, index) => ({
      fileUid: film.versions[0]!.fileUid,
      sourceId: '115:1',
      parentNativeId: String(10 + index),
      fileName: film.versions[0]!.fileName,
      presence: 'present',
      parsedIdentity: {},
      status: 'matched',
      mediaKey: film.mediaKey,
      retryCount: 0,
    })) as never
    const view = await mountHome()
    await settle()
    await vi.waitFor(() => expect(mocks.data.ensureFolderLabels).toHaveBeenCalled())
    const expected = ['10', '11', '12', '13', '14', '15']
    expect(mocks.data.ensureFolderNames).toHaveBeenCalledWith(expected)
    expect(mocks.data.ensureFolderLabels).toHaveBeenCalledWith(expected)
    expect(view.root.querySelectorAll('.lib-folder-card')).toHaveLength(6)
    view.dispose()
  })

  it('renders the v4 onboarding page when disabled and the preview note from the toolbar', async () => {
    mocks.media.snapshot.enabled = false
    const view = await mountHome()
    expect(view.root.querySelector('[data-app-library-onboarding]')).toBeTruthy()
    expect(view.root.querySelector('[data-app-library-onboarding] h1')?.getAttribute('aria-label')).toBe('网盘里的视频，自动变成一座影库')
    expect(view.root.querySelector('.lib-filters')).toBeNull()
    expect(view.root.querySelector('#libSearchInput')).toBeNull()
    view.dispose()

    resetState()
    libraryUi.onboardingPreview = true
    const preview = await mountHome()
    expect(preview.root.querySelector('[data-app-library-onboarding]')?.getAttribute('data-preview')).toBe('true')
    expect(preview.root.querySelector('[data-app-lib-preview-note]')?.textContent).toContain('正在预览开启引导 · 不会改动影库状态')
    expect(preview.root.querySelector('.lib-onb-actions')?.textContent).toContain('返回影库')
    preview.dispose()
  })
})
