import type { MediaRecordRow } from '@115master/media-library'
// @vitest-environment jsdom
import type { LibraryFilm, LibraryVersion } from '../model'
import type { RecentItem } from '@/pages/recent/model'
import { PopupHost } from '@115master/ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter, createWebHashHistory } from 'vue-router'
import FilmDetailPage from '../FilmDetailPage'
import { libraryUi } from '../state'

function makeVersion(overrides: Partial<LibraryVersion> = {}): LibraryVersion {
  return {
    fileUid: 'uid-a',
    fid: '100',
    sourceId: '115:1',
    fileName: '星际远航.2024.4K.mkv',
    extension: 'mkv',
    formatLabel: 'MKV',
    sizeBytes: 4_000_000_000,
    parentNativeId: '10',
    pickCode: 'pick-a',
    durationSec: 7200,
    qualityTags: ['4K'],
    presence: 'present',
    ...overrides,
  }
}

const versionA = makeVersion()
const versionB = makeVersion({
  fileUid: 'uid-b',
  fid: '200',
  fileName: '星际远航.2024.1080P.mp4',
  extension: 'mp4',
  formatLabel: 'MP4',
  sizeBytes: 500_000_000,
  durationSec: 5400,
  pickCode: 'pick-b',
  parentNativeId: '20',
  qualityTags: ['1080P'],
})
const filmA: LibraryFilm = {
  mediaKey: 'douban:1',
  title: '星际远航',
  originalTitle: 'Voyage Beyond',
  aliases: [],
  year: 2024,
  mediaType: 'movie',
  categoryLabel: '电影',
  rating: 7.6,
  ratingSource: '豆瓣',
  genres: ['科幻', '冒险'],
  recordTags: ['4K HDR'],
  plot: '一艘飞船驶向未知星系。',
  posterUrl: 'https://example.invalid/poster-a.jpg',
  backdropUrl: 'https://example.invalid/backdrop-a.jpg',
  directors: ['导演甲'],
  actors: [{ name: '演员甲' }, { name: '演员乙' }],
  versions: [versionA, versionB],
  defaultVersion: versionA,
  progress: {
    percent: 42,
    seconds: 2520,
    duration: 7200,
    recent: {} as never,
    version: versionA,
  },
  labelIds: ['1'],
  addedAtMs: 100,
  durationSec: 7200,
}
const filmB: LibraryFilm = {
  mediaKey: 'douban:2',
  title: '潮汐来信',
  aliases: [],
  year: 2023,
  mediaType: 'movie',
  categoryLabel: '电影',
  rating: 8.1,
  genres: ['科幻'],
  recordTags: [],
  directors: ['导演乙'],
  actors: [{ name: '演员丙' }],
  versions: [makeVersion({ fileUid: 'uid-c', fid: '300', pickCode: 'pick-c', fileName: '潮汐来信.mkv' })],
  defaultVersion: makeVersion({ fileUid: 'uid-c', fid: '300', pickCode: 'pick-c', fileName: '潮汐来信.mkv' }),
  labelIds: [],
  addedAtMs: 200,
  durationSec: 6000,
}

const mocks = vi.hoisted(() => ({
  media: {
    snapshot: {
      enabled: true,
      syncing: false,
      indexPhase: 'idle',
      scope: { mode: 'all', folders: [] },
      counts: { presentFiles: 2, processed: 2, unmatched: 0, failed: 0 },
    },
    displayState: 'ready',
    percent: undefined as number | undefined,
    openPanel: vi.fn(),
    closePanel: vi.fn(),
    triggerIncrementalSync: vi.fn(async () => {}),
  },
  data: {
    initialized: true,
    loading: false,
    refreshing: false,
    error: '',
    recent: [] as RecentItem[],
    recentError: '',
    films: [] as LibraryFilm[],
    labelsByFid: { 100: [{ id: '1', name: '科幻收藏', color: '#2670FC' }] } as Record<string, unknown[]>,
    folderNames: { 10: '科幻片', 20: '电影合集' } as Record<string, string>,
    ensureLoaded: vi.fn(async () => {}),
    ensureFolderNames: vi.fn(async () => {}),
    ensureFolderLabels: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    reloadFolderLabels: vi.fn(async () => {}),
    refreshRecentNow: vi.fn(async () => {}),
    findFilm: vi.fn(),
    loadFilm: vi.fn(),
    ensureFilmLabels: vi.fn(async () => {}),
  },
  driveActions: {
    showItemInfo: vi.fn(),
    renameItem: vi.fn(),
    tagBatch: vi.fn(),
    starBatch: vi.fn(),
    moveBatch: vi.fn(),
    deleteBatch: vi.fn(),
    lastOptions: undefined as unknown,
  },
  storeData: null as (Record<string, unknown>) | null,
}))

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

vi.mock('@/hooks/useDriveAction', () => ({
  useDriveAction: (options?: unknown) => {
    mocks.driveActions.lastOptions = options
    return mocks.driveActions
  },
}))

function deferred() {
  let resolve!: () => void
  let reject!: (cause: Error) => void
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

async function settle() {
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
}

async function mountDetail(path = '/library/film/douban%3A1', useBrowserHistory = false) {
  const router = createRouter({
    history: useBrowserHistory ? createWebHashHistory() : createMemoryHistory(),
    routes: [
      { path: '/library', name: 'library', component: { render: () => null } },
      { path: '/library/film/:mediaKey', name: 'library-film', component: { render: () => null } },
      { path: '/video/:pickCode', name: 'video', component: { render: () => null } },
      { path: '/drive', name: 'drive', component: { render: () => null } },
      { path: '/drive/:cid', name: 'drive-folder', component: { render: () => null } },
    ],
  })
  await router.push(path)
  await router.isReady()
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(PopupHost, null, { default: () => h(FilmDetailPage) }) })
  app.use(router)
  app.mount(root)
  await settle()
  return {
    root,
    router,
    dispose: () => {
      app.unmount()
      root.remove()
      router.options.history.destroy()
    },
  }
}

describe('library film detail page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    libraryUi.sidebarCollapsed = false
    libraryUi.onboardingPreview = false
    mocks.data.films = [filmA, filmB]
    mocks.data.recent = [{
      eventId: 'progress-a',
      name: versionA.fileName,
      fid: versionA.fid,
      pickCode: versionA.pickCode,
      tags: [],
      seconds: 4920,
      duration: 7200,
      watchedAt: 10,
    }]
    mocks.data.error = ''
    mocks.data.loading = false
    mocks.data.initialized = true
    mocks.driveActions.lastOptions = undefined
    mocks.data.findFilm.mockImplementation((key: string) => (mocks.storeData as typeof mocks.data).films.find(film => film.mediaKey === key))
    mocks.data.loadFilm.mockImplementation(async (key: string) => mocks.data.films.find(film => film.mediaKey === key))
    document.body.replaceChildren()
  })

  it('renders the breadcrumb pill, single title, one year, rating without stars and a masked background', async () => {
    const view = await mountDetail()
    const pill = view.root.querySelector('[data-app-library-toolbar] .lib-pill')!
    expect(pill.querySelector('[data-action="back-home"]')?.getAttribute('aria-label')).toBe('返回影库')
    expect(pill.querySelector('.lib-pill__title')?.textContent).toBe('星际远航')
    const info = view.root.querySelector<HTMLElement>('.lib-dt-info')!
    expect(info.querySelector('h1')?.textContent).toBe('星际远航')
    expect(info.querySelector('.lib-dt-kicker')?.textContent).toContain('电影')
    expect(info.querySelector('.lib-dt-kicker')?.textContent).toContain('Voyage Beyond')
    expect(info.textContent).not.toContain('★')
    const meta = info.querySelector('.lib-dt-meta')!
    expect(meta.textContent).toContain('2024')
    expect(meta.textContent).toContain('7.6 分 · 豆瓣')
    expect(meta.querySelector('.lib-dt-rate')?.textContent).toBe('7.6 分 · 豆瓣')
    expect(info.querySelector('.lib-dt-credits dt:last-of-type + dd [data-disclosure-item]')?.textContent).toBe('4K HDR')
    expect((meta.textContent ?? '').match(/2024/g)).toHaveLength(1)
    expect(info.querySelector('.lib-dt-synopsis > span')?.textContent).toBe('一艘飞船驶向未知星系。')
    expect([...info.querySelectorAll('.lib-dt-credits a')].map(button => button.textContent)).toEqual(['导演甲', '演员甲', '演员乙'])
    expect(view.root.querySelector('.lib-dt-hero__bg')?.getAttribute('style')).toContain('backdrop-a.jpg')
    expect(view.root.querySelector('.lib-dt-hero__shade')).toBeTruthy()
    expect(view.root.querySelector('[data-action="detail-play"]')?.textContent).toBe('继续播放')
    const progress = view.root.querySelector('[data-app-detail-progress]')!
    expect(progress.textContent).toBe('剩余 38 分钟')
    expect(progress.querySelector('progress')?.value).toBeCloseTo(68.33, 2)
    expect(view.root.querySelector('.lib-cinema')).toBeNull()
    view.dispose()
  })

  it.each(['movie', 'tv', 'anime', 'jav'] as const)('keeps %s detail links free of trailing icons and separators', async (mediaType) => {
    mocks.data.films = [{
      ...filmA,
      mediaType,
      record: { ids: {}, sources: [], studio: '远星影业', seriesName: '宇宙探索' } as unknown as MediaRecordRow,
    }]
    const view = await mountDetail()
    const info = view.root.querySelector('.lib-dt-info')!
    const labels = [...info.querySelectorAll('.lib-dt-text-link > .lib-dt-text-label')]
    expect(labels.map(el => el.textContent)).toEqual(['科幻', '冒险', '导演甲', '演员甲', '演员乙', '远星影业', '宇宙探索'])
    expect(labels.every(el => el.matches(':only-child') && !el.childElementCount)).toBe(true)
    expect(view.root.querySelector('[data-action="open-in-drive"] > .lib-dt-text-label:only-child')?.textContent).toBe('在网盘中打开')
    expect(info.querySelector('.lib-dt-link__separator')).toBeNull()
    labels.find(el => el.textContent === '远星影业')!.closest('button')!.click()
    await settle()
    expect(view.router.currentRoute.value.query).toEqual({
      cat: mediaType,
      profileFrom: '/library/film/douban%3A1',
      refine: JSON.stringify({ studio: ['远星影业'] }),
    })
    view.dispose()
  })

  it('keeps filters for every actor in the detail', async () => {
    mocks.data.films = [{ ...filmA, actors: Array.from({ length: 9 }, (_, index) => ({ name: `主演${index + 1}` })) }]
    const view = await mountDetail()
    const buttons = () => [...view.root.querySelectorAll<HTMLElement>('.lib-dt-credits :is(a, button)')]
    buttons().find(button => button.textContent === '主演9')!.click()
    await settle()
    expect(view.router.currentRoute.value.query).toEqual({
      cat: 'movie',
      profileFrom: '/library/film/douban%3A1',
      refine: JSON.stringify({ actor: ['name:主演9'] }),
    })
    view.dispose()
  })

  it('renders each version with its own directory, file specs and quality chips', async () => {
    const view = await mountDetail()
    const files = view.root.querySelector<HTMLElement>('.lib-dt-files')!
    expect(files.querySelector('.lib-dt-files-head')?.textContent).toContain('文件与版本')
    expect(files.querySelector('.lib-dt-files-head .lib-sec-cnt')?.textContent).toBe('2')
    const rows = [...files.querySelectorAll<HTMLElement>('.ver-row')]
    expect(rows).toHaveLength(2)
    expect(rows[0]!.querySelector('[data-action="play-file"]')?.getAttribute('aria-label')).toBe('播放 星际远航.2024.4K.mkv')
    expect(rows[0]!.querySelector('[data-default-version]')?.textContent).toBe('默认')
    expect(rows[1]!.querySelector('[data-default-version]')).toBeNull()
    expect(rows.map(row => row.querySelector('.ver-name b')?.textContent)).toEqual([
      '星际远航.2024.4K.mkv',
      '星际远航.2024.1080P.mp4',
    ])
    expect(rows.map(row => row.querySelector('.ver-meta__path')?.textContent)).toEqual(['科幻片', '电影合集'])
    expect(rows[0]!.querySelector('.ver-meta')?.textContent).toMatch(/[\d.]+ GB · 2 小时/)
    expect(rows[1]!.querySelector('.ver-meta')?.textContent).toMatch(/[\d.]+ MB · 1 小时 30 分钟/)
    expect(rows[0]!.querySelector('.ver-meta')?.textContent).not.toContain('MKV')
    expect(rows[1]!.querySelector('.ver-meta')?.textContent).not.toContain('MP4')
    expect(rows.map(row => row.querySelector('.ver-quality')?.textContent)).toEqual(['4K', '1080P'])
    expect(rows[0]!.querySelectorAll('.ver-act')).toHaveLength(2)
    expect(rows[0]!.querySelector('[data-action="locate"]')?.textContent).toContain('定位')
    expect(rows[0]!.querySelector('[data-action="manage-file"]')?.textContent).toContain('管理')

    expect(files.textContent).not.toContain('所在目录')
    expect(files.textContent).not.toContain('网盘标签')
    expect(files.querySelector('.ml-group')).toBeNull()
    view.dispose()
  })

  it('hands version play, locate and drive open actions to the existing player and drive routes', async () => {
    const view = await mountDetail()
    const rows = [...view.root.querySelectorAll<HTMLElement>('.ver-row')]
    rows[0]!.querySelector<HTMLButtonElement>('[data-action="play-file"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.name).toBe('video')
    expect((view.router.currentRoute.value.params as { pickCode?: string }).pickCode).toBe('pick-a')
    expect(view.router.currentRoute.value.query.t).toBe('4920')

    await view.router.push('/library/film/douban%3A1')
    await settle()
    view.root.querySelectorAll<HTMLButtonElement>('.ver-row [data-action="play-file"]')[1]!.click()
    await settle()
    expect(view.router.currentRoute.value.name).toBe('video')
    expect((view.router.currentRoute.value.params as { pickCode?: string }).pickCode).toBe('pick-b')
    expect(view.router.currentRoute.value.query.t).toBe('0')

    await view.router.push('/library/film/douban%3A1')
    await settle()
    view.root.querySelectorAll<HTMLButtonElement>('.ver-row [data-action="locate"]')[1]!.click()
    await settle()
    expect(view.router.currentRoute.value.path).toBe('/drive/20')
    expect(view.router.currentRoute.value.query).toMatchObject({
      locate: '200',
      from: 'library',
      return: '/library/film/douban%3A1',
    })

    await view.router.push('/library/film/douban%3A1')
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-action="open-in-drive"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.path).toBe('/drive/10')
    expect(view.router.currentRoute.value.query).toMatchObject({
      from: 'library',
      return: '/library/film/douban%3A1',
    })
    expect(view.router.currentRoute.value.query.locate).toBeUndefined()
    view.dispose()
  })

  it('switches playback and location together, and restores the selection for this visit', async () => {
    const view = await mountDetail(undefined, true)
    const primary = () => view.root.querySelector<HTMLButtonElement>('[data-action="detail-play"]')!
    const choose = (fileUid: string) => view.root.querySelector<HTMLButtonElement>(`[data-file-uid="${fileUid}"] .ver-select`)!.click()
    expect(view.root.querySelector('[data-duration-review]')).toBeNull()
    choose(versionB.fileUid)
    await settle()
    expect(view.root.querySelector('[data-duration-review]')?.textContent).toMatch(/资料片长 2 小时，当前视频 1 小时 30 分钟.*更正匹配/)
    expect(primary().textContent).toBe('立即播放')
    expect(view.root.querySelector('[data-app-detail-progress]')).toBeNull()
    view.root.querySelector<HTMLButtonElement>('.lib-dt-actions [data-action="locate"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.query.locate).toBe(versionB.fid)
    view.router.back()
    await vi.waitFor(() => expect(view.router.currentRoute.value.name).toBe('library-film'))
    expect(view.root.querySelector('.ver-select[aria-pressed="true"]')?.textContent).toBe(versionB.fileName)

    primary().click()
    await settle()
    expect(view.router.currentRoute.value).toMatchObject({ name: 'video', params: { pickCode: 'pick-b' }, query: { t: '0' } })
    view.router.back()
    await vi.waitFor(() => expect(view.router.currentRoute.value.name).toBe('library-film'))
    choose(versionA.fileUid)
    await settle()
    expect(view.root.querySelector('[data-duration-review]')).toBeNull()
    expect(view.root.querySelector('[data-app-detail-progress]')?.textContent).toBe('剩余 38 分钟')
    primary().click()
    await settle()
    expect(view.router.currentRoute.value).toMatchObject({ name: 'video', params: { pickCode: 'pick-a' }, query: { t: '4920' } })
    view.dispose()
  })

  it('keeps the chosen version across panel query changes but resets on a new film visit', async () => {
    const previous = '/library/film/douban%3A2'
    const view = await mountDetail(previous, true)
    const selected = () => view.root.querySelector('.ver-select[aria-pressed="true"]')?.textContent
    const path = '/library/film/douban%3A1'
    await view.router.push({ path, state: { libraryDetailFrom: previous } })
    await settle()
    view.root.querySelectorAll<HTMLButtonElement>('.ver-select')[1]!.click()
    await view.router.push({ path, query: { panel: 'home' } })
    await settle()
    expect(selected()).toBe(versionB.fileName)
    await view.router.replace({ path, query: { panel: 'results' } })
    await settle()
    expect(selected()).toBe(versionB.fileName)
    expect(view.root.querySelector('[data-action="back-home"]')?.getAttribute('aria-label')).toBe('返回上一部影片')
    await view.router.push(previous)
    await view.router.push(path)
    await settle()
    expect(selected()).toBe(versionA.fileName)
    view.dispose()
  })

  it('keeps verified playback records and specs on their own files, including incomplete records', async () => {
    const versions = [
      { ...versionA, fileName: '星际远航.4K.HDR.中文字幕.mkv', edition: '4K', qualityTags: ['4K', 'HDR', '中字'] },
      { ...versionB, durationSec: undefined },
      makeVersion({ fileUid: 'uid-unknown', fid: '350', pickCode: 'pick-unknown', qualityTags: ['中字'], fileName: '星际远航.内嵌音轨.mkv' }),
    ]
    mocks.data.films = [{ ...filmA, versions, defaultVersion: versions[0] }, filmB]
    mocks.data.recent = [
      { eventId: 'done', name: versions[0]!.fileName, fid: versionA.fid, done: true, tags: [] },
      { eventId: 'partial', name: versionB.fileName, pickCode: versionB.pickCode, seconds: 240, tags: [] },
      { eventId: 'conflict', name: versions[2]!.fileName, fid: '999', pickCode: 'pick-unknown', seconds: 100, duration: 3600, tags: [] },
      { eventId: 'title-only', name: versions[2]!.fileName, seconds: 300, duration: 3600, tags: [] },
    ]
    const view = await mountDetail()
    const rows = [...view.root.querySelectorAll('.ver-row')]
    expect(rows.map(row => [...row.querySelectorAll('.ver-quality span')].map(chip => chip.textContent))).toEqual([
      ['4K', 'HDR', '有字幕'],
      ['1080P'],
      [],
    ])
    const play = () => view.root.querySelector<HTMLButtonElement>('[data-action="detail-play"]')!
    rows[0]!.querySelector<HTMLButtonElement>('.ver-select')!.click()
    await settle()
    expect(play().textContent).toBe('重新播放')
    expect(view.root.querySelector('.lib-dt-play__progress')?.textContent).toBe('已看完')
    play().click()
    await settle()
    expect(view.router.currentRoute.value.query.t).toBe('0')
    await view.router.push('/library/film/douban%3A1')
    await settle()
    rows[1]!.querySelector<HTMLButtonElement>('.ver-select')!.click()
    await settle()
    expect(play().textContent).toBe('继续播放')
    expect(view.root.querySelector('[data-app-detail-progress]')).toBeNull()
    play().click()
    await settle()
    expect(view.router.currentRoute.value.query.t).toBe('240')
    await view.router.push('/library/film/douban%3A1')
    await settle()
    rows[2]!.querySelector<HTMLButtonElement>('.ver-select')!.click()
    await settle()
    expect(play().textContent).toBe('立即播放')
    view.dispose()
  })

  it.each([1, 2])('keeps only the profile series entry with %i stored films', async (count) => {
    const seriesName = '星际系列'
    const series = { ids: {}, sources: [] as string[], seriesKey: 'series:星际系列', seriesName: ` ${seriesName} ` } as MediaRecordRow
    mocks.data.films = [filmA, filmB].slice(0, count).map(film => ({ ...film, mediaType: 'jav', record: series }))
    const view = await mountDetail()
    const entry = view.root.querySelector<HTMLButtonElement>(`.lib-dt-credits [data-library-return-focus='${JSON.stringify(['series', seriesName])}']`)!
    expect(entry.textContent).toBe(seriesName)
    expect(view.root.querySelector('.lib-dt-series')).toBeNull()

    entry.click()
    await settle()
    expect(view.router.currentRoute.value).toMatchObject({
      name: 'library',
      query: { cat: 'jav', refine: JSON.stringify({ series: [seriesName] }), profileFrom: '/library/film/douban%3A1' },
    })
    view.dispose()
  })

  it('keeps a lower collection entry when it differs from the profile series', async () => {
    const record = { ids: {}, sources: [] as string[], seriesName: '星际系列', collection: { id: '90', name: '远航合集' } } as MediaRecordRow
    mocks.data.films = [{ ...filmA, mediaType: 'jav', record }]
    const view = await mountDetail()
    expect(view.root.querySelector('.lib-dt-credits')?.textContent).toContain('系列星际系列')
    expect(view.root.querySelector('.lib-dt-series__link')?.textContent).toBe('系列 · 远航合集')
    view.dispose()
  })

  it.each([true, false])('opens only confirmed series members and keeps the original library route (catalogue: %s)', async (complete) => {
    const collection: NonNullable<MediaRecordRow['collection']> = { id: '90', name: '星际系列' }
    if (complete) {
      collection.members = [
        { tmdbId: '8', title: filmB.title },
        { tmdbId: '9', title: filmA.title },
        { tmdbId: '10', title: '远星归途' },
      ]
    }
    const standalone = { ...filmB, mediaKey: 'douban:3', title: '独立电影' }
    mocks.data.films = [
      { ...filmA, record: { ids: { tmdb: '9' }, collection } as MediaRecordRow },
      { ...filmB, record: { ids: { tmdb: '8' }, collection } as MediaRecordRow },
      standalone,
    ]
    const view = await mountDetail('/library/film/douban%3A1?from=/library%3Fq%3Dstars', true)
    const series = () => view.root.querySelector('.lib-dt-series')!
    const list = () => series().querySelector('ul')!
    expect(list().hidden).toBe(true)
    view.root.querySelector<HTMLButtonElement>('[data-file-uid="uid-b"] .ver-select')!.click()
    series().querySelector<HTMLButtonElement>('.lib-dt-series__toggle')!.click()
    await settle()
    expect(list().hidden).toBe(false)
    expect(series().querySelector('h2')?.textContent).toBe('系列影片')
    expect(view.root.querySelector('.lib-dt-credits [data-library-return-focus="series"]')?.textContent).toBe('星际系列')
    expect([...list().querySelectorAll('.lib-dt-text-label')].map(el => el.textContent)).toEqual([filmB.title])
    expect(list().querySelector('[aria-current]')?.textContent).toBe('星际远航当前影片')
    const missing = [...list().querySelectorAll('li')].find(item => item.textContent?.includes('缺片'))
    if (complete) {
      expect(missing?.textContent).toBe('远星归途缺片')
      expect(missing?.querySelector('button')).toBeNull()
    }
    else {
      expect(missing).toBeUndefined()
      expect(list().children).toHaveLength(2)
    }
    list().querySelector('button')!.click()
    await settle()
    expect(view.router.currentRoute.value).toMatchObject({
      name: 'library-film',
      params: { mediaKey: filmB.mediaKey },
      query: { from: '/library?q=stars' },
    })
    view.root.querySelector<HTMLButtonElement>('[aria-label="返回上一部影片"]')!.click()
    await vi.waitFor(() => expect(view.router.currentRoute.value.params).toMatchObject({ mediaKey: filmA.mediaKey }))
    expect(view.root.querySelector('.ver-select[aria-pressed="true"]')?.textContent).toBe(versionB.fileName)
    expect(list().hidden).toBe(false)

    await view.router.push({ name: 'library-film', params: { mediaKey: standalone.mediaKey } })
    await settle()
    expect(series()).toBeNull()
    view.dispose()
  })

  it('renders related films from shared genres and lets card and play buttons route independently', async () => {
    const view = await mountDetail()
    const related = view.root.querySelector('[data-rail-sec="related"]')!
    expect(related.textContent).toContain('相关影片')
    expect(related.textContent).toContain('潮汐来信')
    related.querySelector<HTMLElement>('.lib-pcard__open')!.click()
    await settle()
    expect(view.router.currentRoute.value.name).toBe('library-film')
    expect((view.router.currentRoute.value.params as { mediaKey?: string }).mediaKey).toBe('douban:2')

    await view.router.push('/library/film/douban%3A1')
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-rail-sec="related"] .lib-card-play')!.click()
    await settle()
    expect(view.router.currentRoute.value.name).toBe('video')
    expect((view.router.currentRoute.value.params as { pickCode?: string }).pickCode).toBe('pick-c')
    view.dispose()
  })

  it('shows the valid code in the detail kicker, strips a duplicate title prefix and omits 番号', async () => {
    const javFilm: LibraryFilm = {
      ...filmA,
      mediaKey: 'jav:RBD-827',
      title: 'RBD-827 奴隷ソープに堕とされた人妻16',
      originalTitle: 'Original Title',
      code: 'RBD-827',
      mediaType: 'jav',
      categoryLabel: '番号',
    }
    mocks.data.films = [javFilm]
    const view = await mountDetail('/library/film/jav%3ARBD-827')
    const info = view.root.querySelector<HTMLElement>('.lib-dt-info')!
    expect(info.querySelector('.lib-dt-kicker')?.textContent).toBe('RBD-827 · Original Title')
    expect(info.querySelector('.lib-dt-credits')?.textContent).not.toContain('Original Title')
    expect(info.textContent).not.toContain('番号')
    expect(info.querySelector('h1')?.textContent).toBe('奴隷ソープに堕とされた人妻16')
    expect(info.querySelector('.lib-dt-code')?.textContent).toBe('RBD-827')
    view.dispose()
  })

  it('deduplicates the code and titles and shows a valid release date', async () => {
    mocks.data.films = [{
      ...filmA,
      title: 'ＲＢＤ－８２７ Ａ星际远航',
      originalTitle: 'ＲＢＤ－８２７',
      aliases: ['A星际远航', 'rbd-827 Ａ星际远航', ' RBD-827 Ｂ面 ', 'B面', 'ＲＢＤ－８２７０ 星系'],
      code: 'RBD-827',
      mediaType: 'jav',
      categoryLabel: '番号',
      record: { releaseDate: '2024-03-16', ids: {}, sources: [] } as unknown as MediaRecordRow,
    }]
    const view = await mountDetail()
    const info = view.root.querySelector('.lib-dt-info')!
    expect(info.querySelector('h1')?.textContent).toBe('Ａ星际远航')
    expect(info.querySelector('.lib-dt-kicker')?.textContent).toBe('RBD-827')
    const aliases = [...info.querySelectorAll('.lib-dt-credits dt')].find(term => term.textContent === '别名')?.nextElementSibling
    expect([...aliases!.querySelectorAll('[data-disclosure-item]')].map(item => item.textContent)).toEqual(['Ｂ面', 'ＲＢＤ－８２７０ 星系'])
    expect(info.querySelector('.lib-dt-meta')?.textContent).toContain('2024-03-16')
    view.dispose()
  })

  it('opens a specified episode and changes playback and file listing together when switching seasons', async () => {
    const first = { ...versionA, season: 1, episode: 5 }
    const second = { ...versionB, season: 2, episode: 3 }
    mocks.data.films = [{ ...filmA, mediaType: 'tv', defaultVersion: first, versions: [first, second] }]
    const view = await mountDetail('/library/film/douban%3A1?file=uid-b')
    expect(view.root.querySelector('.lib-dt-episode')?.textContent).toContain('S02E03')
    expect(view.root.querySelector('.ver-row.is-selected')?.getAttribute('data-file-uid')).toBe(second.fileUid)
    expect(view.root.querySelector('[data-app-detail-progress]')).toBeNull()
    view.root.querySelector<HTMLButtonElement>('.lib-dt-seasons button')!.click()
    await settle()
    expect(view.root.querySelectorAll('.ver-row')).toHaveLength(1)
    expect(view.root.querySelector('.ver-row.is-selected')?.getAttribute('data-file-uid')).toBe(first.fileUid)
    expect(view.root.querySelector('[data-app-detail-progress]')).toBeTruthy()
    view.dispose()
  })

  it('shows the category and available original title when there is no code', async () => {
    const withOriginal: LibraryFilm = {
      ...filmA,
      mediaKey: 'jav:missing-original',
      title: '午後の人妻 ～ 未匹配',
      originalTitle: '未匹配原标题',
      mediaType: 'jav',
      categoryLabel: '番号',
    }
    mocks.data.films = [withOriginal]
    let view = await mountDetail('/library/film/jav%3Amissing-original')
    let info = view.root.querySelector<HTMLElement>('.lib-dt-info')!
    expect(info.querySelector('.lib-dt-kicker')?.textContent).toBe('番号 · 未匹配原标题')
    expect(info.querySelector('.lib-dt-credits')?.textContent).not.toContain('未匹配原标题')
    expect(info.querySelector('.lib-dt-code')).toBeNull()
    view.dispose()

    const withoutOriginal: LibraryFilm = {
      ...filmA,
      mediaKey: 'jav:missing',
      title: '温泉宿の記録',
      originalTitle: undefined,
      mediaType: 'jav',
      categoryLabel: '番号',
    }
    mocks.data.films = [withoutOriginal]
    view = await mountDetail('/library/film/jav%3Amissing')
    info = view.root.querySelector<HTMLElement>('.lib-dt-info')!
    expect(info.querySelector('.lib-dt-kicker')?.textContent).toBe('番号')
    expect(info.querySelector('h1')?.textContent).toBe('温泉宿の記録')
    expect(info.textContent).not.toContain('暂无番号')
    view.dispose()
  })

  it('keeps the detail layout while a direct link is loading and reveals only its film', async () => {
    mocks.data.films = []
    const request = deferred()
    mocks.data.loadFilm.mockReturnValue(request.promise)
    const view = await mountDetail()

    const loading = view.root.querySelector('[role="status"][aria-label="正在载入影片资料"]')!
    expect(loading.querySelector('.lib-dt-hero .lib-dt-poster[data-ui-skeleton]')).toBeTruthy()
    expect(loading.querySelector('.lib-dt-info h1 [data-ui-skeleton]')).toBeTruthy()
    expect(loading.querySelector('.lib-dt-meta [data-ui-skeleton]')).toBeTruthy()
    expect(loading.querySelector('.lib-dt-files .ver-row [data-ui-skeleton]')).toBeTruthy()
    expect(view.root.querySelector('[data-ui-empty]')).toBeNull()
    expect(view.root.querySelector('[data-action="detail-play"]')).toBeNull()

    Object.assign(mocks.storeData!, { films: [filmA] })
    request.resolve()
    await settle()
    expect(view.root.querySelector('.lib-detail-skeleton')).toBeNull()
    expect(view.root.querySelector('.lib-dt-meta')?.textContent).toContain('2024')
    expect(view.root.querySelector('.lib-dt-info h1')?.textContent).toBe('星际远航')
    expect(view.root.querySelector('[data-ui-empty]')).toBeNull()
    view.dispose()
  })

  it('keeps the same cached detail in place while the film refreshes', async () => {
    const request = deferred()
    mocks.data.loadFilm.mockReturnValue(request.promise)
    const view = await mountDetail()
    const hero = view.root.querySelector('[data-app-film-detail]')
    expect(hero?.querySelector('h1')?.textContent).toBe('星际远航')

    Object.assign(mocks.storeData!, { films: [{ ...filmA, versions: [versionA] }, filmB] })
    request.resolve()
    await settle()
    expect(view.root.querySelector('[data-app-film-detail]')).toBe(hero)
    expect(view.root.querySelector('.lib-sec-cnt')?.textContent).toBe('1')
    view.dispose()
  })

  it('ignores a failure from an earlier activation of the same film after switching away and back', async () => {
    mocks.data.films = []
    const first = deferred()
    const second = deferred()
    const current = deferred()
    mocks.data.loadFilm.mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(current.promise)
    const view = await mountDetail()
    await view.router.push('/library/film/douban%3A2')
    await nextTick()
    await view.router.push('/library/film/douban%3A1')
    await nextTick()

    first.reject(new Error('过期的加载失败'))
    Object.assign(mocks.storeData!, { films: [filmB] })
    second.resolve()
    await settle()
    expect(view.root.querySelector('[data-ui-empty]')).toBeNull()
    expect(view.root.textContent).not.toContain('潮汐来信')
    expect(view.root.querySelector('.lib-dt-hero .lib-dt-poster')).toBeTruthy()

    Object.assign(mocks.storeData!, { films: [filmA, filmB] })
    current.resolve()
    await settle()
    expect(view.root.querySelector('.lib-dt-info h1')?.textContent).toBe('星际远航')
    view.dispose()
  })

  it('renders the shared route empty state for a missing film while keeping the library shell', async () => {
    mocks.data.films = []
    const request = deferred()
    mocks.data.loadFilm.mockReturnValue(request.promise)
    const view = await mountDetail('/library/film/missing')
    expect(view.root.querySelector('[data-ui-empty]')).toBeNull()
    request.resolve()
    await settle()
    const detail = view.root.querySelector('[data-app-library-detail]')!
    const empty = detail.querySelector<HTMLElement>('[data-ui-empty][data-layout="page"]')!
    expect(empty).toBeTruthy()
    expect(empty.querySelector('h1')?.textContent).toBe('这部影片不在影库里')
    expect(empty.querySelector('p')?.textContent).toContain('链接里的记录可能已移出影库，或者还在匹配中。')
    expect(empty.querySelector('code')).toBeNull()
    expect(detail.querySelector('[data-app-library-toolbar] .lib-pill__title')?.textContent).toBe('影片详情')
    expect(detail.querySelectorAll('.lib-detail-missing')).toHaveLength(1)
    const buttons = [...empty.querySelectorAll<HTMLButtonElement>('button')]
    expect(buttons.map(button => button.textContent)).toEqual(['返回影库'])
    expect(document.activeElement).toBe(empty.querySelector('h1'))
    buttons[0]!.click()
    await settle()
    expect(view.router.currentRoute.value.name).toBe('library')
    view.dispose()
  })

  it('returns from related and missing details to the original filtered drive route', async () => {
    const view = await mountDetail()
    const origin = '/drive?panel=results&panelTab=matched&panelQ=星际'
    await view.router.push({ name: 'library-film', params: { mediaKey: 'douban:1' }, query: { from: origin } })
    await settle()
    view.root.querySelector<HTMLButtonElement>('[data-rail-sec="related"] [data-action="open-film"]')!.click()
    await settle()
    expect(decodeURI(String(view.router.currentRoute.value.query.from))).toBe(origin)
    view.root.querySelector<HTMLButtonElement>('[data-action="back-home"]')!.click()
    await settle()
    expect(view.router.currentRoute.value.name).toBe('drive')
    expect(view.router.currentRoute.value.query.panelQ).toBe('星际')

    await view.router.push({ name: 'library-film', params: { mediaKey: 'missing' }, query: { from: origin } })
    await settle()
    const primary = [...view.root.querySelectorAll<HTMLButtonElement>('button')]
      .find(button => button.textContent?.trim() === '返回影库')!
    primary.click()
    await settle()
    expect(view.router.currentRoute.value.query.panelTab).toBe('matched')
    view.dispose()
  })

  it('shows a load failure instead of a missing-film message and retries the load', async () => {
    mocks.data.films = []
    const retryRequest = deferred()
    mocks.data.loadFilm.mockRejectedValueOnce(new Error('影库离线：无法读取本地数据'))
      .mockReturnValueOnce(retryRequest.promise)
    const view = await mountDetail()
    const empty = view.root.querySelector<HTMLElement>('[data-ui-empty][data-layout="page"]')!
    expect(empty.querySelector('h1')?.textContent).toBe('影库数据加载失败')
    expect(empty.querySelector('p')?.textContent).toContain('影库离线：无法读取本地数据')
    expect(view.root.textContent).not.toContain('这部影片不在影库里')
    const retry = [...empty.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('重试'))!
    expect(retry).toBeTruthy()
    retry.click()
    await nextTick()
    expect(view.root.querySelector('[data-ui-empty]')).toBeNull()
    expect(view.root.querySelector('.lib-dt-hero .lib-dt-poster')).toBeTruthy()

    Object.assign(mocks.storeData!, { films: [filmA] })
    retryRequest.resolve()
    await settle()
    expect(view.root.querySelector('.lib-dt-info h1')?.textContent).toBe('星际远航')
    view.dispose()
  })

  it('keeps showing the film with an error banner and retry while a refresh fails', async () => {
    mocks.data.error = '刷新失败：标签目录不可用'
    const view = await mountDetail()
    const banner = view.root.querySelector<HTMLElement>('.lib-detail-body [data-app-lib-error-banner]')!
    expect(banner.textContent).toContain('刷新失败：标签目录不可用')
    expect(view.root.querySelector('.lib-dt-info h1')?.textContent).toBe('星际远航')
    banner.querySelector<HTMLButtonElement>('[data-action="retry-library"]')!.click()
    await nextTick()
    expect(mocks.data.loadFilm).toHaveBeenLastCalledWith(filmA.mediaKey, expect.objectContaining({ retry: true }))
    view.dispose()
  })

  it('keeps the film usable when recent history fails and allows a retry from detail', async () => {
    mocks.data.recentError = '暂时无法确认播放历史所属账号。'
    try {
      const view = await mountDetail()
      const notice = view.root.querySelector<HTMLElement>('[data-app-lib-recent-error]')!
      expect(notice.textContent).toContain('最近播放加载失败')
      expect(view.root.querySelector('.lib-dt-info h1')?.textContent).toBe('星际远航')
      notice.querySelector('button')!.click()
      expect(mocks.data.refreshRecentNow).toHaveBeenCalled()
      view.dispose()
    }
    finally {
      mocks.data.recentError = ''
    }
  })

  it('disables playback and locate for missing or pickCode-less versions and does not resume a fallback version', async () => {
    const missing = makeVersion({ fileUid: 'uid-missing', fid: '400', pickCode: 'pick-missing', presence: 'missing' })
    const noPick = makeVersion({ fileUid: 'uid-nopick', fid: '401', pickCode: undefined })
    const unplayable: LibraryFilm = {
      ...filmA,
      mediaKey: 'douban:unplayable',
      versions: [missing, noPick],
      defaultVersion: missing,
      progress: {
        percent: 60,
        seconds: 3600,
        duration: 7200,
        recent: {} as never,
        version: noPick,
      },
    }
    mocks.data.films = [unplayable]
    const view = await mountDetail('/library/film/douban%3Aunplayable')
    const play = view.root.querySelector<HTMLButtonElement>('[data-action="detail-play"]')!
    expect(play.disabled).toBe(true)
    expect(play.textContent).toBe('播放')
    expect(play.getAttribute('title')).toBe('当前文件无法播放')
    const locate = view.root.querySelector<HTMLButtonElement>('[data-action="locate"]')!
    expect(locate.disabled).toBe(true)
    const openFolder = view.root.querySelector<HTMLButtonElement>('[data-action="open-in-drive"]')!
    expect(openFolder.disabled).toBe(false)
    expect(view.root.querySelector('[data-app-detail-progress]')).toBeNull()

    const rows = [...view.root.querySelectorAll<HTMLElement>('.ver-row')]
    expect(rows).toHaveLength(2)
    expect(rows[0]!.querySelector<HTMLButtonElement>('[data-action="play-file"]')!.disabled).toBe(true)
    expect(rows[0]!.querySelector<HTMLButtonElement>('[data-action="play-file"]')!.getAttribute('title')).toBe('文件缺失')
    expect(rows[0]!.querySelector<HTMLButtonElement>('[data-action="locate"]')!.disabled).toBe(true)
    expect(rows[1]!.querySelector<HTMLButtonElement>('[data-action="play-file"]')!.disabled).toBe(true)
    openFolder.click()
    await settle()
    expect(view.router.currentRoute.value.path).toBe('/drive/10')
    expect(view.router.currentRoute.value.query.locate).toBeUndefined()
    expect(rows[1]!.querySelector<HTMLButtonElement>('[data-action="play-file"]')!.getAttribute('title')).toBe('缺少播放地址')
    expect(rows[1]!.querySelector<HTMLButtonElement>('[data-action="locate"]')!.disabled).toBe(true)
    view.dispose()

    const fallbackFilm: LibraryFilm = {
      ...filmA,
      mediaKey: 'douban:fallback',
      versions: [missing, versionA],
      defaultVersion: versionA,
      progress: {
        percent: 80,
        seconds: 5760,
        duration: 7200,
        recent: {} as never,
        version: missing,
      },
    }
    mocks.data.films = [fallbackFilm]
    mocks.data.recent = [{ eventId: 'absent', fid: missing.fid, name: missing.fileName, seconds: 5760, duration: 7200, tags: [] }]
    const fallback = await mountDetail('/library/film/douban%3Afallback')
    const fallbackPlay = fallback.root.querySelector<HTMLButtonElement>('[data-action="detail-play"]')!
    expect(fallbackPlay.disabled).toBe(false)
    expect(fallbackPlay.textContent).toBe('立即播放')
    expect(fallback.root.querySelector('[data-app-detail-progress]')).toBeNull()
    fallbackPlay.click()
    await settle()
    expect(fallback.router.currentRoute.value.name).toBe('video')
    expect((fallback.router.currentRoute.value.params as { pickCode?: string }).pickCode).toBe('pick-a')
    expect(fallback.router.currentRoute.value.query.t).toBe('0')
    fallback.dispose()
  })

  it('preserves the library source path when opening related films and loads on activation', async () => {
    const from = '/library?cat=movie&sort=year'
    const view = await mountDetail(`/library/film/douban%3A1?from=${encodeURIComponent(from)}`)
    expect(mocks.data.loadFilm).toHaveBeenCalledWith('douban:1', expect.anything())
    view.root.querySelector<HTMLElement>('[data-rail-sec="related"] .lib-pcard__open')!.click()
    await settle()
    expect((view.router.currentRoute.value.params as { mediaKey?: string }).mediaKey).toBe('douban:2')
    expect(view.router.currentRoute.value.query.from).toBe(from)
    expect(mocks.data.loadFilm).toHaveBeenLastCalledWith('douban:2', expect.anything())
    view.dispose()
  })
})
