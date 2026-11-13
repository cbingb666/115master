import type { UploadTask } from '@/uploads/queue'
import { Input } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref, watch } from 'vue'
import preview from '../../../.storybook/preview'
import UploadDropzone from './UploadDropzone'
import UploadPanel from './UploadPanel'
import UploadWindow from './UploadWindow'

const meta = preview.meta({
  title: 'App/UploadWindow',
  component: UploadWindow,
  tags: ['autodocs', 'test'],
  args: { open: false },
  parameters: { docs: { description: { component: '桌面端右侧上传抽屉，窄屏使用底部弹层；收起后上传任务继续运行。' } } },
  render: args => ({
    components: { Input, UploadWindow },
    setup() {
      const open = ref(args.open)
      const clicks = ref(0)
      const expanded = ref(false)
      watch(() => args.open, value => open.value = value)
      return { open, clicks, expanded }
    },
    template: '<div class="min-h-96 p-4"><button type="button" class="btn" @click="open = true">查看上传</button><button type="button" class="btn ml-2" @click="clicks++">浏览文件</button><output class="mt-4 block">页面操作 {{ clicks }} 次</output><UploadWindow v-model:open="open"><p>视频.mp4 · 上传中</p><Input aria-label="筛选任务" class="mt-3" placeholder="筛选任务" /><progress aria-label="视频上传进度" class="progress progress-primary mt-4" value="50" max="100" /><button type="button" class="btn mt-3" @click="expanded = !expanded">切换任务详情</button><p v-if="expanded" class="h-[80rem]">任务详情</p><p>任务列表末尾</p></UploadWindow></div>',
  }),
})
export const Default = meta.story({})
export const Open = meta.story({ args: { open: true } })
export const Tasks = meta.story({
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { UploadWindow, UploadPanel },
    setup() {
      const open = ref(false)
      const records = ref<UploadTask[]>([
        { id: 'completed', batch: 'completed', name: '报告.txt', path: '报告.txt', target: '0', size: 1, directory: false, status: 'completed', completed: 1, speed: 0 },
      ])
      return { open, records }
    },
    template: '<button type="button" class="btn" @click="open = true">查看上传</button><UploadWindow v-model:open="open"><UploadPanel :tasks="records" @clear="status => records = records.filter(task => task.status !== status)" /></UploadWindow>',
  }),
})
export const Overflow = meta.story({
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { UploadWindow, UploadDropzone, UploadPanel },
    setup() {
      const open = ref(true)
      const records = ref<UploadTask[]>((['uploading', 'completed'] as const).flatMap(status => Array.from({ length: 40 }, (_, index) => {
        const batch = Math.floor(index / 2)
        const file = index % 2
        const folder = `${status === 'uploading' ? '上传' : '完成'}示例 ${String(batch + 1).padStart(2, '0')}`
        return {
          id: `${status}-${batch}-${file}`,
          batch: `${status}-${batch}`,
          name: `文件 ${file + 1}.txt`,
          path: `${folder}/文件 ${file + 1}.txt`,
          target: '0',
          destination: '根目录',
          size: 1024,
          completed: status === 'completed' ? 1024 : 512,
          speed: status === 'completed' ? 0 : 128,
          directory: false,
          status,
        }
      })))
      return { open, records }
    },
    template: '<UploadWindow v-model:open="open"><UploadDropzone class="flex min-h-0 flex-1 flex-col" destination="根目录"><UploadPanel :tasks="records" @clear="status => records = records.filter(task => task.status !== status)" /></UploadDropzone></UploadWindow>',
  }),
})
Overflow.test('keeps upload controls fixed while task batches scroll independently', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const body = within(canvasElement.ownerDocument.body)
  try {
    for (const [width, height] of [[1024, 820], [390, 844]]) {
      await page.viewport(width, height)
      const tabs = await body.findByRole('tablist', { name: '任务状态' })
      const list = await body.findByRole('tabpanel')
      await waitFor(() => expect(getComputedStyle(list).overflowY).toBe('auto'))
      const dialog = body.getByRole('dialog')
      await waitFor(() => expect(dialog.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running')).toHaveLength(0))
      await expect(list.scrollHeight).toBeGreaterThan(list.clientHeight)
      const fixed = [
        body.getByRole('button', { name: '选择文件' }),
        body.getByRole('button', { name: '选择上传目录，当前：根目录' }),
        body.getByRole('heading', { name: '任务列表' }),
        tabs,
      ]
      const tops = fixed.map(element => element.getBoundingClientRect().top)
      const heightBefore = list.clientHeight
      await userEvent.click(body.getByRole('button', { name: '展开 上传示例 01' }))
      await expect(body.getByRole('button', { name: '收起 上传示例 01' })).toHaveAttribute('aria-expanded', 'true')
      await waitFor(() => expect(list.clientHeight).toBe(heightBefore))
      list.scrollTop = list.scrollHeight
      await waitFor(() => expect(list.scrollTop).toBeGreaterThan(0))
      for (const [index, element] of fixed.entries())
        expect(Math.abs(element.getBoundingClientRect().top - tops[index])).toBeLessThanOrEqual(1)
      for (let ancestor = list.parentElement; ancestor; ancestor = ancestor.parentElement)
        expect(ancestor.scrollTop).toBe(0)
      const last = body.getByRole('article', { name: '上传批次 上传示例 20' })
      expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(list.getBoundingClientRect().bottom + 1)
      await userEvent.click(body.getByRole('tab', { name: '已完成 40' }))
      await waitFor(() => expect(list.scrollTop).toBe(0))
      list.scrollTop = list.scrollHeight
      const clear = body.getByRole('button', { name: '清空记录' })
      await waitFor(() => expect(clear.getBoundingClientRect().bottom).toBeLessThanOrEqual(list.getBoundingClientRect().bottom + 1))
      const completed = body.getByRole('tab', { name: '已完成 40' })
      completed.focus()
      await userEvent.keyboard('{ArrowLeft}')
      await expect(body.getByRole('tab', { name: '进行中 40' })).toHaveFocus()
      await waitFor(() => expect(list.scrollTop).toBe(0))
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})
Overflow.test('uses one panel scroller on short screens and keeps the last expanded batch reachable', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const body = within(canvasElement.ownerDocument.body)
  try {
    await page.viewport(390, 420)
    const list = await body.findByRole('tabpanel')
    await waitFor(() => expect(getComputedStyle(list).overflowY).toBe('visible'))
    const scrollParents: HTMLElement[] = []
    for (let ancestor = list.parentElement; ancestor; ancestor = ancestor.parentElement) {
      if (['auto', 'scroll'].includes(getComputedStyle(ancestor).overflowY) && ancestor.scrollHeight > ancestor.clientHeight)
        scrollParents.push(ancestor)
    }
    expect(scrollParents).toHaveLength(1)
    const outer = scrollParents[0]
    const dialog = body.getByRole('dialog', { name: '上传任务' })
    const height = dialog.getBoundingClientRect().height
    await userEvent.click(body.getByRole('tab', { name: '已完成 40' }))
    await waitFor(() => expect(outer.scrollTop).toBe(0))
    outer.scrollTop = outer.scrollHeight
    const last = body.getByRole('article', { name: '上传批次 完成示例 20' })
    await userEvent.click(within(last).getByRole('button', { name: '展开 完成示例 20' }))
    await expect(within(last).getByText('文件 2.txt', { exact: true })).toBeVisible()
    outer.scrollTop = outer.scrollHeight
    const clear = body.getByRole('button', { name: '清空记录' })
    await waitFor(() => expect(clear.getBoundingClientRect().bottom).toBeLessThanOrEqual(outer.getBoundingClientRect().bottom + 1))
    expect(list.scrollTop).toBe(0)
    expect(dialog.getBoundingClientRect().height).toBe(height)
    expect(dialog.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight)
    await page.viewport(390, 844)
    await waitFor(() => expect(getComputedStyle(list).overflowY).toBe('auto'))
    await waitFor(() => expect(outer.scrollTop).toBe(0))
    list.scrollTop = list.scrollHeight
    await waitFor(() => expect(list.scrollTop).toBeGreaterThan(0))
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})
Tasks.test('shows clear confirmation outside the suspended upload window and restores its tasks', async ({ canvasElement }) => {
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(body.getByRole('button', { name: '查看上传' }))
  await userEvent.click(await body.findByRole('button', { name: '清空记录' }))
  const dialog = await body.findByRole('dialog', { name: '清空上传任务记录' })
  await waitFor(() => expect(dialog).toBeVisible())
  await expect(within(dialog).getByText('确定清空所有已完成的上传任务记录吗？')).toBeVisible()
  await userEvent.click(within(dialog).getByRole('button', { name: '取消' }))
  await waitFor(() => expect(body.getByText('报告.txt', { exact: true })).toBeVisible())
  await userEvent.click(body.getByRole('button', { name: '清空记录' }))
  const confirmation = await body.findByRole('dialog', { name: '清空上传任务记录' })
  await waitFor(() => expect(confirmation).toBeVisible())
  await userEvent.click(within(confirmation).getByRole('button', { name: '确认清空' }))
  await waitFor(() => expect(body.getByText('暂无已完成')).toBeVisible())
  await expect(body.getByRole('tab', { name: '已完成 0' })).toHaveAttribute('aria-selected', 'true')
})
Default.test('returns to browsing after dismissing the upload drawer', async ({ canvasElement }) => {
  const canvas = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '查看上传' }))
  await waitFor(() => expect(canvas.getByText('视频.mp4 · 上传中')).toBeVisible())
  await expect(canvas.getByRole('dialog', { name: '上传任务中心' })).toHaveAttribute('aria-modal', 'true')
  await userEvent.type(canvas.getByRole('textbox', { name: '筛选任务' }), 'video')
  const filename = canvas.getByText('视频.mp4 · 上传中')
  await userEvent.click(canvas.getByRole('button', { name: '收起上传任务' }))
  await waitFor(() => expect(filename).not.toBeVisible())
  await waitFor(() => expect(canvas.queryByRole('dialog', { name: '上传任务中心' })).not.toBeInTheDocument())
  await userEvent.click(canvas.getByRole('button', { name: '查看上传' }))
  await waitFor(() => expect(canvas.getByText('视频.mp4 · 上传中')).toBeVisible())
  await userEvent.click(canvas.getByRole('button', { name: '收起上传任务' }))
  await waitFor(() => expect(canvas.queryByRole('dialog', { name: '上传任务中心' })).not.toBeInTheDocument())
  await userEvent.click(canvas.getByRole('button', { name: '浏览文件' }))
  await expect(canvas.getByRole('status')).toHaveTextContent('页面操作 1 次')
})

Default.test('keeps a fixed height and the header visible while tasks scroll', async ({ canvasElement }) => {
  const canvas = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '查看上传' }))
  const panel = canvas.getByRole('dialog', { name: '上传任务中心' })
  await waitFor(() => expect(canvas.getByRole('button', { name: '收起上传任务' })).toBeVisible())
  await waitFor(() => expect(panel.getBoundingClientRect().height).toBe(panel.offsetHeight))
  const height = panel.getBoundingClientRect().height
  await userEvent.click(canvas.getByRole('button', { name: '切换任务详情' }))
  await expect(panel.getBoundingClientRect().height).toBe(height)
  const content = [...panel.querySelectorAll<HTMLElement>('*')].find(element => getComputedStyle(element).overflowY === 'auto')!
  await expect(content).toBeDefined()
  const header = canvas.getByRole('heading', { name: '上传任务' })
  await waitFor(() => expect(header.getBoundingClientRect().top).toBeLessThan(80))
  const top = header.getBoundingClientRect().top
  content.scrollTop = content.scrollHeight
  await waitFor(() => expect(content.scrollTop).toBeGreaterThan(0))
  await expect(header.getBoundingClientRect().top).toBe(top)
  await expect(canvas.getByRole('button', { name: '收起上传任务' })).toBeVisible()
  await expect(panel.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight)
})
