import type { UploadTask } from '@/uploads/queue'
import { expect, userEvent, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'
import UploadPanel from './UploadPanel.vue'

const tasks: UploadTask[] = [
  { id: 'directory', batch: 'batch', path: '旅行', name: '旅行', target: '42', destination: '根目录 / 旅行', size: 0, directory: true, status: 'paused', completed: 0, speed: 0 },
  { id: 'first', batch: 'batch', path: '旅行/video.mp4', name: 'video.mp4', target: '42', destination: '根目录 / 旅行', cid: '43', size: 104857600, directory: false, status: 'uploading', completed: 52428800, speed: 1048576 },
  { id: 'second', batch: 'batch', path: '旅行/a.txt', name: 'a (1).txt', target: '42', destination: '根目录 / 旅行', cid: '43', size: 3, sha1: 'saved', directory: false, status: 'needs-file', completed: 0, speed: 0 },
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
      const recovery = ref<{ batch: string } | null>(null)
      const pause = (id?: string) => {
        records.value.forEach((task) => {
          if (task.status === 'uploading' && (!id || task.id === id))
            task.status = 'paused'
        })
        action.value = '已暂停'
      }
      return { records, action, pause, recovery }
    },
    template: '<div class="mx-auto max-w-xl p-4"><UploadPanel :tasks="records" :recovery="recovery" destination="根目录 / 新目录" @pause="pause" @resume="action = \'已继续\'" @reselect="id => { recovery = { batch: id }; action = \'重新选择原文件\' }" @cancel="action = \'已取消\'" @clear="action = \'记录已清除\'" /><output aria-live="polite">{{ action }}</output></div>',
  }),
})
Transfer.test('pauses a file and offers recovery for a missing local file', async ({ canvasElement }) => {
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
  await userEvent.click(canvas.getByRole('button', { name: '恢复 旅行' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('重新选择原文件')
  const recovery = within(canvas.getByRole('group', { name: '恢复上传：旅行' }))
  await expect(recovery.getByRole('button', { name: '选择原文件' })).toHaveFocus()
  await expect(recovery.getByText('根目录 / 旅行')).toBeVisible()
})
Transfer.test('confirms batch cancellation and keeps completed results accessible', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '取消 旅行 的未完成任务' }))
  await expect(canvas.getByText('已完成文件将保留在网盘。')).toBeVisible()
  await expect(canvas.getByRole('status')).toHaveTextContent('尚未操作')
  await userEvent.click(canvas.getByRole('button', { name: '确认取消' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('已取消')
  await userEvent.click(canvas.getByRole('tab', { name: /已结束/ }))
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
  await expect(canvas.getByRole('button', { name: '恢复 example.zip' })).toBeVisible()
})

Unfinished.test('shows the file problem without expanding a single-file batch', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByText('本地文件访问已中断，选择原文件后可继续。')).toBeVisible()
  await expect(canvas.queryByRole('button', { name: '展开 example.zip' })).not.toBeInTheDocument()
  await expect(canvas.getByRole('progressbar', { name: '数据传输进度' })).toHaveAttribute('value', '100')
})

Timing.test('excludes finished history from the current transfer progress', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('progressbar', { name: '数据传输进度' })).toHaveAttribute('value', '33')
  await expect(canvas.getByText('0 / 1 个文件已完成', { exact: true })).toBeVisible()
  await expect(canvas.getByText('当前任务')).toBeVisible()
})

export const Verifying = meta.story({
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { UploadPanel },
    setup() {
      const records = [{ id: 'restore', batch: 'restore', path: 'example.zip', name: 'example.zip', target: '0', destination: '根目录', size: 100, completed: 0, speed: 0, directory: false, status: 'needs-file' as const, sha1: 'saved' }]
      const recovery = ref<{ batch: string, result?: string, progress?: { name: string, completed: number, total: number } }>({ batch: 'restore', progress: { name: 'example.zip', completed: 50, total: 100 } })
      const stop = () => recovery.value = { batch: 'restore', result: '已停止校验，原任务保留。' }
      return { records, recovery, stop }
    },
    template: '<div class="mx-auto max-w-xl p-4"><UploadPanel :tasks="records" :recovery="recovery" :busy="!!recovery.progress" @cancel-recovery="stop" /></div>',
  }),
})
Verifying.test('keeps verification progress visible and allows stopping while other actions are busy', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const recovery = within(canvas.getByRole('group', { name: '恢复上传：example.zip' }))
  await expect(recovery.getByRole('progressbar', { name: '校验原文件' })).toHaveAttribute('value', '50')
  await expect(recovery.getByRole('button', { name: '选择原文件' })).toBeDisabled()
  await userEvent.click(recovery.getByRole('button', { name: '停止校验' }))
  await expect(recovery.getByRole('status')).toHaveTextContent('已停止校验，原任务保留。')
  await expect(recovery.getByRole('button', { name: '选择原文件' })).toBeEnabled()
})
