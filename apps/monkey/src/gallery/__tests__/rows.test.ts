// @vitest-environment jsdom
import type { SourceOptions } from '../sources'
import type { GalleryList } from '../useGalleryDirectory'
import type { DriveStore } from '@/store/driveList'
import { queryObjects } from 'node:v8'
import { expect, it, vi } from 'vitest'
import { computed, createApp, h, nextTick, reactive, ref } from 'vue'
import { useDriveSelection } from '@/hooks/useDriveSelection'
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
