import { expect, userEvent, waitFor, within } from 'storybook/test'
import { onUnmounted } from 'vue'
import { offlineTasksOpen } from '@/components/OfflineTasks/runtime'
import { uploads } from '@/uploads/runtime'
import preview from '../../.storybook/preview'
import TaskEntryDock from './TaskEntryDock'

const meta = preview.meta({
  title: 'App/TaskEntryDock',
  component: TaskEntryDock,
  tags: ['autodocs', 'test'],
  parameters: { docs: { description: { component: '网盘页面右下角的任务入口。离线下载和上传共用定位与底部导航避让，任务窗口打开时收起入口。' } } },
  render: () => ({
    components: { TaskEntryDock },
    setup() {
      const previous = { offline: offlineTasksOpen.value, upload: uploads.open.value, tasks: uploads.tasks.value, scanning: uploads.scanning.value }
      offlineTasksOpen.value = false
      uploads.open.value = false
      uploads.tasks.value = []
      uploads.scanning.value = null
      onUnmounted(() => {
        offlineTasksOpen.value = previous.offline
        uploads.open.value = previous.upload
        uploads.tasks.value = previous.tasks
        uploads.scanning.value = previous.scanning
      })
      return { offlineTasksOpen, uploadOpen: uploads.open }
    },
    template: `<div class="min-h-80 p-6">
      <TaskEntryDock />
      <div v-if="offlineTasksOpen || uploadOpen" role="status" class="flex items-center gap-3">
        {{ offlineTasksOpen ? '离线下载任务已打开' : '上传任务已打开' }}
        <button type="button" class="btn btn-sm" @click="offlineTasksOpen = false; uploadOpen = false">收起任务窗口</button>
      </div>
    </div>`,
  }),
})
export const Default = meta.story({})

Default.test('两个入口不重叠，打开及收起任务窗口后恢复入口', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const offline = canvas.getByRole('button', { name: '打开离线下载任务' })
  const upload = canvas.getByRole('button', { name: '打开上传任务' })
  const first = offline.getBoundingClientRect()
  const second = upload.getBoundingClientRect()
  await expect(first.bottom).toBeLessThan(second.top)
  await expect(second.right).toBeLessThanOrEqual(window.innerWidth)
  const clearance = window.innerWidth < 640 ? 72 : 16
  await expect(window.innerHeight - second.bottom).toBeGreaterThanOrEqual(clearance)
  await userEvent.click(offline)
  await expect(canvas.getByRole('status')).toHaveTextContent('离线下载任务已打开')
  await expect(canvas.queryByRole('button', { name: '打开上传任务' })).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '收起任务窗口' }))
  await waitFor(() => expect(canvas.getByRole('button', { name: '打开离线下载任务' })).toBeVisible())
  await userEvent.click(canvas.getByRole('button', { name: '打开上传任务' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('上传任务已打开')
})
