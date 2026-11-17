import { expect, userEvent, within } from 'storybook/test'
import { ref } from 'vue'
import PlayerControlSurface from '@/components/XPlayer/components/Controls/PlayerControlSurface'
import preview from '../../../.storybook/preview'
import OfflineTaskButton from './OfflineTaskButton'

const meta = preview.meta({
  title: 'App/OfflineTaskButton',
  component: OfflineTaskButton,
  tags: ['autodocs', 'test'],
  args: { player: false },
  parameters: { docs: { description: { component: '离线任务的常驻入口。沿用上传任务的浮动和播放器按钮形式，不将页内任务数显示为全局徽标。' } } },
  render: args => ({
    components: { OfflineTaskButton, PlayerControlSurface },
    setup: () => ({ args, opened: ref(false) }),
    template: `
      <div class="flex min-h-64 items-center justify-center gap-4 p-8">
        <PlayerControlSurface v-if="args.player" size="sm">
          <OfflineTaskButton v-bind="args" @open="opened = true" />
        </PlayerControlSurface>
        <OfflineTaskButton v-else v-bind="args" @open="opened = true" />
        <output>{{ opened ? "已打开离线任务" : "尚未打开" }}</output>
      </div>
    `,
  }),
})
export const Default = meta.story({})
export const Player = meta.story({
  args: { player: true },
  decorators: [() => ({ template: '<div class="rounded-2xl bg-neutral p-8"><story /></div>' })],
})

Default.test('通过键盘打开离线任务，不依赖当前目录', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const button = canvas.getByRole('button', { name: '打开离线任务' })
  await expect(button).toBeEnabled()
  await expect(button.textContent?.trim()).toBe('')
  button.focus()
  await expect(button).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByRole('status')).toHaveTextContent('已打开离线任务')
})

Player.test('播放器入口独立打开离线任务', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '打开离线任务' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('已打开离线任务')
})
