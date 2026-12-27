// @vitest-environment jsdom

import type { MovieSourceResult } from '@115master/movie-source'
import type { useDataMovieInfo } from '../data/useDataMovieInfo'
import { createModalService, ModalHost, PopupHost } from '@115master/ui'
import { createPinia, disposePinia } from 'pinia'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, shallowRef } from 'vue'
import { useGallerySettings } from '@/gallery/preferences'
import {
  key,
  movieCategoryOrdersKey,
  movieEnabledSourcesKey,
  movieSourceOrderKey,
  policy,
  tmdbAccessKey,
} from '@/gallery/preferences/order'
import { DEFAULT_JAV_ORIGINS } from '@/preferences/jav'
import { DEFAULT_STASHDB_CONFIG } from '@/preferences/stashDB'
import { saveThePornDB } from '@/preferences/thePornDB'
import { saveTmdb, tmdbConfigId } from '@/preferences/tmdb'
import { GMRequestInstance } from '@/utils/request/gmRequest'
import { userSettings } from '@/utils/userSettings'

const mocks = vi.hoisted(() => ({
  javDBOrigins: [] as string[],
  javBusOrigins: [] as string[],
  javDBGetInfo: vi.fn<(avNumber: string) => Promise<MovieSourceResult | undefined>>(),
  javBusGetInfo: vi.fn<(avNumber: string) => Promise<MovieSourceResult | undefined>>(),
  subtitlesExecute: vi.fn(),
  list: vi.fn(),
  fileInfoExecute: vi.fn(),
  original: vi.fn(),
  webOriginal: vi.fn(),
  hls: vi.fn(),
  hash: vi.fn(),
  stashByCode: vi.fn(),
  stash: vi.fn(),
  thePornDBByCode: vi.fn(),
  thePornDB: vi.fn(),
  switchVideo: (_pickCode: string, _fileName: string) => {},
}))

const user = reactive({ state: { data: { uid: '101' } } })
vi.mock('@/store/userAq', () => ({ useUserAqStore: () => user }))

let movieInfo: ReturnType<typeof useDataMovieInfo>
const playerControlsVisible = shallowRef(true)
const stashConfig = { endpoint: 'https://stash.example.test/graphql', apiKey: 'example-key' }
const thePornDBConfig = { apiKey: 'example-theporndb-key' }

vi.mock('@/adapters/movieSource/oshash', () => ({ calculateDriveOshash: mocks.hash }))
vi.mock('..', () => ({ setVideoCookie: vi.fn() }))

vi.mock('@/adapters/movieSource/clients', async (original) => {
  const actual = await original<typeof import('@/adapters/movieSource/clients')>()
  return {
    ...actual,
    createHostStashDBClient: () => ({ findMovieByCode: mocks.stashByCode, findMovieByOshash: mocks.stash }),
    createHostThePornDBClient: () => ({ findMovieByCode: mocks.thePornDBByCode, findMovieByOshash: mocks.thePornDB }),
    createHostJavDBClient: (baseUrl: string = DEFAULT_JAV_ORIGINS.JavDB) => {
      mocks.javDBOrigins.push(baseUrl)
      return {
        id: 'JavDB' as const,
        baseUrl,
        getInfo: (avNumber: string) => mocks.javDBGetInfo(avNumber),
        getMovieId: () => undefined,
        confirmMissingAvatar: async () => false,
        getSearchUrl: (avNumber: string) => `${baseUrl}/search?q=${avNumber}`,
      }
    },
    createHostJavBusClient: (baseUrl: string = DEFAULT_JAV_ORIGINS.JavBus) => {
      mocks.javBusOrigins.push(baseUrl)
      return {
        id: 'JavBus' as const,
        baseUrl,
        getInfo: (avNumber: string) => mocks.javBusGetInfo(avNumber),
        getSearchUrl: (avNumber: string) => `${baseUrl}/search/${avNumber}`,
      }
    },
  }
})

vi.mock('@115master/ui', async (original) => {
  const { defineComponent } = await import('vue')
  return {
    ...await original<typeof import('@115master/ui')>(),
    Drawer: defineComponent({ setup: () => () => null }),
  }
})

vi.mock('@115master/player-ui', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    PlayerControlSurface: defineComponent({ setup: (_, { slots }) => () => slots.default?.() }),
    XPlayer: defineComponent({
      props: ['controlsDisabled', 'showPlaylist', 'sources', 'sourceError', 'onSourceRetry'],
      setup(props, { expose, slots }) {
        expose({
          wakeControls: () => { playerControlsVisible.value = true },
          getShortcutTip: () => '',
          get hasOpenOverlay() {
            return props.showPlaylist
          },
        })
        return () => h('div', { 'data-xplayer-stub': '', 'data-source': props.sources.value[0]?.url }, [
          props.sourceError && h('button', { 'data-source-retry': '', 'onClick': props.onSourceRetry }, '重试片源'),
          !props.controlsDisabled && playerControlsVisible.value && h('div', { 'data-app-player-control-bar': '' }, [
            !props.showPlaylist && slots.progressCue && h('div', {
              'data-app-player-progress-cue': 'controls',
            }, slots.progressCue({ controlsVisible: true, compactProgress: false })),
          ]),
          slots.overlay?.(),
        ])
      },
    }),
  }
})

vi.mock('../components/MovieInfo/index', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      props: ['movieInfo'],
      setup(props) {
        movieInfo = props.movieInfo
        return () => h('section', { 'data-movie-info-panel': '' }, props.movieInfo.sources[0]?.info.state.value?.movie.title ?? 'empty')
      },
    }),
  }
})

vi.mock('../components/BackButton', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ setup: () => () => null }) }
})
vi.mock('../components/Playlist', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ setup: () => () => null }) }
})
vi.mock('../components/MagnetDownload', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ setup: () => () => null }) }
})
vi.mock('@/components/OfflineTasks/OfflineTaskButton', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ setup: () => () => null }) }
})
vi.mock('@/components/Uploads/UploadButton', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ setup: () => () => null }) }
})
vi.mock('@/components/Preferences', () => ({ usePlayerPreferencesDialog: () => vi.fn() }))
vi.mock('@/hooks/useDriveAction/useFileAction', () => ({ useFileAction: () => ({ topBatch: vi.fn(), renameItem: vi.fn() }) }))
vi.mock('@/hooks/useDriveAction/useMoveAction', () => ({ useMoveAction: () => ({ moveBatch: vi.fn(), improve: vi.fn() }) }))
vi.mock('@/hooks/useDriveAction/useDeleteAction', () => ({ useDeleteAction: () => ({ deleteBatch: vi.fn() }) }))
vi.mock('@/hooks/useDriveAction/useTagAction', () => ({ useTagAction: () => ({ tagBatch: vi.fn() }) }))
vi.mock('@/uploads/runtime', () => ({ uploads: { tasks: { value: [] }, scanning: { value: null }, open: { value: false } } }))
vi.mock('@/utils/cache/subtitlePreference', () => ({ subtitlePreference: { savePreference: vi.fn() } }))
vi.mock('@/utils/drive115Instance', () => ({
  drive115: { video: { getFileDownloadUrl: mocks.original, webApiFilesDownload: mocks.webOriginal, getM3u8: mocks.hls } },
}))
vi.mock('@/hooks/useDriveList/query', () => ({ fetchDriveListPage: mocks.list }))
vi.mock('@/utils/logger', () => {
  const logger: Record<string, unknown> = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }
  logger.sub = () => logger
  return { appLogger: logger }
})
vi.mock('../useSubtitleImport', () => ({ useSubtitleImport: () => ({ pick: vi.fn() }) }))
vi.mock('@/hooks/videoThumbnails/useVideoThumbnails', async () => {
  const { ref } = await import('vue')
  return { useVideoThumbnails: () => ({ debug: ref(undefined), availability: ref({ kind: 'idle' }), initialize: vi.fn(), autoBuffer: vi.fn(), observePreview: vi.fn(), onThumbnailRequest: vi.fn(), destroy: vi.fn() }) }
})
vi.mock('../data/useSubtitlesData', () => ({
  searchOnlineSubtitles: vi.fn(),
  useDataSubtitles: () => ({ state: [], isLoading: false, isReady: true, execute: mocks.subtitlesExecute, clear: vi.fn() }),
}))
vi.mock('../data/useDataPlaylist', () => ({
  useDataPlaylist: () => ({ isReady: false, state: null, execute: vi.fn(), updateItemTime: vi.fn(), updateItemMark: vi.fn(), updateItemTop: vi.fn(), updateItemName: vi.fn() }),
}))
vi.mock('../data/useDataHistory', async () => {
  const { ref } = await import('vue')
  return { useDataHistory: () => ({ lastTime: ref(0), isinit: ref(true), fetch: vi.fn().mockResolvedValue(undefined), clear: vi.fn(), handleTimeupdate: vi.fn(), handleSeek: vi.fn() }) }
})
vi.mock('../data/useDataMark', async () => {
  const { ref } = await import('vue')
  return { useMark: () => ({ isMark: ref(false), toggleMark: vi.fn() }) }
})

const stateHolder = vi.hoisted(() => ({
  isReady: false,
  playLong: undefined as string | number | undefined,
  fileState: { parent_id: '42', file_id: '', file_name: '', pick_code: '', file_size: '200000', width: 1920, height: 1080 },
  pickCodeRef: undefined as unknown as { value: string },
  fileNames: new Map<string, string>(),
}))

vi.mock('../data/useParamsVideoPage', async () => {
  const { ref } = await import('vue')
  const pickCode = ref('pc-a')
  stateHolder.pickCodeRef = pickCode
  return {
    useParamsVideoPage: () => ({ pickCode, cid: ref('42'), startTime: ref<number>() }),
  }
})

vi.mock('../data/useDataFileInfo', async () => {
  const { reactive } = await import('vue')
  const info = reactive({
    isReady: false,
    state: { ...stateHolder.fileState, play_long: stateHolder.playLong },
  })
  return {
    useDataFileInfo: () => ({
      get isReady() {
        return info.isReady
      },
      state: info.state,
      execute: async (_delay: number, pickCode: string) => {
        const fileName = stateHolder.fileNames.get(pickCode) ?? `${pickCode}.mp4`
        info.isReady = false
        stateHolder.isReady = false
        await mocks.fileInfoExecute(pickCode, fileName)
        info.state.parent_id = '42'
        info.state.file_id = pickCode
        info.state.pick_code = pickCode
        info.state.file_name = fileName
        info.state.play_long = stateHolder.playLong
        info.isReady = true
        stateHolder.isReady = true
        stateHolder.fileState = info.state
        return { ...info.state }
      },
    }),
  }
})

const { default: VideoPage } = await import('../VideoPage')
const { clearVideoSourceRequests } = await import('../data/videoSourceRequests')
const { resetHostResilienceState } = await import('@/adapters/movieSource')

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function makeInfo(source: 'JavDB' | 'JavBus', avNumber: string, title: string): MovieSourceResult {
  return {
    provider: {
      id: source,
      name: source,
      baseUrl: source === 'JavDB' ? 'https://javdb.com' : 'https://www.javbus.com',
      detailUrl: `https://example.test/${avNumber}`,
      searchUrl: `https://example.test/search?q=${avNumber}`,
    },
    sources: [source],
    movie: {
      uniqueIds: [{ type: 'jav', value: avNumber, default: true }],
      title,
    },
  }
}

const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
  vi.clearAllMocks()
  mocks.javDBOrigins.length = 0
  mocks.javBusOrigins.length = 0
  clearVideoSourceRequests()
  localStorage.clear()
  user.state.data.uid = '101'
  localStorage.setItem(key('101'), JSON.stringify({ policy, order: ['JavDB', 'JavBus'], preferences: { sites: [] } }))
  stateHolder.fileNames.clear()
  stateHolder.fileNames.set('pc-a', 'ABC-123 sample.mp4')
  stateHolder.fileNames.set('pc-b', 'DEF-456 next.mp4')
  stateHolder.fileNames.set('pc-plain', 'vacation.mp4')
  stateHolder.pickCodeRef.value = 'pc-a'
  stateHolder.isReady = false
  stateHolder.playLong = undefined
  stateHolder.fileState.file_id = ''
  stateHolder.fileState.file_name = ''
  stateHolder.fileState.pick_code = ''
  userSettings.value.showPlayerMovieInfo = false
  mocks.original.mockResolvedValue({ url: { url: 'https://video.example.test/movie.mp4' } })
  mocks.webOriginal.mockRejectedValue(new Error('备用原画不可用'))
  mocks.hls.mockResolvedValue([])
  playerControlsVisible.value = true
  mocks.list.mockResolvedValue({ items: [], total: 0 })
  mocks.javDBGetInfo.mockResolvedValue(undefined)
  mocks.javBusGetInfo.mockResolvedValue(undefined)
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  saveTmdb(tmdbConfigId(), '')
  document.body.replaceChildren()
  userSettings.saveStashDB(stashConfig, DEFAULT_STASHDB_CONFIG)
  saveThePornDB(thePornDBConfig, { apiKey: '' })
  userSettings.saveJavOrigin('JavDB', DEFAULT_JAV_ORIGINS.JavDB)
  userSettings.saveJavOrigin('JavBus', DEFAULT_JAV_ORIGINS.JavBus)
  resetHostResilienceState()
  localStorage.clear()
  vi.useRealTimers()
})

function mountVideoPage() {
  const root = document.createElement('div')
  document.body.append(root)
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(ModalHost, { service }, { default: () => h(VideoPage) }),
    }),
  })
  const pinia = createPinia()
  app.use(pinia)
  const settings = useGallerySettings(pinia)
  app.provide(movieSourceOrderKey, () => settings.order)
  app.provide(movieCategoryOrdersKey, () => settings.categoryOrders)
  app.provide(movieEnabledSourcesKey, () => settings.permission.preferences.sites.map(site => site.name))
  app.provide(tmdbAccessKey, () => settings.permission.preferences.sites.find(site => site.name === 'TMDB')?.configId)
  app.onUnmount(() => disposePinia(pinia))
  app.mount(root)
  apps.push(app)
  return root
}

function movieSource(label: string) {
  const source = movieInfo.sources.find(source => source.label === label)
  assert(source)
  return source.info
}

describe('video page movie info preference gating', () => {
  it('按账号排列可用来源，长廊全关仍并行查双站，重排复用结果且不预查资料库', async () => {
    userSettings.value.showPlayerMovieInfo = true
    userSettings.saveStashDB(DEFAULT_STASHDB_CONFIG, stashConfig)
    saveThePornDB({ apiKey: '' }, thePornDBConfig)
    mountVideoPage()
    await vi.waitFor(() => expect(mocks.javBusGetInfo).toHaveBeenCalledOnce())
    const settings = useGallerySettings()
    const labels = () => movieInfo.sources.map(source => source.label)
    expect(labels()).toEqual(['JavDB', 'JavBus', 'StashDB', 'ThePornDB'])
    expect(settings.apply([], settings.permission.revision, ['ThePornDB', 'JavBus', 'StashDB', 'JavDB'])).toBe(true)
    expect(labels()).toEqual(['ThePornDB', 'JavBus', 'StashDB', 'JavDB'])
    user.state.data.uid = '102'
    expect(labels()).toEqual(['JavDB', 'JavBus', 'AVBase', 'StashDB', 'ThePornDB'])
    user.state.data.uid = '101'
    expect(labels()).toEqual(['ThePornDB', 'JavBus', 'StashDB', 'JavDB'])
    expect(mocks.javDBGetInfo).toHaveBeenCalledOnce()
    expect(mocks.javBusGetInfo).toHaveBeenCalledOnce()
    expect(mocks.stashByCode).not.toHaveBeenCalled()
    expect(mocks.thePornDBByCode).not.toHaveBeenCalled()
    expect(mocks.hash).not.toHaveBeenCalled()
  })

  it('replaces results with the saved origin while the video stays open', async () => {
    const stale = deferred<MovieSourceResult | undefined>()
    const dbOrigin = 'https://db.example.test'
    const busOrigin = 'http://bus.example.test:8080'
    userSettings.saveJavOrigin('JavDB', dbOrigin)
    userSettings.saveJavOrigin('JavBus', busOrigin)
    userSettings.value.showPlayerMovieInfo = true
    mocks.javDBGetInfo
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(makeInfo('JavDB', 'ABC-123', '新主站结果'))
    const root = mountVideoPage()
    const movieTitle = () => root.querySelector('[data-movie-info-panel]')?.textContent

    await vi.waitFor(() => expect(mocks.javDBGetInfo).toHaveBeenCalledExactlyOnceWith('ABC-123'))
    expect(movieInfo.sources.map(source => source.label)).toEqual(['JavDB', 'JavBus'])
    expect(mocks.javDBOrigins[0]).toBe(dbOrigin)
    expect(mocks.javBusOrigins[0]).toBe(busOrigin)

    const nextOrigin = 'https://next.example.test'
    userSettings.saveJavOrigin('JavDB', nextOrigin)
    await vi.waitFor(() => expect(movieTitle()).toBe('新主站结果'))
    expect(mocks.javDBOrigins[1]).toBe(nextOrigin)

    stale.resolve(makeInfo('JavDB', 'ABC-123', '旧主站结果'))
    await Promise.resolve()
    await nextTick()
    expect(movieTitle()).toBe('新主站结果')
  })

  it.each([
    { playLong: '3670', duration: 3670 },
    { playLong: 0, duration: undefined },
    { playLong: 'Infinity', duration: undefined },
  ])('publishes the original without fingerprinting and looks up each selected source by code with play_long=$playLong', async ({ playLong, duration }) => {
    stateHolder.playLong = playLong
    userSettings.value.showPlayerMovieInfo = true
    userSettings.saveStashDB(DEFAULT_STASHDB_CONFIG, stashConfig)
    saveThePornDB({ apiKey: '' }, thePornDBConfig)
    mocks.stashByCode.mockResolvedValueOnce({ movie: { title: '示例影片甲' }, provider: { id: 'StashDB', name: 'StashDB' }, sources: ['StashDB'] })
    mocks.thePornDBByCode.mockResolvedValueOnce({ movie: { title: '示例影片乙' }, provider: { id: 'ThePornDB', name: 'ThePornDB' }, sources: ['ThePornDB'] })
    const root = mountVideoPage()
    await vi.waitFor(() => expect(root.querySelector('[data-xplayer-stub]')?.getAttribute('data-source')).toBe('https://video.example.test/movie.mp4'))
    expect(mocks.hash).not.toHaveBeenCalled()
    expect(mocks.stashByCode).not.toHaveBeenCalled()
    expect(mocks.thePornDBByCode).not.toHaveBeenCalled()

    const stash = movieSource('StashDB')
    await stash.load()
    expect(mocks.stashByCode).toHaveBeenCalledExactlyOnceWith('ABC-123', expect.any(AbortSignal), duration)
    expect(stash.state.value?.movie.title).toBe('示例影片甲')
    expect(mocks.thePornDBByCode).not.toHaveBeenCalled()

    const thePornDB = movieSource('ThePornDB')
    await thePornDB.load()
    expect(mocks.thePornDBByCode).toHaveBeenCalledExactlyOnceWith('ABC-123', expect.any(AbortSignal), duration)
    expect(thePornDB.state.value?.movie.title).toBe('示例影片乙')
    expect(mocks.hash).not.toHaveBeenCalled()
    expect(mocks.stash).not.toHaveBeenCalled()
    expect(mocks.thePornDB).not.toHaveBeenCalled()
  })

  it('shares a fingerprint after code misses and keeps it across a rename', async () => {
    const hash = '0000000000001234'
    mocks.hash.mockResolvedValueOnce(hash)
    userSettings.value.showPlayerMovieInfo = true
    userSettings.saveStashDB(DEFAULT_STASHDB_CONFIG, stashConfig)
    saveThePornDB({ apiKey: '' }, thePornDBConfig)
    mountVideoPage()
    await vi.waitFor(() => expect(stateHolder.isReady).toBe(true))

    await Promise.all([movieSource('StashDB').load(), movieSource('ThePornDB').load()])
    expect(mocks.stashByCode).toHaveBeenCalledBefore(mocks.hash)
    expect(mocks.thePornDBByCode).toHaveBeenCalledBefore(mocks.hash)
    expect(mocks.stash).toHaveBeenCalledExactlyOnceWith(hash, mocks.stashByCode.mock.calls[0]![1])
    expect(mocks.thePornDB).toHaveBeenCalledExactlyOnceWith(hash, mocks.thePornDBByCode.mock.calls[0]![1])

    stateHolder.fileState.file_name = 'TST-002.mp4'
    await movieSource('StashDB').load()
    expect(mocks.stashByCode).toHaveBeenLastCalledWith('TST-002', expect.any(AbortSignal), undefined)
    expect(mocks.stash).toHaveBeenLastCalledWith(hash, expect.any(AbortSignal))
    expect(mocks.stash).toHaveBeenCalledTimes(2)
    expect(mocks.hash).toHaveBeenCalledOnce()
  })

  it.each(['navigation', 'rename', 'disable'])('ignores an old code miss after %s without reading file fragments', async (change) => {
    const result = deferred<undefined>()
    mocks.stashByCode.mockReturnValueOnce(result.promise)
    userSettings.value.showPlayerMovieInfo = true
    userSettings.saveStashDB(DEFAULT_STASHDB_CONFIG, stashConfig)
    mountVideoPage()
    await vi.waitFor(() => expect(stateHolder.isReady).toBe(true))
    const source = movieSource('StashDB')
    const query = source.load()
    expect(mocks.stashByCode).toHaveBeenCalledOnce()
    if (change === 'navigation')
      stateHolder.pickCodeRef.value = 'pc-b'
    else if (change === 'rename')
      stateHolder.fileState.file_name = 'TST-002.mp4'
    else
      userSettings.value.showPlayerMovieInfo = false
    await nextTick()
    expect(mocks.stashByCode.mock.calls[0]![1].aborted).toBe(true)
    result.resolve(undefined)
    await query
    expect(source.state.value).toBeUndefined()
    expect(mocks.hash).not.toHaveBeenCalled()
    expect(mocks.stash).not.toHaveBeenCalled()
  })

  it('reports a failed code query without falling back to a fingerprint and allows retry', async () => {
    const error = new Error('身份验证失败')
    mocks.thePornDBByCode.mockRejectedValueOnce(error).mockResolvedValueOnce({ movie: { title: '示例影片' }, provider: { id: 'ThePornDB', name: 'ThePornDB' }, sources: ['ThePornDB'] })
    userSettings.value.showPlayerMovieInfo = true
    saveThePornDB({ apiKey: '' }, thePornDBConfig)
    mountVideoPage()
    await vi.waitFor(() => expect(stateHolder.isReady).toBe(true))
    const source = movieSource('ThePornDB')
    await source.load()
    expect(source.error.value).toBe(error)
    await source.load()
    expect(source.state.value?.movie.title).toBe('示例影片')
    expect(mocks.hash).not.toHaveBeenCalled()
    expect(mocks.thePornDB).not.toHaveBeenCalled()
  })

  it.each(['StashDB', 'ThePornDB'])('prepares the fingerprint before publishing the original source without querying %s', async (provider) => {
    const metadata = deferred<void>()
    const hash = deferred<string>()
    mocks.fileInfoExecute.mockReturnValueOnce(metadata.promise)
    mocks.hash.mockReturnValueOnce(hash.promise)
    userSettings.value.showPlayerMovieInfo = true
    stateHolder.pickCodeRef.value = 'pc-plain'
    if (provider === 'StashDB')
      userSettings.saveStashDB(DEFAULT_STASHDB_CONFIG, stashConfig)
    else
      saveThePornDB({ apiKey: '' }, thePornDBConfig)
    const root = mountVideoPage()
    const player = root.querySelector('[data-xplayer-stub]')

    await vi.waitFor(() => expect(mocks.original).toHaveBeenCalledOnce())
    expect(player?.getAttribute('data-source')).toBeNull()
    metadata.resolve()
    await vi.waitFor(() => expect(mocks.hash).toHaveBeenCalledExactlyOnceWith(
      { pickCode: 'pc-plain', size: 200000 },
      expect.any(AbortSignal),
    ))
    expect(player?.getAttribute('data-source')).toBeNull()

    hash.resolve('0000000000001234')
    await vi.waitFor(() => expect(player?.getAttribute('data-source')).toBe('https://video.example.test/movie.mp4'))
    expect(mocks.original).toHaveBeenCalledOnce()
    expect(mocks.stash).not.toHaveBeenCalled()
    expect(mocks.thePornDB).not.toHaveBeenCalled()

    await movieSource(provider).load()
    const lookup = provider === 'StashDB' ? mocks.stash : mocks.thePornDB
    expect(lookup).toHaveBeenCalledExactlyOnceWith('0000000000001234', expect.any(AbortSignal))
    expect(mocks.hash).toHaveBeenCalledOnce()
    expect(mocks.stashByCode).not.toHaveBeenCalled()
    expect(mocks.thePornDBByCode).not.toHaveBeenCalled()
  })

  it('publishes the original after the preparation deadline without fingerprinting late metadata', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    stateHolder.pickCodeRef.value = 'pc-plain'
    const metadata = deferred<void>()
    mocks.fileInfoExecute.mockReturnValueOnce(metadata.promise)
    userSettings.value.showPlayerMovieInfo = true
    userSettings.saveStashDB(DEFAULT_STASHDB_CONFIG, stashConfig)
    const root = mountVideoPage()
    const player = root.querySelector('[data-xplayer-stub]')

    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.original).toHaveBeenCalledOnce()
    expect(player?.getAttribute('data-source')).toBeNull()
    await vi.advanceTimersByTimeAsync(1000)
    expect(player?.getAttribute('data-source')).toBe('https://video.example.test/movie.mp4')

    metadata.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.hash).not.toHaveBeenCalled()
    expect(mocks.stash).not.toHaveBeenCalled()
  })

  it('waits for the same file metadata before publishing the original recovered by retry', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    stateHolder.pickCodeRef.value = 'pc-plain'
    const metadata = deferred<void>()
    const hash = deferred<string>()
    mocks.fileInfoExecute.mockReturnValueOnce(metadata.promise)
    mocks.hash.mockReturnValueOnce(hash.promise)
    mocks.original.mockRejectedValueOnce(new Error('原画暂不可用'))
    userSettings.value.showPlayerMovieInfo = true
    userSettings.saveStashDB(DEFAULT_STASHDB_CONFIG, stashConfig)
    const root = mountVideoPage()
    const player = root.querySelector('[data-xplayer-stub]')

    await vi.advanceTimersByTimeAsync(0)
    const retry = root.querySelector<HTMLButtonElement>('[data-source-retry]')
    assert(retry)
    retry.click()
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.original).toHaveBeenCalledTimes(2)
    expect(player?.getAttribute('data-source')).toBeNull()

    metadata.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.fileInfoExecute).toHaveBeenCalledOnce()
    expect(mocks.hash).toHaveBeenCalledOnce()
    expect(player?.getAttribute('data-source')).toBeNull()

    hash.resolve('0000000000001234')
    await vi.advanceTimersByTimeAsync(0)
    expect(player?.getAttribute('data-source')).toBe('https://video.example.test/movie.mp4')
    expect(mocks.stash).not.toHaveBeenCalled()
  })

  it('does not fetch movie info or render detail UI when off, while preserving subtitle lookup', async () => {
    const root = mountVideoPage()
    await vi.waitFor(() => expect(mocks.subtitlesExecute).toHaveBeenCalledWith(0, 'pc-a', 'ABC-123 sample.mp4', 'ABC-123'))

    expect(mocks.list).not.toHaveBeenCalled()
    expect(mocks.javDBGetInfo).not.toHaveBeenCalled()
    expect(mocks.javBusGetInfo).not.toHaveBeenCalled()
    expect(root.querySelector('[data-movie-info-panel]')).toBeNull()
    expect(root.querySelector('[data-app-movie-info-cue]')).toBeNull()
  })

  it('opens and focuses the gradient overlay from the cue, and closes when the exposed video is clicked', async () => {
    userSettings.value.showPlayerMovieInfo = true
    const root = mountVideoPage()
    const stage = root.querySelector('[data-movie-info-state]')
    const panel = root.querySelector('[data-app-movie-info-overlay]')
    const scroll = root.querySelector('[data-app-movie-info-scroll]')
    const cue = () => root.querySelector<HTMLButtonElement>('[data-app-movie-info-cue]')

    expect(panel?.closest('[aria-hidden="true"][inert]')).not.toBeNull()
    expect(cue()?.getAttribute('aria-label')).toBe('向下滚动查看影片信息')
    expect(cue()?.getAttribute('aria-controls')).toBe(panel?.id)
    cue()?.click()
    await nextTick()
    expect(stage?.getAttribute('data-movie-info-state')).toBe('open')
    expect(panel?.getAttribute('data-theme')).toBe('dark')
    expect(panel?.closest('[aria-hidden="true"]')).toBeNull()
    expect(document.activeElement).toBe(scroll)
    expect(cue()).toBeNull()
    expect(root.querySelector('[data-app-movie-info-peek]')).toBeNull()
    expect([...root.querySelectorAll('button')].some(button => button.textContent?.trim() === '收起')).toBe(false)

    const backdrop = root.querySelector<HTMLButtonElement>('[data-app-movie-info-backdrop]')
    assert(backdrop)
    expect(scroll?.contains(backdrop)).toBe(true)
    expect(backdrop.textContent).toBe('')
    expect(backdrop.getAttribute('aria-label')).toBe('返回全屏播放')
    backdrop.focus()
    backdrop.click()
    await nextTick()
    expect(stage?.getAttribute('data-movie-info-state')).toBe('closed')
    expect(root.querySelector('[data-app-movie-info-backdrop]')).toBeNull()
    expect(root.querySelector('[data-app-movie-info-overlay]')).toBe(panel)
    expect(document.activeElement).toBe(cue())
  })

  it('resets the overlay on video navigation and preference changes', async () => {
    userSettings.value.showPlayerMovieInfo = true
    const root = mountVideoPage()
    const stage = root.querySelector('[data-movie-info-state]')
    const cue = () => root.querySelector<HTMLButtonElement>('[data-app-movie-info-cue]')

    cue()?.click()
    await nextTick()
    expect(stage?.getAttribute('data-movie-info-state')).toBe('open')
    stateHolder.pickCodeRef.value = 'pc-b'
    await nextTick()
    expect(stage?.getAttribute('data-movie-info-state')).toBe('closed')

    cue()?.click()
    await nextTick()
    expect(stage?.getAttribute('data-movie-info-state')).toBe('open')
    userSettings.value.showPlayerMovieInfo = false
    await nextTick()
    expect(stage?.getAttribute('data-movie-info-state')).toBe('closed')
    expect(cue()).toBeNull()
    expect(root.querySelector('[data-app-movie-info-overlay]')).toBeNull()
  })

  it('moves focus from the player into the overlay on wheel open and restores it on Escape', async () => {
    const { usePlayerPreferences } = await import('@/hooks/usePlayerPreferences')
    userSettings.value.showPlayerMovieInfo = true
    const root = mountVideoPage()
    const stage = root.querySelector<HTMLElement>('[data-movie-info-state]')
    assert(stage)
    const player = stage.querySelector('[data-xplayer-stub]')
    assert(player)
    const cue = () => root.querySelector<HTMLButtonElement>('[data-app-movie-info-cue]')
    const wheel = (deltaY: number) => new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true })

    expect(cue()).not.toBeNull()
    usePlayerPreferences().value.showPlaylist = true
    await nextTick()
    expect(cue()).toBeNull()
    const bottomBar = player.querySelector('[data-app-player-control-bar]')
    assert(bottomBar)
    expect(bottomBar.dispatchEvent(wheel(240))).toBe(true)
    expect(stage.getAttribute('data-movie-info-state')).toBe('closed')
    usePlayerPreferences().value.showPlaylist = false
    await nextTick()
    expect(player.dispatchEvent(wheel(240))).toBe(true)
    playerControlsVisible.value = false
    await nextTick()
    expect(player.querySelector('[data-app-player-control-bar]')).toBeNull()
    expect(cue()).toBeNull()
    expect(player.dispatchEvent(wheel(240))).toBe(true)
    expect(stage.getAttribute('data-movie-info-state')).toBe('closed')

    playerControlsVisible.value = true
    await nextTick()
    const restoredCue = cue()
    assert(restoredCue)
    expect(restoredCue.dispatchEvent(wheel(120))).toBe(false)
    await nextTick()
    expect(stage.getAttribute('data-movie-info-state')).toBe('lifting')
    expect(stage.dispatchEvent(wheel(120))).toBe(false)
    await nextTick()
    expect(stage.getAttribute('data-movie-info-state')).toBe('open')
    expect(document.activeElement).toBe(root.querySelector('[data-app-movie-info-scroll]'))

    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()
    expect(stage.getAttribute('data-movie-info-state')).toBe('closed')
    expect(document.activeElement).toBe(cue())
  })

  it('fetches on toggle, drops stale responses on toggle-off and navigation, and skips non-movie files', async () => {
    const reqA = deferred<MovieSourceResult | undefined>()
    const reqB = deferred<MovieSourceResult | undefined>()
    mocks.javDBGetInfo
      .mockReturnValueOnce(reqA.promise)
      .mockReturnValueOnce(reqB.promise)
    mocks.javBusGetInfo.mockResolvedValue(undefined)

    const root = mountVideoPage()
    await vi.waitFor(() => expect(stateHolder.isReady).toBe(true))

    userSettings.value.showPlayerMovieInfo = true
    await vi.waitFor(() => expect(mocks.javDBGetInfo).toHaveBeenCalledExactlyOnceWith('ABC-123'))
    expect(mocks.javBusGetInfo).toHaveBeenCalledExactlyOnceWith('ABC-123')
    expect(root.querySelector('[data-movie-info-panel]')).not.toBeNull()

    resetHostResilienceState()
    stateHolder.pickCodeRef.value = 'pc-b'
    await vi.waitFor(() => expect(mocks.javDBGetInfo).toHaveBeenLastCalledWith('DEF-456'))

    reqB.resolve(makeInfo('JavDB', 'DEF-456', '影片B标题'))
    await vi.waitFor(() => expect(root.querySelector('[data-movie-info-panel]')?.textContent).toBe('影片B标题'))

    reqA.resolve(makeInfo('JavDB', 'ABC-123', '过期的影片A'))
    await Promise.resolve()
    await nextTick()
    expect(root.querySelector('[data-movie-info-panel]')?.textContent).toBe('影片B标题')

    const callsBeforePlain = mocks.javDBGetInfo.mock.calls.length
    stateHolder.pickCodeRef.value = 'pc-plain'
    await vi.waitFor(() => expect(stateHolder.fileState.pick_code).toBe('pc-plain'))
    await nextTick()
    expect(mocks.javDBGetInfo.mock.calls.length).toBe(callsBeforePlain)
    expect(root.querySelector('[data-movie-info-panel]')?.textContent).toBe('empty')

    expect(mocks.list).toHaveBeenCalledTimes(3)
    expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ cid: '42' }), expect.any(AbortSignal))

    resetHostResilienceState()
    const reqAfterOff = deferred<MovieSourceResult | undefined>()
    mocks.javDBGetInfo.mockReturnValueOnce(reqAfterOff.promise)
    stateHolder.pickCodeRef.value = 'pc-a'
    await vi.waitFor(() => expect(mocks.javDBGetInfo).toHaveBeenCalledTimes(callsBeforePlain + 1))

    userSettings.value.showPlayerMovieInfo = false
    await nextTick()
    expect(root.querySelector('[data-movie-info-panel]')).toBeNull()

    reqAfterOff.resolve(makeInfo('JavDB', 'ABC-123', '关闭后返回的结果'))
    await Promise.resolve()
    await nextTick()
    expect(root.querySelector('[data-movie-info-panel]')).toBeNull()
  })
})

it('播放器复用账号 TMDB 授权与免 Key 常规源，普通片名延迟加载且重排不重复查询', async () => {
  stateHolder.fileNames.set('pc-a', '雾港来信 (2024).mp4')
  userSettings.value.showPlayerMovieInfo = true
  saveTmdb(undefined, 'mock-only')
  const film = { id: 42, title: '雾港来信', release_date: '2024-05-11' }
  const request = vi.spyOn(GMRequestInstance, 'request')
    .mockResolvedValueOnce(Response.json({ results: [film] }))
    .mockResolvedValueOnce(Response.json(film))
  try {
    mountVideoPage()
    const settings = useGallerySettings()
    await vi.waitFor(() => expect(stateHolder.fileState.file_name).toContain('雾港来信'))
    // beforeEach 中已显式关闭所有在线源，未开启前播放页不出现常规源
    expect(movieInfo.sources).toHaveLength(0)
    settings.apply(settings.available, settings.permission.revision, ['TMDB'])
    await vi.waitFor(() => expect(movieInfo.sources.map(source => source.label)).toEqual(['TMDB', 'Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch']))
    expect(request).not.toHaveBeenCalled()
    await movieSource('TMDB').load()
    expect(movieSource('TMDB').state.value?.movie.title).toBe('雾港来信')
    settings.apply(settings.available, settings.permission.revision, ['JavDB'])
    await movieSource('TMDB').load()
    expect(request.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(['/3/search/movie', '/3/movie/42'])
    settings.apply([], settings.permission.revision)
    expect(movieInfo.sources).toHaveLength(0)
    expect(mocks.javBusGetInfo).not.toHaveBeenCalled()
    expect(mocks.hash).not.toHaveBeenCalled()
  }
  finally {
    request.mockRestore()
  }
})

it('含 [tmdb-42] 标记的文件名在字幕搜刮与影片资料识别中保持一致，不误判为番号', async () => {
  stateHolder.fileNames.set('pc-a', '雾港来信 [tmdb-42].mp4')
  stateHolder.fileNames.set('pc-b', 'ABC-123 [tmdb-42].mp4')
  userSettings.value.showPlayerMovieInfo = true
  saveTmdb(undefined, 'mock-only')
  mountVideoPage()
  const settings = useGallerySettings()
  settings.apply(settings.available, settings.permission.revision, ['TMDB', 'JavDB'])

  await vi.waitFor(() => expect(mocks.subtitlesExecute).toHaveBeenCalledWith(0, 'pc-a', '雾港来信 [tmdb-42].mp4', ''))
  expect(mocks.javDBGetInfo).not.toHaveBeenCalled()
  expect(mocks.javBusGetInfo).not.toHaveBeenCalled()
  expect(movieInfo.sources.map(source => source.label)).toEqual(['TMDB', 'Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch'])

  stateHolder.pickCodeRef.value = 'pc-b'
  await vi.waitFor(() => expect(mocks.subtitlesExecute).toHaveBeenLastCalledWith(0, 'pc-b', 'ABC-123 [tmdb-42].mp4', 'ABC-123'))
  await vi.waitFor(() => expect(mocks.javDBGetInfo).toHaveBeenCalledExactlyOnceWith('ABC-123'))
})
