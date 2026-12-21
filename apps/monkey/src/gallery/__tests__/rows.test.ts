// @vitest-environment jsdom
import type { SourceOptions } from '../sources'
import type { GalleryList } from '../useGalleryDirectory'
import type { DriveStore } from '@/store/driveList'
import { queryObjects } from 'node:v8'
import { expect, it, vi } from 'vitest'
import { computed, createApp, h, nextTick, reactive, ref } from 'vue'
import { useDriveSelection } from '@/hooks/useDriveSelection'
import * as frames from '../media/frames'
import { useGalleryDirectory } from '../useGalleryDirectory'
import { provideGalleryPage, useGalleryRows } from '../useGalleryRows'

const resolve = vi.hoisted(() => vi.fn(async () => ({ confirmed: true, stills: [], meta: { movie: { title: '北岸潮声' } } })))
const sources = vi.hoisted(() => vi.fn((_options: SourceOptions) => ({ resolve, pause() {}, dispose() {} })))
vi.mock('../sources', () => ({ createGallerySources: sources }))
vi.mock('../preferences', () => ({
  useGalleryPermission: () => ref({ uid: '101', revision: 1, signal: new AbortController().signal, preferences: { nfo: true } }),
}))

it('长廊缓存复用已加载的资料，但不保留已卸载的目录页面', async () => {
  class PageState {
    uid = '101'
  }

  const visible = ref(true)
  const Directory = {
    setup() {
      const page = new PageState()
      const store = reactive({
        active: visible,
        query: {},
        nav: { cid: '12' },
        items: [{ fid: '1', cid: '12', fc: 1, iv: 1, n: '示例.mp4' }],
        total: 1,
        selection: useDriveSelection(),
      }) as DriveStore
      const directory = useGalleryDirectory(store, computed(() => page.uid), ref('gallery'), () => false)
      const row = useGalleryRows(store, directory, ref(false))
      directory.onViewport({ start: 0, end: 1, scrollTop: 0, height: 400, scrolling: false, scrolled: false })
      return () => row(store.items[0]).title
    },
  }
  const app = createApp({
    setup() {
      provideGalleryPage()
      return () => visible.value ? h(Directory) : null
    },
  })
  vi.useFakeTimers()
  try {
    const root = document.createElement('div')
    app.mount(root)
    await vi.advanceTimersByTimeAsync(150)
    expect(root.textContent).toBe('北岸潮声')
    expect(resolve).toHaveBeenCalledOnce()
    visible.value = false
    await vi.advanceTimersByTimeAsync(0)
    expect(queryObjects(PageState)).toBe(0)
    visible.value = true
    await nextTick()
    await vi.advanceTimersByTimeAsync(150)
    expect(root.textContent).toBe('北岸潮声')
    expect(resolve).toHaveBeenCalledOnce()
  }
  finally {
    app.unmount()
    vi.useRealTimers()
  }
})

it.each(['star', 'search', 'recent', 'browser'])('%s 按父目录共享资料，结果集不能用作目录快照', (area) => {
  sources.mockClear()
  const store: GalleryList = {
    active: true,
    loading: false,
    nav: { area, cid: '12' },
    query: {},
    order: 'file_name',
    asc: 1,
    fc_mix: 0,
    items: ['12', '13', '12'].map((cid, i) => ({ cid, fid: String(i), fc: 1, iv: 1, n: '示例.mp4' } as DriveStore['items'][number])),
    total: 3,
  }
  const app = createApp({
    setup() {
      provideGalleryPage()
      return () => h({
        setup() {
          const directory = useGalleryDirectory(store, ref('101'), ref('gallery'), () => false)
          useGalleryRows(store, directory, ref(false))
          directory.onViewport({ start: 0, end: 3, scrollTop: 0, height: 700, scrolling: false, scrolled: false })
          return () => null
        },
      })
    },
  })
  app.mount(document.createElement('div'))
  expect(sources.mock.calls.map(([options]) => [options.cid, options.snapshot])).toEqual([['12', undefined], ['13', undefined]])
  app.unmount()
})

it('目录未查全且缺少 vdi 时仍用本片播放码补五帧', async () => {
  vi.useFakeTimers()
  const digest = vi.spyOn(frames, 'fingerprint').mockImplementation(async blob => String(blob.size))
  const open = vi.spyOn(frames, 'openFrames').mockResolvedValue({
    duration: 100,
    close() {},
    capture: async time => ({ frameTime: time, seekTime: time, width: 320, height: 180, blob: new Blob([new Uint8Array(time)]) }),
  })
  const file = { fid: '1', cid: '12', fc: 1, iv: 1, pc: 'movie', n: '示例.mp4' } as DriveStore['items'][number]
  const store: GalleryList = {
    active: true,
    loading: false,
    nav: { area: 'all', cid: '12' },
    query: {},
    items: [file],
    total: 2000,
  }
  sources.mockReturnValueOnce({
    resolve: vi.fn(async () => ({ confirmed: false, stills: [], meta: { status: 'incomplete', movie: { title: '' } } })),
    pause() {},
    dispose() {},
  })
  const app = createApp({
    setup() {
      provideGalleryPage()
      return () => h({
        setup() {
          const directory = useGalleryDirectory(store, ref('101'), ref('gallery'), () => false)
          const row = useGalleryRows(store, directory, ref(false))
          directory.onViewport({ start: 0, end: 1, scrollTop: 0, height: 400, scrolling: false, scrolled: false })
          return () => [row(file).message, row(file).pictures?.map(item => item.seconds).join(',')]
        },
      })
    },
  })
  try {
    const root = document.createElement('div')
    app.mount(root)
    await vi.advanceTimersByTimeAsync(150)
    expect(open.mock.calls[0]?.[3]).toBe('movie')
    expect(root.textContent).toBe('目录尚未查全20,35,50,65,80')
  }
  finally {
    app.unmount()
    open.mockRestore()
    digest.mockRestore()
    vi.useRealTimers()
  }
})
