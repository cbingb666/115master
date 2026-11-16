import { Button, Dialog } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'
import FileFeedback from './FileFeedback'

const meta = preview.meta({
  title: 'App/FileFeedback',
  component: FileFeedback,
  args: { filename: '示例影片 IPX-853.mp4' },
  argTypes: { filename: { control: 'text' } },
  tags: ['autodocs', 'test'],
  parameters: {
    a11y: { test: 'error' },
    docs: { description: { component: '文件与文件夹共用的反馈类型选择。点击选项后，在新标签页打开带名称和当前提取结果的 GitHub issue 表单。' } },
  },
  render: args => ({
    components: { Button, Dialog, FileFeedback },
    setup() {
      return { args, open: ref(false) }
    },
    template: `
      <Button @click="open = true">反馈错误</Button>
      <Dialog :open="open" label="反馈错误" size="md" :immersive="false" :inset="false" close-on-backdrop @update:open="open = $event">
        <FileFeedback v-bind="args" @select="open = false" @close="open = false" />
      </Dialog>
    `,
  }),
})

export const Default = meta.story({ name: '选择反馈类型' })
export const LongName = Default.extend({ name: '长文件夹名称', args: { filename: '示例影片合集 IPX-853 中文标题与补充说明 🎬 '.repeat(5) } })

Default.test('一级仅展示影片代码选项，选择后关闭弹窗并保留预填链接', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const trigger = canvas.getByRole('button', { name: '反馈错误' })
  await userEvent.click(trigger)
  const screen = within(document.body)
  const dialog = await screen.findByRole('dialog', { name: '反馈错误' })
  const links = within(dialog).getAllByRole('link')
  await expect(links).toHaveLength(1)
  const option = within(dialog).getByRole('link', { name: '影片代码提取错误' })
  await expect(option).toHaveAttribute('target', '_blank')
  await expect(option).toHaveAccessibleDescription('在 GitHub 新标签页打开')
  const url = new URL(option.getAttribute('href')!)
  await expect(url.origin).toBe('https://github.com')
  await expect(url.searchParams.get('template')).toBe('movie_code_error.yml')
  await expect(url.searchParams.get('filename-base64')).toBeTruthy()
  await expect(url.searchParams.get('movie-code-base64')).toBe('SVBYLTg1Mw==')
  // 浏览器测试检查真实链接，不导航到 GitHub。
  option.addEventListener('click', event => event.preventDefault(), { once: true })
  option.focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '反馈错误' })).not.toBeInTheDocument())
  await waitFor(() => expect(trigger).toHaveFocus())
  await userEvent.click(trigger)
  const reopened = await screen.findByRole('dialog', { name: '反馈错误' })
  await userEvent.click(within(reopened).getByRole('button', { name: '关闭反馈' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '反馈错误' })).not.toBeInTheDocument())
})

LongName.test('窄屏完整展示长名称，Escape 关闭反馈弹窗', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(360, 800)
    await userEvent.click(within(canvasElement).getByRole('button', { name: '反馈错误' }))
    const screen = within(document.body)
    const dialog = await screen.findByRole('dialog', { name: '反馈错误' })
    await waitFor(() => expect(within(dialog).getByText('示例影片合集', { exact: false })).toBeVisible())
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '反馈错误' })).not.toBeInTheDocument())
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})
