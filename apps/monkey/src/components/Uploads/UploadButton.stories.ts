import type { UploadTask } from '@/uploads/queue'
import { expect, userEvent, within } from 'storybook/test'
import { ref } from 'vue'
import PlayerControlSurface from '@/components/XPlayer/components/Controls/PlayerControlSurface'
import preview from '../../../.storybook/preview'
import UploadButton from './UploadButton'

const tasks: UploadTask[] = ['uploading', 'needs-file', 'completed'].map((status, index) => ({
  id: String(index),
  batch: 'batch',
  path: `${index}.txt`,
  name: `${index}.txt`,
  target: '0',
  size: 100,
  directory: false,
  status: status as UploadTask['status'],
  completed: index === 2 ? 100 : 50,
  speed: 0,
}))
const meta = preview.meta({
  title: 'App/UploadButton',
  component: UploadButton,
  tags: ['autodocs', 'test'],
  args: { tasks: [] },
  render: args => ({
    components: { UploadButton, PlayerControlSurface },
    setup: () => ({ args, opened: ref(false) }),
    template: `
      <div class="flex min-h-64 items-center justify-center gap-4 p-8">
        <PlayerControlSurface v-if="args.player" size="sm">
          <UploadButton v-bind="args" @open="opened = true" />
        </PlayerControlSurface>
        <UploadButton v-else v-bind="args" @open="opened = true" />
        <output>{{ opened ? "已打开上传任务" : "尚未打开" }}</output>
      </div>
    `,
  }),
})
export const Default = meta.story({})
export const Tasks = meta.story({ args: { tasks } })
export const Player = meta.story({
  args: { tasks, player: true },
  decorators: [() => ({ template: '<div class="rounded-2xl bg-neutral p-8"><story /></div>' })],
})
export const Scanning = meta.story({ args: { scanning: { files: 12, folders: 2 } } })
Default.test('opens uploads even when no tasks exist', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const button = canvas.getByRole('button', { name: '打开上传任务' })
  await expect(button.textContent?.trim()).toBe('')
  const surface = button.parentElement
  if (!surface)
    throw new Error('Upload button surface was not rendered')
  await expect(surface.getBoundingClientRect().width).toBeLessThanOrEqual(button.getBoundingClientRect().width + 4)
  await userEvent.click(button)
  await expect(canvas.getByRole('status')).toHaveTextContent('已打开上传任务')
})
Tasks.test('shows an unfinished count and a status summary on hover', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const button = canvas.getByRole('button', { name: '打开上传任务' })
  await expect(button.textContent?.trim()).toBe('2')
  await userEvent.hover(button)
  const tooltip = await within(canvasElement.ownerDocument.body).findByRole('tooltip')
  await expect(tooltip).toHaveTextContent('进行中 1')
  await expect(tooltip).toHaveTextContent('待处理 1')
  await expect(tooltip).toHaveTextContent('已完成 1')
  await userEvent.unhover(button)
})

Player.test('播放器小号入口保留任务徽标并打开上传任务', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const button = canvas.getByRole('button', { name: '打开上传任务' })
  await expect(within(button).getByText('2')).toBeVisible()
  await userEvent.click(button)
  await expect(canvas.getByRole('status')).toHaveTextContent('已打开上传任务')
})
