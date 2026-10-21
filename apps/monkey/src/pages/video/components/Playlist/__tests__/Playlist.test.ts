// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { useDataPlaylist } from '@/pages/video/data/useDataPlaylist'
import Playlist from '..'

const api = vi.hoisted(() => ({ getPlaylist: vi.fn() }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: api } }))

const apps: ReturnType<typeof createApp>[] = []
afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  vi.restoreAllMocks()
})

it('普通条目更新保留滚动位置，首次加载与切集仍定位当前项', async () => {
  api.getPlaylist.mockResolvedValue({ data: [
    { fid: '1', pc: 'A', n: 'A.mp4', s: 100, play_long: 600 },
    { fid: '2', pc: 'B', n: 'B.mp4', s: 100, play_long: 600 },
  ] })
  const scroll = vi.fn()
  HTMLElement.prototype.scrollIntoView = scroll
  const current = ref('A')
  let playlist!: ReturnType<typeof useDataPlaylist>
  const app = createApp({ setup() {
    playlist = useDataPlaylist()
    return () => h(Playlist, { playlist, pickCode: current.value })
  } })
  apps.push(app)
  app.mount(document.createElement('div'))
  await playlist.execute(0, 'folder')
  await nextTick()
  await nextTick()
  expect(scroll).toHaveBeenCalledOnce()
  scroll.mockClear()
  playlist.updateItemTime('A', 10)
  playlist.updateItemMark('A', true)
  playlist.updateItemName('A', 'renamed.mp4')
  await nextTick()
  await nextTick()
  expect(scroll).not.toHaveBeenCalled()
  current.value = 'B'
  await nextTick()
  await nextTick()
  expect(scroll).toHaveBeenCalledOnce()
})
