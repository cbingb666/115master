// @vitest-environment jsdom

import type { VideoSource } from '@115master/player-session'
import type { XPlayerProps } from '@115master/player-ui'
import { ActionMenu, createModalService, ModalHost, PopupHost } from '@115master/ui'
import { within } from '@testing-library/dom'
import { beforeEach, expect, it, vi } from 'vitest'
import { createApp, createSSRApp, h, nextTick, reactive } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { driveRatingKey } from '@/app/driveRatings'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'

const state = vi.hoisted(() => ({
  mac: true,
  file: true,
  playlist: true,
  playlistLength: 1,
  showSearch: true,
  showMagnetDownload: true,
  showUploadTasks: true,
  path: [{ cid: '0', name: '根目录' }, { cid: '42', name: '视频' }],
  fileStatus: undefined as number | undefined,
  fileSize: '1048576',
  videoPushState: false,
  thumbnailUnsupported: false,
  fileInfo: undefined as { pick_code: string, video_push_state: boolean } | undefined,
  contextMenuGroups: undefined as XPlayerProps['contextMenuGroups'],
  sourceErrorAction: undefined as XPlayerProps['sourceErrorAction'],
  thumbnailWarning: undefined as XPlayerProps['thumbnailWarning'],
  rename: vi.fn(),
  getFileInfo: vi.fn(),
  scoreFiles: vi.fn(),
  updateItemName: vi.fn(),
  updateItemScore: vi.fn(),
  tagBatch: vi.fn(),
  toggleMark: vi.fn(),
  accelerateVideo: vi.fn(),
  toastSuccess: vi.fn(),
  showHud: vi.fn(),
  toastError: vi.fn(),
  switchVideo: (_pickCode?: string) => {},
  fetchVideoSources: vi.fn<(pickCode: string) => Promise<VideoSource[] | Error>>(),
  initializeThumbnails: vi.fn(),
}))

beforeEach(() => {
  state.mac = true
  state.file = true
  state.playlist = true
  state.playlistLength = 1
  state.showSearch = true
  state.showMagnetDownload = true
  state.showUploadTasks = true
  state.path = [{ cid: '0', name: '根目录' }, { cid: '42', name: '视频' }]
  state.fileStatus = undefined
  state.fileSize = '1048576'
  state.videoPushState = false
  state.thumbnailUnsupported = false
  state.fileInfo = undefined
  state.contextMenuGroups = undefined
  state.sourceErrorAction = undefined
  state.thumbnailWarning = undefined
  state.rename.mockReset()
  state.scoreFiles.mockReset()
  state.getFileInfo.mockReset().mockResolvedValue({ state: true, data: { score: 0 } })
  state.updateItemName.mockReset()
  state.updateItemScore.mockReset()
  state.tagBatch.mockReset()
  state.toggleMark.mockReset()
  state.accelerateVideo.mockReset().mockResolvedValue({ submitted: false })
  state.toastSuccess.mockReset()
  state.showHud.mockReset()
  state.toastError.mockReset()
  state.fetchVideoSources.mockReset().mockResolvedValue([])
  state.initializeThumbnails.mockReset()
})

vi.mock('@115master/ui', async (original) => {
  const { defineComponent } = await import('vue')
  const actual = await original<typeof import('@115master/ui')>()
  return {
    ...actual,
    Drawer: defineComponent({ setup: () => () => null }),
    useToast: () => ({
      success: state.toastSuccess,
      error: state.toastError,
      warning: vi.fn(),
      info: vi.fn(),
      loading: vi.fn(),
      promise: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      dismiss: vi.fn(),
      clear: vi.fn(),
      registerContext: () => () => {},
      registerPipMirror: () => () => {},
    }),
  }
})

vi.mock('@115master/player-ui', async () => {
  const { defineComponent, h, ref } = await import('vue')
  return {
    XPlayer: defineComponent({
      props: ['contextMenuGroups', 'sourceError', 'onSourceRetry', 'sourceErrorAction', 'thumbnailWarning'],
      setup(props, { slots, expose }) {
        const menuOpen = ref(false)
        expose({ wakeControls: vi.fn(), showHud: state.showHud, getShortcutTip: () => '' })
        state.contextMenuGroups = props.contextMenuGroups
        return () => {
          state.sourceErrorAction = props.sourceErrorAction
          state.thumbnailWarning = props.thumbnailWarning
          return h(PopupHost, null, { default: () => [
            h('header', [
              slots.headerLeft?.({ menuOpen: menuOpen.value, openMenu: () => menuOpen.value = true }),
              slots.headerDetails?.(),
              slots.headerRight?.(),
            ]),
            slots.controlActions ? h('footer', slots.controlActions()) : null,
            props.sourceError ? h('button', { onClick: props.onSourceRetry }, '重试加载视频') : null,
          ] })
        }
      },
    }),
    PlayerControlSurface: defineComponent({ props: ['size', 'toolbar'], setup: (_, { slots }) => () => slots.default?.() }),
  }
})

vi.mock('@/components/OfflineTasks/OfflineTaskButton', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      emits: ['open'],
      setup: (_, { emit }) => () => h('button', { 'aria-label': '打开离线任务', 'onClick': () => emit('open') }),
    }),
  }
})

vi.mock('@/components/Uploads/UploadButton', async () => {
  const { defineComponent, h } = await import('vue')
  return { default: defineComponent({ setup: () => () => h('button', { 'aria-label': '打开上传任务' }) }) }
})

vi.mock('../components/MagnetDownload', async () => {
  const { defineComponent, h } = await import('vue')
  return { default: defineComponent({ setup: () => () => h('button', { 'aria-label': '磁力下载' }) }) }
})

vi.mock('../components/BackButton', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ setup: () => () => null }) }
})
vi.mock('../components/MovieInfo/index', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ setup: () => () => null }) }
})
vi.mock('../components/Playlist', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ setup: () => () => null }) }
})

vi.mock('@/icons', async () => {
  const { defineComponent } = await import('vue')
  return {
    I: new Proxy({}, { get: (_, key) => String(key) }),
    Icon: defineComponent({ setup: () => () => null }),
  }
})

vi.mock('@/utils/platform', () => ({
  get isMac() {
    return state.mac
  },
}))
vi.mock('@/uploads/runtime', () => ({ uploads: { tasks: { value: [] }, scanning: { value: null }, open: { value: false } } }))
vi.mock('@/utils/action', () => ({ actionIcon: vi.fn() }))
vi.mock('@/utils/cache/subtitlePreference', () => ({ subtitlePreference: { savePreference: vi.fn() } }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: { getFileInfo: state.getFileInfo, scoreFiles: state.scoreFiles }, video: { getFileDownloadUrl: vi.fn() } } }))
vi.mock('@/components/Preferences', () => ({ usePlayerPreferencesDialog: () => vi.fn() }))
vi.mock('@/hooks/usePlayerPreferences', async () => {
  const { ref } = await import('vue')
  return {
    usePlayerPreferences: () => ref({
      showPlaylist: false,
      showSearch: state.showSearch,
      showMagnetDownload: state.showMagnetDownload,
      showUploadTasks: state.showUploadTasks,
      volume: 100,
      muted: false,
      playbackRate: 1,
      quality: 0,
      autoLoadThumbnails: true,
      disabledHDR: false,
      thumbnailsSamplingInterval: 60,
      autoPlay: false,
      shortcutsPreference: {},
      longPressPlaybackRate: 3,
      seekSeconds: 5,
      highSpeedSeekSeconds: 30,
      percentageSeek: 10,
    }),
  }
})
vi.mock('@/hooks/useDriveAction/useFileAction', async (original) => {
  const { useFileAction } = await original<typeof import('@/hooks/useDriveAction/useFileAction')>()
  return { useFileAction: () => ({ ...useFileAction(), renameItem: state.rename }) }
})
vi.mock('@/hooks/useDriveAction/useMoveAction', () => ({ useMoveAction: () => ({ moveBatch: vi.fn(), improve: vi.fn() }) }))
vi.mock('@/hooks/useDriveAction/useDeleteAction', () => ({ useDeleteAction: () => ({ deleteBatch: vi.fn() }) }))
vi.mock('@/hooks/useDriveAction/useTagAction', () => ({ useTagAction: () => ({ tagBatch: state.tagBatch }) }))
vi.mock('@/hooks/useDriveAction/useTranscodeAction', () => ({ useTranscodeAction: () => ({ accelerateItem: vi.fn(), accelerateVideo: state.accelerateVideo }) }))
vi.mock('@/utils/logger', () => ({ appLogger: { warn: vi.fn(), sub: () => ({ info: vi.fn(), error: vi.fn() }) } }))

vi.mock('../data/useParamsVideoPage', async () => {
  const { ref } = await import('vue')
  return { useParamsVideoPage: () => {
    const pickCode = ref('video')
    state.switchVideo = (next = 'other') => {
      pickCode.value = next
    }
    return { pickCode, cid: ref('42'), startTime: ref<number>() }
  } }
})
vi.mock('../data/useVideoSource', async () => {
  const { ref } = await import('vue')
  return { invalidateVideoSources: vi.fn(), useDataVideoSources: () => {
    const list = ref<VideoSource[]>([])
    const error = ref<Error>()
    let revision = 0
    function clear() {
      list.value = []
      error.value = undefined
      return ++revision
    }
    async function fetch(pickCode: string) {
      const request = clear()
      const result = await state.fetchVideoSources(pickCode)
      if (request !== revision)
        return
      if (result instanceof Error)
        error.value = result
      else
        list.value = result
    }
    return { list, initialList: list, fallbackSources: ref(), error, fetch, clear }
  } }
})
vi.mock('@/hooks/videoThumbnails/useVideoThumbnails', async () => {
  const { computed, shallowRef } = await import('vue')
  return {
    useVideoThumbnails: () => ({
      debug: shallowRef(undefined),
      availability: computed(() => state.thumbnailUnsupported ? { kind: 'unsupported' } : { kind: 'idle' }),
      initialize: state.initializeThumbnails,
      autoBuffer: vi.fn(),
      observePreview: vi.fn(),
      onThumbnailRequest: vi.fn(),
      destroy: vi.fn(),
    }),
  }
})
// 文件操作用例不进入网盘字幕选择器。
vi.mock('../useSubtitleImport', () => ({ useSubtitleImport: () => ({ pick: vi.fn() }) }))
vi.mock('../data/useSubtitlesData', () => ({ searchOnlineSubtitles: vi.fn(), useDataSubtitles: () => ({ state: [], isLoading: false, isReady: true, execute: vi.fn(), clear: vi.fn() }) }))
vi.mock('../data/useVideoNfo', () => ({ useVideoNfo: () => ({ details: { value: undefined }, loading: { value: false } }) }))
vi.mock('../data/useDataMovieInfo', () => ({ useDataMovieInfo: () => ({ sources: [], load: vi.fn(), clear: vi.fn() }) }))
vi.mock('../data/useDataFileInfo', () => ({
  useDataFileInfo: () => {
    const fileInfoState = reactive({
      parent_id: state.path[state.path.length - 1]?.cid ?? '42',
      file_id: '1',
      file_name: '视频.mp4',
      file_size: state.fileSize,
      pick_code: 'video',
      sha1: 'sha-1',
      width: 1920,
      height: 1080,
      file_status: state.fileStatus,
      video_push_state: state.videoPushState,
    })
    state.fileInfo = fileInfoState
    return {
      isReady: state.file,
      state: fileInfoState,
      execute: vi.fn(async (_delay: number, pickCode = 'video') => {
        fileInfoState.pick_code = pickCode
        fileInfoState.video_push_state = state.videoPushState
        return { parent_id: fileInfoState.parent_id, file_name: fileInfoState.file_name }
      }),
    }
  },
}))
vi.mock('../data/useDataPlaylist', () => ({
  useDataPlaylist: () => ({
    isReady: state.playlist,
    state: { path: state.path, data: state.playlist ? Array.from({ length: state.playlistLength }, (_, index) => ({ fc: 1, pc: index === 0 ? 'video' : `other-${index}`, fid: String(index + 1), n: '视频.mp4', fl: [{ id: 'tag-1', name: '精选', color: '' }] })) : [] },
    execute: vi.fn(),
    updateItemTime: vi.fn(),
    updateItemMark: vi.fn(),
    updateItemScore: state.updateItemScore,
    updateItemTop: vi.fn(),
    updateItemName: state.updateItemName,
  }),
}))
vi.mock('../data/useDataHistory', async () => {
  const { ref } = await import('vue')
  return { useDataHistory: () => ({ lastTime: ref(0), isinit: ref(true), fetch: vi.fn().mockResolvedValue(undefined), clear: vi.fn(), handleTimeupdate: vi.fn(), handleSeek: vi.fn() }) }
})
vi.mock('../data/useDataMark', async () => {
  const { ref } = await import('vue')
  return { useMark: () => {
    const isMark = ref(false)
    return { isMark, toggleMark: async () => {
      state.toggleMark()
      isMark.value = !isMark.value
    } }
  } }
})

const { default: VideoPage } = await import('../VideoPage')

function renderPage() {
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  return () => h(ModalHost, { service }, { default: () => h(VideoPage) })
}

function render() {
  return renderToString(createSSRApp({ render: renderPage() }))
}

it('切回同一视频后，旧的播放地址重试不再重置缩略图', async () => {
  let finishRetry: (sources: VideoSource[]) => void = () => {}
  const pendingRetry = new Promise<VideoSource[]>((resolve) => {
    finishRetry = resolve
  })
  const source: VideoSource = { type: 'auto', name: '原画', url: '/video.mp4', extension: 'mp4', quality: 99999 }
  state.fetchVideoSources
    .mockResolvedValueOnce(new Error('地址加载失败'))
    .mockReturnValueOnce(pendingRetry)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([source])
  const root = document.createElement('div')
  const app = createApp({ render: renderPage() })
  app.mount(root)
  try {
    const retry = await vi.waitFor(() => {
      const button = [...root.querySelectorAll('button')].find(item => item.textContent === '重试加载视频')
      expect(button).toBeDefined()
      return button!
    })
    retry.click()
    expect(state.fetchVideoSources).toHaveBeenCalledTimes(2)
    state.switchVideo('other')
    await vi.waitFor(() => expect(state.fetchVideoSources).toHaveBeenLastCalledWith('other'))
    state.switchVideo('video')
    await vi.waitFor(() => expect(state.initializeThumbnails).toHaveBeenCalledExactlyOnceWith('video', [source], 60))

    finishRetry([source])
    await pendingRetry
    await nextTick()

    expect(state.initializeThumbnails).toHaveBeenCalledOnce()
  }
  finally {
    app.unmount()
  }
})

it.each([false, true])('头部在文件信息就绪后显示收藏、评分和更多：%s', async (ready) => {
  state.file = ready
  const root = document.createElement('div')
  root.innerHTML = await render()
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('header button')]
  expect(buttons.map(button => button.getAttribute('aria-label'))).toEqual([
    ...(ready ? ['收藏', '评分', '更多文件操作'] : []),
    '编辑标签：精选',
    '搜索',
    'IINA 播放',
    '播放列表',
  ])
  expect([...root.querySelectorAll('footer button')].map(button => button.getAttribute('aria-label'))).toEqual(['磁力下载', '打开离线任务', '打开上传任务'])
  expect(root.querySelector('button[aria-label="IINA 播放"]')?.hasAttribute('disabled')).toBe(!ready)
})

it.each([
  { file: false, disabled: true },
  { file: true, disabled: false },
])('播放器右键菜单的下载和反馈错误入口按文件信息就绪状态启用：$file', async (phase) => {
  state.file = phase.file
  state.playlist = false
  state.path = []
  await render()
  expect(state.contextMenuGroups).toBeTypeOf('function')
  const groups = state.contextMenuGroups!()
  const root = document.createElement('div')
  document.body.append(root)
  document.elementFromPoint ??= () => null
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(ActionMenu, { 'open': true, groups, 'aria-label': '播放器操作' }),
    }),
  })
  app.mount(root)
  try {
    await vi.waitFor(() => {
      const menu = document.querySelector('[role="menu"][aria-label="播放器操作"]')
      expect(menu).not.toBeNull()
      for (const label of ['下载', '反馈错误']) {
        const action = [...menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
          .find(item => item.textContent?.trim() === label)
        expect(action).toBeDefined()
        expect(action!.disabled).toBe(phase.disabled)
      }
    })
  }
  finally {
    app.unmount()
    root.remove()
  }
})

it('移除顶部文件操作栏并保留完整右键文件操作', async () => {
  const root = document.createElement('div')
  root.innerHTML = await render()

  expect([...root.querySelectorAll('header button')].map(button => button.getAttribute('aria-label'))).toEqual([
    '收藏',
    '评分',
    '更多文件操作',
    '编辑标签：精选',
    '搜索',
    'IINA 播放',
    '播放列表',
  ])
  const groups = state.contextMenuGroups!()
  expect(groups.map(group => group.map(action => action.label))).toEqual([
    ['置顶', '收藏', '评分', '打标签'],
    ['移动', '提到上级', '重命名'],
    ['下载', '文件信息'],
    ['反馈错误'],
    ['删除'],
  ])
})

it('播放列表缺少当前文件时也能行内评分，保存时保持选中，失败后恢复并可重试', async () => {
  state.playlist = false
  state.getFileInfo.mockResolvedValue({ state: true, data: { score: 4 } })
  let failSave: (result: { state: false, message: string }) => void = () => {}
  const pendingSave = new Promise((resolve) => {
    failSave = resolve
  })
  state.scoreFiles.mockReturnValueOnce(pendingSave).mockResolvedValueOnce({ state: true })

  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: renderPage() })
  const publishRating = vi.fn(async () => {})
  app.provide(driveRatingKey, publishRating)
  app.mount(root)
  try {
    const header = within(root.querySelector('header')!)
    const button = await header.findByRole<HTMLButtonElement>('button', { name: '评分，当前 4 星，满分 5 星' })
    expect(button.disabled).toBe(false)
    expect(button.textContent).toBe('')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(header.queryByRole('group', { name: '文件评分' })).toBeNull()
    expect(state.getFileInfo).toHaveBeenCalledExactlyOnceWith({ cid: '1' }, expect.any(AbortSignal))

    button.focus()
    button.click()
    const group = await header.findByRole('group', { name: '文件评分' })
    const rating = within(group)
    expect(header.queryByRole('button', { name: /^评分/ })).toBeNull()
    expect(rating.getAllByRole('radio', { name: /^[1-5] 星$/ })).toHaveLength(5)
    const four = rating.getByRole<HTMLInputElement>('radio', { name: '4 星' })
    const two = rating.getByRole<HTMLInputElement>('radio', { name: '2 星' })
    expect(four.checked).toBe(true)
    expect(document.activeElement).toBe(four)
    expect(state.scoreFiles).not.toHaveBeenCalled()
    expect(within(document.body).queryByRole('dialog')).toBeNull()

    two.click()
    rating.getByRole('radio', { name: '3 星' }).click()
    await nextTick()
    expect(state.scoreFiles).toHaveBeenCalledExactlyOnceWith({ file_id: '1', score: 2 })
    expect(two.checked).toBe(true)
    expect(group.getAttribute('aria-busy')).toBe('true')
    expect(publishRating).not.toHaveBeenCalled()
    failSave({ state: false, message: '本次评分未保存' })
    await vi.waitFor(() => expect(state.toastError).toHaveBeenCalledExactlyOnceWith('本次评分未保存'))
    expect(four.checked).toBe(true)
    expect(two.checked).toBe(false)
    expect(group.hasAttribute('aria-busy')).toBe(false)

    two.click()
    await vi.waitFor(() => expect(two.checked).toBe(true))
    expect(publishRating).toHaveBeenCalledExactlyOnceWith({ ids: ['1'], score: 2 })
    expect(state.updateItemScore).toHaveBeenCalledExactlyOnceWith('video', 2)
    expect(within(document.body).queryByRole('dialog')).toBeNull()

    two.focus()
    two.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    const savedRatingLabel = '评分，当前 2 星，满分 5 星'
    const collapsed = await header.findByRole('button', { name: savedRatingLabel })
    expect(header.queryByRole('group', { name: '文件评分' })).toBeNull()
    expect(collapsed.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(collapsed)

    collapsed.click()
    await header.findByRole('group', { name: '文件评分' })
    // VueUse groups click events from the same task.
    await new Promise(resolve => setTimeout(resolve, 0))
    root.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))
    root.dispatchEvent(new PointerEvent('click', { bubbles: true, pointerType: 'touch', detail: 1 }))
    await vi.waitFor(() => expect(header.queryByRole('group', { name: '文件评分' })).toBeNull())

    header.getByRole('button', { name: savedRatingLabel }).click()
    await header.findByRole('group', { name: '文件评分' })
    state.switchVideo()
    await vi.waitFor(() => expect(header.queryByRole('group', { name: '文件评分' })).toBeNull())
    expect(state.toggleMark).not.toHaveBeenCalled()
  }
  finally {
    app.unmount()
    root.remove()
  }
})

it('评分滑动手势仅在放开时保存，取消手势会保留原评分', async () => {
  state.scoreFiles.mockResolvedValue({ state: true })
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: renderPage() })
  app.mount(root)
  try {
    const header = within(root.querySelector('header')!)
    const button = await header.findByRole<HTMLButtonElement>('button', { name: '评分' })
    await vi.waitFor(() => expect(button.disabled).toBe(false))
    button.click()
    const rating = within(await header.findByRole('group', { name: '文件评分' }))
    const unrated = rating.getByRole<HTMLInputElement>('radio', { name: '未评分' })
    expect(document.activeElement).toBe(unrated)
    const first = rating.getByRole<HTMLInputElement>('radio', { name: '1 星' })
    const row = first.closest('label')!.parentElement!
    row.setPointerCapture = vi.fn()
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ x: 0, y: 0, width: 100, height: 44 }))
    function pointer(type: string, clientX: number) {
      row.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, clientX, clientY: 22 }))
    }

    pointer('pointerdown', 10)
    pointer('pointermove', 90)
    pointer('pointercancel', 90)
    expect(state.scoreFiles).not.toHaveBeenCalled()
    expect(unrated.checked).toBe(true)

    pointer('pointerdown', 10)
    pointer('pointermove', 90)
    expect(state.scoreFiles).not.toHaveBeenCalled()
    pointer('pointerup', 70)

    expect(state.scoreFiles).toHaveBeenCalledExactlyOnceWith({ file_id: '1', score: 4 })
    await vi.waitFor(() => expect(rating.getByRole<HTMLInputElement>('radio', { name: '4 星' }).checked).toBe(true))
  }
  finally {
    app.unmount()
    root.remove()
  }
})

it('播放器搜索入口打开全局搜索', async () => {
  const search = useGlobalSearch()
  search.close()
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: renderPage() })
  app.mount(root)
  try {
    root.querySelector<HTMLButtonElement>('header button[aria-label="搜索"]')!.click()
    expect(search.show.value).toBe(true)
  }
  finally {
    search.close()
    app.unmount()
    root.remove()
  }
})

it('关闭搜索入口时保留其他顶部控件', async () => {
  state.showSearch = false
  const root = document.createElement('div')
  root.innerHTML = await render()
  expect(root.querySelector('header button[aria-label="搜索"]')).toBeNull()
  expect(root.querySelector('header button[aria-label="播放列表"]')).not.toBeNull()
})

it.each(['(pointer: coarse)', '(width < 40rem)'])('触屏或窄屏下不渲染播放器文件任务栏：%s', async (condition) => {
  vi.stubGlobal('matchMedia', (query: string) => Object.assign(new EventTarget(), { matches: query.includes(condition) }))
  try {
    const root = document.createElement('div')
    root.innerHTML = await render()
    expect(root.querySelector('footer')).toBeNull()
    expect(root.querySelector('header button[aria-label="播放列表"]')).not.toBeNull()
  }
  finally {
    vi.unstubAllGlobals()
  }
})

it.each([
  { magnet: false, uploads: true },
  { magnet: true, uploads: false },
  { magnet: false, uploads: false },
])('控制磁力下载和上传任务入口独立显示：$magnet / $uploads', async ({ magnet, uploads }) => {
  state.showMagnetDownload = magnet
  state.showUploadTasks = uploads
  const root = document.createElement('div')
  root.innerHTML = await render()

  expect(!!root.querySelector('footer button[aria-label="磁力下载"]')).toBe(magnet)
  expect(!!root.querySelector('footer button[aria-label="打开离线任务"]')).toBe(magnet)
  expect(!!root.querySelector('footer button[aria-label="打开上传任务"]')).toBe(uploads)
  expect(root.querySelector('footer') !== null).toBe(magnet || uploads)
  expect(root.querySelector('button[aria-label="播放列表"]')).not.toBeNull()
  expect(root.querySelector('button[aria-label="更多文件操作"]')).not.toBeNull()
})

it('keeps improve visible but disabled at the root directory', async () => {
  state.path = [{ cid: '0', name: '根目录' }]
  const root = document.createElement('div')
  root.innerHTML = await render()
  const improve = state.contextMenuGroups!().flat().find(action => action.id === 'improve')!
  expect(improve.disabled).toBe(true)
})

it('does not reserve an IINA action on other platforms', async () => {
  state.mac = false
  const root = document.createElement('div')
  root.innerHTML = await render()
  expect(root.querySelector('img[alt="IINA"]')).toBeNull()
})

it.each([false, true])('双击播放器标题重命名，仅更新当前文件的标题，期间切换=%s', async (switchVideo) => {
  let finish!: (name: string) => void
  state.rename.mockReturnValue(new Promise<string>((resolve) => {
    finish = resolve
  }))
  const root = document.createElement('div')
  document.body.append(root)
  const originalTitle = document.title
  const app = createApp({ render: renderPage() })
  app.mount(root)
  try {
    await vi.waitFor(() => expect(document.title).toBe('视频.mp4'))
    root.querySelector('h2')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }))
    await vi.waitFor(() => expect(state.rename).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ fid: '1', n: '视频.mp4' })))
    if (switchVideo)
      state.switchVideo()
    finish('新视频.mp4')
    await vi.waitFor(() => expect(state.updateItemName).toHaveBeenCalledExactlyOnceWith('video', '新视频.mp4'))
    await nextTick()
    expect(root.querySelector('h2')?.textContent?.trim()).toBe(switchVideo ? '视频.MP4' : '新视频.MP4')
    expect(document.title).toBe(switchVideo ? '视频.mp4' : '新视频.mp4')
  }
  finally {
    app.unmount()
    root.remove()
    document.title = originalTitle
  }
})

it('目录尚未就绪时仍可从独立入口打开离线任务', async () => {
  const { offlineTasksOpen } = await import('@/components/OfflineTasks/runtime')
  state.file = false
  state.playlist = false
  state.path = []
  offlineTasksOpen.value = false
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: renderPage() })
  app.mount(root)
  try {
    const button = root.querySelector<HTMLButtonElement>('footer button[aria-label="打开离线任务"]')
    expect(button).not.toBeNull()
    expect(button?.disabled).toBe(false)
    button?.click()
    expect(offlineTasksOpen.value).toBe(true)
  }
  finally {
    offlineTasksOpen.value = false
    app.unmount()
    root.remove()
  }
})

it.each([1, 12])('标题仅在列表多于一项时拼接序号和总数：%s', async (count) => {
  state.playlistLength = count
  const root = document.createElement('div')
  root.innerHTML = await render()
  const header = root.querySelector('header')
  expect(header).not.toBeNull()
  expect(header!.querySelector('h2')?.textContent).toBe(count > 1 ? '(1/12)视频.MP4' : '视频.MP4')
  const outsideHeading = header!.cloneNode(true)
  if (!(outsideHeading instanceof HTMLElement))
    throw new Error('expected header element')
  outsideHeading.querySelector('h2')?.remove()
  expect(outsideHeading.textContent).not.toContain(`1/${count}`)
  expect(outsideHeading.textContent).not.toContain('1/12')
})

it('点击头部收藏切换当前文件的收藏状态', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: renderPage() })
  app.mount(root)
  try {
    const star = root.querySelector<HTMLButtonElement>('button[aria-label="收藏"]')!
    star.click()
    await vi.waitFor(() => expect(star.getAttribute('aria-pressed')).toBe('true'))
    expect(star.getAttribute('aria-label')).toBe('取消收藏')
    star.click()
    await vi.waitFor(() => expect(star.getAttribute('aria-pressed')).toBe('false'))
    expect(state.toggleMark).toHaveBeenCalledTimes(2)
  }
  finally {
    app.unmount()
    root.remove()
  }
})

it('头部更多打开同一个右键菜单，标签按钮打开当前文件打标签窗口', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: renderPage() })
  app.mount(root)
  try {
    root.querySelector<HTMLButtonElement>('button[aria-label="编辑标签：精选"]')!.click()
    expect(state.tagBatch).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ fid: '1' })])
    const more = root.querySelector<HTMLButtonElement>('button[aria-label="更多文件操作"]')!
    more.click()
    await vi.waitFor(() => expect(more.getAttribute('aria-expanded')).toBe('true'))
    expect(state.contextMenuGroups!().flat().map(action => action.id)).toContain('tag')
  }
  finally {
    app.unmount()
    root.remove()
  }
})

it('未转码视频在右键菜单、预览图警告与播放错误兜底中提供加速转码入口并在提交后更新状态', async () => {
  state.fileStatus = 0
  state.thumbnailUnsupported = true
  state.accelerateVideo.mockResolvedValueOnce({ submitted: true })
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: renderPage() })
  app.mount(root)
  try {
    const groups = state.contextMenuGroups!()
    expect(groups.map(group => group.map(action => action.label))).toEqual([
      ['置顶', '收藏', '评分', '打标签'],
      ['移动', '提到上级', '重命名'],
      ['下载', '加速转码', '文件信息'],
      ['反馈错误'],
      ['删除'],
    ])
    expect(state.sourceErrorAction?.label).toBe('加速转码')
    expect(state.sourceErrorAction?.description).toContain('视频尚未转码')
    expect(state.thumbnailWarning?.message).toBe('视频未转码，不支持悬停与拖拽预览图')
    expect(state.thumbnailWarning?.action?.label).toBe('加速转码')

    const accelerate = groups.flat().find(action => action.id === 'accelerate')!
    await accelerate.onSelect()
    await nextTick()

    expect(state.accelerateVideo).toHaveBeenCalledExactlyOnceWith({
      fileId: '1',
      pickcode: 'video',
      sha1: 'sha-1',
      name: '视频.mp4',
      alreadyPushing: false,
      alreadyTranscoded: false,
    })
    expect(state.showHud).toHaveBeenCalledWith(expect.objectContaining({
      key: 'transcode',
      title: '已提交加速转码',
    }))
    expect(state.contextMenuGroups!().flat().find(action => action.id === 'accelerate')?.label).toBe('查看加速转码')
    expect(state.sourceErrorAction?.label).toBe('查看加速转码')
    expect(state.thumbnailWarning?.action?.label).toBe('查看加速转码')
  }
  finally {
    app.unmount()
    root.remove()
  }
})

it.each(['sourceErrorAction', 'thumbnailWarning'] as const)('%s 触发加速后使用 Toast 提示，切集期间不误改新视频状态', async (entry) => {
  state.fileStatus = 0
  state.thumbnailUnsupported = true
  let finishAccelerate!: (result: { submitted: boolean }) => void
  state.accelerateVideo.mockImplementationOnce(() => new Promise((resolve) => {
    finishAccelerate = resolve
  }))
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: renderPage() })
  app.mount(root)
  try {
    if (entry === 'sourceErrorAction')
      state.sourceErrorAction!.onClick()
    else
      state.thumbnailWarning!.action!.onClick()

    await vi.waitFor(() => expect(state.accelerateVideo).toHaveBeenCalledOnce())
    state.switchVideo('other')
    await vi.waitFor(() => expect(state.fileInfo?.pick_code).toBe('other'))
    await nextTick()

    finishAccelerate({ submitted: true })
    await vi.waitFor(() => expect(state.toastSuccess).toHaveBeenCalledExactlyOnceWith('已提交加速转码'))
    await nextTick()

    expect(state.showHud).not.toHaveBeenCalled()
    expect(state.fileInfo?.video_push_state).toBe(false)
    expect(state.contextMenuGroups!().flat().find(action => action.id === 'accelerate')?.label).toBe('加速转码')
    expect(state.sourceErrorAction?.label).toBe('加速转码')
    expect(state.thumbnailWarning?.action?.label).toBe('加速转码')
  }
  finally {
    app.unmount()
    root.remove()
  }
})
