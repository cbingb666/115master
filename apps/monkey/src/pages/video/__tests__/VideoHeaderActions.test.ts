// @vitest-environment jsdom

import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import type { XPlayerProps } from '@/components/XPlayer/types'
import { ActionMenu, createModalService, ModalHost, PopupHost } from '@115master/ui'
import { beforeEach, expect, it, vi } from 'vitest'
import { createApp, createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'

const state = vi.hoisted(() => ({
  mac: true,
  file: true,
  playlist: true,
  path: [{ cid: '0', name: '根目录' }, { cid: '42', name: '视频' }],
  contextMenuGroups: undefined as XPlayerProps['contextMenuGroups'],
}))

beforeEach(() => {
  state.mac = true
  state.file = true
  state.playlist = true
  state.path = [{ cid: '0', name: '根目录' }, { cid: '42', name: '视频' }]
  state.contextMenuGroups = undefined
})

vi.mock('@115master/ui', async (original) => {
  const { defineComponent } = await import('vue')
  return {
    ...await original<typeof import('@115master/ui')>(),
    Drawer: defineComponent({ setup: () => () => null }),
  }
})

vi.mock('@/components/XPlayer/index.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      props: ['contextMenuGroups'],
      setup(props, { slots }) {
        state.contextMenuGroups = props.contextMenuGroups
        return () => h('header', slots.headerRight?.({
          ctx: { shortcuts: { getShortcutsTip: () => '' } },
        }))
      },
    }),
  }
})

vi.mock('@/components/XPlayer/components/Controls/PlayerControlSurface', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ setup: (_, { slots }) => () => slots.default?.() }) }
})

vi.mock('@/components/Uploads/UploadButton.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return { default: defineComponent({ setup: () => () => h('button', { 'aria-label': '打开上传任务' }) }) }
})

vi.mock('../components/MagnetDownload.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return { default: defineComponent({ setup: () => () => h('button', { 'aria-label': '磁力下载' }) }) }
})

vi.mock('../components/BackButton.vue', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ setup: () => () => null }) }
})
vi.mock('../components/HeaderInfo/index.vue', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ setup: () => () => null }) }
})
vi.mock('../components/MovieInfo/index.vue', async () => {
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
vi.mock('@/hooks/useDriveAction/useFileAction', () => ({ useFileAction: () => ({ topBatch: vi.fn(), renameItem: vi.fn() }) }))
vi.mock('@/hooks/useDriveAction/useMoveAction', () => ({ useMoveAction: () => ({ moveBatch: vi.fn(), improve: vi.fn() }) }))
vi.mock('@/hooks/useDriveAction/useDeleteAction', () => ({ useDeleteAction: () => ({ deleteBatch: vi.fn() }) }))
vi.mock('@/hooks/useDriveAction/useTagAction', () => ({ useTagAction: () => ({ tagBatch: vi.fn() }) }))
vi.mock('@/utils/logger', () => ({ appLogger: { sub: () => ({ info: vi.fn(), error: vi.fn() }) } }))

vi.mock('../data/useParamsVideoPage', async () => {
  const { ref } = await import('vue')
  return { useParamsVideoPage: () => ({ pickCode: ref('video'), cid: ref('42') }) }
})
vi.mock('../data/useVideoSource', async () => {
  const { ref } = await import('vue')
  return { useDataVideoSources: () => ({ list: ref([]), errors: ref([]), loading: ref(false), fetch: vi.fn(), clear: vi.fn() }) }
})
vi.mock('../data/useThumbnails', () => ({ useDataThumbnails: () => ({ initialize: vi.fn(), autoBuffer: vi.fn(), onThumbnailRequest: vi.fn(), destory: vi.fn() }) }))
// 文件操作用例不进入网盘字幕选择器。
vi.mock('../useSubtitleImport', () => ({ useSubtitleImport: () => ({ pick: vi.fn() }) }))
vi.mock('../data/useSubtitlesData', () => ({ searchOnlineSubtitles: vi.fn(), useDataSubtitles: () => ({ state: [], isLoading: false, isReady: true, execute: vi.fn(), clear: vi.fn() }) }))
vi.mock('../data/useDataMovieInfo', () => ({ useDataMovieInfo: () => ({ javDBState: { execute: vi.fn() }, javBusState: { execute: vi.fn() }, clear: vi.fn() }) }))
vi.mock('../data/useDataFileInfo', () => ({
  useDataFileInfo: () => ({
    isReady: state.file,
    state: { parent_id: state.path[state.path.length - 1]?.cid ?? '42', file_id: '1', file_name: '视频.mp4', pick_code: 'video', width: 1920, height: 1080 },
    execute: vi.fn(),
  }),
}))
vi.mock('../data/useDataPlaylist', () => ({
  useDataPlaylist: () => ({
    isReady: state.playlist,
    state: { path: state.path, data: state.playlist ? [{ pc: 'video', fid: '1' }] : [] },
    execute: vi.fn(),
    updateItemTime: vi.fn(),
    updateItemMark: vi.fn(),
    updateItemTop: vi.fn(),
    updateItemName: vi.fn(),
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

const { default: VideoPage } = await import('../index.vue')

function render() {
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  return renderToString(createSSRApp({ render: () => h(ModalHost, { service }, { default: () => h(VideoPage) }) }))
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
    '磁力下载',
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
  { file: false, disabled: true },
  { file: true, disabled: false },
])('播放器右键菜单的下载入口按文件信息就绪状态启用：$file', async (phase) => {
  state.file = phase.file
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
      const download = [...menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
        .find(item => item.textContent?.trim() === '下载')
      expect(download).toBeDefined()
      expect(download!.disabled).toBe(phase.disabled)
    })
  }
  finally {
    app.unmount()
    root.remove()
  }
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
