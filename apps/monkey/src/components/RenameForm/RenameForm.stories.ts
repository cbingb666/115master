import type { RenameFormHandle } from './RenameForm'
import { Button, Dialog } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref, shallowRef } from 'vue'
import preview from '../../../.storybook/preview'
import RenameForm from './RenameForm'

const meta = preview.meta({
  title: 'App/RenameForm',
  component: RenameForm,
  args: { name: '夏日旅行', extension: '.mp4', folder: false, busy: false, error: '', invalid: false, retry: false },
  tags: ['autodocs', 'test'],
  parameters: {
    a11y: { test: 'error' },
    docs: { description: { component: '编辑名称主体并保留可见的固定后缀；文件夹编辑完整名称。失败保留输入，重复后缀由用户明确修正。' } },
  },
  render: args => ({
    components: { Button, Dialog, RenameForm },
    setup() {
      const open = ref(false)
      const name = ref(args.name)
      const editor = shallowRef<RenameFormHandle>()
      const result = ref('')
      function show() {
        name.value = args.name
        open.value = true
      }
      function save() {
        result.value = name.value + args.extension
        open.value = false
      }
      return { args, open, name, editor, result, show, save }
    },
    template: `
      <div class="p-6">
        <Button @click="show">重命名</Button>
        <output aria-live="polite">{{ result }}</output>
        <Dialog :open="open" :title="args.folder ? '重命名文件夹' : '重命名'" :immersive="false" :initial-focus="() => editor?.element" @update:open="open = $event" @opened="editor?.select()">
          <RenameForm ref="editor" v-bind="args" :name="name" @input="name = $event" @submit="save" @cancel="open = false" />
        </Dialog>
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '文件' })
export const Folder = Default.extend({ name: '文件夹', args: { name: '旅行.2026', extension: '', folder: true } })
export const LongName = Default.extend({ name: '长名称', args: { name: '地球脉动 第三季 第01集 海岸与海洋 2160p WEB-DL H265' } })
export const Failure = Default.extend({ name: '保存失败', args: { name: '夏日旅行 · 海边日落', error: '保存失败，请重试。', retry: true } })

Default.test('选中原名，修正重复后缀并用 Enter 保存', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '重命名' }))
  const screen = within(document.body)
  const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '文件名' })
  await waitFor(() => expect(input).toHaveFocus())
  await waitFor(() => expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('夏日旅行'))
  await userEvent.clear(input)
  await userEvent.type(input, '海边.mp4')
  await expect(screen.getByText('将保存为：海边.mp4.mp4')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: '去掉重复后缀' }))
  await expect(input).toHaveValue('海边')
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await expect(canvas.getByRole('status')).toHaveTextContent('海边.mp4')
})

LongName.test('窄屏完整显示名称且不溢出', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(360, 800)
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: '重命名' }))
    const screen = within(document.body)
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '文件名' })
    await waitFor(() => expect(input).toBeVisible())
    await expect(input.scrollHeight).toBeLessThanOrEqual(input.clientHeight + 1)
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})
