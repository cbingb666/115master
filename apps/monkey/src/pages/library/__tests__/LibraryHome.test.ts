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
  posterUrl: 'https://example.invalid/poster-b.jpg',
  backdropUrl: 'https://example.invalid/backdrop-b.jpg',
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

async function mountHome(query: Record<string, string | string[]> = {}) {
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
  await router.push({ path: '/library', query })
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

function dispatchPointer(
  target: EventTarget,
  type: string,
  clientX: number,
  options: { button?: number, pointerType?: string, pointerId?: number } = {},
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    button: options.button ?? 0,
  })
  Object.defineProperty(event, 'pointerType', { value: options.pointerType ?? 'mouse' })
  Object.defineProperty(event, 'pointerId', { value: options.pointerId ?? 1 })
  target.dispatchEvent(event)
  return event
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
    const metas = [...all.querySelectorAll('.lib-pcard__meta')].map(meta => meta.textContent)
    expect(metas).toContain('2024 · 电影 · 科幻 / 冒险')
    expect(metas.some(meta => meta?.includes('8.6'))).toBe(false)
    const firstPoster = all.querySelector<HTMLElement>('.lib-pcard[data-film="douban:1"]')!
    expect(firstPoster.querySelector('.lib-pcard__rate')?.textContent?.replace(/\s+/g, '')).toBe('8.6分')
    expect(all.textContent).not.toContain('★')
    const top = view.root.querySelector<HTMLElement>('[data-rail-sec="top"]')!
    expect(top.querySelector('.lib-sec-sub')).toBeNull()
    expect(top.textContent).not.toContain('8 分以上')
    expect(top.querySelector('.lib-sec-cnt')?.textContent).toContain('部')
    expect(view.root.querySelector('[data-app-lib-scan-banner]')).toBeNull()
    expect(view.root.textContent).not.toContain('待处理')
    view.dispose()
  })

  it('renders the full-bleed hero layers with a deterministic palette and swaps them with the film', async () => {
    const view = await mountHome()
    const wrap = view.root.querySelector<HTMLElement>('.hero-wrap')!
    const hero = wrap.querySelector<HTMLElement>('[data-app-lib-hero]')!
    const bg = hero.querySelector<HTMLElement>('.lib-hero__bg')!
    const ambient = wrap.querySelector<HTMLElement>('.lib-hero__ambient')!
    expect(hero.getAttribute('data-hero-film')).toBe('douban:1')
    expect(bg.style.backgroundImage).toContain('backdrop-a.jpg')
    expect(ambient.style.getPropertyValue('--hero-art')).toContain('backdrop-a.jpg')
    expect(ambient.style.getPropertyValue('--glow-a')).toBeTruthy()
    expect(ambient.getAttribute('aria-hidden')).toBe('true')

    libraryUi.heroId = 'douban:2'
    await settle()
    expect(wrap.querySelector('[data-app-lib-hero]')?.getAttribute('data-hero-film')).toBe('douban:2')
    await vi.waitFor(() => {
      expect(wrap.querySelectorAll('.lib-hero__bg')).toHaveLength(1)
      expect(wrap.querySelectorAll('.lib-hero__ambient')).toHaveLength(1)
    })
    const backgrounds = wrap.querySelectorAll<HTMLElement>('.lib-hero__bg')
    expect(backgrounds).toHaveLength(1)
    expect(backgrounds[0]!.style.backgroundImage).toContain('backdrop-b.jpg')
    const ambients = wrap.querySelectorAll<HTMLElement>('.lib-hero__ambient')
    expect(ambients).toHaveLength(1)
    expect(ambients[0]!.style.getPropertyValue('--hero-art')).toContain('backdrop-b.jpg')
    expect(ambients[0]!.style.getPropertyValue('--glow-a')).toBeTruthy()
    view.dispose()
  })

  it('shows the glass filter empty state with individually removable chips and restores the library', async () => {
    const view = await mountHome({ q: '不存在', cat: 'tv', genre: '悬疑', tag: '2' })
    const empty = view.root.querySelector<HTMLElement>('.lib-empty-state')!
    expect(empty).toBeTruthy()
    expect(empty.querySelector('.empty-eyebrow')?.textContent).toBe('筛选结果')
    expect(empty.querySelector('h3')?.textContent).toBe('没有符合条件的影片')
    expect(empty.querySelector('.empty-art__icon')).toBeTruthy()
    expect(empty.querySelectorAll('.empty-poster')).toHaveLength(3)
    expect(empty.querySelector('.empty-actions .lib-btn--primary')?.textContent).toBe('清除筛选')
    const chipKeys = [...empty.querySelectorAll<HTMLElement>('[data-chip]')].map(chip => chip.getAttribute('data-chip'))
    expect(chipKeys).toEqual(['query', 'cat', 'genre', 'tag'])

    empty.querySelector<HTMLElement>('[data-chip="query"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.q).toBeUndefined()
    expect(view.router.currentRoute.value.query.cat).toBe('tv')
    expect(view.root.querySelector('.lib-empty-state')).toBeTruthy()
    view.root.querySelector<HTMLElement>('[data-chip="cat"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.cat).toBeUndefined()
    expect(view.router.currentRoute.value.query.genre).toBe('悬疑')
    view.root.querySelector<HTMLElement>('[data-chip="tag"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.tag).toBeUndefined()
    expect(view.router.currentRoute.value.query.genre).toBe('悬疑')
    expect(view.root.querySelector('.lib-empty-state')).toBeTruthy()
    view.root.querySelector<HTMLElement>('[data-chip="genre"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.genre).toBeUndefined()
    expect(view.root.querySelector('.lib-empty-state')).toBeNull()
    expect(view.root.querySelector('#rail-all .lib-pcard')).toBeTruthy()
    view.dispose()
  })

  it('returns home from the empty state via its secondary action', async () => {
    const view = await mountHome({ cat: 'tv' })
    expect(view.root.querySelector('.lib-empty-state')).toBeTruthy()
    view.root.querySelector<HTMLButtonElement>('.lib-empty-state [data-action="back-home"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.cat).toBeUndefined()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeTruthy()
    view.dispose()
  })

  it('drags only the continue-watching rail and keeps other rails and clicks intact', async () => {
    const view = await mountHome()
    const cw = view.root.querySelector<HTMLElement>('#rail-cw')!
    const all = view.root.querySelector<HTMLElement>('#rail-all')!
    expect(cw.classList.contains('drag-scroll')).toBe(true)
    expect(cw.getAttribute('data-drag')).toBe('true')
    expect(all.classList.contains('drag-scroll')).toBe(false)
    expect(all.getAttribute('data-drag')).toBe('false')

    Object.defineProperty(cw, 'scrollWidth', { configurable: true, value: 900 })
    Object.defineProperty(cw, 'clientWidth', { configurable: true, value: 300 })
    Object.defineProperty(all, 'scrollWidth', { configurable: true, value: 900 })
    Object.defineProperty(all, 'clientWidth', { configurable: true, value: 300 })
    let cwScroll = 120
    let allScroll = 60
    Object.defineProperty(cw, 'scrollLeft', {
      configurable: true,
      get: () => cwScroll,
      set: (value) => {
        cwScroll = value
      },
    })
    Object.defineProperty(all, 'scrollLeft', {
      configurable: true,
      get: () => allScroll,
      set: (value) => {
        allScroll = value
      },
    })

    let cwClicks = 0
    let allClicks = 0
    const cwCard = cw.querySelector<HTMLElement>('.lib-cwcard')!
    const allCard = all.querySelector<HTMLElement>('.lib-pcard')!
    cwCard.addEventListener('click', () => {
      cwClicks += 1
    })
    allCard.addEventListener('click', () => {
      allClicks += 1
    })
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)

    dispatchPointer(cwCard, 'pointerdown', 300)
    dispatchPointer(window, 'pointermove', 260)
    expect(cwScroll).toBe(160)
    expect(cw.classList.contains('is-dragging')).toBe(true)
    expect(document.body.classList.contains('is-drag-scrolling')).toBe(true)
    dispatchPointer(window, 'pointerup', 260)
    expect(cw.classList.contains('is-dragging')).toBe(false)
    expect(document.body.classList.contains('is-drag-scrolling')).toBe(false)
    cwCard.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(cwClicks).toBe(0)

    now.mockReturnValue(1200)
    cwCard.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(cwClicks).toBe(1)

    dispatchPointer(cwCard, 'pointerdown', 300)
    dispatchPointer(window, 'pointermove', 297)
    dispatchPointer(window, 'pointerup', 297)
    expect(cwScroll).toBe(160)
    cwCard.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(cwClicks).toBe(2)

    const play = cw.querySelector<HTMLElement>('.lib-card-play')!
    dispatchPointer(play, 'pointerdown', 300)
    dispatchPointer(window, 'pointermove', 220)
    dispatchPointer(window, 'pointerup', 220)
    expect(cwScroll).toBe(160)

    dispatchPointer(cwCard, 'pointerdown', 300, { button: 2 })
    dispatchPointer(window, 'pointermove', 220)
    dispatchPointer(window, 'pointerup', 220)
    expect(cwScroll).toBe(160)

    dispatchPointer(allCard, 'pointerdown', 300)
    dispatchPointer(window, 'pointermove', 260)
    dispatchPointer(window, 'pointerup', 260)
    expect(allScroll).toBe(60)
    expect(all.classList.contains('is-dragging')).toBe(false)
    allCard.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(allClicks).toBe(1)
    now.mockRestore()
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
    expect(view.router.currentRoute.value.query.cat).toBe('tv')
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeNull()
    const empty = view.root.querySelector<HTMLElement>('.lib-results .lib-empty-state')!
    expect(empty.textContent).toContain('没有符合条件的影片')
    expect(empty.querySelector('[data-chip="cat"]')?.textContent).toContain('分类：剧集')
    expect(view.root.querySelector('.lib-flt-clear')).toBeTruthy()

    view.root.querySelector<HTMLButtonElement>('.lib-flt-clear')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.cat).toBeUndefined()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeTruthy()

    view.root.querySelector<HTMLButtonElement>('[data-action="lib-filter-menu"][data-menu="genre"]')!.click()
    await settle()
    const genrePop = view.root.querySelector<HTMLElement>('section.lib-filters [role="listbox"][aria-label="按类型筛选"]')!
    expect(genrePop.querySelectorAll('[role="option"]').length).toBeGreaterThan(10)
    expect(genrePop.querySelector('[data-val="科幻"]')?.textContent).toContain('1')
    expect(genrePop.querySelector('[data-val="悬疑"]')?.textContent).toContain('0')
    genrePop.querySelector<HTMLButtonElement>('[data-val="剧情"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.genre).toBe('剧情')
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
    expect(view.router.currentRoute.value.query.tag).toBe('1')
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
    expect(view.router.currentRoute.value.query.q).toBe('潮汐')
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeNull()
    expect(view.root.querySelector('.lib-results')?.textContent).toContain('搜索「潮汐」')
    expect(view.root.querySelectorAll('.lib-pcard')).toHaveLength(1)
    expect(view.root.querySelector('.lib-pcard__title')?.textContent).toBe('潮汐来信')
    view.root.querySelector<HTMLButtonElement>('.lib-search__clear')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.q).toBeUndefined()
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
    const bannerBtn = banner.querySelector<HTMLButtonElement>('.lib-banner__btn')!
    bannerBtn.click()
    expect(mocks.media.openPanel).toHaveBeenCalledWith('home', bannerBtn)
    view.dispose()
  })

  it('windows filtered poster grids in pages and keeps rendered cards mounted when loading more', async () => {
    const films = makeManyFilms(LIBRARY_GRID_PAGE_SIZE + 7)
    mocks.data.films = films
    const view = await mountHome({ q: '影片' })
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
    expect(view.router.currentRoute.value.query.view).toBe('all')
    const section = view.root.querySelector<HTMLElement>('[data-app-lib-view-all="all"]')!
    expect(section).toBeTruthy()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeNull()
    expect(section.querySelector('.lib-result-head h2')?.textContent).toBe('最近加入')
    expect(section.querySelectorAll('.lib-poster-grid .lib-pcard')).toHaveLength(LIBRARY_RAIL_PREVIEW_LIMIT + 5)
    section.querySelector<HTMLButtonElement>('[data-action="back-home"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.view).toBeUndefined()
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

  it('restores filter, sort and view-all state from the route query with filters taking precedence', async () => {
    const filtered = await mountHome({ q: '潮汐', cat: 'movie', genre: '剧情', tag: '2', sort: 'year', view: 'all' })
    expect(filtered.root.querySelector('[data-app-lib-view-all]')).toBeNull()
    expect(filtered.root.querySelector('.lib-results')?.textContent).toContain('搜索「潮汐」')
    expect(filtered.root.querySelectorAll('.lib-results .lib-pcard')).toHaveLength(1)
    expect(filtered.root.querySelector('.lib-pcard__title')?.textContent).toBe('潮汐来信')
    expect(filtered.root.querySelector('[data-app-lib-hero]')).toBeNull()
    expect(filtered.root.querySelector('section.lib-filters .lib-flt-btn.is-set')).toBeTruthy()
    filtered.dispose()

    mocks.data.films = [filmA, filmB]
    const sorted = await mountHome({ sort: 'rating' })
    expect(sorted.root.querySelector('[data-app-lib-hero]')).toBeTruthy()
    expect(sorted.root.querySelector('#rail-top')).toBeNull()
    expect(sorted.root.querySelector('[data-rail-sec="all"] .lib-sec-head h2')?.textContent).toBe('全部影片')
    sorted.dispose()

    const viewAll = await mountHome({ view: 'cw' })
    expect(viewAll.root.querySelector('[data-app-lib-view-all="cw"]')?.textContent).toContain('继续观看')
    expect(viewAll.root.querySelector('[data-app-lib-hero]')).toBeNull()
    viewAll.dispose()
  })

  it('writes filter, sort and view-all actions to the route query and preserves unrelated keys', async () => {
    mocks.data.films = makeManyFilms(LIBRARY_RAIL_PREVIEW_LIMIT + 5, { labelIds: ['2'] })
    const unrelated = {
      panel: 'library',
      panelTab: 'unmatched',
      panelQ: 'dune',
      panelPage: '2',
      panelSize: '30',
      _modal: 'lib',
      fb_cid: '100',
      locator: 'zone-a',
    }
    const view = await mountHome({ ...unrelated, cat: 'tv' })
    function expectUnrelated() {
      for (const [key, value] of Object.entries(unrelated))
        expect(view.router.currentRoute.value.query[key]).toBe(value)
    }
    const replace = vi.spyOn(view.router, 'replace')
    const push = vi.spyOn(view.router, 'push')
    expect(view.router.currentRoute.value.query.cat).toBe('tv')
    expectUnrelated()

    const input = view.root.querySelector<HTMLInputElement>('#libSearchInput')!
    setInput(input, '星际')
    await settle()
    expect(replace).toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
    expect(view.router.currentRoute.value.query.q).toBe('星际')
    expect(view.router.currentRoute.value.query.cat).toBe('tv')
    expectUnrelated()

    replace.mockClear()
    push.mockClear()
    view.root.querySelector<HTMLButtonElement>('.lib-results [data-action="clear-filters"]')!.click()
    await settle()
    expect(replace).toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
    expect(view.router.currentRoute.value.query.q).toBeUndefined()
    expect(view.router.currentRoute.value.query.cat).toBeUndefined()
    expect(view.router.currentRoute.value.query.genre).toBeUndefined()
    expect(view.router.currentRoute.value.query.tag).toBeUndefined()
    expectUnrelated()

    push.mockClear()
    view.root.querySelector<HTMLButtonElement>('[data-action="lib-filter-menu"][data-menu="cat"]')!.click()
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-action="lib-cat"][data-val="tv"]')!.click()
    await settle()
    expect(push).toHaveBeenCalledTimes(1)
    expect(view.router.currentRoute.value.query.cat).toBe('tv')
    expectUnrelated()

    view.root.querySelector<HTMLButtonElement>('[data-action="lib-filter-menu"][data-menu="genre"]')!.click()
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-action="lib-genre"][data-val="剧情"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.genre).toBe('剧情')
    expectUnrelated()

    view.root.querySelector<HTMLButtonElement>('[data-action="lib-filter-menu"][data-menu="tag"]')!.click()
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-action="lib-tag"][data-val="2"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.tag).toBe('2')
    expectUnrelated()

    view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort-menu"]')!.click()
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort"][data-val="title"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.sort).toBe('title')
    expectUnrelated()

    view.root.querySelector<HTMLButtonElement>('.lib-results [data-action="clear-filters"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.q).toBeUndefined()
    expect(view.router.currentRoute.value.query.cat).toBeUndefined()
    expect(view.router.currentRoute.value.query.genre).toBeUndefined()
    expect(view.router.currentRoute.value.query.tag).toBeUndefined()
    expect(view.router.currentRoute.value.query.sort).toBe('title')

    push.mockClear()
    view.root.querySelector<HTMLButtonElement>('[data-action="rail-view-all"][data-rail="all"]')!.click()
    await settle()
    expect(push).toHaveBeenCalled()
    expect(view.router.currentRoute.value.query.view).toBe('all')
    expect(view.router.currentRoute.value.query.sort).toBe('title')
    expectUnrelated()

    view.root.querySelector<HTMLButtonElement>('[data-app-lib-view-all] [data-action="back-home"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.view).toBeUndefined()
    expect(view.router.currentRoute.value.query.sort).toBe('title')
    expectUnrelated()

    view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort-menu"]')!.click()
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort"][data-val="added"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.sort).toBeUndefined()
    expectUnrelated()
    view.dispose()
  })

  it('clears only filter values and the view-all rail from the route query', async () => {
    const view = await mountHome({
      q: '潮汐',
      cat: 'movie',
      genre: '剧情',
      tag: '2',
      sort: 'year',
      view: 'cw',
      panel: 'library',
      panelPage: '2',
    })
    expect(view.root.querySelector('[data-app-lib-view-all]')).toBeNull()
    view.root.querySelector<HTMLButtonElement>('.lib-results [data-action="clear-filters"]')!.click()
    await settle()
    const query = view.router.currentRoute.value.query
    expect(query.q).toBeUndefined()
    expect(query.cat).toBeUndefined()
    expect(query.genre).toBeUndefined()
    expect(query.tag).toBeUndefined()
    expect(query.view).toBeUndefined()
    expect(query.sort).toBe('year')
    expect(query.panel).toBe('library')
    expect(query.panelPage).toBe('2')
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeTruthy()
    expect(view.root.querySelector('[data-rail-sec="all"] .lib-sec-head h2')?.textContent).toBe('全部影片')
    view.dispose()
  })

  it('falls back to defaults for invalid or duplicate route query values', async () => {
    const view = await mountHome({
      cat: 'bogus',
      sort: 'bogus',
      view: 'bogus',
      q: ['a', 'b'],
      genre: 'bogus',
      tag: 'bogus',
    })
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeTruthy()
    expect(view.root.querySelector('.lib-results')).toBeNull()
    expect(view.root.querySelector('[data-app-lib-view-all]')).toBeNull()
    expect(view.root.querySelector<HTMLInputElement>('#libSearchInput')?.value).toBe('')
    expect(view.root.querySelector('#rail-top')).toBeTruthy()
    expect(view.root.querySelector('[data-rail-sec="all"] .lib-sec-head h2')?.textContent).toBe('最近加入')
    view.dispose()
  })

  it('round-trips view-all and filter changes through browser history', async () => {
    mocks.data.films = makeManyFilms(LIBRARY_RAIL_PREVIEW_LIMIT + 5)
    const view = await mountHome({ sort: 'year' })
    view.root.querySelector<HTMLButtonElement>('[data-action="rail-view-all"][data-rail="all"]')!.click()
    await vi.waitFor(() => expect(view.router.currentRoute.value.query.view).toBe('all'))
    await settle()
    expect(view.root.querySelector('[data-app-lib-view-all="all"] .lib-result-head h2')?.textContent).toBe('全部影片')
    view.root.querySelector<HTMLButtonElement>('[data-app-lib-view-all] [data-action="back-home"]')!.click()
    await vi.waitFor(() => expect(view.router.currentRoute.value.query.view).toBeUndefined())
    await settle()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeTruthy()
    expect(view.root.querySelector('#rail-all .lib-pcard')).toBeTruthy()

    view.router.back()
    await vi.waitFor(() => expect(view.router.currentRoute.value.query.view).toBe('all'))
    await settle()
    expect(view.root.querySelector('[data-app-lib-view-all="all"]')).toBeTruthy()
    view.router.back()
    await vi.waitFor(() => expect(view.router.currentRoute.value.query.view).toBeUndefined())
    await settle()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeTruthy()

    view.root.querySelector<HTMLButtonElement>('[data-action="lib-filter-menu"][data-menu="cat"]')!.click()
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-action="lib-cat"][data-val="tv"]')!.click()
    await vi.waitFor(() => expect(view.router.currentRoute.value.query.cat).toBe('tv'))
    await settle()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeNull()
    view.router.back()
    await vi.waitFor(() => expect(view.router.currentRoute.value.query.cat).toBeUndefined())
    await settle()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeTruthy()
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

  it('shows valid codes in the hero kicker and card titles and falls back to 番号 when missing', async () => {
    const javVersion = makeVersion({
      fileUid: 'uid-jav',
      fid: 'j1',
      fileName: 'www.98T.la@RBD-827.mp4',
      pickCode: 'pick-j',
    })
    const missingVersion = makeVersion({
      fileUid: 'uid-missing',
      fid: 'm1',
      fileName: '午後の人妻.mp4',
      pickCode: 'pick-m',
    })
    const javFilm = makeFilm({
      mediaKey: 'jav:RBD-827',
      title: 'RBD-827 奴隷ソープに堕とされた人妻16',
      code: 'RBD-827',
      mediaType: 'jav',
      categoryLabel: '番号',
      ratingSource: 'JavDB',
      genres: ['剧情'],
      versions: [javVersion],
      defaultVersion: javVersion,
      progress: {
        percent: 90,
        seconds: 6480,
        duration: 7200,
        recent: {} as never,
        version: javVersion,
      },
      backdropUrl: 'https://example.invalid/backdrop-j.jpg',
    })
    const missingFilm = makeFilm({
      mediaKey: 'jav:missing',
      title: '午後の人妻 ～ 未匹配',
      mediaType: 'jav',
      categoryLabel: '番号',
      rating: 7.1,
      ratingSource: 'JavDB',
      genres: ['剧情'],
      progress: undefined,
      versions: [missingVersion],
      defaultVersion: missingVersion,
      addedAtMs: 50,
    })
    mocks.data.films = [javFilm, missingFilm]
    const view = await mountHome()
    const hero = view.root.querySelector<HTMLElement>('[data-app-lib-hero]')!
    const heroKicker = hero.querySelector('.lib-hero__kicker')!
    expect(heroKicker.textContent).toContain('RBD-827 · JavDB')
    expect(heroKicker.textContent).not.toContain('番号')
    expect(heroKicker.querySelector('.lib-hero__code')?.textContent).toBe('RBD-827')
    expect(hero.querySelector('h1')?.textContent).toBe('奴隷ソープに堕とされた人妻16')

    const poster = view.root.querySelector<HTMLElement>('.lib-pcard[data-film="jav:RBD-827"]')!
    expect(poster.querySelector('.lib-card-code')?.textContent).toBe('RBD-827')
    expect(poster.querySelector('.lib-pcard__title')?.textContent).toBe('RBD-827 奴隷ソープに堕とされた人妻16')
    expect(poster.querySelector('.lib-pcard__meta')?.textContent).toBe('2024 · 剧情')
    expect(poster.getAttribute('aria-label')).toBe('RBD-827 奴隷ソープに堕とされた人妻16，查看详情')

    const missingPoster = view.root.querySelector<HTMLElement>('.lib-pcard[data-film="jav:missing"]')!
    expect(missingPoster.querySelector('.lib-card-code')).toBeNull()
    expect(missingPoster.querySelector('.lib-pcard__title')?.textContent).toBe('午後の人妻 ～ 未匹配')
    expect(missingPoster.querySelector('.lib-pcard__meta')?.textContent).toContain('番号')
    expect(missingPoster.getAttribute('aria-label')).toBe('午後の人妻 ～ 未匹配，查看详情')

    const cw = view.root.querySelector<HTMLElement>('[data-rail-sec="cw"]')!
    expect(cw.querySelector('.lib-cwcard__title .lib-card-code')?.textContent).toBe('RBD-827')
    expect(cw.querySelector('.lib-cwcard__title')?.textContent).toBe('RBD-827 奴隷ソープに堕とされた人妻16')

    libraryUi.heroId = 'jav:missing'
    await settle()
    const fallbackHero = view.root.querySelector<HTMLElement>('[data-app-lib-hero]')!
    expect(fallbackHero.getAttribute('data-hero-film')).toBe('jav:missing')
    expect(fallbackHero.querySelector('.lib-hero__kicker')?.textContent).toContain('番号 · JavDB')
    expect(fallbackHero.querySelector('h1')?.textContent).toBe('午後の人妻 ～ 未匹配')
    view.dispose()
  })
})
