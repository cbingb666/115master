// @vitest-environment jsdom

import type { JavInfo } from '@/utils/jav/jav'
import { createModalService, ModalHost, PopupHost } from '@115master/ui'
import { createPinia } from 'pinia'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import { JAV_SOURCE } from '@/utils/jav/jav'
import { userSettings } from '@/utils/userSettings'

const mocks = vi.hoisted(() => ({
  javDBGetInfo: vi.fn<(avNumber: string) => Promise<JavInfo | undefined>>(),
  javBusGetInfo: vi.fn<(avNumber: string) => Promise<JavInfo | undefined>>(),
  subtitlesExecute: vi.fn(),
  list: vi.fn(),
  fileInfoExecute: vi.fn(),
  switchVideo: (_pickCode: string, _fileName: string) => {},
}))

const playerControlsVisible = shallowRef(true)

vi.mock('@/utils/jav', () => ({
  Jav: class {},
  JavDB: class {
    source = JAV_SOURCE.JAVDB
    getInfo = mocks.javDBGetInfo

    static getMovieId() {
      return undefined
    }

    getSearchUrl(avNumber: string) {
      return `https://javdb.com/search?q=${avNumber}`
    }
  },
  JavBus: class {
    source = JAV_SOURCE.JAVBUS
    getInfo = mocks.javBusGetInfo

    getSearchUrl(avNumber: string) {
      return `https://www.javbus.com/search/${avNumber}`
    }
  },
}))

vi.mock('@/utils/jav/javDB', () => ({
  confirmJavDBAvatarMissing: vi.fn().mockResolvedValue(false),
}))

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
      props: ['controlsDisabled', 'showPlaylist'],
      setup(props, { expose, slots }) {
        expose({
          wakeControls: () => { playerControlsVisible.value = true },
          getShortcutTip: () => '',
          get hasOpenOverlay() {
            return props.showPlaylist
          },
        })
        return () => h('div', { 'data-xplayer-stub': '' }, [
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
        return () => h('section', { 'data-movie-info-panel': '' }, props.movieInfo.sources[0]?.info.state.value?.title ?? 'empty')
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
vi.mock('@/utils/drive115Instance', () => ({ drive115: { video: { getFileDownloadUrl: vi.fn() } } }))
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
vi.mock('../data/useVideoSource', async () => {
  const { ref } = await import('vue')
  return { useDataVideoSources: () => ({ list: ref([]), initialList: ref([]), fallbackSources: ref(), error: ref(undefined), fetch: vi.fn().mockResolvedValue([]), clear: vi.fn() }) }
})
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
  fileState: { parent_id: '42', file_id: '', file_name: '', pick_code: '', width: 1920, height: 1080 },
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
    state: { parent_id: '42', file_id: '', file_name: '', pick_code: '', width: 1920, height: 1080 },
  })
  return {
    useDataFileInfo: () => ({
      get isReady() {
        return info.isReady
      },
      state: info.state,
      execute: async (_delay: number, pickCode: string) => {
        const fileName = stateHolder.fileNames.get(pickCode) ?? `${pickCode}.mp4`
        mocks.fileInfoExecute(pickCode, fileName)
        info.isReady = false
        stateHolder.isReady = false
        await Promise.resolve()
        info.state.parent_id = '42'
        info.state.file_id = pickCode
        info.state.pick_code = pickCode
        info.state.file_name = fileName
        info.isReady = true
        stateHolder.isReady = true
        stateHolder.fileState = info.state
        return { ...info.state }
      },
    }),
  }
})

const { default: VideoPage } = await import('../VideoPage')

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function makeInfo(source: JAV_SOURCE, avNumber: string, title: string): JavInfo {
  return {
    provider: {
      name: source,
      baseUrl: source === JAV_SOURCE.JAVDB ? 'https://javdb.com' : 'https://www.javbus.com',
      detailUrl: `https://example.test/${avNumber}`,
      searchUrl: `https://example.test/search?q=${avNumber}`,
    },
    uniqueIds: [{ type: 'jav', value: avNumber, default: true }],
    title,
  }
}

const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  stateHolder.fileNames.clear()
  stateHolder.fileNames.set('pc-a', 'ABC-123 sample.mp4')
  stateHolder.fileNames.set('pc-b', 'DEF-456 next.mp4')
  stateHolder.fileNames.set('pc-plain', 'vacation.mp4')
  stateHolder.pickCodeRef.value = 'pc-a'
  stateHolder.isReady = false
  stateHolder.fileState.file_id = ''
  stateHolder.fileState.file_name = ''
  stateHolder.fileState.pick_code = ''
  userSettings.value.showPlayerMovieInfo = false
  playerControlsVisible.value = true
  mocks.list.mockResolvedValue({ items: [], total: 0 })
  mocks.javDBGetInfo.mockResolvedValue(undefined)
  mocks.javBusGetInfo.mockResolvedValue(undefined)
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  localStorage.clear()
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
  app.use(createPinia())
  app.mount(root)
  apps.push(app)
  return root
}

describe('video page movie info preference gating', () => {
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
    const reqA = deferred<JavInfo | undefined>()
    const reqB = deferred<JavInfo | undefined>()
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

    stateHolder.pickCodeRef.value = 'pc-b'
    await vi.waitFor(() => expect(mocks.javDBGetInfo).toHaveBeenLastCalledWith('DEF-456'))

    reqB.resolve(makeInfo(JAV_SOURCE.JAVDB, 'DEF-456', '影片B标题'))
    await vi.waitFor(() => expect(root.querySelector('[data-movie-info-panel]')?.textContent).toBe('影片B标题'))

    reqA.resolve(makeInfo(JAV_SOURCE.JAVDB, 'ABC-123', '过期的影片A'))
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

    const reqAfterOff = deferred<JavInfo | undefined>()
    mocks.javDBGetInfo.mockReturnValueOnce(reqAfterOff.promise)
    stateHolder.pickCodeRef.value = 'pc-a'
    await vi.waitFor(() => expect(mocks.javDBGetInfo).toHaveBeenCalledTimes(callsBeforePlain + 1))

    userSettings.value.showPlayerMovieInfo = false
    await nextTick()
    expect(root.querySelector('[data-movie-info-panel]')).toBeNull()

    reqAfterOff.resolve(makeInfo(JAV_SOURCE.JAVDB, 'ABC-123', '关闭后返回的结果'))
    await Promise.resolve()
    await nextTick()
    expect(root.querySelector('[data-movie-info-panel]')).toBeNull()
  })
})
