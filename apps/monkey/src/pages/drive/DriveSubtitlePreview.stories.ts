import type { Share } from '@115master/drive115'
import { Button } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import { SubtitlePreview } from '@/components/SubtitlePreview'
import { openFilesItem } from '@/utils/openFilesItem'
import preview from '../../../.storybook/preview'
import { useDriveSubtitlePreview } from './useSubtitlePreview'
import './drive.css'

const files = [
  { fc: 1, fid: 'zh', pc: 'zh', n: '海边来信.zh-CN.srt', ico: 'srt', iv: 0, u: '' },
  { fc: 1, fid: 'en', pc: 'en', n: '海边来信.en.vtt', ico: 'vtt', iv: 0, u: '' },
] as Share.Entity.FileItem[]

async function load(id: string) {
  return new Blob([id === 'zh'
    ? '1\n00:00:01,000 --> 00:00:04,000\n那天的风也像今天一样。'
    : 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nThe wind was just like this.'])
}

const meta = preview.meta({
  title: 'App/DriveSubtitlePreview',
  component: SubtitlePreview,
  args: {
    items: files.map(file => ({ id: file.fid, label: file.n, format: file.ico })),
    previewId: 'zh',
    load,
  },
  tags: ['autodocs', 'test'],
  parameters: {
    controls: { disable: true },
    docs: { description: { component: '在文件列表旁阅读字幕；打开或切换字幕保留当前目录，关闭后继续浏览文件。' } },
  },
  render: () => ({
    components: { Button, SubtitlePreview },
    setup() {
      const active = ref(true)
      const subtitle = useDriveSubtitlePreview({ items: () => files, active })
      function open(item: Share.Entity.FilesItem) {
        void openFilesItem(item, {
          router: { push: () => {} },
          alert: () => {},
          onSubtitlePreview: subtitle.open,
        })
      }
      return { files, subtitle, load, open }
    },
    template: `
      <div class="drive-page min-h-dvh [--sider-width:0px]" :data-app-drive-subtitle="subtitle.previewId.value ? '' : undefined">
        <div class="p-6">
          <h2 class="mb-2 text-lg font-medium">海边来信</h2>
          <p class="ui-text-muted mb-6 text-sm">我的文件 / 电影 / 海边来信</p>
          <div class="flex flex-col items-start gap-2" aria-label="字幕文件列表">
            <Button v-for="file in files" :key="file.fid" variant="ghost" :aria-pressed="subtitle.previewId.value === file.fid" @click="open(file)">{{ file.n }}</Button>
          </div>
        </div>
        <div v-if="subtitle.previewId.value" class="drive-subtitle-preview ui-z-header" data-app-subtitle-preview>
          <SubtitlePreview
            :items="subtitle.items.value"
            :preview-id="subtitle.previewId.value"
            :load="load"
            @update:preview-id="subtitle.previewId.value = $event"
            @close="subtitle.close()"
          />
        </div>
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '从文件列表预览字幕' })

Default.test('预览时继续操作文件列表，切换内容后关闭并返回打开位置', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  try {
    await page.viewport(1280, 800)
    const first = canvas.getByRole('button', { name: files[0]!.n })
    await userEvent.click(first)
    const panel = await canvas.findByRole('complementary', { name: '字幕预览' })
    await within(panel).findByText('那天的风也像今天一样。')
    const second = canvas.getByRole('button', { name: files[1]!.n })
    await expect(second).toBeEnabled()
    await expect(second.closest('[inert]')).toBeNull()
    await userEvent.click(second)
    await within(panel).findByText('The wind was just like this.')
    await expect(within(panel).queryByText('那天的风也像今天一样。')).toBeNull()
    await userEvent.click(within(panel).getByRole('button', { name: '关闭字幕预览' }))
    await waitFor(() => expect(canvas.queryByRole('complementary', { name: '字幕预览' })).toBeNull())
    await expect(second).toHaveFocus()
    await expect(canvas.getByRole('heading', { name: '海边来信' })).toBeVisible()
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})
