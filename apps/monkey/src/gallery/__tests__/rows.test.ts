// @vitest-environment jsdom
import type { DriveStore } from '@/store/driveList'
import { queryObjects } from 'node:v8'
import { expect, it, vi } from 'vitest'
import { computed, createApp, h, nextTick, reactive, ref } from 'vue'
import { useDriveSelection } from '@/hooks/useDriveSelection'
import { useGalleryDirectory } from '../useGalleryDirectory'
import { provideGalleryPage, useGalleryRows } from '../useGalleryRows'

const resolve = vi.hoisted(() => vi.fn(async () => ({ confirmed: true, stills: [], meta: { movie: { title: '北岸潮声' } } })))
vi.mock('../sources', () => ({
  createGallerySources: () => ({ resolve, pause() {}, dispose() {} }),
}))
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
        items: [{ fid: '1', fc: 1, iv: 1, n: '示例.mp4' }],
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
