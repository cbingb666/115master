// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import type { DriveView } from '../useDriveView'
import type { DriveStore } from '@/store/driveList'
import { expect, it } from 'vitest'
import { effectScope, nextTick, reactive, ref } from 'vue'
import { useDriveSelection } from '@/hooks/useDriveSelection'
import { createGalleryVersions, useGalleryDirectory } from '../useGalleryDirectory'

it('仅可见行进入预览，选中和拖动立即暂停，布局切换取消任务但沿用版本', async () => {
  const scope = effectScope()
  const files = Array.from({ length: 10 }, (_, index) => ({ fid: String(index), fc: 1, n: `${index}.mp4` } as Share.Entity.FileItem))
  const account = ref('demo')
  const view = ref<DriveView>('gallery')
  const store = reactive({
    active: true,
    query: {},
    nav: { area: 'all', cid: '12' },
    items: files,
    total: files.length,
    selection: useDriveSelection(),
  }) as DriveStore
  const gallery = scope.run(() => useGalleryDirectory(store, account, view, () => false))!
  const first = gallery.signal.value
  const version = gallery.version.value
  gallery.onViewport({ start: 3, end: 5, scrollTop: 630, height: 400, scrolling: false, scrolled: false })
  expect(gallery.visible.value.map(item => item.n)).toEqual(['3.mp4', '4.mp4'])
  expect(gallery.paused.value).toBe(false)
  store.selection.radio(files[0])
  expect(gallery.paused.value).toBe(true)
  store.selection.clear()
  gallery.dragging.value = true
  expect(gallery.paused.value).toBe(true)
  gallery.dragging.value = false
  expect(gallery.paused.value).toBe(false)
  view.value = 'card'
  expect(first.aborted).toBe(true)
  expect(gallery.visible.value).toEqual([])
  view.value = 'gallery'
  store.items = [...files].reverse()
  await nextTick()
  expect(gallery.version.value).toBe(version)
  const second = gallery.signal.value
  expect(second.aborted).toBe(false)
  store.items = [{ ...files[0], n: '变更.mp4' }, ...files.slice(1)]
  await nextTick()
  expect(second.aborted).toBe(true)
  expect(gallery.version.value).not.toBe(version)
  gallery.strips.set('1', 42)
  store.selection.radio(files[1])
  const third = gallery.signal.value
  account.value = 'another'
  expect(third.aborted).toBe(true)
  expect(gallery.strips.size).toBe(0)
  expect(store.selection.count).toBe(0)
  const last = gallery.signal.value
  scope.stop()
  expect(last.aborted).toBe(true)
})

it('相同账号和目录的不同历史页共享版本，已知文件改变才失效', () => {
  const versions = createGalleryVersions()
  const files = Array.from({ length: 3 }, (_, index) => ({ fid: String(index), fc: 1, n: `${index}.mp4` } as Share.Entity.FileItem))
  const store = { nav: { cid: '12' }, query: {}, items: files, total: files.length } as unknown as DriveStore
  const first = versions.update(store, '101')
  expect(versions.update({ ...store, items: [files[2]] }, '101')).toBe(first)
  expect(versions.update({ ...store, items: [...files].reverse() }, '101')).toBe(first)
  expect(versions.update(store, '102')).not.toBe(first)
  expect(versions.update({ ...store, items: [{ ...files[2], n: '修改.mp4' }] }, '101')).not.toBe(first)
})
