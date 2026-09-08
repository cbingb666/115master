import type { ExtractionState } from '@/hooks/useExtraction'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { onBeforeUnmount, watchEffect } from 'vue'
import { createExtraction } from '@/hooks/useExtraction'
import preview from '../../../.storybook/preview'
import ExtractContent from './ExtractContent.vue'

const files = [
  { file_category: 0 as const, file_name: '文档', size: 0, time: '' },
  { file_category: 1 as const, file_name: '使用说明.txt', size: 2048, time: '' },
  { file_category: 1 as const, file_name: '带有很长中文名称的资料与说明文件-2026-09-08.pdf', size: 12345678, time: '' },
]

function success<T>(data: T) {
  return { state: true, code: 0, message: '', data }
}

const meta = preview.type<{ args: { phase: ExtractionState['phase'], progress: number } }>().meta({
  title: 'App/ExtractContent',
  component: ExtractContent,
  args: {
    name: '项目资料.zip',
    picking: false,
    phase: 'ready',
    progress: 65,
    state: {
      phase: 'ready',
      progress: 0,
      items: files,
      path: [],
      selected: new Set<string>(),
      loading: false,
      more: false,
      error: '',
      retryable: false,
    } satisfies ExtractionState,
  },
  argTypes: {
    state: { control: false },
    phase: { control: 'select', options: ['ready', 'password', 'extracting', 'saving', 'error', 'done'] },
    progress: { control: { type: 'range', min: 0, max: 100 } },
  },
  render: args => ({
    components: { ExtractContent },
    setup() {
      const flow = createExtraction({
        getExtractStatus: async () => success({ extract_status: { unzip_status: 4, progress: 100 } }),
        startExtract: async () => success({ unzip_status: 4 }),
        getExtractInfo: async params => success({ list: params.file_name ? [files[1]] : files, has_file: 'false', next_marker: '' }),
        addExtractFile: async () => success({ extract_id: 'sample-task' }),
        getAddExtractProgress: async () => success({ percent: 100 }),
      }, 'sample')
      watchEffect(() => {
        flow.state.phase = args.phase
        flow.state.progress = args.progress
        flow.state.error = args.phase === 'error' ? '压缩包异常，无法解压' : ''
      })
      flow.state.items = args.state.items
      onBeforeUnmount(flow.close)
      return { args, flow }
    },
    template: `
      <div class="mx-auto max-w-3xl">
        <ExtractContent
          :name="args.name" :picking="args.picking" :state="flow.state"
          @toggle="flow.toggle" @select-all="flow.selectAll" @navigate="flow.browse"
          @more="flow.loadMore" @unlock="flow.unlock" @retry="flow.retry" @save="flow.save('20')"
        />
      </div>
    `,
  }),
  parameters: {
    a11y: { test: 'error' },
    docs: { description: { component: '云解压任务内容：显示进度、密码、包内导航和文件选择，通过公开事件发出操作意图。文件保存完成与压缩包预处理完成是独立状态。' } },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({ name: '内容浏览' })

Default.test('selects archive contents with the keyboard and saves them', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const save = canvas.getByRole('button', { name: '保存到…' })
  await expect(save).toBeDisabled()
  const checkbox = canvas.getByRole('checkbox', { name: '选择 使用说明.txt' })
  checkbox.focus()
  await userEvent.keyboard(' ')
  await expect(checkbox).toBeChecked()
  await expect(save).toBeEnabled()
  await userEvent.click(save)
  await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('已保存到网盘'))
})

export const Password = meta.story({ name: '输入密码', args: { phase: 'password' } })

Password.test('submits the password with Enter and shows the archive contents', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.type(canvas.getByLabelText('解压密码'), 'sample{Enter}')
  await waitFor(() => expect(canvas.getByRole('list', { name: '解压文件列表' })).toBeVisible())
})

export const Extracting = meta.story({ name: '解压进度', args: { phase: 'extracting' } })
export const Saving = meta.story({ name: '保存进度', args: { phase: 'saving', progress: 25 } })
export const Failed = meta.story({ name: '解压失败', args: { phase: 'error' } })
