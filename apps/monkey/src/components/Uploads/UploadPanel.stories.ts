import type { UploadTask } from '@/uploads/queue'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'
import UploadPanel from './UploadPanel'

const tasks: UploadTask[] = [
  { id: 'directory', batch: 'batch', path: '旅行', name: '旅行', target: '42', destination: '根目录 / 旅行', size: 0, directory: true, status: 'paused', completed: 0, speed: 0 },
  { id: 'first', batch: 'batch', path: '旅行/video.mp4', name: 'video.mp4', target: '42', destination: '根目录 / 旅行', cid: '43', size: 104857600, directory: false, status: 'uploading', completed: 52428800, speed: 1048576 },
  { id: 'second', batch: 'batch', path: '旅行/a.txt', name: 'a (1).txt', target: '42', destination: '根目录 / 旅行', cid: '43', size: 3, sha1: 'saved', directory: false, status: 'needs-permission', completed: 0, speed: 0 },
  { id: 'third', batch: 'other', path: '报告.pdf', name: '报告 (1).pdf', target: '50', destination: '根目录 / 工作', cid: '50', size: 300, directory: false, status: 'completed', instant: true, completed: 300, speed: 0 },
  { id: 'failed', batch: 'batch', path: '旅行/failed.txt', name: 'failed.txt', target: '42', size: 100, directory: false, status: 'failed', completed: 0, speed: 0 },
]
const meta = preview.meta({
  title: 'App/UploadPanel',
  component: UploadPanel,
  tags: ['autodocs', 'test'],
  args: { tasks: [], busy: false, error: '' },
  render: args => ({ components: { UploadPanel }, setup: () => ({ args }), template: '<UploadPanel v-bind="args" />' }),
})
export const Default = meta.story({})
export const Completed = meta.story({
  args: {
    onOpen: fn(),
    tasks: [
      { id: 'archive', batch: 'archive', path: '加密示例.zip', name: '加密示例 (1).zip', target: '42', destination: '根目录 / 云下载', size: 307, completed: 307, speed: 0, directory: false, status: 'completed', instant: true },
      { id: 'document', batch: 'document', createdAt: new Date('2023-01-01T14:30:00').getTime(), path: '旅行照片与行程整理.pdf', name: '旅行照片与行程整理.pdf', target: '42', destination: '根目录 / 云下载', size: 2400000, completed: 2400000, speed: 0, directory: false, status: 'completed' },
      { id: 'itinerary', batch: 'document', createdAt: new Date('2023-01-01T14:30:00').getTime(), path: '行程.txt', name: '行程.txt', target: '42', destination: '根目录 / 云下载', size: 100, completed: 100, speed: 0, directory: false, status: 'completed' },
    ],
  },
  render: args => ({ components: { UploadPanel }, setup: () => ({ args }), template: '<div class="mx-auto w-full max-w-sm"><UploadPanel v-bind="args" /></div>' }),
})
Completed.test('keeps cleanup after the records and completed cards compact', async ({ canvasElement, args }) => {
  const canvas = within(canvasElement)
  expect(canvas.queryAllByRole('button', { name: '打开目录' })).toHaveLength(0)
  const clear = canvas.getByRole('button', { name: '清空记录' }).getBoundingClientRect()
  const tabs = canvas.getByRole('tablist').getBoundingClientRect()
  expect(Math.abs(clear.right - tabs.right)).toBeLessThanOrEqual(1)
  expect(canvas.getByText('共 3 条记录')).toBeVisible()
  expect(canvas.getAllByRole('article')[0].getBoundingClientRect().top - tabs.bottom).toBeLessThanOrEqual(16)
  for (const card of canvas.getAllByRole('article')) {
    const bounds = card.getBoundingClientRect()
    expect(clear.top).toBeGreaterThanOrEqual(bounds.bottom)
    const destination = within(card).getByRole('button', { name: '根目录/云下载' })
    await userEvent.click(destination)
    expect(args.onOpen).toHaveBeenLastCalledWith('42')
    expect(bounds.height).toBeLessThan(100)
    expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth)
  }
  await expect(canvas.queryByText(/已完成 \d+\/\d+|本批上传完成/)).not.toBeInTheDocument()
  const title = canvas.getByRole('button', { name: '展开 旅行照片与行程整理.pdf 等 2 项' })
  await expect(title).toHaveTextContent('旅行照片与行程整理.pdf 等 2 项')
  title.focus()
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByRole('button', { name: '收起 旅行照片与行程整理.pdf 等 2 项' })).toHaveAttribute('aria-expanded', 'true')
  await expect(canvas.getByText('行程.txt', { exact: true })).toBeVisible()
})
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
      const retry = (id?: string) => {
        records.value.forEach((task) => {
          if (task.status === 'failed' && (!id || task.id === id))
            task.status = 'queued'
        })
      }
      const clear = (status: 'completed' | 'failed' | 'cancelled') => {
        records.value = records.value.filter(task => task.status !== status)
        action.value = '记录已清除'
      }
      return { records, action, pause, retry, clear }
    },
    template: '<div class="mx-auto max-w-xl p-4"><UploadPanel :tasks="records" @pause="pause" @retry="retry" @resume="action = \'已继续\'" @authorize="action = \'已请求授权\'" @cancel="action = \'已取消\'" @clear="clear" /><output aria-live="polite">{{ action }}</output></div>',
  }),
})
Transfer.test('pauses a file and requests source permission without selecting files', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.queryByRole('heading', { name: '任务列表' })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('button', { name: '选择文件' })).not.toBeInTheDocument()
  await expect(canvas.getByRole('button', { name: '根目录/旅行' })).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '展开 旅行' }))
  await userEvent.click(canvas.getByRole('button', { name: '暂停 video.mp4' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('已暂停')
  canvas.getByRole('button', { name: '继续 video.mp4' }).focus()
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByRole('status')).toHaveTextContent('已继续')
  await expect(canvas.getByRole('tab', { name: '进行中 3' })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.queryByRole('tab', { name: /需要处理/ })).not.toBeInTheDocument()
  await expect(canvas.getByText('a (1).txt', { exact: true })).toBeVisible()
  await expect(canvas.queryByText('failed.txt', { exact: true })).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '继续上传 a (1).txt' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('已请求授权')
  await expect(canvas.queryByRole('button', { name: /选择原文件/ })).not.toBeInTheDocument()
  canvas.getByRole('tab', { name: '进行中 3' }).focus()
  await userEvent.keyboard('{ArrowRight}')
  await expect(canvas.getByRole('tab', { name: '已完成 1' })).toHaveFocus()
  await expect(canvas.getByRole('tab', { name: '已完成 1' })).toHaveAttribute('aria-selected', 'true')
})

Transfer.test('requires confirmation before clearing failed uploads without removing other categories', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('tab', { name: '已失败 1' }))
  const failed = canvas.getByRole('tab', { name: '已失败 1' })
  const status = canvas.getByRole('status')
  await userEvent.click(canvas.getByRole('button', { name: '清空记录' }))
  const dialog = within(await body.findByRole('dialog', { name: '清空上传任务记录' }))
  await waitFor(() => expect(dialog.getByText('确定清空所有已失败的上传任务记录吗？')).toBeVisible())
  await expect(dialog.getByText('此操作不会删除网盘中的文件。')).toBeVisible()
  await expect(failed).toHaveTextContent('已失败 1')
  await expect(status).toHaveTextContent('尚未操作')
  await userEvent.click(dialog.getByRole('button', { name: '取消' }))
  await waitFor(() => expect(body.queryByRole('dialog', { name: '清空上传任务记录' })).not.toBeInTheDocument())
  await expect(failed).toHaveTextContent('已失败 1')
  await expect(status).toHaveTextContent('尚未操作')
  await userEvent.click(canvas.getByRole('button', { name: '清空记录' }))
  await body.findByRole('dialog', { name: '清空上传任务记录' })
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(body.queryByRole('dialog', { name: '清空上传任务记录' })).not.toBeInTheDocument())
  await expect(failed).toHaveTextContent('已失败 1')
  await expect(status).toHaveTextContent('尚未操作')
  await userEvent.click(canvas.getByRole('button', { name: '清空记录' }))
  await userEvent.click(within(await body.findByRole('dialog', { name: '清空上传任务记录' })).getByRole('button', { name: '确认清空' }))
  await waitFor(() => expect(body.queryByRole('dialog', { name: '清空上传任务记录' })).not.toBeInTheDocument())
  await expect(canvas.getByRole('tab', { name: '已失败 0' })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getByText('暂无已失败')).toBeVisible()
  await expect(canvas.getByRole('tab', { name: '已完成 1' })).toBeVisible()
  await expect(canvas.getByRole('tab', { name: '进行中 3' })).toBeVisible()
})
Transfer.test('confirms batch cancellation and keeps completed results accessible', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '取消 旅行 当前分类的任务' }))
  await expect(canvas.getByText('已完成文件将保留在网盘。')).toBeVisible()
  await expect(canvas.getByRole('status')).toHaveTextContent('尚未操作')
  await userEvent.click(canvas.getByRole('button', { name: '确认取消' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('已取消')
  await userEvent.click(canvas.getByRole('tab', { name: /已完成/ }))
  await expect(canvas.getByRole('button', { name: '根目录/工作' })).toBeVisible()
  await expect(canvas.getByText('已完成 · 秒传')).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '清空记录' }))
  const dialog = within(await body.findByRole('dialog', { name: '清空上传任务记录' }))
  await waitFor(() => expect(dialog.getByText('确定清空所有已完成的上传任务记录吗？')).toBeVisible())
  await userEvent.click(dialog.getByRole('button', { name: '确认清空' }))
  await waitFor(() => expect(body.queryByRole('dialog', { name: '清空上传任务记录' })).not.toBeInTheDocument())
  await expect(canvas.getByRole('status')).toHaveTextContent('记录已清除')
  await expect(canvas.getByRole('tab', { name: '已完成 0' })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getByRole('tab', { name: '进行中 3' })).toBeVisible()
  await expect(canvas.getByRole('tab', { name: '已失败 1' })).toBeVisible()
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
  render: () => ({
    components: { UploadPanel },
    setup() {
      const records = ref<UploadTask[]>([
        { id: 'live', batch: 'live', path: 'video.mp4', name: 'video.mp4', target: '42', size: 180000000, completed: 60000000, speed: 1000000, samples: 2, directory: false, status: 'uploading' },
        { id: 'history', batch: 'history', path: 'old.zip', name: 'old.zip', target: '42', size: 1800000000, completed: 1800000000, speed: 0, directory: false, status: 'completed' },
        { id: 'cancelled', batch: 'cancelled', path: 'old.mp4', name: 'old.mp4', target: '42', size: 3000000000, completed: 0, speed: 0, directory: false, status: 'cancelled' },
      ])
      const clear = (status: 'completed' | 'failed' | 'cancelled') => records.value = records.value.filter(task => task.status !== status)
      return { records, clear }
    },
    template: '<UploadPanel :tasks="records" @clear="clear" />',
  }),
})
export const Unfinished = meta.story({
  args: { tasks: [
    { id: 'restore', batch: 'restore', path: 'example.zip', name: 'example.zip', target: '0', destination: '根目录', size: 307, completed: 307, speed: 0, directory: false, status: 'needs-file', sha1: 'saved' },
  ] },
})
Unfinished.test('does not present transferred bytes as a completed upload', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByText('本地来源不可用', { exact: true })).toBeVisible()
  await expect(canvas.getByRole('tab', { name: '已完成 0' })).toBeVisible()
  await expect(canvas.queryByText('100%', { exact: true })).not.toBeInTheDocument()
})

Unfinished.test('opens the category that contains restored tasks', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('tab', { name: '进行中 1' })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getByRole('button', { name: '取消 example.zip' })).toBeVisible()
})

Unfinished.test('shows the file problem without expanding a single-file batch', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByText('未保存可恢复的本地来源，无法继续此任务。')).toBeVisible()
  await expect(canvas.queryByRole('button', { name: '展开 example.zip' })).not.toBeInTheDocument()
})

Timing.test('shows file progress without an aggregate task card', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.queryByText('当前任务', { exact: true })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('progressbar', { name: '数据传输进度' })).not.toBeInTheDocument()
  await expect(canvas.getByRole('progressbar', { name: '上传中 video.mp4' })).toHaveAttribute('value', '60000000')
  await expect(canvas.getByRole('button', { name: '暂停 video.mp4' })).toBeVisible()
})

Timing.test('separates completed and cancelled uploads with keyboard navigation', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await expect(canvas.queryByRole('button', { name: /清空|清除.*记录/ })).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('tab', { name: '已完成 1' }))
  await expect(canvas.getByRole('button', { name: '清空记录' })).toBeVisible()
  await expect(canvas.getByText('old.zip', { exact: true })).toBeVisible()
  await expect(canvas.queryByText('old.mp4', { exact: true })).not.toBeInTheDocument()
  await expect(canvas.queryByText('video.mp4', { exact: true })).not.toBeInTheDocument()
  await userEvent.keyboard('{ArrowRight}')
  await expect(canvas.getByRole('tab', { name: '已失败 0' })).toHaveFocus()
  await expect(canvas.getByText('暂无已失败')).toBeVisible()
  await userEvent.keyboard('{ArrowRight}')
  await expect(canvas.getByRole('tab', { name: '已取消 1' })).toHaveFocus()
  await expect(canvas.getByRole('tab', { name: '已取消 1' })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getByRole('button', { name: '清空记录' })).toBeVisible()
  await expect(canvas.getByText('old.mp4', { exact: true })).toBeVisible()
  await expect(canvas.queryByText('old.zip', { exact: true })).not.toBeInTheDocument()
  await expect(canvas.queryByText('video.mp4', { exact: true })).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '清空记录' }))
  const dialog = within(await body.findByRole('dialog', { name: '清空上传任务记录' }))
  await waitFor(() => expect(dialog.getByText('确定清空所有已取消的上传任务记录吗？')).toBeVisible())
  await userEvent.click(dialog.getByRole('button', { name: '确认清空' }))
  await waitFor(() => expect(body.queryByRole('dialog', { name: '清空上传任务记录' })).not.toBeInTheDocument())
  await expect(canvas.getByRole('tab', { name: '已取消 0' })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getByText('暂无已取消')).toBeVisible()
  canvas.getByRole('tab', { name: '已取消 0' }).focus()
  await userEvent.keyboard('{ArrowRight}')
  await expect(canvas.getByRole('tab', { name: '进行中 1' })).toHaveFocus()
  await expect(canvas.getByTitle('video.mp4', { exact: true })).toBeVisible()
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
  await expect(canvas.getByRole('progressbar', { name: '校验中 example.zip' })).toHaveAttribute('value', '50')
  await expect(canvas.queryByRole('button', { name: /选择原文件/ })).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '暂停 example.zip' }))
  await expect(canvas.getByRole('button', { name: '继续 example.zip' })).toBeVisible()
})

Transfer.test('shows failed uploads separately and returns retried files to ongoing uploads', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('tab', { name: '已失败 1' }))
  await userEvent.click(canvas.getByRole('button', { name: '展开 旅行' }))
  await expect(canvas.getByText('failed.txt', { exact: true })).toBeVisible()
  await expect(within(canvas.getByRole('tabpanel')).getByText('已失败', { exact: true })).toBeVisible()
  await expect(canvas.queryByRole('button', { name: '全部暂停' })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('button', { name: '暂停本分类任务' })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('button', { name: /继续上传/ })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('progressbar')).not.toBeInTheDocument()
  await expect(canvas.queryByText('video.mp4', { exact: true })).not.toBeInTheDocument()
  await expect(canvas.queryByText('a (1).txt', { exact: true })).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '重试' }))
  await expect(canvas.getByRole('tab', { name: '已失败 0' })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getByText('暂无已失败')).toBeVisible()
  await userEvent.click(canvas.getByRole('tab', { name: '进行中 4' }))
  await expect(canvas.getByText('failed.txt', { exact: true })).toBeVisible()
  await expect(canvas.getByText('排队中', { exact: true })).toBeVisible()
})

export const Permissions = meta.story({
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { UploadPanel },
    setup() {
      const records: UploadTask[] = ['a.txt', 'b.txt'].map(name => ({ id: name, batch: 'files', path: name, name, target: '0', size: 3, directory: false, status: 'needs-permission', completed: 0, speed: 0, origin: { id: name, name: name === 'a.txt' ? '旅行照片与视频归档_2026_多个来源分别授权_超长本地目录名称' : name } }))
      const action = ref('尚未授权')
      const authorize = (_batch: string, id: string) => action.value = `已请求 ${id} 的授权`
      return { records, action, authorize }
    },
    template: '<UploadPanel :tasks="records" @authorize="authorize" /><output>{{ action }}</output>',
  }),
})
Permissions.test('allows choosing a local source to authorize independently', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '继续上传 b.txt' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('已请求 b.txt 的授权')
  await expect(canvas.getByRole('button', { name: '继续上传 旅行照片与视频归档_2026_多个来源分别授权_超长本地目录名称' })).toBeVisible()
})

export const Unconfirmed = meta.story({
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { UploadPanel },
    setup() {
      const records: UploadTask[] = [{ id: 'pending', batch: 'pending', path: 'result.zip', name: 'result.zip', target: '0', size: 100, directory: false, status: 'failed', completed: 100, speed: 0, uncertain: true, remedy: 'check', restartable: true }]
      const action = ref('尚未操作')
      const restart = (_id: string, acknowledged: boolean) => action.value = acknowledged ? '已确认重新上传' : '缺少确认'
      return { records, action, restart }
    },
    template: '<UploadPanel :tasks="records" @restart="restart" @forget="action = \'已停止核对\'" @retry="action = \'已核对结果\'" /><output>{{ action }}</output>',
  }),
})
Unconfirmed.test('requires acknowledgement before restarting an unconfirmed upload', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByText('上传结果待确认', { exact: true })).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '核对结果' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('已核对结果')
  await userEvent.click(canvas.getByRole('button', { name: '重新上传' }))
  await expect(canvas.getByText(/网盘中可能已有文件/)).toBeVisible()
  await expect(canvas.getByRole('status')).toHaveTextContent('已核对结果')
  await userEvent.click(canvas.getByRole('button', { name: '确认重新上传' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('已确认重新上传')
})
Unconfirmed.test('allows explicitly ending tracking without claiming the remote file was deleted', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '不再核对' }))
  await expect(canvas.getByText(/不会删除网盘文件/)).toBeVisible()
  await expect(canvas.getByRole('status')).toHaveTextContent('尚未操作')
  await userEvent.click(canvas.getByRole('button', { name: '确认不再核对' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('已停止核对')
})
