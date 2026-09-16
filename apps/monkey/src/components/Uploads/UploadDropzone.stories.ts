import { expect, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'
import UploadDropzone from './UploadDropzone.vue'

const meta = preview.meta({
  title: 'App/UploadDropzone',
  component: UploadDropzone,
  tags: ['autodocs', 'test'],
  args: { destination: undefined },
  parameters: { docs: { description: { component: 'Drive 本地文件拖放区域，提示上传目标；只接受文件拖拽，不接管文本或网盘条目的移动。' } } },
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
export const Directory = meta.story({ args: { destination: '根目录 / 工作资料' } })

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

Directory.test('shows the destination across child transitions and clears feedback on exit or drop', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const zone = canvas.getByRole('region', { name: '文件上传拖放区域' })
  const child = canvas.getByRole('button', { name: '示例文件夹' })
  drag(zone, 'dragenter')
  await expect(canvas.findByText('松开以上传文件或文件夹')).resolves.toBeVisible()
  await expect(canvas.getByText('上传到 根目录 / 工作资料')).toBeVisible()
  drag(child, 'dragenter')
  drag(child, 'dragleave')
  await expect(canvas.getByText('松开以上传文件或文件夹')).toBeVisible()
  const over = drag(zone, 'dragover')
  await expect(over.defaultPrevented).toBe(true)
  drag(zone, 'dragleave')
  await waitFor(() => expect(canvas.queryByText('松开以上传文件或文件夹')).not.toBeInTheDocument())
  drag(zone, 'dragenter')
  drag(child, 'drop')
  await expect(canvas.findByText('已接收 1 个文件')).resolves.toBeVisible()
  await expect(canvas.queryByText('松开以上传文件或文件夹')).not.toBeInTheDocument()
})

Default.test('ignores text drags and clears a cancelled file drag', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const zone = canvas.getByRole('region', { name: '文件上传拖放区域' })
  drag(zone, 'dragenter', false)
  await expect(drag(zone, 'dragover', false).defaultPrevented).toBe(false)
  drag(zone, 'drop', false)
  await expect(canvas.queryByText('松开以上传文件或文件夹')).not.toBeInTheDocument()
  await expect(canvas.getByText('尚未接收文件')).toBeVisible()
  drag(zone, 'dragenter')
  await expect(canvas.findByText('松开后选择上传目录')).resolves.toBeVisible()
  window.dispatchEvent(new Event('dragend'))
  await waitFor(() => expect(canvas.queryByText('松开以上传文件或文件夹')).not.toBeInTheDocument())
})
