import type { UploadEntry } from '@/uploads/queue'
import { useModal } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { h, ref, shallowRef, watch } from 'vue'
import preview from '../../../.storybook/preview'
import UploadDialog from './UploadDialog'
import UploadPanel from './UploadPanel'
import UploadWindow from './UploadWindow'

const meta = preview.meta({
  title: 'App/UploadDialog',
  component: UploadDialog,
  tags: ['autodocs', 'test'],
  args: { open: false },
  parameters: { docs: { description: { component: '选择文件或文件夹和上传目录，点击上传后创建任务。取消会清除待上传内容。' } } },
  render: args => ({
    components: { UploadDialog },
    setup() {
      const open = ref(args.open)
      watch(() => args.open, value => open.value = value)
      return { args, open }
    },
    template: '<button type="button" class="btn" @click="open = true">开始上传</button><UploadDialog v-bind="args" v-model:open="open" />',
  }),
})

export const Default = meta.story({})
export const Open = meta.story({ args: { open: true, destination: '根目录 / 工作' } })
export const Selected = meta.story({
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { UploadDialog },
    setup() {
      const open = ref(true)
      const entries: UploadEntry[] = [
        { path: '旅行' },
        { path: '旅行/照片.jpg', file: new File(['fixture'], '照片.jpg') },
        { path: '报告.txt', file: new File(['fixture'], '报告.txt') },
      ]
      return { open, entries }
    },
    template: '<UploadDialog v-model:open="open" :entries="entries" destination="根目录 / 工作资料 / 上传归档" custom-target />',
  }),
})

Selected.test('groups upload contents below the drop area and keeps follow beside the destination heading', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const body = within(canvasElement.ownerDocument.body)
  try {
    for (const [width, height] of [[1024, 820], [390, 844]]) {
      await page.viewport(width, height)
      const dialog = await body.findByRole('dialog', { name: '上传' })
      await waitFor(() => expect(dialog).toBeVisible())
      const upload = within(dialog)
      expect(upload.queryByText('已指定位置')).not.toBeInTheDocument()
      expect(upload.queryByText(/^已选择/)).not.toBeInTheDocument()
      const contents = upload.getByRole('region', { name: '上传内容' })
      const destination = upload.getByRole('heading', { name: '上传到' })
      const follow = upload.getByRole('button', { name: '跟随当前目录' })
      await expect(within(contents).getByLabelText('旅行')).toBeVisible()
      await expect(within(contents).getByLabelText('报告.txt')).toBeVisible()
      expect(contents.getBoundingClientRect().top).toBeGreaterThan(upload.getByRole('button', { name: '选择文件' }).getBoundingClientRect().bottom)
      expect(contents.getBoundingClientRect().bottom).toBeLessThanOrEqual(destination.getBoundingClientRect().top)
      expect(follow.getBoundingClientRect().left).toBeGreaterThan(destination.getBoundingClientRect().right)
      expect(Math.abs((follow.getBoundingClientRect().top + follow.getBoundingClientRect().height / 2) - (destination.getBoundingClientRect().top + destination.getBoundingClientRect().height / 2))).toBeLessThanOrEqual(1)
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

export const FromTasks = meta.story({
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { UploadDialog, UploadWindow, UploadPanel },
    setup() {
      const modal = useModal()
      const open = ref(true)
      const upload = ref(false)
      const entries = shallowRef<UploadEntry[]>([])
      const destination = ref('根目录 / 工作')
      const outcome = ref('尚未提交')
      const choose = () => entries.value = [{ path: '报告.txt', file: new File(['fixture'], '报告.txt') }]
      const start = () => {
        entries.value = []
        upload.value = true
      }
      const target = async () => {
        if (await modal.confirm({ title: '上传到', content: () => h('p', '根目录 / 归档'), confirmText: '上传到此目录', cancelText: '取消' }))
          destination.value = '根目录 / 归档'
      }
      const submit = () => {
        outcome.value = `已提交 ${entries.value.length} 个文件到 ${destination.value}`
        upload.value = false
      }
      return { open, upload, entries, destination, outcome, choose, target, start, submit }
    },
    template: '<output>{{ outcome }}</output><UploadWindow v-model:open="open" @upload="start"><UploadPanel :tasks="[]" /></UploadWindow><UploadDialog v-model:open="upload" :entries="entries" :destination="destination" @files="choose" @target="target" @submit="submit" />',
  }),
})

FromTasks.test('opens upload before close, restores nested dialogs and submits only on confirmation', async ({ canvasElement }) => {
  const body = within(canvasElement.ownerDocument.body)
  const start = body.getByRole('button', { name: '上传' })
  const close = body.getByRole('button', { name: '收起上传任务' })
  expect(start.getBoundingClientRect().right).toBeLessThanOrEqual(close.getBoundingClientRect().left)
  await expect(body.queryByRole('heading', { name: '任务列表' })).not.toBeInTheDocument()
  await expect(body.queryByText('拖入文件或文件夹')).not.toBeInTheDocument()
  await userEvent.click(start)
  let upload = within(await body.findByRole('dialog', { name: '上传' }))
  await expect(upload.getByRole('button', { name: '上传' })).toBeDisabled()
  await userEvent.click(upload.getByRole('button', { name: '选择文件' }))
  await waitFor(() => expect(upload.getByLabelText('报告.txt')).toBeVisible())
  await userEvent.click(upload.getByRole('button', { name: '选择上传目录，当前：工作' }))
  const target = within(await body.findByRole('dialog', { name: '上传到' }))
  await userEvent.click(target.getByRole('button', { name: '上传到此目录' }))
  await waitFor(() => expect(body.queryByRole('dialog', { name: '上传到' })).not.toBeInTheDocument())
  upload = within(await body.findByRole('dialog', { name: '上传' }))
  await waitFor(() => expect(upload.getByRole('button', { name: '选择上传目录，当前：归档' })).toBeVisible())
  await userEvent.click(upload.getByRole('button', { name: '上传' }))
  await waitFor(() => expect(body.queryByRole('dialog', { name: '上传' })).not.toBeInTheDocument())
  await waitFor(() => expect(body.getByText('暂无进行中')).toBeVisible())
  await userEvent.click(body.getByRole('button', { name: '上传' }))
  upload = within(await body.findByRole('dialog', { name: '上传' }))
  await expect(upload.queryByText('报告.txt')).not.toBeInTheDocument()
  await userEvent.click(upload.getByRole('button', { name: '取消' }))
  await waitFor(() => expect(body.queryByRole('dialog', { name: '上传' })).not.toBeInTheDocument())
  await waitFor(() => expect(body.getByRole('button', { name: '上传' })).toHaveFocus())
  await userEvent.click(body.getByRole('button', { name: '上传' }))
  await body.findByRole('dialog', { name: '上传' })
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(body.queryByRole('dialog', { name: '上传' })).not.toBeInTheDocument())
  await waitFor(() => expect(body.getByText('暂无进行中')).toBeVisible())
})

FromTasks.test('keeps the pending upload visible when switching between desktop and mobile', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(body.getByRole('button', { name: '上传' }))
  const upload = within(await body.findByRole('dialog', { name: '上传' }))
  await userEvent.click(upload.getByRole('button', { name: '选择文件' }))
  try {
    for (const [width, height] of [[390, 844], [1024, 820]]) {
      await page.viewport(width, height)
      await waitFor(() => expect(upload.getByLabelText('报告.txt')).toBeVisible())
      await expect(upload.getByRole('button', { name: '上传' })).toBeEnabled()
      await expect(upload.getByRole('button', { name: '取消' })).toBeVisible()
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})
