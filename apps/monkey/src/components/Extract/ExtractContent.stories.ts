import type { ExtractionState } from '@/hooks/useExtraction'
import { Button, Dialog } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { onBeforeUnmount, ref, watchEffect } from 'vue'
import { createExtraction } from '@/hooks/useExtraction'
import preview from '../../../.storybook/preview'
import ExtractActions from './ExtractActions.vue'
import ExtractContent from './ExtractContent.vue'

const files = [
  { file_category: 0 as const, file_name: '文档', size: 0, time: '' },
  { file_category: 1 as const, file_name: '使用说明.txt', size: 2048, time: '' },
  { file_category: 1 as const, file_name: '带有很长中文名称的资料与说明文件-2026-09-08.pdf', size: 12345678, time: '' },
]

function success<T>(data: T) {
  return { state: true, code: 0, message: '', data }
}

const meta = preview.type<{ args: { phase: ExtractionState['phase'], progress: number, modal: boolean } }>().meta({
  title: 'App/ExtractContent',
  component: ExtractContent,
  args: {
    name: '项目资料.zip',
    picking: false,
    phase: 'ready',
    progress: 65,
    modal: false,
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
    components: { Button, Dialog, ExtractActions, ExtractContent },
    setup() {
      const opened = ref(false)
      const password = ref('')
      const form = 'extract-password-story'
      let failed = false
      const flow = createExtraction({
        getExtractStatus: async () => success({ extract_status: { unzip_status: 4, progress: 100 } }),
        startExtract: async () => success({ unzip_status: 4 }),
        getExtractInfo: async (params) => {
          if (args.state.more && !failed) {
            failed = true
            throw new Error('加载暂时失败')
          }
          return success({ list: params.file_name || args.state.more ? [files[1]] : files, has_file: 'false', next_marker: '' })
        },
        addExtractFile: async () => success({ extract_id: 'sample-task' }),
        getAddExtractProgress: async () => success({ percent: 100 }),
      }, 'sample')
      watchEffect(() => {
        flow.state.phase = args.phase
        flow.state.progress = args.progress
        flow.state.error = args.phase === 'error' ? '压缩包异常，无法解压' : ''
      })
      flow.state.more = args.state.more
      flow.state.items = args.state.items
      flow.state.selected = new Set(args.state.selected)
      onBeforeUnmount(flow.close)
      function close() {
        if (args.modal) {
          opened.value = false
          return
        }
        flow.close()
      }
      async function quick() {
        await flow.save('30', { path: [], items: files })
      }
      return { args, flow, opened, password, form, close, quick }
    },
    template: `
      <div class="mx-auto max-w-3xl">
        <Button v-if="args.modal" data-app-extract-open @click="opened = true">打开解压窗口</Button>
        <component :is="args.modal ? 'Dialog' : 'div'" v-bind="args.modal ? { open: opened, label: '解压缩', size: flow.state.phase === 'ready' ? 'xl' : 'md', inset: false } : {}" @update:open="opened = $event">
          <ExtractContent
            :name="args.name" :picking="args.picking" :state="flow.state" :error="args.error"
            v-model:password="password" :form="form"
            @toggle="flow.toggle" @navigate="flow.browse"
            @more="flow.loadMore" @unlock="flow.unlock" @retry="flow.retry" @quick="quick"
          />
          <template v-if="args.modal" #actions>
            <ExtractActions :state="flow.state" :password="password" :form="form" :picking="args.picking" @close="close" @save="flow.save('20')" @quick="quick" />
          </template>
        </component>
        <ExtractActions v-if="!args.modal" :state="flow.state" :password="password" :form="form" :picking="args.picking" @close="close" @save="flow.save('20')" @quick="quick" />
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
  const save = canvas.getByRole('button', { name: '全部解压' })
  await expect(save).toBeVisible()
  await expect(save).toBeEnabled()
  await expect(canvas.queryByRole('checkbox')).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '全选已加载项' }))
  await expect(save).toHaveTextContent('解压到…')
  await expect(canvas.getByRole('button', { name: '退出多选' })).toHaveTextContent('3 项')
  const checkbox = canvas.getByRole('checkbox', { name: '选择 使用说明.txt' })
  await expect(checkbox).toBeChecked()
  checkbox.focus()
  await userEvent.keyboard(' ')
  await expect(checkbox).not.toBeChecked()
  await expect(canvas.getByRole('button', { name: '退出多选' })).toHaveTextContent('2 项')
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(canvas.queryByRole('checkbox')).not.toBeInTheDocument())
  await expect(save).toBeEnabled()
  await expect(save).toHaveTextContent('全部解压')
  await expect(canvas.getByRole('status')).toHaveTextContent('共 3 项')
  const file = canvas.getByRole('link', { name: '选择文件 使用说明.txt' })
  file.focus()
  await userEvent.keyboard(' ')
  await expect(canvas.getByRole('checkbox', { name: '选择 使用说明.txt' })).toBeChecked()
  await expect(canvas.getByRole('button', { name: '退出多选' })).toHaveTextContent('1 项')
  await expect(save).toBeEnabled()
  await userEvent.click(save)
  await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('已保存到网盘'))
})

Default.test('switches layout and navigates folders using the drive controls', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '切换布局，当前列表' }))
  await expect(canvas.getByRole('button', { name: '切换布局，当前卡片' })).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '进入文件夹 文档' }))
  await expect(canvas.queryByRole('button', { name: '退出多选' })).not.toBeInTheDocument()
  await waitFor(() => expect(canvas.getByRole('button', { name: '查看路径，当前：文档' })).toBeVisible())
  await expect(canvas.getByRole('list', { name: '解压文件列表' })).toHaveTextContent('使用说明.txt')
  await userEvent.click(canvas.getByRole('button', { name: '返回上级目录' }))
  await waitFor(() => expect(canvas.getByRole('link', { name: '打开文件夹 文档' })).toBeVisible())
  await userEvent.click(canvas.getByRole('button', { name: '全选已加载项' }))
  await expect(canvas.getByRole('button', { name: '退出多选' })).toHaveTextContent('3 项')
  await userEvent.click(canvas.getByRole('link', { name: '打开文件夹 文档' }))
  await expect(canvas.getByRole('button', { name: '退出多选' })).toHaveTextContent('2 项')
  await userEvent.click(canvas.getByRole('button', { name: '退出多选' }))
  await expect(canvas.getByRole('button', { name: '查看路径，当前：项目资料.zip' })).toBeVisible()
})

Default.test('selects an archive file with the context menu and saves it', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.pointer({ keys: '[MouseRight]', target: canvas.getByRole('link', { name: '选择文件 使用说明.txt' }) })
  const menu = within(canvasElement.ownerDocument.body).getByRole('menu', { name: '解压文件操作' })
  await waitFor(() => expect(menu).toBeVisible())
  await expect(canvas.getByRole('button', { name: '退出多选' })).toHaveTextContent('1 项')
  await userEvent.click(within(menu).getByRole('menuitem', { name: '解压到当前' }))
  await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('已保存到网盘'))
})

export const Password = meta.story({ name: '输入密码', args: { phase: 'password' } })

Password.test('sizes non-browsing states to their content', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('region', { name: '压缩包内容' }).getBoundingClientRect().height).toBeLessThan(384)
})

Password.test('submits the password with Enter and shows the archive contents', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.type(canvas.getByLabelText('解压密码'), 'sample{Enter}')
  await waitFor(() => expect(canvas.getByRole('list', { name: '解压文件列表' })).toBeVisible())
})

Password.test('places the extract action after close in the dialog footer', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const footer = within(canvas.getByRole('group', { name: '解压操作' }))
  const close = footer.getByRole('button', { name: '关闭' })
  const extract = footer.getByRole('button', { name: '解压' })
  await expect(canvas.queryByRole('button', { name: '继续解压' })).not.toBeInTheDocument()
  await expect(extract.getBoundingClientRect().left).toBeGreaterThan(close.getBoundingClientRect().right)
  await expect(extract).toBeDisabled()
  await userEvent.type(canvas.getByLabelText('解压密码'), 'sample')
  await expect(extract).toBeEnabled()
  await userEvent.click(extract)
  await waitFor(() => expect(canvas.getByRole('list', { name: '解压文件列表' })).toBeVisible())
})

export const Extracting = meta.story({ name: '解压进度', args: { phase: 'extracting' } })
export const Saving = meta.story({ name: '保存进度', args: { phase: 'saving', progress: 25 } })
export const Failed = meta.story({ name: '解压失败', args: { phase: 'error' } })

Failed.test('sizes the failure state to its content', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('region', { name: '压缩包内容' }).getBoundingClientRect().height).toBeLessThan(384)
})

Default.test('extracts the whole archive with the shortcut', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '解压到当前' }))
  await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('已保存到网盘'))
})

export const InDialog = meta.story({ name: '解压弹窗', args: { modal: true } })

InDialog.test('keeps the menu in the dialog and exits selection before closing', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开解压窗口' }))
  const dialog = body.getByRole('dialog', { name: '解压缩' })
  await waitFor(() => expect(dialog).toBeVisible())
  const content = within(dialog)
  const footer = within(content.getByRole('group', { name: '解压操作' }))
  const close = footer.getByRole('button', { name: '关闭' })
  const save = footer.getByRole('button', { name: '全部解压' })
  await expect(save).toBeEnabled()
  await expect(footer.getByRole('status')).toHaveTextContent('共 3 项')
  await expect(save.getBoundingClientRect().left).toBeGreaterThan(close.getBoundingClientRect().right)
  await expect(content.getByRole('button', { name: '查看路径，当前：项目资料.zip' })).toBeVisible()
  await expect(content.getByRole('button', { name: '查看路径，当前：项目资料.zip' }).getBoundingClientRect().top).toBeGreaterThanOrEqual(content.getByRole('heading', { name: '解压缩' }).getBoundingClientRect().bottom)
  const file = content.getByRole('link', { name: '选择文件 使用说明.txt' })
  await userEvent.pointer({ keys: '[MouseRight]', target: file })
  await waitFor(() => expect(content.getByRole('menu', { name: '解压文件操作' })).toBeVisible())
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(body.queryByRole('menu')).not.toBeInTheDocument())
  content.getByRole('button', { name: '关闭' }).focus()
  await userEvent.keyboard('{Escape}')
  await expect(content.queryByRole('button', { name: '退出多选' })).not.toBeInTheDocument()
  await expect(content.getByRole('button', { name: '全选已加载项' }).getBoundingClientRect().right).toBeLessThan(content.getByRole('button', { name: '切换布局，当前列表' }).getBoundingClientRect().left)
  await expect(dialog).toBeVisible()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
})

export const Overflow = meta.story({
  name: '大量文件',
  args: {
    state: {
      phase: 'ready',
      progress: 0,
      path: [],
      loading: false,
      more: false,
      error: '',
      retryable: false,
      items: Array.from({ length: 500 }, (_, index) => ({ file_category: 1 as const, file_name: `资料-${index + 1}.txt`, size: 1024, time: '' })),
      selected: new Set(),
    },
  },
})

Overflow.test('virtualizes archive rows and reaches the last file by scrolling', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const list = canvas.getByRole('list', { name: '解压文件列表' })
  await waitFor(() => expect(within(list).getByRole('link', { name: '选择文件 资料-1.txt' })).toBeVisible())
  await expect(within(list).getAllByRole('listitem').length).toBeLessThan(100)
  const scroll = canvas.getByLabelText('压缩包文件浏览')
  scroll.scrollTop = scroll.scrollHeight
  scroll.dispatchEvent(new Event('scroll'))
  await waitFor(() => expect(within(list).getByRole('link', { name: '选择文件 资料-500.txt' })).toBeVisible())
  await userEvent.click(within(list).getByRole('link', { name: '选择文件 资料-500.txt' }))
  await expect(canvas.getByRole('checkbox', { name: '选择 资料-500.txt' })).toBeChecked()
})

export const Paged = meta.story({
  name: '滚动加载与重试',
  args: {
    state: {
      phase: 'ready',
      progress: 0,
      path: [],
      loading: false,
      more: true,
      error: '',
      retryable: false,
      items: Array.from({ length: 100 }, (_, index) => ({ file_category: 1 as const, file_name: `资料-${index + 1}.txt`, size: 1024, time: '' })),
      selected: new Set<string>(),
    },
  },
})

Paged.test('retries the next page and preserves deselected files', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '全选已加载项' }))
  await userEvent.click(await canvas.findByRole('checkbox', { name: '选择 资料-1.txt' }))
  const scroll = canvas.getByLabelText('压缩包文件浏览')
  scroll.scrollTop = scroll.scrollHeight
  scroll.dispatchEvent(new Event('scroll'))
  await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('加载暂时失败'))
  await userEvent.click(canvas.getByRole('button', { name: '加载失败，点击重试' }))
  await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('共 101 项 · 已选 99 项'))
  scroll.scrollTop = scroll.scrollHeight
  scroll.dispatchEvent(new Event('scroll'))
  await expect(await canvas.findByRole('checkbox', { name: '选择 使用说明.txt' })).not.toBeChecked()
  scroll.scrollTop = 0
  scroll.dispatchEvent(new Event('scroll'))
  await expect(await canvas.findByRole('checkbox', { name: '选择 资料-1.txt' })).not.toBeChecked()
})
