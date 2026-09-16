// @vitest-environment jsdom

import { expect, it, vi } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'

vi.mock('@115master/ui', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    Button: defineComponent({
      inheritAttrs: false,
      setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
    }),
    Drawer: defineComponent({ setup: () => () => null }),
  }
})

vi.mock('@/components/XPlayer/index.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      setup: (_, { slots }) => () => h('header', slots.headerRight?.({
        ctx: { shortcuts: { getShortcutsTip: () => '' } },
      })),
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

vi.mock('../components/FileActionMenu', async () => {
  const { defineComponent, h } = await import('vue')
  return { FileActionMenu: defineComponent({ setup: () => () => h('button', { 'aria-label': '文件操作' }) }) }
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

vi.mock('@/utils/platform', () => ({ isMac: false }))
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
  return { useDataVideoSources: () => ({ list: ref([]), fetch: vi.fn(), clear: vi.fn() }) }
})
vi.mock('../data/useThumbnails', () => ({ useDataThumbnails: () => ({ initialize: vi.fn(), autoBuffer: vi.fn(), onThumbnailRequest: vi.fn(), destory: vi.fn() }) }))
vi.mock('../data/useSubtitlesData', () => ({ useDataSubtitles: () => ({ state: [], isLoading: false, isReady: true, execute: vi.fn(), clear: vi.fn() }) }))
vi.mock('../data/useDataMovieInfo', () => ({ useDataMovieInfo: () => ({ javDBState: { execute: vi.fn() }, javBusState: { execute: vi.fn() }, clear: vi.fn() }) }))
vi.mock('../data/useDataFileInfo', () => ({
  useDataFileInfo: () => ({
    isReady: true,
    state: { parent_id: '42', file_id: '1', file_name: '视频.mp4', pick_code: 'video', width: 1920, height: 1080 },
    execute: vi.fn(),
  }),
}))
vi.mock('../data/useDataPlaylist', () => ({
  useDataPlaylist: () => ({
    state: { path: [{ cid: '42', name: '视频' }], data: [] },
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

it('places upload immediately after magnet download in the player header', async () => {
  const root = document.createElement('div')
  root.innerHTML = await renderToString(createSSRApp(VideoPage))

  const labels = [...root.querySelectorAll<HTMLButtonElement>('header button')]
    .map(button => button.getAttribute('aria-label'))

  expect(labels.slice(0, 2)).toEqual(['磁力下载', '打开上传任务'])
})
