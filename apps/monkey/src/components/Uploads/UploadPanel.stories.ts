import type { UploadTask } from '@/uploads/queue'
import { expect, userEvent, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'
import UploadPanel from './UploadPanel.vue'

const tasks: UploadTask[] = [
  { id: 'first', batch: 'batch', path: '旅行/video.mp4', name: 'video.mp4', target: '42', cid: '43', size: 104857600, directory: false, status: 'uploading', completed: 52428800, speed: 1048576 },
  { id: 'second', batch: 'batch', path: '旅行/a.txt', name: 'a (1).txt', target: '42', cid: '43', size: 3, directory: false, status: 'needs-file', completed: 0, speed: 0 },
]
const meta = preview.meta({
  title: 'App/UploadPanel',
  component: UploadPanel,
  tags: ['autodocs', 'test'],
  args: { tasks: [], busy: false, error: '' },
  render: args => ({ components: { UploadPanel }, setup: () => ({ args }), template: '<UploadPanel v-bind="args" />' }),
})
export const Default = meta.story({})
export const Transfer = meta.story({
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { UploadPanel },
    setup() {
      const records = ref(structuredClone(tasks))
      const action = ref('尚未操作')
      const pause = (id?: string) => {
        records.value.forEach((task) => {
          if (!id || task.id === id)
            task.status = 'paused'
        })
        action.value = '已暂停'
      }
      const resume = () => action.value = '已继续'
      const reselect = () => action.value = '重新选择原文件'
      return { records, action, pause, resume, reselect }
    },
    template: '<div class="mx-auto max-w-3xl p-4"><UploadPanel :tasks="records" @pause="pause" @resume="resume" @reselect="reselect" /><output aria-live="polite">{{ action }}</output></div>',
  }),
})
Transfer.test('pauses a file and offers recovery for a missing local file', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '暂停 video.mp4' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('已暂停')
  const resume = canvas.getByRole('button', { name: '继续 video.mp4' })
  resume.focus()
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByRole('status')).toHaveTextContent('已继续')
  await userEvent.click(canvas.getByRole('button', { name: '重新选择 旅行/a.txt' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('重新选择原文件')
})
