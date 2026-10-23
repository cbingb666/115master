import type { TorrentDownloadState } from '@/hooks/useDriveAction/useTorrentDownload'
import { Button, Dialog } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { reactive, ref, watch } from 'vue'
import preview from '../../../.storybook/preview'
import CloudDownload from './CloudDownload'
import CloudDownloadQuota from './CloudDownloadQuota.vue'
import TorrentDownload from './TorrentDownload.vue'

const empty: TorrentDownloadState = { filename: '', phase: 'idle', error: '', files: [], selected: [], savepath: '', uploaded: '' }
const meta = preview.meta({
  title: 'App/TorrentDownload',
  component: TorrentDownload,
  tags: ['autodocs', 'test'],
  args: { state: empty },
  parameters: { docs: { description: { component: '云下载弹窗中的种子文件表单，展示上传、解析及文件选择状态；文件索引始终对应服务端原始清单。' } } },
  render: args => ({
    components: { Button, CloudDownload, CloudDownloadQuota, Dialog, TorrentDownload },
    setup() {
      const open = ref(false)
      const input = ref('')
      const state = reactive({ ...args.state })
      watch(() => args.state, value => Object.assign(state, value), { deep: true })
      return {
        args,
        open,
        input,
        noop: () => {},
        remove: () => Object.assign(state, empty),
        state,
        select: (file: File) => state.filename = file.name,
        selection: (value: number[]) => state.selected = value,
        name: (value: string) => state.savepath = value,
      }
    },
    template: `
      <button type="button" class="btn" @click="open = true">打开种子下载</button>
      <Dialog :open="open" label="种子下载" size="lg" @close="open = false">
        <CloudDownload :has-torrent="!!state.filename" :input-value="input" :path="[]" @input="input = $event" @select-directory="noop" @select-path="noop">
          <template #torrent>
            <TorrentDownload v-bind="args" :state="state" @select="select" @remove="remove" @selection="selection" @name="name" />
          </template>
        </CloudDownload>
        <template #actions>
          <CloudDownloadQuota :surplus="10" :count="20" />
          <Button variant="ghost" @click="open = false">取消</Button>
          <Button variant="solid" color="primary">开始下载</Button>
        </template>
      </Dialog>
    `,
  }),
})

export const Default = meta.story({})
/** 使用本地图片类型图标，保持预览不依赖 CDN 网络。 */
export const Files = meta.story({
  name: '选择文件',
  args: { state: {
    filename: '旅行.torrent',
    phase: 'ready',
    error: '',
    savepath: '旅行',
    uploaded: '云下载',
    selected: [0, 2],
    files: [
      { path: '旅行/第一天.jpg', size: 1073741824, wanted: 1 },
      { path: '旅行/封面.png', size: 1024, wanted: 0 },
      { path: '旅行/路线.svg', size: 2048, wanted: 1 },
    ],
  } },
})
export const Uploading = meta.story({ name: '上传中', args: { state: { ...empty, filename: '旅行.torrent', phase: 'uploading' } } })
export const Parsing = meta.story({ name: '解析中', args: { state: { ...empty, filename: '旅行.torrent', phase: 'parsing', uploaded: '云下载' } } })
export const Failure = meta.story({ name: '解析失败可重试', args: { state: { ...empty, filename: '旅行.torrent', uploaded: '云下载', error: '暂时无法解析，请重试' } } })

Default.test('uses the same neutral surface for link and selection fields', async ({ canvasElement }) => {
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开种子下载' }))
  const dialog = await screen.findByRole('dialog', { name: '种子下载' })
  const view = within(dialog)
  const links = view.getByRole('textbox', { name: '下载链接' })
  await waitFor(() => expect(links).toBeVisible())
  const color = getComputedStyle(links).backgroundColor
  for (const field of [
    view.getByRole('button', { name: '选择种子文件' }),
    view.getByRole('button', { name: '选择保存目录，当前：未选择' }),
  ]) {
    await expect(getComputedStyle(field).backgroundColor).toBe(color)
  }
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '种子下载' })).not.toBeInTheDocument())
})

Default.test('keeps the dialog open when cancelling the native file picker', async ({ canvasElement }) => {
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开种子下载' }))
  const dialog = await screen.findByRole('dialog', { name: '种子下载' })
  const input = within(dialog).getByLabelText('种子文件')
  const choose = within(dialog).getByRole('button', { name: '选择种子文件' })
  await waitFor(() => expect(choose).toBeVisible())
  input.dispatchEvent(new Event('cancel', { bubbles: true }))
  await userEvent.click(choose)
  await expect(dialog).toBeVisible()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '种子下载' })).not.toBeInTheDocument())
})

Files.test('selects torrent files with keyboard and preserves the folder name', async ({ canvasElement }) => {
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开种子下载' }))
  const dialog = await screen.findByRole('dialog', { name: '种子下载' })
  const view = within(dialog)
  await waitFor(() => expect(view.getByText('已选 2 / 3 个文件')).toBeVisible())
  const checkbox = view.getByRole('checkbox', { name: '下载 旅行/第一天.jpg' })
  checkbox.focus()
  await userEvent.keyboard(' ')
  await expect(checkbox).not.toBeChecked()
  await expect(view.getByText('已选 1 / 3 个文件')).toBeVisible()
  await userEvent.click(view.getByRole('button', { name: '全选' }))
  await expect(view.getByText('已选 3 / 3 个文件')).toBeVisible()
  await userEvent.click(view.getByRole('button', { name: '清空' }))
  await expect(view.getByText('已选 0 / 3 个文件')).toBeVisible()
  await expect(view.getByRole('textbox', { name: '下载文件夹名称' })).toHaveValue('旅行')
})
