import type { XPlayerProps } from '../../types'
import { Button } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref, shallowReactive, shallowRef } from 'vue'
import preview from '../../../../../.storybook/preview'
import { usePlayerProvide } from '../../hooks/usePlayerProvide'
import Statistics from './index.vue'

const meta = preview.meta({
  title: 'UI/XPlayer/Statistics',
  component: Statistics,
  tags: ['autodocs', 'test'],
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component: '播放器统计信息面板，通过右上角图标关闭；底部不提供重复的关闭操作。',
      },
    },
  },
  render: () => ({
    components: { Button, Statistics },
    setup() {
      const root = shallowRef<HTMLDivElement | null>(null)
      const props = shallowReactive<XPlayerProps>({
        sources: ref([]),
        subtitles: ref([]),
        subtitlesReady: ref(true),
        subtitlesLoading: ref(false),
        showPlaylist: false,
        volume: 60,
        muted: false,
        playbackRate: 1,
        autoLoadThumbnails: false,
        autoPlay: false,
        disabledHDR: false,
        thumbnailsSamplingInterval: 10,
        shortcutsPreference: { actionKeyBindings: {} },
        longPressPlaybackRate: 15,
        seekSeconds: 5,
        highSpeedSeekSeconds: 30,
        percentageSeek: 10,
      })
      const ctx = usePlayerProvide({ rootRef: root, playerElementRef: shallowRef(null) }, props, () => {})
      ctx.statistics.visible.value = true
      return { root, statistics: ctx.statistics }
    },
    template: `
      <div ref="root">
        <Button @click="statistics.toggleVisible">打开 Statistics</Button>
        <Statistics />
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '统计信息' })

Default.test('closes from the sole icon button in the upper right', async ({ canvasElement }) => {
  const page = within(document.body)
  const dialog = await page.findByRole('dialog', { name: 'Statistics' })
  const close = within(dialog).getByRole('button', { name: '关闭' })
  const heading = within(dialog).getByRole('heading', { name: 'Statistics' })
  await expect(within(dialog).getAllByRole('button')).toHaveLength(1)
  await expect(close).toHaveTextContent(/^$/)
  await waitFor(() => {
    expect(close.getBoundingClientRect().top).toBeLessThan(heading.getBoundingClientRect().bottom)
    expect(close.getBoundingClientRect().right).toBeGreaterThan(heading.getBoundingClientRect().right - 20)
  })
  await userEvent.click(close)
  await waitFor(() => expect(page.queryByRole('dialog', { name: 'Statistics' })).not.toBeInTheDocument())

  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开 Statistics' }))
  const reopened = await page.findByRole('dialog', { name: 'Statistics' })
  within(reopened).getByRole('button', { name: '关闭' }).focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(page.queryByRole('dialog', { name: 'Statistics' })).not.toBeInTheDocument())
})
