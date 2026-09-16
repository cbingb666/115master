import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref, watch } from 'vue'
import preview from '../../../.storybook/preview'
import UploadWindow from './UploadWindow.vue'

const meta = preview.meta({
  title: 'App/UploadWindow',
  component: UploadWindow,
  tags: ['autodocs', 'test'],
  args: { open: false },
  parameters: { docs: { description: { component: '桌面端右侧上传抽屉，窄屏使用底部弹层；收起后上传任务继续运行。' } } },
  render: args => ({
    components: { UploadWindow },
    setup() {
      const open = ref(args.open)
      const clicks = ref(0)
      const expanded = ref(false)
      watch(() => args.open, value => open.value = value)
      return { open, clicks, expanded }
    },
    template: '<div class="min-h-96 p-4"><button type="button" class="btn" @click="open = true">查看上传</button><button type="button" class="btn ml-2" @click="clicks++">浏览文件</button><output class="mt-4 block">页面操作 {{ clicks }} 次</output><UploadWindow v-model:open="open"><p>视频.mp4 · 上传中</p><input aria-label="筛选任务" class="input mt-3" placeholder="筛选任务"><progress aria-label="视频上传进度" class="progress progress-primary mt-4" value="50" max="100" /><button type="button" class="btn mt-3" @click="expanded = !expanded">切换任务详情</button><p v-if="expanded" class="h-[80rem]">任务详情</p><p>任务列表末尾</p></UploadWindow></div>',
  }),
})
export const Default = meta.story({})
export const Open = meta.story({ args: { open: true } })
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
