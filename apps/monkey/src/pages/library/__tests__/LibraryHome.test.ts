// @vitest-environment jsdom
import type { LibraryFilm, LibraryVersion } from '../model'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import { createMemoryHistory, createRouter, RouterView, useRoute, useRouter } from 'vue-router'
import LibraryHome, { LIBRARY_RAIL_PREVIEW_LIMIT } from '../LibraryHome'
import { returnFromLibraryDetail } from '../routeState'
import { libraryUi } from '../state'
import { createLibraryVisitHistory } from '../visitHistory'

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
      uid: 'mock-account',
      syncing: false,
      indexPhase: 'idle',
      progressTotal: 0,
      scanProgress: undefined as { discoveredVideos?: number, totalHintVideos?: number } | undefined,
      scope: { mode: 'all', folders: [] } as { mode: 'all' | 'folders', folders: Array<{ cid: string, name: string, path?: string }> },
      counts: { presentFiles: 2, processed: 2, unmatched: 0, failed: 0 },
      error: undefined as { message: string } | undefined,
      backgroundPaused: false,
    },
    localCatalog: { kind: 'ready' } as { kind: 'ready' | 'loading' } | { kind: 'failed', message: string },
    displayState: 'ready',
    percent: undefined as number | undefined,
    openPanel: vi.fn(),
    closePanel: vi.fn(),
    enable: vi.fn(async () => {}),
    listUnmatchedFiles: vi.fn(async () => [{
      fileUid: 'drive::51',
      fileName: '测试视频.mkv',
      parentNativeId: '9',
      status: 'failed',
      waitingForSource: true,
      retryNotBeforeMs: Date.now() + 60_000,
    }]),
    listSubfolders: vi.fn(async () => []),
  },
  data: {
    initialized: true,
    loading: false,
    refreshing: false,
    indexReading: false,
    indexPending: false,
    error: '',
    recentError: '',
    films: [] as LibraryFilm[],
    tagsById: {
      1: { id: '1', name: '科幻收藏', color: '#2670FC' },
      2: { id: '2', name: '剧情精选', color: '#F78C26' },
    } as Record<string, { id: string, name: string, color: string }>,
    labelsByFid: {} as Record<string, unknown[]>,
    labelFolderStates: {} as Record<string, 'loading' | 'ready' | 'error'>,
    favoriteRanks: new Map<string, number>(),
    refreshFavorites: vi.fn(),
    openHome: vi.fn(),
    retryHome: vi.fn(),
    ensureFolderLabels: vi.fn(async (_cids: string[]) => {}),
    needsFolderLabels: vi.fn(() => true),
    refresh: vi.fn(async () => {}),
    refreshRecentNow: vi.fn(async () => {}),
    reloadFolderLabels: vi.fn(async () => {}),
    findFilm: vi.fn(),
    loadFilm: vi.fn(async () => undefined),
    ensureFilmLabels: vi.fn(async () => {}),
  },
  storeData: null as ({ labelFolderStates: Record<string, 'loading' | 'ready' | 'error'> } & Record<string, unknown>) | null,
}))

mocks.data.ensureFolderLabels.mockImplementation(async (cids: string[]) => {
  const data = mocks.storeData ?? mocks.data
  const next = { ...data.labelFolderStates }
  for (const cid of cids)
    next[cid] = 'ready'
  data.labelFolderStates = next
})

vi.mock('@/app/modalContext', () => ({ useAppModal: () => ({ alert: vi.fn() }) }))

vi.mock('@/mediaLibrary', async () => {
  const { reactive } = await import('vue')
  return { useMediaLibraryStore: () => reactive(mocks.media) }
})

vi.mock('@/pages/library/store', async () => {
  const { reactive } = await import('vue')
  const data = reactive(mocks.data)
  mocks.storeData = data
  return { useLibraryDataStore: () => data }
})

async function settle() {
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
}

async function mountHome(query: Record<string, string | string[]> = {}, visitHistory = false) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/library', name: 'library', component: LibraryHome },
      {
        path: '/library/film/:mediaKey',
        name: 'library-film',
        component: {
          setup() {
            const router = useRouter()
            const route = useRoute()
            return () => h('button', { onClick: () => returnFromLibraryDetail(router, route.query.from) }, '返回影库')
          },
        },
      },
      { path: '/video/:pickCode', name: 'video', component: { render: () => null } },
      { path: '/drive', name: 'drive', component: { render: () => null } },
      { path: '/drive/:cid', component: { render: () => null } },
    ],
  })
  await router.push({ path: '/library', query })
  await router.isReady()
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    setup() {
      if (visitHistory)
        createLibraryVisitHistory(router)
      return () => h(visitHistory ? RouterView : LibraryHome)
    },
  })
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
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
  })
  Object.defineProperty(event, 'pointerType', { value: 'mouse' })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  target.dispatchEvent(event)
  return event
}

function resetState() {
  localStorage.removeItem('115Master_drive_list_load_mode')
  localStorage.removeItem('115Master_file_page_size')
  mocks.media.snapshot = {
    enabled: true,
    uid: 'mock-account',
    syncing: false,
    indexPhase: 'idle',
    progressTotal: 0,
    scanProgress: undefined,
    scope: { mode: 'all', folders: [] },
    counts: { presentFiles: 2, processed: 2, unmatched: 0, failed: 0 },
    error: undefined,
    backgroundPaused: false,
  }
  mocks.media.displayState = 'ready'
  mocks.media.percent = undefined
  mocks.data.films = [filmA, filmB]
  mocks.data.favoriteRanks = new Map()
  mocks.data.labelFolderStates = {}
  mocks.data.tagsById = {
    1: { id: '1', name: '科幻收藏', color: '#2670FC' },
    2: { id: '2', name: '剧情精选', color: '#F78C26' },
  }
  mocks.data.initialized = true
  mocks.data.loading = false
  mocks.data.refreshing = false
  mocks.data.indexReading = false
  mocks.data.indexPending = false
  mocks.media.localCatalog = { kind: 'ready' }
  mocks.data.error = ''
  mocks.data.recentError = ''
  Object.assign(libraryUi, {
    sidebarCollapsed: false,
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

  it('renders the hero, separate card actions, ratings and remaining playback time', async () => {
    const view = await mountHome()
    const hero = view.root.querySelector<HTMLElement>('[data-app-lib-hero]')!
    expect(hero).toBeTruthy()
    expect(hero.querySelector('h1')?.textContent).toBe('星际远航')
    expect(hero.querySelector('.lib-hero__rate')?.getAttribute('aria-label')).toBe('8.6 分')
    expect(hero.textContent).not.toContain('★')

    const cw = view.root.querySelector<HTMLElement>('[data-rail-sec="cw"]')!
    expect(cw.textContent).toContain('继续观看')
    expect(cw.textContent).not.toContain('接着上次的进度')
    expect(cw.querySelector('[role="meter"]')?.getAttribute('aria-valuenow')).toBe('42')
    expect(cw.querySelector('.lib-cwcard__meta')?.textContent).toContain('剩余 78 分钟')
    expect(cw.querySelector('.lib-card-play')?.getAttribute('aria-label')).toBe('播放 星际远航')

    const all = view.root.querySelector<HTMLElement>('[data-rail-sec="all"]')!
    expect(all.textContent).toContain('最近加入')
    expect(all.textContent).not.toContain('新加入的排在前面')
    const metas = [...all.querySelectorAll('.lib-pcard__meta')].map(meta => meta.textContent)
    expect(metas).toContain('2024 · 科幻 / 冒险')
    expect(metas.some(meta => meta?.includes('8.6'))).toBe(false)
    const firstPoster = all.querySelector<HTMLElement>('.lib-pcard[data-film="douban:1"]')!
    expect(firstPoster.querySelector('.lib-pcard__rate')?.textContent?.replace(/\s+/g, '')).toBe('8.6')
    expect(all.textContent).not.toContain('★')
    const top = view.root.querySelector<HTMLElement>('[data-rail-sec="top"]')!
    expect(view.root.querySelector('[data-rail-sec="topics"]')).toBeNull()
    expect(top.querySelector('.lib-sec-sub')).toBeNull()
    expect(top.textContent).not.toContain('8 分以上')
    expect(top.querySelector('.lib-sec-cnt')?.textContent).toContain('部')
    expect(view.root.querySelector('[data-app-lib-scan-banner]')).toBeNull()
    expect(view.root.textContent).not.toContain('待处理')
    view.dispose()
  })

  it.each([false, true])('等待来源时可按文件名查找并定位，已有匹配 %s', async (matched) => {
    if (!matched)
      mocks.data.films = []
    Object.assign(mocks.media.snapshot.counts, { failed: 1, retrying: 1, pending: 0 })
    const view = await mountHome()
    expect(view.root.textContent).not.toContain('手动选片')
    expect(view.root.querySelector('[data-library-issues]')?.textContent).toContain('等待')
    await view.router.push({ path: '/library', query: { q: '测试视频' } })
    await vi.waitFor(() => expect(view.root.querySelector('[data-file-hit]')?.textContent).toContain('等待来源'))
    const hit = view.root.querySelector('[data-file-hit]')!
    expect(hit.textContent).not.toContain('更正匹配')
    hit.querySelector<HTMLButtonElement>('button')!.click()
    await settle()
    expect(view.router.currentRoute.value.fullPath).toContain('/drive/9?locate=51')
    view.dispose()
  })

  it('首页无需获取收藏列表也能展示扫描时已收藏的文件', async () => {
    mocks.data.films = [{ ...filmA, versions: [{ ...versionA, starred: true }] }]
    const view = await mountHome()
    expect(mocks.data.refreshFavorites).not.toHaveBeenCalled()
    expect(view.root.querySelector('#rail-favorites')?.textContent).toContain(filmA.title)
    view.dispose()
  })

  it('按收藏时间在最近加入之后展示影片，打开和播放最近收藏的在库版本', async () => {
    const latest = makeVersion({ fileUid: 'latest', fid: '300', pickCode: 'latest-pick', starred: true })
    const missing = makeVersion({ fileUid: 'missing', presence: 'missing', starred: true })
    mocks.data.films = [
      { ...filmA, versions: [{ ...versionA, starred: true }, latest, missing] },
      { ...filmB, versions: [{ ...versionB, starred: true }] },
    ]
    mocks.data.favoriteRanks = new Map([['outside', 0], ['missing', 1], ['latest', 2], ['uid-b', 3], ['uid-a', 4]])
    const view = await mountHome()
    expect(mocks.data.refreshFavorites).not.toHaveBeenCalled()
    const rail = view.root.querySelector('[data-rail-sec="all"] + [data-rail-sec="favorites"]')!
    expect(rail.querySelector('h2')?.textContent).toBe('最近收藏')
    expect([...rail.querySelectorAll('.lib-pcard__title')].map(title => title.textContent)).toEqual(['星际远航', '潮汐来信'])
    rail.querySelector<HTMLButtonElement>('[data-action="open-film"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.file).toBe('latest')
    await view.router.push('/library')
    await settle()
    view.root.querySelector<HTMLButtonElement>('#rail-favorites [data-action="play-film"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.params).toMatchObject({ pickCode: 'latest-pick' })
    view.dispose()
  })

  it('查看全部进入收藏列表，空收藏不占用首页空间', async () => {
    const view = await mountHome()
    expect(view.root.querySelector('#rail-favorites')).toBeNull()
    const data = reactive(mocks.data)
    data.films = [{ ...filmA, versions: [{ ...versionA, starred: true }] }]
    data.favoriteRanks.set('uid-a', 0)
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-rail="favorites"][data-action="rail-view-all"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.view).toBe('favorites')
    expect(mocks.data.refreshFavorites).toHaveBeenCalledOnce()
    expect(view.root.querySelector('#rail-favorites')).toBeNull()
    expect(view.root.querySelectorAll('.lib-pcard')).toHaveLength(1)
    view.dispose()
  })

  it('labels the resumed episode and rounds a partial remaining minute up', async () => {
    const version = makeVersion({ season: 2, episode: 3 })
    mocks.data.films = [makeFilm({
      versions: [version],
      progress: { ...filmA.progress!, version, seconds: 2519 },
    })]
    const view = await mountHome()
    expect(view.root.querySelector('.lib-cwcard__meta')?.textContent).toBe('第 2 季 · 第 3 集 · 剩余 79 分钟')
    view.dispose()
  })

  it('keeps the selected hero, description, artwork and pressed pick in sync', async () => {
    const view = await mountHome()
    const wrap = view.root.querySelector<HTMLElement>('.hero-wrap')!
    const hero = wrap.querySelector<HTMLElement>('[data-app-lib-hero]')!
    const activeBackground = () => hero.querySelector<HTMLElement>('.lib-hero__slide.is-active .lib-hero__bg')!
    expect(hero.getAttribute('data-hero-film')).toBe('douban:1')
    expect(activeBackground().style.backgroundImage).toContain('backdrop-a.jpg')
    const selectedArt = () => hero.querySelector<HTMLImageElement>('.lib-hero-pick.is-on img')!
    expect(selectedArt().classList.contains('is-loaded')).toBe(false)
    selectedArt().dispatchEvent(new Event('load'))
    expect(selectedArt().classList.contains('is-loaded')).toBe(true)
    expect(hero.querySelector('.lib-hero__syn')?.textContent).toBe(filmA.plot)

    hero.querySelector<HTMLButtonElement>('[data-action="hero-pick"][data-film="douban:2"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.fullPath).toBe('/library')
    expect(wrap.querySelector('[data-app-lib-hero]')?.getAttribute('data-hero-film')).toBe('douban:2')
    expect(activeBackground().style.backgroundImage).toContain('backdrop-b.jpg')
    expect(selectedArt().classList.contains('is-loaded')).toBe(false)
    expect(hero.querySelector('.lib-hero__copy:not([aria-hidden]) .lib-hero__syn')?.textContent).toBe(filmB.plot)
    expect(hero.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1)
    expect(hero.querySelector('[aria-pressed="true"]')?.getAttribute('data-film')).toBe(filmB.mediaKey)
    const open = hero.querySelector<HTMLButtonElement>('[data-action="hero-detail"]')!
    expect(open.getAttribute('aria-label')).toBe(`打开《${filmB.title}》详情`)
    open.click()
    await settle()
    expect(view.router.currentRoute.value.name).toBe('library-film')
    expect(view.router.currentRoute.value.path).toBe(`/library/film/${filmB.mediaKey}`)
    view.dispose()
  })

  it('keeps detail and playback available for a single hero without carousel controls', async () => {
    mocks.data.films = [filmA]
    const view = await mountHome()
    const hero = view.root.querySelector('[data-app-lib-hero]')!
    expect(hero.querySelectorAll('[data-hero-slide]')).toHaveLength(1)
    expect(hero.querySelector('[data-action="hero-rotation"]')).toBeNull()
    expect(hero.querySelector('[data-action="hero-pick"]')).toBeNull()
    expect(hero.querySelector('[data-action="hero-detail"]')).toBeTruthy()
    expect(hero.querySelector('[data-action="hero-play"]')).toBeTruthy()
    view.dispose()
  })

  it('clears search refinements independently before leaving an empty search', async () => {
    const view = await mountHome({ q: '不存在', cat: 'tv', genre: '悬疑', tag: '2' })
    expect(view.root.querySelector('.lib-list-empty h2')?.textContent).toBe('没有符合条件的影片')
    expect(view.root.querySelector('[data-chip="tag"]')?.textContent).toContain('剧情精选')
    view.root.querySelector<HTMLButtonElement>('[data-chip="tag"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.tag).toBeUndefined()
    expect(view.router.currentRoute.value.query.q).toBe('不存在')
    expect(view.router.currentRoute.value.query.genre).toBe('悬疑')
    expect(document.activeElement).toBe(view.root.querySelector('#libSearchInput'))
    view.root.querySelector<HTMLButtonElement>('.lib-list-empty__action')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.genre).toBeUndefined()
    expect(view.root.querySelector('.lib-list-empty__action')?.textContent).toBe('清空搜索')
    view.root.querySelector<HTMLButtonElement>('.lib-list-empty__action')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.q).toBeUndefined()
    view.dispose()
  })

  it('clears refinements in the empty state without leaving the current category', async () => {
    const view = await mountHome({ cat: 'tv', genre: '悬疑' })
    const empty = view.root.querySelector<HTMLElement>('.lib-list-empty')!
    expect(empty.querySelectorAll('button')).toHaveLength(1)
    expect(empty.querySelector('button')?.textContent).toBe('清空筛选')
    empty.querySelector('button')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.cat).toBe('tv')
    expect(view.router.currentRoute.value.query.genre).toBeUndefined()
    view.dispose()
  })

  it('drags the home rails from film buttons without activating them', async () => {
    const view = await mountHome()
    const startRoute = view.router.currentRoute.value.fullPath

    for (const id of ['cw', 'all', 'top']) {
      const track = view.root.querySelector<HTMLElement>(`#rail-${id}`)!
      Object.defineProperty(track, 'scrollWidth', { value: 900 })
      Object.defineProperty(track, 'clientWidth', { value: 300 })
      const card = track.querySelector<HTMLElement>('[data-action="open-film"]')!
      const play = track.querySelector<HTMLElement>('[data-action="play-film"]')!
      const click = vi.fn()
      card.addEventListener('click', click)
      play.addEventListener('click', click)

      for (const [button, delta] of [[card, 45], [play, 12]] as const) {
        const start = track.scrollLeft
        dispatchPointer(button, 'pointerdown', 200)
        dispatchPointer(window, 'pointermove', 200 - delta)
        expect(track.scrollLeft).toBe(start + delta)
        dispatchPointer(window, 'pointerup', 200 - delta)
        button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
        expect(click).not.toHaveBeenCalled()
      }
    }

    await settle()
    expect(view.router.currentRoute.value.fullPath).toBe(startRoute)
    view.dispose()
  })

  it('opens film detail from the card and hands playback to the existing player with progress', async () => {
    const view = await mountHome({ sort: 'year' })
    view.root.querySelector<HTMLElement>('.lib-cwcard .lib-pcard__open')!.click()
    await settle()
    expect(view.router.currentRoute.value.name).toBe('library-film')
    expect((view.router.currentRoute.value.params as { mediaKey?: string }).mediaKey).toBe('douban:1')
    expect(view.router.currentRoute.value.query.from).toBe('/library?sort=year')

    await view.router.push('/library')
    await settle()
    view.root.querySelector<HTMLButtonElement>('.lib-cwcard .lib-card-play')!.click()
    await settle()
    expect(view.router.currentRoute.value.name).toBe('video')
    expect((view.router.currentRoute.value.params as { pickCode?: string }).pickCode).toBe('pick-a')
    expect(view.router.currentRoute.value.query.t).toBe('2520')
    view.dispose()
  })

  it('opens cards with real open buttons while the play button keeps its own action', async () => {
    const view = await mountHome()
    const card = view.root.querySelector<HTMLElement>('.lib-pcard[data-film="douban:1"]')!
    expect(card.getAttribute('role')).toBeNull()
    expect(card.getAttribute('tabindex')).toBeNull()
    expect(card.querySelector('.lib-cwcard button button, .lib-pcard button button')).toBeNull()
    const open = card.querySelector<HTMLButtonElement>('.lib-pcard__open')!
    expect(open.tagName).toBe('BUTTON')
    expect(open.parentElement).toBe(card)
    open.focus()
    expect(document.activeElement).toBe(open)
    open.click()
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

  it('navigates categories and filters the real cards using the visible genre choices', async () => {
    mocks.data.films = [filmB, { ...filmA, genres: ['自定义', '冒险', '科幻'] }]
    const view = await mountHome()
    const category = (key: string) => view.root.querySelector<HTMLButtonElement>(`nav [data-category="${key}"]`)!
    expect(category('all').getAttribute('aria-current')).toBe('page')
    category('tv').click()
    await settle()
    expect(category('tv').getAttribute('aria-current')).toBe('page')
    expect(view.root.querySelector('.lib-result-head h2')?.textContent).toBe('电视剧')
    expect(view.root.querySelector('[data-app-lib-empty] h2')?.textContent).toBe('此分类暂无影片')
    view.root.querySelector<HTMLButtonElement>('.lib-list-empty__action')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.cat).toBeUndefined()
    category('movie').click()
    await settle()
    const chips = [...view.root.querySelectorAll<HTMLButtonElement>('.lib-quick-genres button')]
    expect(chips.map(button => button.textContent)).toEqual(['全部', '科幻', '冒险', '剧情', '自定义'])
    chips.find(button => button.textContent === '剧情')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.genre).toBe('剧情')
    expect(view.root.querySelector('.lib-result-cnt')?.textContent).toBe('1 部')
    expect(view.root.querySelector('.lib-pcard')?.getAttribute('data-film')).toBe(filmB.mediaKey)
    view.dispose()
  })

  it('keeps focus on a neighboring filter chip, then the filters when the last one is removed', async () => {
    const view = await mountHome({ cat: 'movie', tag: '1', refine: JSON.stringify({ year: ['2024'], score: ['8'] }) })
    const chip = (field: string) => view.root.querySelector<HTMLButtonElement>(`[data-chip="${field}"]`)!
    chip('score').focus()
    chip('score').click()
    await settle()
    expect(document.activeElement).toBe(chip('tag'))
    chip('tag').click()
    await settle()
    expect(document.activeElement).toBe(chip('year'))
    chip('year').click()
    await settle()
    expect(document.activeElement).toBe(view.root.querySelector('.lib-list-filter-trigger'))
    expect(view.router.currentRoute.value.query).toEqual({ cat: 'movie' })
    view.dispose()
  })

  it('restores category navigation after clearing the only filter on the home page', async () => {
    const view = await mountHome({ tag: '1' })
    const chip = view.root.querySelector<HTMLButtonElement>('[data-chip="tag"]')!
    chip.focus()
    chip.click()
    await settle()
    expect(document.activeElement).toBe(view.root.querySelector('[data-category="all"]'))
    view.dispose()
  })

  it('keeps readable names for active filters even when no film provides the selected option', async () => {
    const view = await mountHome({ refine: JSON.stringify({ score: ['9'], category: ['tv'] }) })
    expect(view.root.querySelector('[data-chip="score"]')?.textContent).toBe('9 分以上')
    expect(view.root.querySelector('[data-chip="category"]')?.textContent).toBe('电视剧')
    view.dispose()
  })

  it('keeps the chosen genre when a new search term matches only other genres', async () => {
    const view = await mountHome({ q: '星际' })
    view.root.querySelector<HTMLButtonElement>('[data-genre="科幻"]')!.click()
    await settle()
    const input = view.root.querySelector<HTMLInputElement>('#libSearchInput')!
    setInput(input, '潮汐')
    await settle()
    expect(view.router.currentRoute.value.query.genre).toBe('科幻')
    expect(view.root.querySelector('[data-genre="科幻"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(view.root.querySelector('[data-genre="剧情"]')).toBeTruthy()
    expect(view.root.querySelector('.lib-pcard')).toBeNull()
    expect(view.root.querySelector('.lib-list-empty__action')?.textContent).toBe('清空筛选')
    view.root.querySelector<HTMLButtonElement>('[data-genre="all"]')!.click()
    await settle()
    expect(input.value).toBe('潮汐')
    expect(view.root.querySelector('.lib-pcard__title')?.textContent).toBe('潮汐来信')
    view.dispose()
  })

  it('lists genres from all pages of the current search before applying the genre itself', async () => {
    const films = makeManyFilms(65)
    films[0]!.genres = ['末页独有']
    mocks.data.films = [...films, filmB]
    const view = await mountHome({ q: '影片' })
    const choices = () => [...view.root.querySelectorAll<HTMLButtonElement>('[data-genre]')]
    expect(view.root.querySelectorAll('.lib-pcard')).toHaveLength(30)
    expect(choices().map(el => el.dataset.genre)).toEqual(['all', '科幻', '末页独有'])
    view.root.querySelector<HTMLButtonElement>('[data-genre="末页独有"]')!.click()
    await settle()
    expect(view.root.querySelector('.lib-result-cnt')?.textContent).toBe('1 部')
    expect(choices().map(el => el.dataset.genre)).toEqual(['all', '科幻', '末页独有'])
    view.dispose()
  })

  it.each([
    [undefined, '冒险 或 剧情'],
    ['all', '冒险 且 剧情'],
  ])('shows the genre combination (%s) and clears it without losing other refinements', async (genreMatch, expected) => {
    const view = await mountHome({
      cat: 'movie',
      refine: JSON.stringify({ genres: ['冒险', '剧情'], genreMatch, year: ['2024'] }),
    })
    const chip = view.root.querySelector<HTMLButtonElement>('[data-chip="genres"]')!
    expect(chip.textContent).toBe(expected)
    chip.focus()
    chip.click()
    await settle()
    expect(view.router.currentRoute.value.query.refine).toBe(JSON.stringify({ year: ['2024'] }))
    expect(view.root.querySelector('[data-chip="genres"]')).toBeNull()
    expect(document.activeElement).toBe(view.root.querySelector('[data-genre="all"]'))
    const nextGenre = view.root.querySelector<HTMLButtonElement>('[data-genre="冒险"]')!
    nextGenre.focus()
    nextGenre.click()
    await settle()
    expect(document.activeElement).toBe(view.root.querySelector('[data-genre="冒险"]'))
    view.dispose()
  })

  it('scopes genres to the current rail, category and profile without carrying over another list’s selection', async () => {
    mocks.data.films = [
      filmA,
      { ...filmB, versions: [makeVersion({ starred: true })] },
      makeFilm({ mediaKey: 'other', mediaType: 'jav', genres: ['其他'], actors: [] }),
      makeFilm({ mediaKey: 'profile', mediaType: 'jav', genres: ['人物'] }),
    ]
    const view = await mountHome({ view: 'favorites', genre: '科幻' })
    const choices = () => [...view.root.querySelectorAll<HTMLElement>('[data-genre]')].map(el => el.dataset.genre)
    expect(choices()).toEqual(['all', '剧情'])
    expect(view.root.querySelector('[data-genre="all"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(view.root.querySelector('.lib-result-cnt')?.textContent).toBe('1 部')
    await view.router.push({ query: { view: 'top', cat: 'movie' } })
    expect(choices()).toEqual(['all', '科幻', '冒险'])
    await view.router.push({ query: { cat: 'jav', profileFrom: '/library/film/profile', refine: JSON.stringify({ actor: ['name:演员甲'] }) } })
    expect(choices()).toEqual(['all', '人物'])
    await view.router.push({ query: { cat: 'movie', tag: '2' } })
    expect(choices()).toEqual(['all', '剧情'])
    await view.router.push({ query: { cat: 'tv' } })
    expect(choices()).toEqual([])
    view.dispose()
  })

  it('returns from favorites to the actor list that opened it', async () => {
    const view = await mountHome({ profileFrom: '/library/film/jav:one', cat: 'jav' }, true)
    const actorList = view.router.currentRoute.value.fullPath
    view.root.querySelector<HTMLButtonElement>('nav [data-category="favorites"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query).toEqual({ view: 'favorites' })
    view.router.back()
    await vi.waitFor(() => expect(view.router.currentRoute.value.fullPath).toBe(actorList))
    view.dispose()
  })

  it('remembers the filters and sort for each category and retains them on reselect', async () => {
    const view = await mountHome({ cat: 'movie', genre: '科幻', sort: 'title' }, true)
    const category = (value: string) => view.root.querySelector<HTMLButtonElement>(`nav [data-category="${value}"]`)!
    category('tv').click()
    await settle()
    expect(view.router.currentRoute.value.query).toEqual({ cat: 'tv' })
    category('movie').click()
    await settle()
    expect(view.router.currentRoute.value.query).toEqual({ cat: 'movie', genre: '科幻', sort: 'title' })
    const scroll = view.root.querySelector<HTMLElement>('[data-app-library-scroll]')!
    scroll.scrollTop = 160
    category('movie').click()
    await settle()
    expect(scroll.scrollTop).toBe(0)
    expect(view.router.currentRoute.value.query).toEqual({ cat: 'movie', genre: '科幻', sort: 'title' })
    view.dispose()
  })

  it('names the search back button after the source film and returns to it', async () => {
    const searchFrom = '/library/film/test?from=/library'
    const view = await mountHome({ q: '星', searchFrom }, true)
    const back = view.root.querySelector<HTMLButtonElement>('.lib-list-back')!
    expect(back.getAttribute('aria-label')).toBe('返回影片详情')
    back.click()
    await settle()
    expect(view.router.currentRoute.value.fullPath).toBe(searchFrom)
    view.dispose()
  })

  it.each(['返回箭头', '浏览器后退'])('从搜索结果通过%s回首页时收起搜索框并恢复分类导航', async (method) => {
    const view = await mountHome()
    const input = view.root.querySelector<HTMLInputElement>('#libSearchInput')!
    const trigger = view.root.querySelector<HTMLButtonElement>('.lib-home-header__search')!
    vi.spyOn(trigger, 'getClientRects').mockReturnValue([new DOMRect()] as unknown as DOMRectList)
    trigger.click()
    await nextTick()
    setInput(input, '星际')
    await settle()
    expect(view.root.querySelector('[data-searching]')).toBeTruthy()
    if (method === '返回箭头')
      view.root.querySelector<HTMLButtonElement>('.lib-list-back')!.click()
    else
      view.router.back()
    await vi.waitFor(() => expect(view.router.currentRoute.value.fullPath).toBe('/library'))
    expect(view.root.querySelector('[data-searching]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    view.dispose()
  })

  it('keeps the current shelf when cancelling an empty search', async () => {
    const view = await mountHome({ view: 'all', sort: 'title' })
    view.root.querySelector<HTMLInputElement>('#libSearchInput')!.focus()
    await nextTick()
    view.root.querySelector<HTMLButtonElement>('[data-library-cancel-search]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query).toEqual({ view: 'all', sort: 'title' })
    expect(view.root.querySelector('[data-searching]')).toBeNull()
    view.dispose()
  })

  it('keeps search open for another title when clearing the last character in a category', async () => {
    const view = await mountHome({ cat: 'movie', genre: '科幻' })
    const input = view.root.querySelector<HTMLInputElement>('#libSearchInput')!
    input.focus()
    for (const clear of ['erase', 'button']) {
      setInput(input, '潮')
      await settle()
      expect(view.router.currentRoute.value.query.q).toBe('潮')
      if (clear === 'erase')
        setInput(input, '')
      else
        view.root.querySelector<HTMLButtonElement>('.lib-search__clear')!.click()
      await settle()
      expect(view.router.currentRoute.value.query).toEqual({ cat: 'movie', genre: '科幻' })
      expect(view.root.querySelector('[data-searching]')).toBeTruthy()
    }
    view.dispose()
  })

  it('closes the sort menu and restores its source list after a catalog search', async () => {
    const view = await mountHome({ view: 'all' })
    const sort = view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort-menu"]')!
    sort.click()
    await settle()
    expect(view.root.querySelector('[role="listbox"][aria-label="排序"]')).toBeTruthy()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await settle()
    expect(view.root.querySelector('[role="listbox"]')).toBeNull()
    const input = view.root.querySelector<HTMLInputElement>('#libSearchInput')!
    setInput(input, '潮汐')
    await settle()
    expect(view.router.currentRoute.value.query.q).toBe('潮汐')
    expect(view.root.querySelector('.lib-result-head h2')?.textContent).toBe('搜索结果')
    expect(view.root.querySelectorAll('.lib-pcard')).toHaveLength(1)
    expect(view.root.querySelector('.lib-pcard__title')?.textContent).toBe('潮汐来信')
    view.root.querySelector<HTMLButtonElement>('.lib-search__clear')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.view).toBe('all')
    expect(view.root.querySelector('[data-app-lib-view-all="all"]')).toBeTruthy()
    view.dispose()
  })

  it('keeps the selected hero, existing cards and scroll position through matching and its last update', async () => {
    const media = reactive(mocks.media)
    mocks.data.films = [filmA, filmB]
    const view = await mountHome()
    const hero = view.root.querySelector('[data-app-lib-hero]')!
    const card = view.root.querySelector('#rail-all .lib-pcard')!
    const scroll = view.root.querySelector<HTMLElement>('[data-app-library-scroll]')!
    scroll.scrollTop = 150
    media.snapshot.syncing = true
    await settle()
    const first = makeFilm({ mediaKey: 'new', title: '新片', rating: 10, addedAtMs: 900 })
    mocks.storeData!.films = [first, filmB, filmA]
    await settle()
    expect(view.root.querySelector('[data-app-lib-scan-banner], .lib-filters')).toBeNull()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBe(hero)
    expect(hero.getAttribute('data-hero-film')).toBe(filmA.mediaKey)
    expect(view.root.querySelector('#rail-all .lib-pcard')).toBe(card)
    expect(view.root.querySelector('#rail-all [data-film="new"]')).toBeTruthy()
    media.snapshot.syncing = false
    await settle()
    expect(view.root.querySelector('#rail-all .lib-pcard')).toBe(card)
    expect(scroll.scrollTop).toBe(150)
    view.dispose()
  })

  it('keeps the remembered favorites in the main navigation without a duplicate home shortcut', async () => {
    const previousScrollTo = HTMLElement.prototype.scrollTo
    HTMLElement.prototype.scrollTo = vi.fn()
    onTestFinished(() => {
      HTMLElement.prototype.scrollTo = previousScrollTo
    })
    mocks.media.snapshot.syncing = true
    const view = await mountHome({ view: 'favorites', genre: '科幻' }, true)
    await view.router.push('/library?sort=year')
    await settle()
    const category = view.root.querySelector<HTMLButtonElement>('nav [data-category="favorites"]')!
    category.click()
    await settle()
    expect(view.router.currentRoute.value.query).toEqual({ view: 'favorites', genre: '科幻' })
    view.router.back()
    await settle()
    expect(view.router.currentRoute.value.query).toEqual({ sort: 'year' })
    expect(view.root.textContent).not.toContain('全部收藏')
    expect(view.root.querySelector('.lib-filters, .lib-sortbtn')).toBeNull()
    view.dispose()
  })

  it('paginates filtered results, returns to the top and persists size changes', async () => {
    mocks.data.films = makeManyFilms(65)
    const view = await mountHome({ q: '影片' })
    const cards = () => view.root.querySelectorAll<HTMLElement>('.lib-poster-grid .lib-pcard[data-film]')
    expect(cards()).toHaveLength(30)
    expect(cards()[0].dataset.film).toBe('douban:many-64')
    const scroll = view.root.querySelector<HTMLElement>('[data-app-library-scroll]')!
    scroll.scrollTop = 240
    view.root.querySelector<HTMLButtonElement>('button[aria-label="下一页"]')!.click()
    await nextTick()
    expect(scroll.scrollTop).toBe(0)
    expect(cards()[0].dataset.film).toBe('douban:many-34')

    const size = view.root.querySelector<HTMLSelectElement>('select[aria-label="每页数量"]')!
    size.value = '50'
    size.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()
    expect(cards()).toHaveLength(50)
    expect(cards()[0].dataset.film).toBe('douban:many-64')
    expect(localStorage.getItem('115Master_file_page_size')).toBe('50')
    view.dispose()
  })

  it('keeps the current page if the next page fails and opens it after retry', async () => {
    mocks.data.films = makeManyFilms(37)
    const view = await mountHome({ q: '影片' })
    const firstCard = () => view.root.querySelector('.lib-poster-grid .lib-pcard')
    const before = firstCard()
    const data = mocks.storeData!
    data.indexReading = true
    await nextTick()
    view.root.querySelector<HTMLButtonElement>('button[aria-label="下一页"]')!.click()
    data.error = '本地索引读取失败'
    data.indexReading = false
    await settle()
    const feedback = view.root.querySelector('[data-app-lib-result-error]')!
    expect(firstCard()).toBe(before)
    const retry = [...feedback.querySelectorAll('button')].find(button => button.textContent === '重试')!
    retry.click()
    expect(mocks.data.retryHome).toHaveBeenCalled()
    data.indexReading = true
    await nextTick()
    data.error = ''
    data.indexReading = false
    await settle()
    expect(view.root.querySelectorAll('.lib-poster-grid .lib-pcard')).toHaveLength(7)
    expect(firstCard()).not.toBe(before)
    view.dispose()
  })

  it('keeps cards on append failure and retries the same batch', async () => {
    localStorage.setItem('115Master_drive_list_load_mode', 'infinite')
    mocks.data.films = makeManyFilms(37)
    mocks.data.indexReading = true
    const view = await mountHome({ q: '影片' })
    const cards = () => view.root.querySelectorAll<HTMLElement>('.lib-poster-grid .lib-pcard[data-film]')
    const firstCard = cards()[0]
    expect(cards()).toHaveLength(30)
    expect(view.root.querySelector('[data-app-lib-pagination]')).toBeNull()
    const data = mocks.storeData!
    data.error = '本地索引读取失败'
    data.indexReading = false
    await nextTick()
    expect(cards()).toHaveLength(30)
    const retry = view.root.querySelector<HTMLButtonElement>('[aria-label="影片加载状态"] button')!
    expect(retry.textContent).toContain('加载失败，点击重试')
    retry.click()
    expect(mocks.data.retryHome).toHaveBeenCalled()
    data.indexReading = true
    await nextTick()
    data.error = ''
    data.indexReading = false
    await nextTick()
    expect(cards()).toHaveLength(37)
    expect(cards()[0]).toBe(firstCard)
    expect(view.root.querySelector('[aria-label="影片加载状态"]')?.textContent).toContain('已加载全部 37 部')
    view.dispose()
  })

  it.each([
    ['#rail-all [data-action="play-film"]', 'video'],
    ['#rail-cw [data-action="play-film"]', 'video'],
    ['[data-action="hero-play"]', 'video'],
    ['[data-action="hero-detail"]', 'library-film'],
    ['[data-action="rail-view-all"][data-rail="all"]', 'library'],
  ])('restores keyboard focus to %s after going back', async (selector, destination) => {
    const previousScrollTo = HTMLElement.prototype.scrollTo
    HTMLElement.prototype.scrollTo = vi.fn()
    onTestFinished(() => {
      HTMLElement.prototype.scrollTo = previousScrollTo
    })
    const view = await mountHome({}, true)
    onTestFinished(view.dispose)
    const trigger = () => view.root.querySelector<HTMLButtonElement>(selector)!
    trigger().focus()
    trigger().click()
    await settle()
    expect(view.router.currentRoute.value.name).toBe(destination)
    expect(view.router.currentRoute.value.fullPath).not.toBe('/library')
    view.router.back()
    await settle()
    expect(document.activeElement).toBe(trigger())
  })

  it.each(['pagination', 'infinite'])('restores the %s window on either return path and resets it on a new query', async (mode) => {
    localStorage.setItem('115Master_drive_list_load_mode', mode)
    mocks.data.films = makeManyFilms(95)
    const previousScrollTo = HTMLElement.prototype.scrollTo
    HTMLElement.prototype.scrollTo = function (options?: ScrollToOptions | number, y?: number) {
      this.scrollTop = typeof options === 'number' ? y ?? 0 : options?.top ?? 0
    }
    let bottomDistance = 600
    const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return new DOMRect(0, this.getAttribute('aria-label') === '影片加载状态' ? bottomDistance : 0, 0, 0)
    })
    const view = await mountHome({ view: 'all' }, true)
    try {
      const cards = () => [...view.root.querySelectorAll<HTMLElement>('.lib-poster-grid .lib-pcard')]
      const scroll = () => view.root.querySelector<HTMLElement>('[data-app-library-scroll]')!
      if (mode === 'pagination') {
        view.root.querySelector<HTMLButtonElement>('button[aria-label="下一页"]')!.click()
        await nextTick()
        expect(cards()[0].dataset.film).toBe('douban:many-64')
      }
      else {
        expect(cards()).toHaveLength(30)
        bottomDistance = 400
        scroll().dispatchEvent(new Event('scroll'))
        bottomDistance = 600
        await nextTick()
        expect(cards()).toHaveLength(60)
      }
      const before = cards().map(card => card.dataset.film)
      for (const via of ['application', 'browser']) {
        scroll().scrollTop = 240
        cards()[12].querySelector<HTMLButtonElement>('[data-action="open-film"]')!.click()
        await settle()
        expect(view.router.currentRoute.value.name).toBe('library-film')
        if (via === 'application')
          view.root.querySelector<HTMLButtonElement>('button')!.click()
        else
          view.router.back()
        await settle()
        expect(cards().map(card => card.dataset.film)).toEqual(before)
        expect(scroll().scrollTop).toBe(240)
      }

      await view.router.push({ query: { q: '影片9' } })
      await settle()
      expect(cards().length).toBe(6)
      expect(scroll().scrollTop).toBe(0)
    }
    finally {
      view.dispose()
      HTMLElement.prototype.scrollTo = previousScrollTo
      bounds.mockRestore()
    }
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

  it('高分推荐默认按评分排序，切换到最近加入后保留高分范围和所选顺序', async () => {
    mocks.data.films = [filmA, { ...filmB, rating: 8.1 }, makeFilm({ mediaKey: 'low', rating: 7.9, addedAtMs: 300 })]
    const view = await mountHome()
    const order = () => [...view.root.querySelectorAll<HTMLElement>('.lib-poster-grid .lib-pcard')].map(el => el.dataset.film)
    const sort = () => view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort-menu"]')!
    view.root.querySelector<HTMLButtonElement>('[data-rail="top"][data-action="rail-view-all"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query).toEqual({ view: 'top' })
    expect(sort().textContent).toBe('评分最高')
    expect(order()).toEqual(['douban:1', 'douban:2'])
    sort().click()
    await nextTick()
    view.root.querySelector<HTMLButtonElement>('[data-val="added"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query).toEqual({ view: 'top', sort: 'added' })
    expect(sort().textContent).toBe('最近加入')
    expect(order()).toEqual(['douban:2', 'douban:1'])
    view.root.querySelector<HTMLButtonElement>('[data-genre="剧情"]')!.click()
    await settle()
    expect(order()).toEqual(['douban:2'])
    view.root.querySelector<HTMLButtonElement>('[data-genre="all"]')!.click()
    await settle()
    expect(order()).toEqual(['douban:2', 'douban:1'])
    view.dispose()
  })

  it('从高分推荐直达链接返回时不把默认评分排序带回首页', async () => {
    const view = await mountHome({ view: 'top' })
    expect(view.root.querySelector('[data-action="lib-sort-menu"]')?.textContent).toBe('评分最高')
    view.root.querySelector<HTMLButtonElement>('[data-action="back-home"]')!.click()
    await vi.waitFor(() => expect(view.router.currentRoute.value.fullPath).toBe('/library'))
    expect(view.root.querySelector('#rail-top')).toBeTruthy()
    view.dispose()
  })

  it('restores filter, sort and view-all state from the route query with filters taking precedence', async () => {
    const filtered = await mountHome({ q: '潮汐', cat: 'movie', genre: '剧情', tag: '2', sort: 'year', view: 'all' })
    expect(filtered.root.querySelector('[data-app-lib-view-all]')).toBeNull()
    expect(filtered.root.querySelector('.lib-results')?.textContent).toContain('搜索结果')
    expect(filtered.root.querySelectorAll('.lib-results .lib-pcard')).toHaveLength(1)
    expect(filtered.root.querySelector('.lib-pcard__title')?.textContent).toBe('潮汐来信')
    expect(filtered.root.querySelector('[data-app-lib-hero]')).toBeNull()
    expect(filtered.root.querySelector('[data-chip="tag"]')?.textContent).toContain('剧情精选')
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
    const push = vi.spyOn(view.router, 'push')
    expect(view.router.currentRoute.value.query.cat).toBe('tv')
    expectUnrelated()

    const input = view.root.querySelector<HTMLInputElement>('#libSearchInput')!
    setInput(input, '星际')
    await settle()
    expect(push).toHaveBeenCalledTimes(1)
    expect(view.router.currentRoute.value.query.q).toBe('星际')
    expect(view.router.currentRoute.value.query.cat).toBeUndefined()
    expectUnrelated()

    view.root.querySelector<HTMLButtonElement>('.lib-search__clear')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.q).toBeUndefined()
    expect(view.router.currentRoute.value.query.cat).toBe('tv')
    expectUnrelated()
    view.root.querySelector<HTMLButtonElement>('[data-category="movie"]')!.click()
    await settle()
    const genreButtons = [...view.root.querySelectorAll<HTMLButtonElement>('.lib-quick-genres button')]
    genreButtons.find(button => button.textContent === '科幻')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.genre).toBe('科幻')
    expectUnrelated()

    view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort-menu"]')!.click()
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort"][data-val="title"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.sort).toBe('title')
    expectUnrelated()

    view.root.querySelector<HTMLButtonElement>('[data-category="all"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.q).toBeUndefined()
    expect(view.router.currentRoute.value.query.cat).toBeUndefined()
    expect(view.router.currentRoute.value.query.genre).toBeUndefined()
    expect(view.router.currentRoute.value.query.tag).toBeUndefined()
    expect(view.router.currentRoute.value.query.sort).toBeUndefined()

    push.mockClear()
    view.root.querySelector<HTMLButtonElement>('[data-action="rail-view-all"][data-rail="all"]')!.click()
    await settle()
    expect(push).toHaveBeenCalled()
    expect(view.router.currentRoute.value.query.view).toBe('all')
    expect(view.router.currentRoute.value.query.sort).toBeUndefined()
    expectUnrelated()

    view.root.querySelector<HTMLButtonElement>('[data-app-lib-view-all] [data-action="back-home"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.view).toBeUndefined()
    expect(view.router.currentRoute.value.query.sort).toBeUndefined()
    expectUnrelated()

    view.root.querySelector<HTMLButtonElement>('[data-category="movie"]')!.click()
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort-menu"]')!.click()
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort"][data-val="added"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.sort).toBeUndefined()
    expectUnrelated()
    view.dispose()
  })

  it('clears list refinements while preserving the current search and unrelated route keys', async () => {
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
    view.root.querySelector<HTMLButtonElement>('.lib-flt-clear')!.click()
    await settle()
    const query = view.router.currentRoute.value.query
    expect(query.q).toBe('潮汐')
    expect(query.cat).toBe('movie')
    expect(query.genre).toBeUndefined()
    expect(query.tag).toBeUndefined()
    expect(query.view).toBe('cw')
    expect(query.sort).toBe('year')
    expect(query.panel).toBe('library')
    expect(query.panelPage).toBe('2')
    expect(view.root.querySelector('.lib-result-head h2')?.textContent).toBe('搜索结果')
    expect(view.root.querySelectorAll('.lib-pcard')).toHaveLength(1)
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
    expect(view.root.querySelector('[data-app-lib-view-all="all"] .lib-result-head h2')?.textContent).toBe('最近加入')
    view.root.querySelector<HTMLButtonElement>('[data-app-lib-view-all] [data-action="back-home"]')!.click()
    await vi.waitFor(() => expect(view.router.currentRoute.value.query.view).toBeUndefined())
    await settle()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeTruthy()
    expect(view.root.querySelector('#rail-all .lib-pcard')).toBeTruthy()
    expect(view.router.currentRoute.value.query.sort).toBe('year')

    view.router.forward()
    await vi.waitFor(() => expect(view.router.currentRoute.value.query.view).toBe('all'))
    await settle()
    expect(view.root.querySelector('[data-app-lib-view-all="all"]')).toBeTruthy()
    view.router.back()
    await vi.waitFor(() => expect(view.router.currentRoute.value.query.sort).toBe('year'))
    await settle()
    expect(view.router.currentRoute.value.query.view).toBeUndefined()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeTruthy()

    view.root.querySelector<HTMLButtonElement>('[data-category="tv"]')!.click()
    await vi.waitFor(() => expect(view.router.currentRoute.value.query.cat).toBe('tv'))
    await settle()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeNull()
    view.router.back()
    await vi.waitFor(() => expect(view.router.currentRoute.value.query.cat).toBeUndefined())
    await settle()
    expect(view.root.querySelector('[data-app-lib-hero]')).toBeTruthy()
    view.dispose()
  })

  it('首次开启影库后从顶部展示首页，不沿用选择目录时的滚动位置', async () => {
    const media = reactive(mocks.media)
    media.snapshot.enabled = false
    const view = await mountHome()
    const scroll = view.root.querySelector<HTMLElement>('[data-app-library-scroll]')!
    expect(scroll.querySelector('[data-app-library-onboarding]')).toBeTruthy()
    scroll.scrollTop = 320
    media.snapshot.enabled = true
    await settle()
    expect(scroll.querySelector('[data-app-lib-hero]')).toBeTruthy()
    expect(scroll.scrollTop).toBe(0)
    view.dispose()
  })

  it('关闭开启引导预览后回到影库首页原来的位置', async () => {
    const view = await mountHome()
    const scroll = view.root.querySelector<HTMLElement>('[data-app-library-scroll]')!
    scroll.scrollTop = 240
    libraryUi.onboardingPreview = true
    await settle()
    scroll.scrollTop = 30
    view.root.querySelector<HTMLButtonElement>('[data-action="preview-return"]')!.click()
    await settle()
    expect(scroll.scrollTop).toBe(240)
    view.dispose()
  })

  it('renders the v4 onboarding page when disabled and the preview note from the toolbar', async () => {
    mocks.media.snapshot.enabled = false
    const view = await mountHome()
    expect(view.root.querySelector('[data-app-library-onboarding]')).toBeTruthy()
    expect(view.root.querySelector('[data-app-library-onboarding] h1')?.textContent).toBe('选择扫描范围')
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

  it('shows a code-only title once on the hero, poster and continue-watching card', async () => {
    mocks.data.films = [{
      ...filmA,
      title: 'ＴＳＴ－０２１',
      code: 'TST-021',
      originalTitle: 'tst-021',
      mediaType: 'jav',
      categoryLabel: '番号',
    }]
    const view = await mountHome()
    const countCode = (value: string | null | undefined) => value?.normalize('NFKC').match(/TST-021/gi)?.length
    expect(countCode(view.root.querySelector('.lib-hero__copy')?.textContent)).toBe(1)
    for (const selector of ['.lib-pcard', '.lib-cwcard']) {
      const card = view.root.querySelector(selector)!
      expect(countCode(card.querySelector('.lib-pcard__info, .lib-cwcard__info')?.textContent)).toBe(1)
      expect(countCode(card.querySelector('[data-action="open-film"]')?.getAttribute('aria-label'))).toBe(1)
    }
    view.dispose()
  })

  it('shows valid codes in the hero kicker and poster metadata and falls back to 番号 when missing', async () => {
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
    expect(poster.querySelector('.lib-pcard__title')?.textContent).toBe('奴隷ソープに堕とされた人妻16')
    expect(poster.querySelector('.lib-pcard__meta')?.textContent).toBe('RBD-827 · 剧情')
    expect(poster.querySelector('.lib-pcard__open')?.getAttribute('aria-label')).toBe('奴隷ソープに堕とされた人妻16，RBD-827 · 剧情，8.6 分，查看详情')

    const missingPoster = view.root.querySelector<HTMLElement>('.lib-pcard[data-film="jav:missing"]')!
    expect(missingPoster.querySelector('.lib-card-code')).toBeNull()
    expect(missingPoster.querySelector('.lib-pcard__title')?.textContent).toBe('午後の人妻 ～ 未匹配')
    expect(missingPoster.querySelector('.lib-pcard__meta')?.textContent).toBe('2024 · 剧情')
    expect(missingPoster.querySelector('.lib-pcard__open')?.getAttribute('aria-label')).toBe('午後の人妻 ～ 未匹配，2024 · 番号 · 剧情，7.1 分，查看详情')

    const cw = view.root.querySelector<HTMLElement>('[data-rail-sec="cw"]')!
    expect(cw.querySelector('.lib-cwcard__title .lib-card-code')?.textContent).toBe('RBD-827')
    expect(cw.querySelector('.lib-cwcard__title')?.textContent).toBe('RBD-827 奴隷ソープに堕とされた人妻16')

    libraryUi.heroId = 'jav:missing'
    await settle()
    const fallbackHero = view.root.querySelector<HTMLElement>('[data-app-lib-hero]')!
    expect(fallbackHero.getAttribute('data-hero-film')).toBe('jav:missing')
    const fallbackCopy = fallbackHero.querySelector('.lib-hero__copy:not([aria-hidden])')
    expect(fallbackCopy?.querySelector('.lib-hero__kicker')?.textContent).toContain('番号 · JavDB')
    expect(fallbackCopy?.querySelector('h1')?.textContent).toBe('午後の人妻 ～ 未匹配')
    view.dispose()
  })

  it('omits the drive folder rail from the library home', async () => {
    const view = await mountHome({ sort: 'year' })
    expect(view.root.querySelector('#rail-all')).toBeTruthy()
    expect(view.root.querySelector('.lib-folders')).toBeNull()
    view.dispose()
  })

  it.each<Record<string, string>>([{}, { cat: 'movie' }, { view: 'all' }])('keeps navigation, search and more when collapsed in %o', async (query) => {
    libraryUi.sidebarCollapsed = true
    const view = await mountHome(query)
    const toolbar = view.root.querySelector('[data-app-library-toolbar]')!
    expect(toolbar.querySelector('[data-library-menu] + .lib-category-nav')).toBeTruthy()
    expect(toolbar.querySelector('#libSearchInput')).toBeTruthy()
    expect(toolbar.querySelector('[aria-label="更多选项"]')).toBeTruthy()
    expect(toolbar.textContent).not.toContain('沉浸')
    view.dispose()
  })

  it('loads labels for every film folder, keeps a route tag while loading and filters by the hidden folder tag', async () => {
    mocks.data.films = makeManyFilms(8)
    mocks.data.tagsById = {
      ...mocks.data.tagsById,
      7: { id: '7', name: '隐藏目录标签', color: '#12A150' },
    }
    const original = mocks.data.ensureFolderLabels.getMockImplementation()!
    mocks.data.ensureFolderLabels.mockImplementation(async (cids: string[]) => {
      const next = { ...mocks.data.labelFolderStates }
      for (const cid of cids)
        next[cid] = 'loading'
      mocks.data.labelFolderStates = next
    })
    try {
      const view = await mountHome({ tag: '7' })
      await settle()
      expect(mocks.data.ensureFolderLabels).toHaveBeenCalledWith(['10', '11', '12', '13', '14', '15', '16', '17'])
      expect(view.root.querySelector('.lib-results[inert]')).toBeTruthy()
      expect(view.root.querySelector('[data-app-lib-hero]')).toBeNull()
      expect(view.root.querySelector('.lib-results[inert] [data-ui-skeleton]')).toBeTruthy()

      const ready: Record<string, 'ready'> = {}
      for (const cid of ['10', '11', '12', '13', '14', '15', '16', '17'])
        ready[cid] = 'ready'
      if (mocks.storeData) {
        mocks.storeData.labelFolderStates = ready
        mocks.storeData.films = makeManyFilms(8).map((film, index) => ({ ...film, labelIds: index === 7 ? ['7'] : [] }))
      }
      mocks.data.ensureFolderLabels.mockImplementation(original)
      await settle()
      expect(view.root.querySelector('.lib-results[inert]')).toBeNull()
      expect(view.root.querySelectorAll('.lib-poster-grid .lib-pcard')).toHaveLength(1)
      expect(view.root.querySelector('.lib-pcard__title')?.textContent).toBe('影片7')
      view.dispose()
    }
    finally {
      mocks.data.ensureFolderLabels.mockImplementation(original)
    }

    mocks.data.films = makeManyFilms(2)
    mocks.data.labelFolderStates = { 10: 'ready', 11: 'ready' }
    const invalid = await mountHome({ tag: 'missing-tag' })
    expect(invalid.root.querySelector('.lib-results[inert]')).toBeNull()
    expect(invalid.root.querySelector('[data-app-lib-hero]')).toBeTruthy()
    expect(invalid.root.querySelector('[data-menu="tag"].is-set')).toBeNull()
    invalid.dispose()
  })

  it('does not reopen a sorted view-all after closing it and going back', async () => {
    mocks.data.films = makeManyFilms(LIBRARY_RAIL_PREVIEW_LIMIT + 5)
    const view = await mountHome()
    view.root.querySelector<HTMLButtonElement>('[data-action="rail-view-all"][data-rail="all"]')!.click()
    await vi.waitFor(() => expect(view.router.currentRoute.value.query.view).toBe('all'))
    view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort-menu"]')!.click()
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-action="lib-sort"][data-val="year"]')!.click()
    await vi.waitFor(() => expect(view.router.currentRoute.value.query.sort).toBe('year'))
    view.root.querySelector<HTMLButtonElement>('[data-app-lib-view-all] [data-action="back-home"]')!.click()
    await vi.waitFor(() => expect(view.router.currentRoute.value.query.view).toBeUndefined())
    view.router.back()
    await settle()
    expect(view.root.querySelector('[data-app-lib-view-all]')).toBeNull()
    expect(view.router.currentRoute.value.query.view).toBeUndefined()
    view.dispose()
  })

  it('filters by indexed labels without reading the folder again', async () => {
    mocks.data.needsFolderLabels.mockReturnValue(false)
    try {
      const view = await mountHome({ tag: '2' })
      expect(mocks.data.ensureFolderLabels).not.toHaveBeenCalled()
      expect(view.root.querySelector('.lib-results h2')?.textContent).toBe('筛选结果')
      expect(view.root.querySelectorAll('.lib-results .lib-pcard')).toHaveLength(1)
      view.dispose()
    }
    finally {
      mocks.data.needsFolderLabels.mockReturnValue(true)
    }
  })

  it('keeps a deep-linked tag while folder reads fail and offers a retry', async () => {
    const original = mocks.data.ensureFolderLabels.getMockImplementation()!
    mocks.data.labelFolderStates = { 10: 'error', 11: 'error' }
    mocks.data.ensureFolderLabels.mockImplementation(async () => {})
    try {
      const view = await mountHome({ tag: 'unseen' })
      expect(view.router.currentRoute.value.query.tag).toBe('unseen')
      expect(view.root.querySelector('[data-app-lib-hero]')).toBeNull()
      const error = view.root.querySelector('[data-app-lib-labels-error]')!
      expect(error.textContent).toContain('部分网盘标签加载失败')
      expect(error.textContent).toContain('标签筛选可能不完整')
      error.querySelector('button')!.click()
      expect(mocks.data.ensureFolderLabels).toHaveBeenLastCalledWith(expect.arrayContaining(['10']), { retry: true })
      view.dispose()
    }
    finally {
      mocks.data.ensureFolderLabels.mockImplementation(original)
    }
  })

  it('closes a directly opened view-all route by replacing it instead of pushing history', async () => {
    mocks.data.films = makeManyFilms(LIBRARY_RAIL_PREVIEW_LIMIT + 5)
    const view = await mountHome({ view: 'all', sort: 'year' })
    const replace = vi.spyOn(view.router, 'replace')
    const back = vi.spyOn(view.router, 'back')
    view.root.querySelector<HTMLButtonElement>('[data-app-lib-view-all] [data-action="back-home"]')!.click()
    await vi.waitFor(() => expect(view.router.currentRoute.value.query.view).toBeUndefined())
    expect(replace).toHaveBeenCalled()
    expect(back).not.toHaveBeenCalled()
    expect(view.router.currentRoute.value.query.sort).toBe('year')
    view.dispose()
  })

  it('keeps continue-watching in playback order and exposes one sort control in other lists', async () => {
    for (const rail of ['cw', 'top', 'all'] as const) {
      const view = await mountHome({ view: rail })
      const list = view.root.querySelector('[data-app-lib-view-all]')!
      const count = rail === 'cw' ? 0 : 1
      expect(list.querySelectorAll('[data-action="lib-sort-menu"]')).toHaveLength(count)
      expect(view.root.querySelectorAll('[data-action="lib-sort-menu"]')).toHaveLength(count)
      view.dispose()
    }
  })

  it('distinguishes load failures from an empty library and keeps stale films with a retry banner', async () => {
    mocks.data.films = []
    mocks.data.error = '影库数据加载失败：网络离线'
    const failed = await mountHome()
    const errorCard = failed.root.querySelector<HTMLElement>('[data-app-lib-error]')!
    expect(errorCard.textContent).toContain('影库数据加载失败：网络离线')
    expect(failed.root.textContent).not.toContain('还没有匹配到影片')
    errorCard.querySelector<HTMLButtonElement>('[data-action="retry-library"]')!.click()
    expect(mocks.data.retryHome).toHaveBeenCalled()
    failed.dispose()

    mocks.data.films = [filmA, filmB]
    mocks.data.error = '刷新失败：目录暂时不可用'
    const stale = await mountHome()
    const banner = stale.root.querySelector<HTMLElement>('[data-app-lib-error-banner]')!
    expect(banner.textContent).toContain('刷新失败：目录暂时不可用')
    expect(stale.root.querySelectorAll('#rail-all .lib-pcard')).toHaveLength(2)
    banner.querySelector<HTMLButtonElement>('[data-action="retry-library"]')!.click()
    expect(mocks.data.retryHome).toHaveBeenCalled()
    stale.dispose()
  })

  it('offers scan management without unusable filters and sort in an empty library', async () => {
    mocks.data.films = []
    mocks.media.snapshot.counts.presentFiles = 0
    const view = await mountHome()
    expect(view.root.querySelector('[data-empty-kind="empty"] button')?.textContent).toBe('检查扫描范围')
    expect(view.root.querySelector('.lib-filters, [data-action="lib-sort-menu"]')).toBeNull()
    view.dispose()
  })

  it('does not mark any hero placeholder as selected while reading the index', async () => {
    mocks.data.films = []
    mocks.data.indexPending = true
    const view = await mountHome()
    expect(view.root.querySelectorAll('.lib-loading-hero .lib-hero-pick')).toHaveLength(3)
    expect(view.root.querySelector('.lib-loading-hero .is-on')).toBeNull()
    view.dispose()
  })

  it('keeps the toolbar and skeleton through account and index reads before showing a confirmed empty library', async () => {
    const media = reactive(mocks.media)
    media.localCatalog = { kind: 'loading' }
    media.snapshot.enabled = false
    mocks.data.films = []
    mocks.data.indexPending = true

    const view = await mountHome({ q: '星际', cat: 'movie' })
    const search = view.root.querySelector<HTMLInputElement>('#libSearchInput')
    expect(search?.value).toBe('星际')
    expect(view.root.querySelector('[data-ui-skeleton]')).toBeTruthy()
    expect(view.root.querySelector('[data-app-library-onboarding], [data-app-lib-empty], .lib-results:not([inert])')).toBeNull()

    media.snapshot.enabled = true
    media.snapshot.counts.presentFiles = 0
    media.localCatalog = { kind: 'ready' }
    await settle()
    expect(view.root.querySelector('#libSearchInput')).toBe(search)
    expect(view.root.querySelector('[data-ui-skeleton]')).toBeTruthy()
    expect(view.root.textContent).not.toContain('正在加载影库')
    expect(view.root.querySelector('[data-app-lib-empty], .lib-results:not([inert])')).toBeNull()

    mocks.storeData!.indexPending = false
    await settle()
    expect(view.root.querySelector('[data-empty-kind="empty"]')?.textContent).toContain('所选范围内没有视频')
    expect(view.root.querySelector('[data-empty-kind="unmatched"]')).toBeNull()
    view.dispose()
  })

  it('shows matching while it is active and only confirms unmatched when the final read settles', async () => {
    const media = reactive(mocks.media)
    media.displayState = 'building'
    mocks.data.films = []
    mocks.data.indexPending = true
    const view = await mountHome()
    expect(view.root.querySelector('[data-app-lib-activity]')?.textContent).toBe('整理中')
    expect(view.root.querySelector('[data-ui-skeleton], .lib-match-popup, [data-app-lib-empty]')).toBeNull()
    expect(view.root.querySelector('[data-empty-kind="unmatched"]')).toBeNull()

    media.displayState = 'ready'
    media.snapshot.counts.unmatched = 2
    await settle()
    expect(view.root.querySelector('[data-ui-skeleton]')).toBeTruthy()
    expect(view.root.textContent).not.toContain('正在加载影库')
    expect(view.root.querySelector('[data-empty-kind="unmatched"]')).toBeNull()

    mocks.storeData!.indexPending = false
    await settle()
    expect(view.root.querySelector('[data-empty-kind="empty"]')?.textContent).toContain('有视频尚未匹配')
    view.dispose()
  })

  it('retains a filtered grid and its scroll container through refresh and retry', async () => {
    const view = await mountHome({ genre: '科幻' })
    const card = view.root.querySelector('.lib-poster-grid .lib-pcard')
    const scroll = view.root.querySelector<HTMLElement>('[data-app-library-scroll]')!
    scroll.scrollTop = 240
    mocks.storeData!.indexReading = true
    mocks.storeData!.indexPending = true
    await settle()

    expect(view.root.querySelector('[data-app-lib-refresh], .lib-loading-card')).toBeNull()
    expect(view.root.querySelector('.lib-poster-grid .lib-pcard')).toBe(card)
    expect(view.router.currentRoute.value.query.genre).toBe('科幻')
    expect(scroll.scrollTop).toBe(240)

    mocks.storeData!.indexReading = false
    mocks.storeData!.error = '读取失败'
    await settle()
    expect(view.root.querySelector('[data-app-lib-error-banner]')).toBeTruthy()
    mocks.storeData!.indexReading = true
    await settle()
    expect(view.root.querySelector('[data-app-lib-error-banner]')).toBeNull()
    expect(view.root.querySelector('.lib-poster-grid .lib-pcard')).toBe(card)
    view.dispose()
  })

  it('shows a non-blocking recent-playback failure notice with retry', async () => {
    mocks.data.recentError = '最近播放接口不可用'
    const view = await mountHome()
    const notice = view.root.querySelector<HTMLElement>('[data-app-lib-recent-error]')!
    expect(notice.textContent).toContain('最近播放接口不可用')
    expect(view.root.querySelectorAll('#rail-all .lib-pcard')).toHaveLength(2)
    notice.querySelector<HTMLButtonElement>('[data-action="retry-recent"]')!.click()
    expect(mocks.data.refreshRecentNow).toHaveBeenCalled()
    view.dispose()
  })

  it('supports arrow, Home/End, Enter and Escape keyboard navigation in the result sort menu', async () => {
    const view = await mountHome({ view: 'all' })
    const trigger = view.root.querySelector<HTMLButtonElement>('[data-listbox-trigger][data-menu="sort"]')!
    trigger.focus()
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    await settle()
    const menu = view.root.querySelector<HTMLElement>('[data-listbox-menu]')!
    expect(menu).toBeTruthy()
    expect(document.activeElement?.getAttribute('data-val')).toBe('added')
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    expect(document.activeElement?.getAttribute('data-val')).toBe('rating')
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }))
    expect(document.activeElement?.getAttribute('data-val')).toBe('title')
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    expect(document.activeElement?.getAttribute('data-val')).toBe('added')
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    expect(document.activeElement?.getAttribute('data-val')).toBe('title')
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }))
    expect(document.activeElement?.getAttribute('data-val')).toBe('added')
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    expect(document.activeElement?.getAttribute('data-val')).toBe('rating')
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle()
    expect(view.router.currentRoute.value.query.sort).toBe('rating')
    expect(view.root.querySelector('[data-listbox-menu]')).toBeNull()
    expect(document.activeElement).toBe(view.root.querySelector('[data-listbox-trigger][data-menu="sort"]'))

    const sortTrigger = view.root.querySelector<HTMLButtonElement>('[data-listbox-trigger][data-menu="sort"]')!
    sortTrigger.click()
    await settle()
    expect(document.activeElement?.getAttribute('data-val')).toBe('rating')
    view.root.querySelector<HTMLElement>('[data-listbox-menu]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(view.root.querySelector('[data-listbox-menu]')).toBeNull()
    expect(document.activeElement).toBe(sortTrigger)
    view.dispose()
  })
})
