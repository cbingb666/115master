import type { FileInfoState, FileInfoTarget } from './types'
import { Button, Dialog } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { reactive, ref } from 'vue'
import preview from '../../../.storybook/preview'
import FileInfo from './FileInfo'

const data = {
  file_name: '旅行记录.txt',
  file_category: 1,
  file_size: '1024',
  ptime: '1700000000',
  utime: 1700000600,
  open_time: 1700000900,
  pick_code: 'example',
  sha1: 'A'.repeat(40),
  paths: [{ file_id: '0', file_name: '根目录' }, { file_id: '2', file_name: '旅行' }],
}

const item: FileInfoTarget = { id: '9007199254740993', n: '旅行记录.txt', fc: 1, ico: 'txt' }
const state: FileInfoState = { loading: false, data }

const meta = preview.meta({
  title: 'App/FileInfo',
  component: FileInfo,
  args: { item, state },
  argTypes: { item: { control: 'object' }, state: { control: 'object' }, closable: { control: 'boolean' } },
  render: args => ({
    components: { FileInfo },
    setup: () => ({ args }),
    template: '<div class="mx-auto max-w-3xl p-4"><FileInfo v-bind="args" /></div>',
  }),
  parameters: {
    docs: { description: { component: '文件或文件夹的只读属性内容，供统一信息弹窗使用。展示服务端属性、加载及可重试错误，支持逐字段复制；不拥有文件列表选择或导航。' } },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({ name: '文件属性' })

Default.test('reveals copy controls for the hovered or keyboard focused row without shifting content', async ({ canvasElement }) => {
  /** CSS :hover requires native pointer movement. */
  const { page } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const name = canvas.getByRole('button', { name: '复制名称' })
  const path = canvas.getByRole('button', { name: '复制完整路径' })
  const region = canvas.getByRole('region', { name: '文件属性' })
  const bounds = canvas.getByText('旅行记录.txt', { exact: true }).getBoundingClientRect()
  const height = region.getBoundingClientRect().height
  await page.elementLocator(canvas.getByText('类型', { exact: true })).hover()
  await expect(getComputedStyle(name).opacity).toBe('0')
  await expect(getComputedStyle(path).opacity).toBe('0')
  await page.elementLocator(canvas.getByText('名称', { exact: true })).hover()
  await expect(getComputedStyle(name).opacity).toBe('1')
  await expect(getComputedStyle(path).opacity).toBe('0')
  await expect(canvas.getByText('旅行记录.txt', { exact: true }).getBoundingClientRect().width).toBe(bounds.width)
  await page.elementLocator(canvas.getByText('类型', { exact: true })).hover()
  await expect(getComputedStyle(name).opacity).toBe('0')
  await userEvent.tab()
  await expect(name).toHaveFocus()
  await expect(getComputedStyle(name).opacity).toBe('1')
  await expect(getComputedStyle(path).opacity).toBe('0')
  await expect(region.getBoundingClientRect().height).toBe(height)
})

Default.test('copies the complete path with the keyboard', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const height = canvas.getByRole('region', { name: '文件属性' }).getBoundingClientRect().height
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  const copied: string[] = []
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => {
    copied.push(value)
  } } })
  try {
    canvas.getByRole('button', { name: '复制完整路径' }).focus()
    await userEvent.keyboard('{Enter}')
    await expect(canvas.getByRole('status', { name: '复制结果' })).toHaveTextContent('已复制完整路径')
    await waitFor(() => expect(canvas.getByRole('status', { name: '复制结果' })).toBeVisible())
    await expect(copied).toEqual(['/旅行/旅行记录.txt'])
    await expect(canvas.getByRole('region', { name: '文件属性' }).getBoundingClientRect().height).toBe(height)
  }
  finally {
    if (original)
      Object.defineProperty(navigator, 'clipboard', original)
    else
      Reflect.deleteProperty(navigator, 'clipboard')
  }
})

export const Folder = meta.story({
  name: '文件夹统计',
  args: {
    item: { id: '2', n: '旅行', fc: 0 },
    state: { loading: false, data: { file_name: '旅行', file_category: 0, size: '43.16GB', count: '0', folder_count: '5', paths: [{ file_id: '0', file_name: '根目录' }] } },
  },
})

export const Video = meta.story({
  name: '视频属性',
  args: {
    item: { id: '3', n: '测试视频.mp4', fc: 1, ico: 'mp4', iv: 1 },
    state: { loading: false, data: { ...data, file_name: '测试视频.mp4' }, video: { loading: false, data: { play_long: '10', width: '1280', height: '720' } } },
  },
})

export const VideoLoading = Video.extend({
  name: '读取视频属性',
  args: { state: { loading: false, data: { ...data, file_name: '测试视频.mp4' }, video: { loading: true } } },
})

export const VideoFailed = Video.extend({
  name: '视频属性失败与重试',
  parameters: { controls: { disable: true } },
  args: { state: { loading: false, data: { ...data, file_name: '测试视频.mp4' }, video: { loading: false, error: '视频信息暂时不可用，请重试' } } },
  render: args => ({
    components: { FileInfo },
    setup() {
      const state = reactive<FileInfoState>({ ...args.state, video: { ...args.state.video!, data: undefined } })
      const retry = () => Object.assign(state.video!, { error: undefined, data: { play_long: '10', width: '1280', height: '720' } })
      return { args, state, retry }
    },
    template: '<div class="mx-auto max-w-3xl p-4"><FileInfo :item="args.item" :state="state" @retry-video="retry" /></div>',
  }),
})

const imageData = { width: 1200, height: 900 }

export const Image = meta.story({
  name: '图片属性',
  args: {
    item: { id: '4', n: '山间风景.svg', fc: 1, ico: 'svg' },
    state: { loading: false, data: { ...data, file_name: '山间风景.svg' }, image: { loading: false, data: imageData } },
  },
})

Image.test('shows image attributes without a preview', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByText('1200 × 900 px')).toBeVisible()
  await expect(canvas.getByText('SVG 图片')).toBeVisible()
  await expect(canvas.queryByRole('img')).not.toBeInTheDocument()
  await expect(canvas.queryByRole('button', { name: '查看大图' })).not.toBeInTheDocument()
})

export const ImageLoading = Image.extend({
  name: '读取图片属性',
  args: { state: { loading: false, data: { ...data, file_name: '山间风景.svg' }, image: { loading: true } } },
})

export const ImageFailed = Image.extend({
  name: '图片属性失败与重试',
  parameters: { controls: { disable: true } },
  args: { state: { loading: false, data: { ...data, file_name: '山间风景.svg' }, image: { loading: false, error: '无法读取原图，请重试' } } },
  render: args => ({
    components: { FileInfo },
    setup() {
      const state = reactive<FileInfoState>({ ...args.state, image: { ...args.state.image! } })
      const retry = () => Object.assign(state.image!, { error: undefined, data: imageData })
      return { args, state, retry }
    },
    template: '<div class="mx-auto max-w-3xl p-4"><FileInfo :item="args.item" :state="state" @retry-image="retry" /></div>',
  }),
})

ImageFailed.test('recovers image details without losing basic attributes or changing panel height', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const height = canvas.getByRole('region', { name: '文件属性' }).getBoundingClientRect().height
  await expect(canvas.getByText('山间风景.svg')).toBeVisible()
  await expect(canvas.getByRole('alert')).toHaveTextContent('无法读取原图，请重试')
  await userEvent.click(canvas.getByRole('button', { name: '重试读取图片信息' }))
  await expect(canvas.queryByRole('alert')).not.toBeInTheDocument()
  await expect(canvas.getByText('1200 × 900 px')).toBeVisible()
  await expect(canvas.queryByRole('img')).not.toBeInTheDocument()
  await expect(canvas.getByRole('region', { name: '文件属性' }).getBoundingClientRect().height).toBe(height)
})

VideoFailed.test('retries video attributes while preserving file details and height', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const height = canvas.getByRole('region', { name: '文件属性' }).getBoundingClientRect().height
  await expect(canvas.getByText('测试视频.mp4')).toBeVisible()
  await expect(canvas.getByRole('alert')).toHaveTextContent('视频信息暂时不可用，请重试')
  await userEvent.click(canvas.getByRole('button', { name: '重试读取视频信息' }))
  await expect(canvas.queryByRole('alert')).not.toBeInTheDocument()
  await expect(canvas.getByText('00:10')).toBeVisible()
  await expect(canvas.getByText('1280 × 720')).toBeVisible()
  await expect(canvas.getByText('测试视频.mp4')).toBeVisible()
  await expect(canvas.getByRole('region', { name: '文件属性' }).getBoundingClientRect().height).toBe(height)
})

export const Loading = meta.story({
  name: '读取文件夹统计',
  args: { item: { id: '2', n: '旅行', fc: 0 }, state: { loading: true } },
})

export const Failed = meta.story({
  name: '失败与重试',
  parameters: { controls: { disable: true } },
  args: { state: { loading: false, error: '网络暂时不可用，请重试' } },
  render: args => ({
    components: { Button, Dialog, FileInfo },
    setup() {
      const open = ref(false)
      const ready = ref(false)
      const state = reactive<FileInfoState>({ ...args.state })
      const retry = () => Object.assign(state, { error: undefined, data })
      return { args, state, retry, open, ready }
    },
    template: '<Button aria-label="查看文件信息" @click="open = true">查看文件信息</Button><Dialog v-model:open="open" title="文件信息" size="lg" :inset="false" :data-app-file-info-ready="ready" @opened="ready = true" @closed="ready = false"><FileInfo :item="args.item" :state="state" closable @retry="retry" @close="open = false" /></Dialog>',
  }),
})

Failed.test('replaces a retryable error with attributes', async ({ canvasElement }) => {
  const canvas = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '查看文件信息' }))
  const dialog = canvas.getByRole('dialog', { name: '文件信息' })
  await waitFor(() => expect(dialog).toHaveAttribute('data-app-file-info-ready', 'true'))
  await Promise.all(dialog.getAnimations({ subtree: true }).map(animation => animation.finished))
  const panel = dialog.querySelector<HTMLElement>('[data-ui-dialog-panel]')!
  const height = panel.getBoundingClientRect().height
  await expect(canvas.getByRole('alert')).toHaveTextContent('网络暂时不可用，请重试')
  await userEvent.click(canvas.getByRole('button', { name: '重试读取信息' }))
  await expect(canvas.queryByRole('alert')).not.toBeInTheDocument()
  await waitFor(() => expect(canvas.getByText('1 KB（1024 字节）')).toBeVisible())
  await expect(panel.getBoundingClientRect().height).toBeCloseTo(height, 1)
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } })
  try {
    const copy = canvas.getByRole('button', { name: '复制名称' })
    const { page } = await import('vitest/browser')
    await page.elementLocator(canvas.getByText('名称', { exact: true })).hover()
    await page.elementLocator(copy).click()
    const notice = await canvas.findByRole('status', { name: '复制结果' })
    await waitFor(() => expect(notice).toBeVisible())
    await expect(notice.getBoundingClientRect().height).toBeLessThanOrEqual(40)
    const bounds = copy.getBoundingClientRect()
    await expect(copy.contains(canvasElement.ownerDocument.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2))).toBe(true)
    await expect(panel.getBoundingClientRect().height).toBeCloseTo(height, 1)
    await page.elementLocator(canvas.getByText('类型', { exact: true })).hover()
    await expect(getComputedStyle(copy).opacity).toBe('0')
  }
  finally {
    if (original)
      Object.defineProperty(navigator, 'clipboard', original)
    else
      Reflect.deleteProperty(navigator, 'clipboard')
  }
  await userEvent.click(canvas.getByRole('button', { name: '关闭' }))
  await waitFor(() => expect(canvas.queryByRole('dialog', { name: '文件信息' })).not.toBeInTheDocument())
})

export const LongContent = meta.story({
  name: '长名称与路径',
  args: { state: { loading: false, data: { ...data, file_name: `${'旅行记录_ABCDEFGHIJKLMNOPQRSTUVWXYZ_'.repeat(5)}.txt`, paths: [{ file_id: '0', file_name: '根目录' }, ...Array.from({ length: 8 }, (_, index) => ({ file_id: String(index + 1), file_name: `第${index + 1}层_旅行照片和记录` }))] } } },
})
