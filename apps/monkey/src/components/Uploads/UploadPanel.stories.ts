import type { UploadTask } from '@/uploads/queue'
import { expect, userEvent, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'
import UploadPanel from './UploadPanel.vue'

const tasks: UploadTask[] = [
  { id: 'directory', batch: 'batch', path: '旅行', name: '旅行', target: '42', destination: '根目录 / 旅行', size: 0, directory: true, status: 'paused', completed: 0, speed: 0 },
  { id: 'first', batch: 'batch', path: '旅行/video.mp4', name: 'video.mp4', target: '42', destination: '根目录 / 旅行', cid: '43', size: 104857600, directory: false, status: 'uploading', completed: 52428800, speed: 1048576 },
  { id: 'second', batch: 'batch', path: '旅行/a.txt', name: 'a (1).txt', target: '42', destination: '根目录 / 旅行', cid: '43', size: 3, sha1: 'saved', directory: false, status: 'needs-permission', completed: 0, speed: 0 },
  { id: 'third', batch: 'other', path: '报告.pdf', name: '报告 (1).pdf', target: '50', destination: '根目录 / 工作', cid: '50', size: 300, directory: false, status: 'completed', instant: true, completed: 300, speed: 0 },
]
const meta = preview.meta({
  title: 'App/UploadPanel',
  component: UploadPanel,
  tags: ['autodocs', 'test'],
  args: { tasks: [], busy: false, error: '', destination: '根目录' },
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
          if (task.status === 'uploading' && (!id || task.id === id))
            task.status = 'paused'
        })
        action.value = '已暂停'
      }
      return { records, action, pause }
    },
    template: '<div class="mx-auto max-w-xl p-4"><UploadPanel :tasks="records" destination="根目录 / 新目录" @pause="pause" @resume="action = \'已继续\'" @authorize="action = \'已请求授权\'" @cancel="action = \'已取消\'" @clear="action = \'记录已清除\'" /><output aria-live="polite">{{ action }}</output></div>',
  }),
})
Transfer.test('pauses a file and requests source permission without selecting files', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByText('新增文件上传到：根目录 / 新目录')).toBeVisible()
  await expect(canvas.getByText('根目录 / 旅行')).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '展开 旅行' }))
  await userEvent.click(canvas.getByRole('button', { name: '暂停 video.mp4' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('已暂停')
  canvas.getByRole('button', { name: '继续 video.mp4' }).focus()
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByRole('status')).toHaveTextContent('已继续')
  canvas.getByRole('tab', { name: /进行中/ }).focus()
  await userEvent.keyboard('{ArrowRight}')
  await expect(canvas.getByRole('tab', { name: /需要处理/ })).toHaveFocus()
  await expect(canvas.getByRole('tab', { name: /需要处理/ })).toHaveAttribute('aria-selected', 'true')
  await userEvent.click(canvas.getByRole('button', { name: '继续上传 旅行' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('已请求授权')
  await expect(canvas.queryByRole('button', { name: /选择原文件/ })).not.toBeInTheDocument()
})
Transfer.test('confirms batch cancellation and keeps completed results accessible', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '取消 旅行 的未完成任务' }))
  await expect(canvas.getByText('已完成文件将保留在网盘。')).toBeVisible()
  await expect(canvas.getByRole('status')).toHaveTextContent('尚未操作')
  await userEvent.click(canvas.getByRole('button', { name: '确认取消' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('已取消')
  await userEvent.click(canvas.getByRole('tab', { name: /已完成/ }))
  await expect(canvas.getByText('根目录 / 工作')).toBeVisible()
  await expect(canvas.getByText('已完成 · 秒传')).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '清除已结束记录' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('记录已清除')
})

Transfer.test('confirms the descendant files before cancelling a directory', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '展开 旅行' }))
  await userEvent.click(canvas.getByRole('button', { name: '取消 旅行' }))
  await expect(canvas.getByText('已完成文件将保留在网盘。')).toBeVisible()
  await expect(canvas.getByRole('status')).toHaveTextContent('尚未操作')
  await userEvent.click(canvas.getByRole('button', { name: '确认取消' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('已取消')
})
export const Timing = meta.story({
  args: { tasks: [
    { id: 'live', batch: 'live', path: 'video.mp4', name: 'video.mp4', target: '42', size: 180000000, completed: 60000000, speed: 1000000, samples: 2, directory: false, status: 'uploading' },
    { id: 'history', batch: 'history', path: 'old.zip', name: 'old.zip', target: '42', size: 1800000000, completed: 1800000000, speed: 0, directory: false, status: 'completed' },
    { id: 'cancelled', batch: 'cancelled', path: 'old.mp4', name: 'old.mp4', target: '42', size: 3000000000, completed: 0, speed: 0, directory: false, status: 'cancelled' },
  ] },
})
Timing.test('estimates only remaining scheduled bytes after fresh transfer samples', async ({ canvasElement }) => {
  await expect(within(canvasElement).getByText('预计剩余 2 分钟')).toBeVisible()
})

export const Unfinished = meta.story({
  args: { tasks: [
    { id: 'restore', batch: 'restore', path: 'example.zip', name: 'example.zip', target: '0', destination: '根目录', size: 307, completed: 307, speed: 0, directory: false, status: 'needs-file', sha1: 'saved' },
  ] },
})
Unfinished.test('does not present transferred bytes as a completed upload', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByText('待处理', { exact: true })).toBeVisible()
  await expect(canvas.getByText('数据已传输，仍有任务未保存到网盘。')).toBeVisible()
  await expect(canvas.queryByText('100%', { exact: true })).not.toBeInTheDocument()
  await expect(canvas.getAllByText('0 / 1 个文件已完成', { exact: true })[0]).toBeVisible()
})

Unfinished.test('opens the category that contains restored tasks', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('tab', { name: '需要处理 1' })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getByRole('button', { name: '放弃 example.zip' })).toBeVisible()
})

Unfinished.test('shows the file problem without expanding a single-file batch', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByText('未保存可恢复的本地来源，无法继续此任务。')).toBeVisible()
  await expect(canvas.queryByRole('button', { name: '展开 example.zip' })).not.toBeInTheDocument()
  await expect(canvas.getByRole('progressbar', { name: '数据传输进度' })).toHaveAttribute('value', '100')
})

Timing.test('excludes finished history from the current transfer progress', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('progressbar', { name: '数据传输进度' })).toHaveAttribute('value', '33')
  await expect(canvas.getByText('0 / 1 个文件已完成', { exact: true })).toBeVisible()
  await expect(canvas.getByText('当前任务')).toBeVisible()
})

Timing.test('separates completed and cancelled uploads with keyboard navigation', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('tab', { name: '已完成 1' }))
  await expect(canvas.getByText('old.zip', { exact: true })).toBeVisible()
  await expect(canvas.queryByText('old.mp4', { exact: true })).not.toBeInTheDocument()
  await expect(canvas.queryByText('video.mp4', { exact: true })).not.toBeInTheDocument()
  await userEvent.keyboard('{ArrowRight}')
  await expect(canvas.getByRole('tab', { name: '已取消 1' })).toHaveFocus()
  await expect(canvas.getByRole('tab', { name: '已取消 1' })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getByText('old.mp4', { exact: true })).toBeVisible()
  await expect(canvas.queryByText('old.zip', { exact: true })).not.toBeInTheDocument()
  await expect(canvas.queryByText('video.mp4', { exact: true })).not.toBeInTheDocument()
  await userEvent.keyboard('{ArrowRight}')
  await expect(canvas.getByRole('tab', { name: '进行中 1' })).toHaveFocus()
  await expect(canvas.getByText('video.mp4', { exact: true })).toBeVisible()
})

export const Verifying = meta.story({
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { UploadPanel },
    setup() {
      const records = ref<UploadTask[]>([{ id: 'restore', batch: 'restore', path: 'example.zip', name: 'example.zip', target: '0', destination: '根目录', size: 100, completed: 0, preparedBytes: 50, speed: 0, directory: false, status: 'hashing', sha1: 'saved' }])
      const pause = () => records.value[0].status = 'paused'
      return { records, pause }
    },
    template: '<div class="mx-auto max-w-xl p-4"><UploadPanel :tasks="records" @pause="pause" /></div>',
  }),
})
Verifying.test('shows automatic source verification progress and allows pausing', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('progressbar', { name: '正在准备文件 example.zip' })).toHaveAttribute('value', '50')
  await expect(canvas.queryByRole('button', { name: /选择原文件/ })).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '暂停 example.zip' }))
  await expect(canvas.getByRole('button', { name: '继续 example.zip' })).toBeVisible()
})
