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
    try {
      if (gestureSourceType === 'touch') {
        await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
        await expect(navigator.maxTouchPoints).toBe(1)
      }
      await session.send('Input.synthesizeScrollGesture', {
        x: box.x + box.width / 2 + (frame?.x ?? 0),
        y: box.y + box.height / 2 + (frame?.y ?? 0),
        yDistance: -400,
        speed: 800,
        gestureSourceType,
      })
      await waitFor(() => expect(scroll.scrollTop).toBeGreaterThan(before + 100))
      const position = scroll.scrollTop
      await userEvent.click(canvas.getByRole('button', { name: '更新播放进度' }))
      await nextTick()
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      await expect(scroll.scrollTop).toBe(position)
    }
    finally {
      if (gestureSourceType === 'touch')
        await session.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    }
  }
  await expect(canvas.getByLabelText('播放进度')).toHaveTextContent('20')
})
