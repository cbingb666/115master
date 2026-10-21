import type { Share } from '@115master/drive115'
import type { CDPSession } from '@vitest/browser-playwright'
import { Drawer } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { nextTick, onUnmounted, ref } from 'vue'
import { useDataPlaylist } from '@/pages/video/data/useDataPlaylist'
import { videoCoverCache } from '@/utils/cache/videoCoverCache'
import Playlist from '.'
import preview from '../../../../../.storybook/preview'

const meta = preview.meta({
  title: 'App/VideoPlaylist',
  component: Playlist,
  tags: ['autodocs', 'test'],
  parameters: { controls: { disable: true } },
})

function render(drawer = false) {
  return {
    components: { Drawer, Playlist },
    setup() {
      const read = videoCoverCache.get
      videoCoverCache.get = async () => ({ value: {
        blob: new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="#333"/></svg>'], { type: 'image/svg+xml' }),
        width: 16,
        height: 9,
        frameTime: 0,
        seekTime: 0,
      } }) as Awaited<ReturnType<typeof read>>
      onUnmounted(() => {
        videoCoverCache.get = read
      })
      const playlist = useDataPlaylist()
      playlist.state = { data: Array.from({ length: 400 }, (_, index) => ({
        fc: 1,
        fid: String(index),
        pc: `episode-${index}`,
        sha: `sha-${index}`,
        n: `第 ${index + 1} 集.mp4`,
        ns: '',
        s: 1024,
        play_long: 600,
        current_time: 0,
      } as Share.Entity.FilesItem)) } as NonNullable<typeof playlist.state>
      playlist.isReady = true
      const current = ref(drawer ? 'episode-200' : 'episode-0')
      const open = ref(false)
      const time = ref(0)
      const update = () => {
        time.value += 10
        playlist.updateItemTime(current.value, time.value)
        playlist.updateItemMark(current.value, true)
        playlist.updateItemName(current.value, '正在播放.mp4')
      }
      return { playlist, current, update, time, open, drawer }
    },
    template: `
      <div class="p-4">
        <button v-if="drawer" @click="open = true">打开播放列表</button>
        <template v-else>
          <button @click="update">更新播放进度</button>
          <button @click="playlist.isReady = false; current = 'episode-200'">准备第 201 集</button>
          <button @click="playlist.isReady = true">加载播放列表</button>
          <button @click="current = 'episode-20'">播放第 21 集</button>
          <output aria-label="播放进度">{{ time }}</output>
        </template>
        <Drawer
          v-if="drawer" v-model:open="open" label="播放列表" size="md" overlay-handle
          class="app-playlist-drawer [&.ui-drawer--bottom]:[--app-playlist-handle-space:var(--ui-drawer-handle-size)]"
        >
          <Playlist :playlist="playlist" :pick-code="current" @play="current = $event.pc" @close="open = false" />
        </Drawer>
        <div v-else class="h-[480px] w-full max-w-xl">
          <Playlist :playlist="playlist" :pick-code="current" @play="current = $event.pc" />
        </div>
      </div>
    `,
  }
}

export const Browsing = meta.story({
  name: '播放时浏览长列表',
  render: () => render(),
})

Browsing.test('preserves browsing position during progress updates', async ({ canvasElement }) => {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const canvas = within(canvasElement)
  const scroll = canvas.getByRole('region', { name: '播放列表内容' })
  await waitFor(() => expect(scroll.scrollTop).toBe(0))
  const box = scroll.getBoundingClientRect()
  const frame = window.frameElement?.getBoundingClientRect()
  for (const gestureSourceType of ['mouse', 'touch'] as const) {
    const before = scroll.scrollTop
    const x = box.x + box.width / 2 + (frame?.x ?? 0)
    const y = box.y + box.height / 2 + (frame?.y ?? 0)
    if (gestureSourceType === 'mouse') {
      await session.send('Input.synthesizeScrollGesture', {
        x,
        y,
        yDistance: -400,
        speed: 800,
        gestureSourceType,
      })
    }
    else {
      /** Linux Chromium 的合成 touch 手势不滚动，直接发送原生触摸序列。 */
      let ended = false
      let touching = false
      const end = () => ended = true
      scroll.addEventListener('scrollend', end, { once: true })
      try {
        await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] })
        touching = true
        for (let distance = 20; distance <= 200; distance += 20) {
          await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - distance, id: 1 }] })
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        }
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        touching = false
        await waitFor(() => expect(ended).toBe(true))
      }
      finally {
        scroll.removeEventListener('scrollend', end)
        if (touching)
          await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
      }
    }
    await waitFor(() => expect(scroll.scrollTop).toBeGreaterThan(before + 100))
    const position = scroll.scrollTop
    await userEvent.click(canvas.getByRole('button', { name: '更新播放进度' }))
    await nextTick()
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    await expect(scroll.scrollTop).toBe(position)
  }
  await expect(canvas.getByLabelText('播放进度')).toHaveTextContent('20')
})

Browsing.test('virtualizes long playlists and reaches the last episode', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const scroll = canvas.getByRole('region', { name: '播放列表内容' })
  await waitFor(() => expect(within(scroll).getAllByRole('link').length).toBeLessThan(30))
  await expect(canvas.queryByTitle('第 400 集.mp4')).not.toBeInTheDocument()
  scroll.scrollTo({ top: scroll.scrollHeight })
  await waitFor(() => {
    const last = canvas.getByTitle('第 400 集.mp4').getBoundingClientRect()
    expect(last.top).toBeGreaterThanOrEqual(scroll.getBoundingClientRect().top)
    expect(last.bottom).toBeLessThanOrEqual(scroll.getBoundingClientRect().bottom)
  })
  await expect(within(scroll).getAllByRole('link').length).toBeLessThan(30)
})

Browsing.test('centers the current episode after loading and switching', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '准备第 201 集' }))
  await expect(canvas.queryByRole('region', { name: '播放列表内容' })).not.toBeInTheDocument()
  const loaded = new Promise<void>((resolve) => {
    canvasElement.addEventListener('scrollend', () => resolve(), { once: true, capture: true })
  })
  await userEvent.click(canvas.getByRole('button', { name: '加载播放列表' }))
  await loaded
  const scroll = canvas.getByRole('region', { name: '播放列表内容' })
  const centered = async (name: string) => {
    await waitFor(() => {
      const link = canvas.getByTitle(name).closest('a')!
      expect(link).toHaveAttribute('aria-current', 'true')
      const item = link.getBoundingClientRect()
      const viewport = scroll.getBoundingClientRect()
      expect(Math.abs((item.top + item.bottom) / 2 - (viewport.top + viewport.bottom) / 2)).toBeLessThan(3)
    })
  }
  await centered('第 201 集.mp4')
  await expect(within(scroll).getAllByRole('link').length).toBeLessThan(30)
  /** 远距离平滑滚动由浏览器决定时长，等原生结束事件后检查位置。 */
  const switchTo = async (element: HTMLElement, name: string) => {
    const ended = new Promise<void>((resolve) => {
      const finish = () => {
        /** 忽略上一次定位尺寸校正后迟到的结束事件。 */
        if (canvas.queryByTitle(name)?.closest('a')?.getAttribute('aria-current') !== 'true')
          return
        scroll.removeEventListener('scrollend', finish)
        resolve()
      }
      scroll.addEventListener('scrollend', finish)
    })
    await userEvent.click(element)
    await ended
  }
  await switchTo(canvas.getByRole('button', { name: '播放第 21 集' }), '第 21 集.mp4')
  await centered('第 21 集.mp4')
  await switchTo(canvas.getByTitle('第 22 集.mp4'), '第 22 集.mp4')
  await centered('第 22 集.mp4')
})

export const Reopening = Browsing.extend({
  name: '重新打开播放列表',
  render: () => render(true),
})

Reopening.test('centers the playing episode whenever the drawer reopens', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  for (let attempt = 0; attempt < 2; attempt++) {
    await userEvent.click(canvas.getByRole('button', { name: '打开播放列表' }))
    const dialog = await body.findByRole('dialog', { name: '播放列表' })
    const scroll = within(dialog).getByRole('region', { name: '播放列表内容' })
    await waitFor(() => {
      const current = within(dialog).getByTitle('第 201 集.mp4').closest('a')!
      expect(current).toHaveAttribute('aria-current', 'true')
      const item = current.getBoundingClientRect()
      const viewport = scroll.getBoundingClientRect()
      expect(Math.abs((item.top + item.bottom) / 2 - (viewport.top + viewport.bottom) / 2)).toBeLessThan(3)
    })
    scroll.scrollTo({ top: scroll.scrollHeight })
    await waitFor(() => expect(within(dialog).getByTitle('第 400 集.mp4')).toBeInTheDocument())
    await userEvent.click(within(dialog).getByRole('button', { name: '关闭播放列表' }))
    await waitFor(() => expect(dialog).not.toHaveAttribute('open'))
  }
})
