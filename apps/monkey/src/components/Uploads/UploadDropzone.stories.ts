import { expect, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'
import UploadDropzone from './UploadDropzone'

const meta = preview.meta({
  title: 'App/UploadDropzone',
  component: UploadDropzone,
  tags: ['autodocs', 'test'],
  args: { prompt: '松开添加' },
  parameters: { docs: { description: { component: '接收本地文件拖放，忽略文本或网盘条目的移动。' } } },
  render: args => ({
    components: { UploadDropzone },
    setup() {
      const received = ref('尚未接收文件')
      const accept = (event: DragEvent) => received.value = `已接收 ${event.dataTransfer?.files.length} 个文件`
      return { args, received, accept }
    },
    template: '<UploadDropzone v-bind="args" class="min-h-96" @files="accept"><div class="p-6"><h2>我的文件</h2><button type="button">示例文件夹</button><output class="block">{{ received }}</output></div></UploadDropzone>',
  }),
})
export const Default = meta.story({})
export const Upload = meta.story({ args: { prompt: '松开上传' } })

function drag(target: EventTarget, type: string, files = true) {
  const data = new DataTransfer()
  if (files)
    data.items.add(new File(['example'], 'example.txt', { type: 'text/plain' }))
  else
    data.setData('text/plain', 'example')
  const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data })
  target.dispatchEvent(event)
  return event
}

Default.test('keeps the drop prompt across child transitions and clears it on exit or drop', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const zone = canvas.getByRole('region', { name: '文件上传拖放区域' })
  const child = canvas.getByRole('button', { name: '示例文件夹' })
  drag(zone, 'dragenter')
  await expect(canvas.findByText('松开添加')).resolves.toBeVisible()
  drag(child, 'dragenter')
  drag(child, 'dragleave')
  await expect(canvas.getByText('松开添加')).toBeVisible()
  const over = drag(zone, 'dragover')
  await expect(over.defaultPrevented).toBe(true)
  drag(zone, 'dragleave')
  await waitFor(() => expect(canvas.queryByText('松开添加')).not.toBeInTheDocument())
  drag(zone, 'dragenter')
  drag(child, 'drop')
  await expect(canvas.findByText('已接收 1 个文件')).resolves.toBeVisible()
  await expect(canvas.queryByText('松开添加')).not.toBeInTheDocument()
})

Default.test('ignores text drags and clears a cancelled file drag', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const zone = canvas.getByRole('region', { name: '文件上传拖放区域' })
  drag(zone, 'dragenter', false)
  await expect(drag(zone, 'dragover', false).defaultPrevented).toBe(false)
  drag(zone, 'drop', false)
  await expect(canvas.queryByText('松开添加')).not.toBeInTheDocument()
  await expect(canvas.getByText('尚未接收文件')).toBeVisible()
  drag(zone, 'dragenter')
  await expect(canvas.findByText('松开添加')).resolves.toBeVisible()
  window.dispatchEvent(new Event('dragend'))
  await waitFor(() => expect(canvas.queryByText('松开添加')).not.toBeInTheDocument())
})

Upload.test('describes dropping onto the drive page as an upload', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const zone = canvas.getByRole('region', { name: '文件上传拖放区域' })
  drag(zone, 'dragenter')
  await expect(canvas.findByText('松开上传')).resolves.toBeVisible()
  await expect(canvas.queryByText('松开添加')).not.toBeInTheDocument()
  drag(zone, 'drop')
  await expect(canvas.findByText('已接收 1 个文件')).resolves.toBeVisible()
  await expect(canvas.queryByText('松开上传')).not.toBeInTheDocument()
})
