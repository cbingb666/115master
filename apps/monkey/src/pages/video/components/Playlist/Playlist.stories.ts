import type { Share } from '@115master/drive115'
import type { CDPSession } from '@vitest/browser-playwright'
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

export const Browsing = meta.story({
  name: '播放时浏览长列表',
  render: () => ({
    components: { Playlist },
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
      playlist.state = { data: Array.from({ length: 40 }, (_, index) => ({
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
      const current = ref('episode-0')
      const time = ref(0)
      const update = () => {
        time.value += 10
        playlist.updateItemTime(current.value, time.value)
        playlist.updateItemMark(current.value, true)
        playlist.updateItemName(current.value, '正在播放.mp4')
      }
      return { playlist, current, update, time }
    },
    template: `
      <div class="p-4">
        <button @click="update">更新播放进度</button>
        <output aria-label="播放进度">{{ time }}</output>
        <div class="h-[480px] w-full max-w-xl">
          <Playlist :playlist="playlist" :pick-code="current" @play="current = $event.pc" />
        </div>
      </div>
    `,
  }),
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
