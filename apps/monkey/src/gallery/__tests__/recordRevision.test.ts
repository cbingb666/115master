// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import type { GalleryList } from '../useGalleryDirectory'
import type { DriveStore } from '@/store/driveList'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, ref } from 'vue'
import { useGalleryDirectory } from '../useGalleryDirectory'
import { provideGalleryPage, useGalleryRows } from '../useGalleryRows'

const holder = vi.hoisted(() => ({
  enabled: null as unknown as { value: boolean },
  revision: null as unknown as { value: number },
  sourceFromRecord: vi.fn(),
}))

const createSources = vi.hoisted(() => vi.fn((_options: unknown) => ({
  resolve: vi.fn(async () => ({ confirmed: true, stills: [], meta: { status: 'ready', movie: { title: '旧标题' } } })),
  fromMediaRecord: (record: { title?: string }) => {
    holder.sourceFromRecord(record)
    return { confirmed: true, stills: [], meta: { status: 'ready', movie: { title: record.title } } }
  },
  pause() {},
  dispose() {},
})))

vi.mock('../sources', () => ({ createGallerySources: createSources }))
vi.mock('../preferences', () => ({
  useGalleryPermission: () => ref({ uid: '101', revision: 1, signal: new AbortController().signal, preferences: { nfo: true } }),
}))
vi.mock('@/mediaLibrary', async () => {
  const { ref: makeRef } = await import('vue')
  holder.enabled = makeRef(true)
  holder.revision = makeRef(0)
  return {
    filesItemToIndexedEntry: vi.fn(() => ({})),
    useMediaLibraryStore: () => ({
      get isEnabled() { return holder.enabled.value },
      get recordRevision() { return holder.revision.value },
      snapshot: { uid: '101' },
      getCurrentSourceId: () => '115:101',
      getLocalRecordForFile: vi.fn(async () => holder.revision.value > 0
        ? { record: { title: '新标题', mediaKey: 'douban:1' } }
        : {}),
      requestForeground: vi.fn(async () => ({ hit: 'unmatched', elapsedMs: 1, failureReason: '无命中', onlineCompleted: true })),
    }),
  }
})

function mountGallery(store: GalleryList, pinia: ReturnType<typeof createPinia>) {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    setup() {
      provideGalleryPage()
      return () => h({
        setup() {
          const directory = useGalleryDirectory(store, ref('101'), ref('gallery'), () => false)
          const row = useGalleryRows(store, directory, ref(false))
          directory.onViewport({ start: 0, end: 1, scrollTop: 0, height: 400, scrolling: false })
          return () => {
            const data = row(store.items[0]!)
            return data.movie?.title ?? data.message ?? ''
          }
        },
      })
    },
  })
  app.use(pinia)
  app.mount(root)
  return {
    root,
    dispose: () => {
      app.unmount()
      root.remove()
    },
  }
}

describe('gallery rows media library revision scope', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
    document.body.replaceChildren()
  })

  it('re-resolves gallery rows when media library records change while enabled', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    holder.enabled!.value = true
    holder.revision!.value = 0
    createSources.mockClear()
    holder.sourceFromRecord.mockClear()
    const store = reactive({
      active: true,
      query: {},
      nav: { cid: '12' },
      items: [{ fid: '1', cid: '12', fc: 1, iv: 1, n: '示例.mp4', pc: 'pc1' } as Share.Entity.FilesItem],
      total: 1,
    }) as unknown as GalleryList & DriveStore
    vi.useFakeTimers()
    const view = mountGallery(store, pinia)
    try {
      await vi.advanceTimersByTimeAsync(150)
      expect(view.root.textContent).toBe('')
      expect(createSources).toHaveBeenCalledTimes(1)

      holder.revision!.value = 1
      await nextTick()
      await vi.advanceTimersByTimeAsync(150)
      expect(holder.sourceFromRecord).toHaveBeenCalledWith(expect.objectContaining({ title: '新标题' }))
      expect(view.root.textContent).toBe('新标题')
    }
    finally {
      view.dispose()
      setActivePinia(undefined as never)
    }
  })

  it('ignores media library revisions while the library is disabled', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    holder.enabled!.value = false
    holder.revision!.value = 0
    createSources.mockClear()
    const store = reactive({
      active: true,
      query: {},
      nav: { cid: '12' },
      items: [{ fid: '1', cid: '12', fc: 1, iv: 1, n: '示例.mp4', pc: 'pc1' } as Share.Entity.FilesItem],
      total: 1,
    }) as unknown as GalleryList & DriveStore
    vi.useFakeTimers()
    const view = mountGallery(store, pinia)
    try {
      await vi.advanceTimersByTimeAsync(150)
      expect(view.root.textContent).toBe('旧标题')
      const callsBefore = createSources.mock.calls.length
      holder.revision!.value = 1
      await nextTick()
      await vi.advanceTimersByTimeAsync(150)
      expect(createSources).toHaveBeenCalledTimes(callsBefore)
      expect(view.root.textContent).toBe('旧标题')
    }
    finally {
      view.dispose()
      setActivePinia(undefined as never)
    }
  })
})
