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
      const validationError = ref('')
      function show() {
        name.value = args.name
        validationError.value = ''
        open.value = true
      }
      function edit(value: string) {
        name.value = value
        validationError.value = ''
      }
      function save() {
        if (!name.value.trim()) {
          validationError.value = '文件名不能为空'
          return
        }
        result.value = name.value + args.extension
        open.value = false
      }
      return { args, open, name, editor, result, validationError, show, edit, save }
    },
    template: `
      <div class="p-6">
        <Button @click="show">重命名</Button>
        <output aria-live="polite">{{ result }}</output>
        <Dialog :open="open" :label="args.folder ? '重命名文件夹' : '重命名'" :immersive="false" :initial-focus="() => editor?.element" @update:open="open = $event">
          <RenameForm ref="editor" v-bind="args" :name="name" :error="validationError || args.error" :invalid="!!validationError || args.invalid" @input="edit" @submit="save" @cancel="open = false" />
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

export const Selection = Default.extend({ name: '选择与替换', args: { name: 'ABP-171_restored_prob4' } })

Selection.test('拖动时实时高亮，分段选择、多处替换与撤销重做', async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole('button', { name: '重命名' }))
  const screen = within(document.body)
  const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '文件名' })
  await waitFor(() => expect(input).toHaveFocus())
  await userEvent.keyboard('{ArrowRight}')
  const dialog = screen.getByRole('dialog')
  await waitFor(() => expect(dialog).toHaveAttribute('data-ui-modal-state', 'open'))
  await Promise.all(dialog.getAnimations({ subtree: true }).map(animation => animation.finished))
  const { cdp } = await import('vitest/browser')
  const session = cdp()
  const bounds = input.getBoundingClientRect()
  const frame = window.frameElement?.getBoundingClientRect()
  const scale = frame ? frame.width / window.innerWidth : 1
  const context = document.createElement('canvas').getContext('2d')!
  context.font = getComputedStyle(input).font
  async function pointer(type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', offset: number, modifiers = 0, clickCount = 1) {
    await session.send('Input.dispatchMouseEvent', {
      type,
      x: (bounds.x + context.measureText(input.value.slice(0, offset)).width + 1) * scale + (frame?.x ?? 0),
      y: (bounds.y + 12) * scale + (frame?.y ?? 0),
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      modifiers,
      clickCount,
    })
  }
  const highlighted = () => [...dialog.querySelectorAll('mark')].map(mark => mark.textContent)
  await pointer('mousePressed', 0)
  try {
    for (const offset of [3, 7, 2]) {
      await pointer('mouseMoved', offset)
      await waitFor(() => expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe(input.value.slice(0, offset)))
      await waitFor(() => expect(highlighted()).toEqual([input.value.slice(0, offset)]))
    }
  }
  finally {
    await pointer('mouseReleased', 2)
  }
  for (const [offset, word] of [[10, '_restored'], [19, '_prob4']] as const) {
    await pointer('mousePressed', offset)
    await pointer('mouseReleased', offset)
    await pointer('mousePressed', offset, 0, 2)
    await pointer('mouseReleased', offset, 0, 2)
    await waitFor(() => expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe(word))
  }
  await pointer('mousePressed', 2)
  await pointer('mouseReleased', 2)
  await pointer('mousePressed', 2, 0, 2)
  await pointer('mouseReleased', 2, 0, 2)
  await waitFor(() => expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('ABP-171'))
  await pointer('mousePressed', 17, 2)
  await pointer('mouseMoved', 22, 2)
  await waitFor(() => expect(highlighted()).toEqual(['ABP-171', 'prob4']))
  await pointer('mouseReleased', 22, 2)
  await expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('prob4')
  await expect(screen.getByText('已选 2 处')).toBeInTheDocument()
  await userEvent.click(await screen.findByRole('button', { name: '替换' }))
  const replacement = screen.getByRole('textbox', { name: '每处替换为' })
  await userEvent.type(replacement, '新')
  await userEvent.click(screen.getByRole('button', { name: '撤销' }))
  await expect(replacement).toHaveValue('')
  await expect(replacement).toHaveFocus()
  await expect(input).toHaveValue('ABP-171_restored_prob4')
  await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}')
  await expect(replacement).toHaveValue('新')
  await userEvent.keyboard('{Enter}')
  await expect(input).toHaveValue('新_restored_新')
  await expect(screen.getByRole('dialog')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: '撤销' }))
  await expect(input).toHaveValue('ABP-171_restored_prob4')
  await userEvent.click(screen.getByRole('button', { name: '重做' }))
  await expect(input).toHaveValue('新_restored_新')
  await userEvent.keyboard('!')
  await expect(input).toHaveValue('新!_restored_新')
  await userEvent.click(screen.getByRole('button', { name: '取消' }))
})

LongName.test('窄屏替换保持全宽输入，Escape 仅退出替换', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(320, 800)
    await userEvent.click(within(canvasElement).getByRole('button', { name: '重命名' }))
    const screen = within(document.body)
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '文件名' })
    await waitFor(() => expect(input).toHaveFocus())
    await userEvent.click(await screen.findByRole('button', { name: '替换' }))
    const replacement = screen.getByRole('textbox', { name: '替换为' })
    await expect(replacement).toHaveFocus()
    await expect(replacement.getBoundingClientRect().width).toBeGreaterThan(200)
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth)
    await userEvent.type(replacement, '新名称')
    await userEvent.keyboard('{Escape}')
    await expect(screen.getByRole('dialog')).toBeVisible()
    await expect(input).toHaveValue('地球脉动 第三季 第01集 海岸与海洋 2160p WEB-DL H265')
    await expect(input).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: '取消' }))
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

async function stableHeight(canvasElement: HTMLElement, width: number) {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(width, 800)
    await userEvent.click(within(canvasElement).getByRole('button', { name: '重命名' }))
    const screen = within(document.body)
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '文件名' })
    await waitFor(() => expect(input).toHaveFocus())
    await expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('夏日旅行')
    const dialog = screen.getByRole('dialog')
    await waitFor(() => expect(dialog).toHaveAttribute('data-ui-modal-state', 'open'))
    await Promise.all(dialog.getAnimations({ subtree: true }).map(animation => animation.finished))
    const height = dialog.clientHeight
    const inputTop = input.getBoundingClientRect().top
    const saveTop = screen.getByRole('button', { name: '保存' }).getBoundingClientRect().top
    async function unchanged() {
      await expect(dialog.clientHeight).toBe(height)
      await expect(input.getBoundingClientRect().top).toBe(inputTop)
      await expect(screen.getByRole('button', { name: '保存' }).getBoundingClientRect().top).toBe(saveTop)
    }
    await userEvent.click(screen.getByRole('button', { name: '替换' }))
    await expect(screen.getByRole('textbox', { name: '替换为' })).toHaveFocus()
    await unchanged()
    await userEvent.keyboard('{Escape}')
    await unchanged()
    await userEvent.click(screen.getByRole('textbox', { name: '文件名' }))
    await userEvent.keyboard('{ArrowRight}')
    await unchanged()
    const hint = screen.getByText(/^双击选段，拖动选字，/)
    await expect(hint.clientHeight).toBeLessThanOrEqual(Number.parseFloat(getComputedStyle(hint).lineHeight) + 1)
    await userEvent.click(screen.getByRole('heading', { name: '重命名' }))
    await userEvent.type(input, ' 新的很长的文件名，用来检查编辑过程中换行不会让弹窗跳动。')
    await unchanged()
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth)
    await userEvent.click(screen.getByRole('button', { name: '取消' }))
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
}

Default.test('桌面输入、折叠选区和替换保持弹窗高度', async ({ canvasElement }) => stableHeight(canvasElement, 960))
Default.test('窄屏输入、折叠选区和替换保持弹窗高度', async ({ canvasElement }) => stableHeight(canvasElement, 320))

Default.test('Tab 顺序与界面一致，返回原名保留替换草稿与撤销记录', async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole('button', { name: '重命名' }))
  const screen = within(document.body)
  const input = screen.getByRole('textbox', { name: '文件名' })
  await waitFor(() => expect(input).toHaveFocus())
  await userEvent.click(screen.getByRole('button', { name: '替换' }))
  const replacement = screen.getByRole('textbox', { name: '替换为' })
  await userEvent.type(replacement, '新')
  await userEvent.tab()
  await expect(screen.getByRole('button', { name: '替换' })).toHaveFocus()
  await userEvent.tab()
  await expect(screen.getByRole('button', { name: '取消替换' })).toHaveFocus()
  await userEvent.tab({ shift: true })
  await userEvent.tab({ shift: true })
  await expect(replacement).toHaveFocus()
  await userEvent.tab({ shift: true })
  await expect(input).toHaveFocus()
  await expect(replacement).toBeVisible()
  await expect(replacement).toHaveValue('新')
  await userEvent.tab({ shift: true })
  await expect(screen.getByRole('button', { name: '恢复初始名称' })).toHaveFocus()
  await userEvent.tab({ shift: true })
  await expect(screen.getByRole('button', { name: '撤销' })).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  await expect(replacement).toHaveValue('')
  await expect(replacement).toHaveFocus()
  await userEvent.click(screen.getByRole('button', { name: '重做' }))
  await expect(replacement).toHaveValue('新')
  await userEvent.keyboard('{Enter}')
  await expect(input).toHaveValue('新')
  await userEvent.click(screen.getByRole('button', { name: '取消' }))
})

Default.test('键盘恢复初始名称后可撤销并继续输入', async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole('button', { name: '重命名' }))
  const screen = within(document.body)
  const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '文件名' })
  const restore = screen.getByRole('button', { name: '恢复初始名称' })
  await expect(restore).toBeDisabled()
  await userEvent.clear(input)
  await userEvent.type(input, '新名称')
  await userEvent.tab({ shift: true })
  await expect(restore).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  await expect(input).toHaveValue('夏日旅行')
  await expect(input).toHaveFocus()
  await expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('夏日旅行')
  await expect(restore).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: '撤销' }))
  await expect(input).toHaveValue('新名称')
  await userEvent.click(screen.getByRole('button', { name: '重做' }))
  await expect(input).toHaveValue('夏日旅行')
  await userEvent.clear(input)
  await userEvent.type(input, '重新输入')
  await expect(input).toHaveValue('重新输入')
  await userEvent.click(screen.getByRole('button', { name: '取消' }))
})

Default.test('窄屏两倍字号下操作完整可达，切换面板保持高度', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const fontSize = document.documentElement.style.fontSize
  try {
    document.documentElement.style.fontSize = '32px'
    await page.viewport(320, 1000)
    await userEvent.click(within(canvasElement).getByRole('button', { name: '重命名' }))
    const screen = within(document.body)
    const dialog = screen.getByRole('dialog')
    await waitFor(() => expect(dialog).toHaveAttribute('data-ui-modal-state', 'open'))
    await Promise.all(dialog.getAnimations({ subtree: true }).map(animation => animation.finished))
    const heading = screen.getByRole('heading', { name: '重命名' })
    const save = screen.getByRole('button', { name: '保存' })
    const contentHeight = () => save.getBoundingClientRect().bottom - heading.getBoundingClientRect().top
    const height = contentHeight()
    async function reachable(button: HTMLElement) {
      /** Check horizontal fit before scrollIntoView could reveal clipped controls by panning. */
      const initialRect = button.getBoundingClientRect()
      await expect(initialRect.left).toBeGreaterThanOrEqual(0)
      await expect(initialRect.right).toBeLessThanOrEqual(window.innerWidth)
      button.scrollIntoView({ block: 'center' })
      const rect = button.getBoundingClientRect()
      await expect(rect.left).toBeGreaterThanOrEqual(0)
      await expect(rect.right).toBeLessThanOrEqual(window.innerWidth)
      await expect(button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))).toBe(true)
    }
    for (const name of ['替换', '删除'])
      await reachable(screen.getByRole('button', { name }))
    await userEvent.click(screen.getByRole('button', { name: '替换' }))
    await expect(screen.getByRole('textbox', { name: '替换为' })).toHaveFocus()
    for (const name of ['替换', '取消替换'])
      await reachable(screen.getByRole('button', { name }))
    await expect(contentHeight()).toBe(height)
    await userEvent.click(screen.getByRole('button', { name: '取消替换' }))
    await userEvent.click(screen.getByRole('textbox', { name: '文件名' }))
    await userEvent.keyboard('{ArrowRight}')
    await expect(contentHeight()).toBe(height)
    await reachable(save)
    await userEvent.click(screen.getByRole('button', { name: '取消' }))
  }
  finally {
    document.documentElement.style.fontSize = fontSize
    await page.viewport(viewport.width, viewport.height)
  }
})

Default.test('重复后缀和校验反馈保持弹窗高度与保存位置', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(320, 800)
    await userEvent.click(within(canvasElement).getByRole('button', { name: '重命名' }))
    const screen = within(document.body)
    const dialog = screen.getByRole('dialog')
    const input = screen.getByRole('textbox', { name: '文件名' })
    await waitFor(() => expect(dialog).toHaveAttribute('data-ui-modal-state', 'open'))
    await Promise.all(dialog.getAnimations({ subtree: true }).map(animation => animation.finished))
    const height = dialog.clientHeight
    const save = screen.getByRole('button', { name: '保存' })
    const top = save.getBoundingClientRect().top
    const inputTop = input.getBoundingClientRect().top
    async function unchanged() {
      await expect(dialog.clientHeight).toBe(height)
      await expect(save.getBoundingClientRect().top).toBe(top)
      await expect(input.getBoundingClientRect().top).toBe(inputTop)
    }
    await userEvent.clear(input)
    await userEvent.type(input, '海边.mp4')
    await expect(screen.getByText('将保存为：海边.mp4.mp4')).toBeVisible()
    await unchanged()
    await userEvent.click(screen.getByRole('button', { name: '去掉重复后缀' }))
    await unchanged()
    await userEvent.clear(input)
    await userEvent.click(save)
    await expect(screen.getByRole('alert')).toHaveTextContent('文件名不能为空')
    await unchanged()
    await userEvent.type(input, '新名称')
    await expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await unchanged()
    await userEvent.click(screen.getByRole('button', { name: '取消' }))
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Default.test('窄屏两倍字号下重复后缀预览可读，反馈切换保持高度', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const fontSize = document.documentElement.style.fontSize
  try {
    await page.viewport(320, 1000)
    document.documentElement.style.fontSize = '32px'
    await userEvent.click(within(canvasElement).getByRole('button', { name: '重命名' }))
    const screen = within(document.body)
    const dialog = screen.getByRole('dialog')
    const input = screen.getByRole('textbox', { name: '文件名' })
    const save = screen.getByRole('button', { name: '保存' })
    await waitFor(() => expect(dialog).toHaveAttribute('data-ui-modal-state', 'open'))
    await Promise.all(dialog.getAnimations({ subtree: true }).map(animation => animation.finished))
    const contentHeight = () => save.getBoundingClientRect().bottom - screen.getByRole('heading', { name: '重命名' }).getBoundingClientRect().top
    const height = contentHeight()
    await userEvent.clear(input)
    await userEvent.type(input, '海边.mp4')
    const preview = screen.getByText('将保存为：海边.mp4.mp4')
    await expect(preview.scrollWidth).toBeLessThanOrEqual(preview.clientWidth)
    await expect(preview.clientHeight).toBeGreaterThanOrEqual(Number.parseFloat(getComputedStyle(preview).lineHeight) * 2)
    const fix = screen.getByRole('button', { name: '去掉重复后缀' })
    await expect(preview.getBoundingClientRect().bottom).toBeLessThanOrEqual(fix.getBoundingClientRect().top)
    await expect(fix.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth)
    await expect(contentHeight()).toBe(height)
    await userEvent.click(fix)
    await expect(input).toHaveValue('海边')
    await expect(contentHeight()).toBe(height)
    await userEvent.clear(input)
    await userEvent.click(save)
    const error = screen.getByRole('alert')
    await expect(error).toHaveTextContent('文件名不能为空')
    await expect(error.scrollWidth).toBeLessThanOrEqual(error.clientWidth)
    await expect(contentHeight()).toBe(height)
    await userEvent.click(screen.getByRole('button', { name: '取消' }))
  }
  finally {
    document.documentElement.style.fontSize = fontSize
    await page.viewport(viewport.width, viewport.height)
  }
})
