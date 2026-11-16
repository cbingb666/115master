// @vitest-environment jsdom

import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import type { XPlayerProps } from '@/components/XPlayer/types'
import { ActionMenu, createModalService, ModalHost, PopupHost } from '@115master/ui'
import { beforeEach, expect, it, vi } from 'vitest'
import { createApp, createSSRApp, h, nextTick, reactive } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'

const state = vi.hoisted(() => ({
  mac: true,
  file: true,
  playlist: true,
  showFileActions: true,
  showSearch: true,
  showMagnetDownload: true,
  showUploadTasks: true,
  path: [{ cid: '0', name: '根目录' }, { cid: '42', name: '视频' }],
  contextMenuGroups: undefined as XPlayerProps['contextMenuGroups'],
  rename: vi.fn(),
  updateItemName: vi.fn(),
  switchVideo: () => {},
}))

beforeEach(() => {
  state.mac = true
  state.file = true
  state.playlist = true
  state.showFileActions = true
  state.showSearch = true
  state.showMagnetDownload = true
  state.showUploadTasks = true
  state.path = [{ cid: '0', name: '根目录' }, { cid: '42', name: '视频' }]
  state.contextMenuGroups = undefined
  state.rename.mockReset()
  state.updateItemName.mockReset()
})

vi.mock('@115master/ui', async (original) => {
  const { defineComponent } = await import('vue')
  return {
    ...await original<typeof import('@115master/ui')>(),
    Drawer: defineComponent({ setup: () => () => null }),
  }
})

vi.mock('@/components/XPlayer/XPlayer', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      props: ['contextMenuGroups'],
      setup(props, { slots, expose }) {
        expose({ wakeControls: vi.fn() })
        state.contextMenuGroups = props.contextMenuGroups
        return () => h('header', [
          slots.headerLeft?.(),
          slots.headerRight?.({ ctx: { shortcuts: { getShortcutsTip: () => '' } } }),
        ])
      },
    }),
  }
})

vi.mock('@/components/XPlayer/components/Controls/PlayerControlSurface', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ setup: (_, { slots }) => () => slots.default?.() }) }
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
vi.mock('@/constants', () => ({ PLUS_VERSION: false }))
vi.mock('@/uploads/runtime', () => ({ uploads: { tasks: { value: [] }, scanning: { value: null }, open: { value: false } } }))
vi.mock('@/utils/action', () => ({ actionIcon: vi.fn() }))
vi.mock('@/utils/cache/subtitlePreference', () => ({ subtitlePreference: { savePreference: vi.fn() } }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { video: { getFileDownloadUrl: vi.fn() } } }))
vi.mock('@/components/Preferences', () => ({ usePlayerPreferencesDialog: () => vi.fn() }))
vi.mock('@/hooks/usePlayerPreferences', async () => {
  const { ref } = await import('vue')
  return {
    usePlayerPreferences: () => ref({
      showPlaylist: false,
      showFileActions: state.showFileActions,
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
vi.mock('@/hooks/useDriveAction/useFileAction', () => ({ useFileAction: () => ({ topBatch: vi.fn(), renameItem: state.rename }) }))
vi.mock('@/hooks/useDriveAction/useMoveAction', () => ({ useMoveAction: () => ({ moveBatch: vi.fn(), improve: vi.fn() }) }))
vi.mock('@/hooks/useDriveAction/useDeleteAction', () => ({ useDeleteAction: () => ({ deleteBatch: vi.fn() }) }))
vi.mock('@/hooks/useDriveAction/useTagAction', () => ({ useTagAction: () => ({ tagBatch: vi.fn() }) }))
vi.mock('@/utils/logger', () => ({ appLogger: { warn: vi.fn(), sub: () => ({ info: vi.fn(), error: vi.fn() }) } }))

vi.mock('../data/useParamsVideoPage', async () => {
  const { ref } = await import('vue')
  return { useParamsVideoPage: () => {
    const pickCode = ref('video')
    state.switchVideo = () => {
      pickCode.value = 'other'
    }
    return { pickCode, cid: ref('42') }
  } }
})
vi.mock('../data/useVideoSource', async () => {
  const { ref } = await import('vue')
  return { useDataVideoSources: () => ({ list: ref([]), fetch: vi.fn(), clear: vi.fn() }) }
})
vi.mock('../data/useThumbnails', async () => {
  const { shallowRef } = await import('vue')
  return { useDataThumbnails: () => ({ debug: shallowRef(undefined), initialize: vi.fn(), autoBuffer: vi.fn(), observePreview: vi.fn(), onThumbnailRequest: vi.fn(), destory: vi.fn() }) }
})
// 文件操作用例不进入网盘字幕选择器。
vi.mock('../useSubtitleImport', () => ({ useSubtitleImport: () => ({ pick: vi.fn() }) }))
vi.mock('../data/useSubtitlesData', () => ({ searchOnlineSubtitles: vi.fn(), useDataSubtitles: () => ({ state: [], isLoading: false, isReady: true, execute: vi.fn(), clear: vi.fn() }) }))
vi.mock('../data/useDataMovieInfo', () => ({ useDataMovieInfo: () => ({ javDBState: { execute: vi.fn() }, javBusState: { execute: vi.fn() }, clear: vi.fn() }) }))
vi.mock('../data/useDataFileInfo', () => ({
  useDataFileInfo: () => ({
    isReady: state.file,
    state: reactive({ parent_id: state.path[state.path.length - 1]?.cid ?? '42', file_id: '1', file_name: '视频.mp4', pick_code: 'video', width: 1920, height: 1080 }),
    execute: vi.fn().mockResolvedValue({ parent_id: '42', file_name: '视频.mp4' }),
  }),
}))
vi.mock('../data/useDataPlaylist', () => ({
  useDataPlaylist: () => ({
    isReady: state.playlist,
    state: { path: state.path, data: state.playlist ? [{ fc: 1, pc: 'video', fid: '1', n: '视频.mp4' }] : [] },
    execute: vi.fn(),
    updateItemTime: vi.fn(),
    updateItemMark: vi.fn(),
    updateItemTop: vi.fn(),
    updateItemName: state.updateItemName,
  }),
}))
vi.mock('../data/useDataHistory', async () => {
  const { ref } = await import('vue')
  return { useDataHistory: () => ({ lastTime: ref(0), isinit: ref(true), fetch: vi.fn(), clear: vi.fn(), handleTimeupdate: vi.fn(), handleSeek: vi.fn() }) }
})
vi.mock('../data/useDataMark', async () => {
  const { ref } = await import('vue')
  return { useMark: () => ({ isMark: ref(false), toggleMark: vi.fn() }) }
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

it.each([
  { file: false, playlist: false, disabled: ['星标', '打标签', '移动', '提到上级', '重命名', '下载', '文件信息', '删除', 'IINA 播放'] },
  { file: true, playlist: false, disabled: ['打标签', '提到上级', '重命名', '删除'] },
  { file: true, playlist: true, disabled: [] },
])('keeps every header action present while enabling ready actions: $file / $playlist', async (phase) => {
  state.file = phase.file
  state.playlist = phase.playlist
  if (!phase.playlist)
    state.path = []
  const root = document.createElement('div')
  root.innerHTML = await render()
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('header button')]
  expect(buttons.map(button => button.getAttribute('aria-label'))).toEqual([
    '搜索',
    '磁力下载',
    '打开离线任务',
    '打开上传任务',
    '星标',
    '打标签',
    '移动',
    '提到上级',
    '重命名',
    '下载',
    '文件信息',
    '删除',
    'IINA 播放',
    '播放列表',
  ])
  // 磁力下载的目录就绪行为由该组件的集成测试覆盖。
  expect(buttons.filter(button => button.disabled).map(button => button.getAttribute('aria-label'))).toEqual(phase.disabled)
})

it.each([
  { file: false, showFileActions: true, disabled: true },
  { file: true, showFileActions: true, disabled: false },
  { file: false, showFileActions: false, disabled: true },
  { file: true, showFileActions: false, disabled: false },
])('播放器右键菜单的下载和反馈错误入口按文件信息就绪状态启用：$file', async (phase) => {
  state.file = phase.file
  state.showFileActions = phase.showFileActions
  state.playlist = false
  state.path = []
  await render()
  expect(state.contextMenuGroups).toBeTypeOf('function')
  const groups = state.contextMenuGroups!({} as PlayerContext)
  const root = document.createElement('div')
  document.body.append(root)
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

it('关闭文件操作时保留其他顶部控件及完整右键文件操作', async () => {
  state.showFileActions = false
  const root = document.createElement('div')
  root.innerHTML = await render()

  expect([...root.querySelectorAll('header button')].map(button => button.getAttribute('aria-label'))).toEqual([
    '搜索',
    '磁力下载',
    '打开离线任务',
    '打开上传任务',
    'IINA 播放',
    '播放列表',
  ])
  const groups = state.contextMenuGroups!({} as PlayerContext)
  expect(groups.map(group => group.map(action => action.label))).toEqual([
    ['置顶', '星标', '打标签'],
    ['移动', '提到上级', '重命名'],
    ['下载', '文件信息'],
    ['反馈错误'],
    ['删除'],
  ])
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

it.each([
  { magnet: false, uploads: true },
  { magnet: true, uploads: false },
  { magnet: false, uploads: false },
])('控制磁力下载和上传任务入口独立显示：$magnet / $uploads', async ({ magnet, uploads }) => {
  state.showMagnetDownload = magnet
  state.showUploadTasks = uploads
  const root = document.createElement('div')
  root.innerHTML = await render()

  expect(!!root.querySelector('button[aria-label="磁力下载"]')).toBe(magnet)
  expect(!!root.querySelector('button[aria-label="打开离线任务"]')).toBe(magnet)
  expect(!!root.querySelector('button[aria-label="打开上传任务"]')).toBe(uploads)
  expect(root.querySelector('button[aria-label="播放列表"]')).not.toBeNull()
  expect(root.querySelector('button[aria-label="文件信息"]')).not.toBeNull()
})

it('keeps improve visible but disabled at the root directory', async () => {
  state.path = [{ cid: '0', name: '根目录' }]
  const root = document.createElement('div')
  root.innerHTML = await render()
  const improve = root.querySelector<HTMLButtonElement>('button[aria-label="提到上级"]')!
  expect(improve.disabled).toBe(true)
  expect(improve.title).toBe('已在根目录')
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
    const button = root.querySelector<HTMLButtonElement>('button[aria-label="打开离线任务"]')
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
