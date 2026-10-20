import type { Share } from '@115master/drive115'
import { useModal } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { h, ref } from 'vue'
import ActionBar from '@/components/ActionBar/ActionBar'
import { I } from '@/icons'
import { actionIcon } from '@/utils/action'
import preview from '../../../.storybook/preview'
import FileDownload from './FileDownload.vue'

const items = [
  { fc: 1, fid: '1', pc: 'film', n: '旅行记录.mp4' },
  { fc: 1, fid: '2', pc: 'subtitle', n: '旅行记录.zh-CN.srt' },
] as Share.Entity.FileItem[]

const meta = preview.meta({
  title: 'App/FileDownload',
  component: FileDownload,
  args: { items, skipped: 0, download: async () => {} },
  argTypes: {
    items: { control: false },
    skipped: { control: 'number' },
    signal: { control: false },
    download: { control: false },
  },
  render: args => ({
    components: { ActionBar },
    setup() {
      const modal = useModal()
      const sent = ref<string[]>([])

      function open() {
        let failed = false
        sent.value = []
        modal.open({
          title: '下载文件',
          size: 'lg',
          showConfirm: false,
          cancelText: '关闭',
          content: () => h(FileDownload, {
            ...args,
            download: async (item, signal) => {
              if (item.fid === '2' && !failed) {
                failed = true
                throw new Error('网络暂时不可用，请重试')
              }
              await args.download(item, signal)
              sent.value.push(item.n)
            },
          }),
        })
      }

      const groups = [[{ id: 'download', label: '下载', leading: actionIcon(I.DOWNLOAD), onSelect: open }]]
      return { groups, sent }
    },
    template: `
      <div class="flex min-h-48 flex-col items-center justify-center gap-4">
        <ActionBar :groups="groups" />
        <output aria-label="已发起下载数量" aria-live="polite" data-app-download-sent>已发起 {{ sent.length }} 个下载</output>
      </div>
    `,
  }),
  parameters: {
    docs: {
      description: {
        component: '文件下载窗口逐项获取直链并交给浏览器，显示文件夹跳过提示及可重试的失败。关闭窗口停止尚未发起的下载，实际传输进度由浏览器管理。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Batch = meta.story({
  name: '批量下载与失败重试',
})

Batch.test('retries failed files without downloading successful files again', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '下载' }))
  const dialog = await screen.findByRole('dialog', { name: '下载文件' })
  const panel = within(dialog)

  await waitFor(() => expect(panel.getByRole('button', { name: '重试下载 旅行记录.zh-CN.srt' })).toBeEnabled())
  await expect(canvas.getByRole('status', { name: '已发起下载数量' })).toHaveTextContent('已发起 1 个下载')
  const retry = panel.getByRole('button', { name: '重试下载 旅行记录.zh-CN.srt' })
  retry.focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(canvas.getByRole('status', { name: '已发起下载数量' })).toHaveTextContent('已发起 2 个下载'))
  await expect(panel.queryByText('网络暂时不可用，请重试')).not.toBeInTheDocument()
  await userEvent.click(panel.getByRole('button', { name: '关闭' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

export const LongNames = meta.story({
  name: '长文件名与文件夹混选',
  args: {
    skipped: 2,
    items: [
      { ...items[0]!, n: '旅行记录_2026_超长文件名_ABCDEFGHIJKLMNOPQRSTUVWXYZ_ABCDEFGHIJKLMNOPQRSTUVWXYZ.mp4' },
      items[1]!,
    ],
  },
})
