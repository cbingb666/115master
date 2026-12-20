// @vitest-environment jsdom
import type { DriveStore } from '@/store/driveList'
import { queryObjects } from 'node:v8'
import { expect, it, vi } from 'vitest'
import { computed, createApp, h, reactive, ref } from 'vue'
import { useDriveSelection } from '@/hooks/useDriveSelection'
import { useGalleryDirectory } from '../useGalleryDirectory'
import { provideGalleryPage, useGalleryRows } from '../useGalleryRows'

vi.mock('../preferences', () => ({
  useGalleryPermission: () => ref({ uid: '101', signal: new AbortController().signal, preferences: {} }),
}))

it('复制长廊行数据不订阅快览暂停状态，切换账号后可回收原目录', async () => {
  class PageState {
    uid = '101'
  }

  const account = ref('101')
  const filmOpen = ref(false)
  let renders = 0
  const Directory = {
    setup() {
      const page = account.value === '101' ? new PageState() : { uid: account.value }
      const store = reactive({
        active: true,
        query: {},
        nav: { cid: '12' },
        items: [{ fid: '1', fc: 1, iv: 1, n: `${page.uid}.mp4` }],
        total: 1,
        selection: useDriveSelection(),
      }) as DriveStore
      const directory = useGalleryDirectory(store, computed(() => page.uid), ref('gallery'), () => false)
      const row = useGalleryRows(store, directory, filmOpen)
      return () => {
        renders++
        const data = { ...row(store.items[0]) }
        return data.filename
      }
    },
  }
  const app = createApp({
    setup() {
      provideGalleryPage()
      return () => h(Directory, { key: account.value })
    },
  })
  const root = document.createElement('div')
  vi.useFakeTimers()
  try {
    app.mount(root)
    expect(root.textContent).toBe('101')
    filmOpen.value = true
    await vi.advanceTimersByTimeAsync(0)
    expect(renders).toBe(1)
    expect(queryObjects(PageState)).toBe(1)
    account.value = '102'
    await vi.advanceTimersByTimeAsync(0)
    expect(root.textContent).toBe('102')
    expect(queryObjects(PageState)).toBe(0)
  }
  finally {
    app.unmount()
    vi.useRealTimers()
  }
})
