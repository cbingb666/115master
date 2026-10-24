import { expect, userEvent, waitFor, within } from 'storybook/test'
import { onScopeDispose, ref } from 'vue'
import { userSettings } from '@/utils/userSettings'
import ThemeToggle from '.'
import preview from '../../../.storybook/preview'

const meta = preview.meta({
  title: 'App/ThemeToggle',
  component: ThemeToggle,
  tags: ['autodocs', 'test'],
  parameters: {
    controls: { disable: true },
    a11y: { test: 'error' },
    docs: {
      description: {
        component: '偏好设置中的原生主题选择字段。跟随系统模式随系统主题变化，多个入口始终显示同一保存模式。',
      },
    },
  },
  beforeEach() {
    const previous = userSettings.value.theme
    userSettings.value.theme = 'system'
    return () => {
      userSettings.value.theme = previous
    }
  },
  render: () => ({
    components: { ThemeToggle },
    template: `
      <label class="flex max-w-xs flex-col gap-2">
        <span class="text-base-content text-sm font-medium">主题</span>
        <ThemeToggle />
      </label>
    `,
  }),
})

export const Default = meta.story({ name: '默认' })

Default.test('selects a mode and supports native keyboard focus', async ({ canvasElement }) => {
  const { userEvent: input } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const control = canvas.getByRole('combobox', { name: '主题' })

  await expect(control).toHaveValue('system')
  await userEvent.selectOptions(control, 'light')
  await expect(control).toHaveValue('light')
  control.focus()
  await expect(control).toHaveFocus()
  await input.keyboard('{Tab}')
  await expect(control).not.toHaveFocus()
  await input.keyboard('{Shift>}{Tab}{/Shift}')
  await expect(control).toHaveFocus()
})

export const SharedSetting = meta.story({
  name: '多个主题入口',
  render: () => ({
    components: { ThemeToggle },
    setup() {
      const mode = ref(userSettings.value.theme)
      onScopeDispose(userSettings.watch('theme', (_, value) => mode.value = value))
      return { mode }
    },
    template: `
      <div class="flex flex-wrap items-start gap-6">
        <section aria-label="主题入口" class="w-full max-w-xs">
          <label class="flex flex-col gap-2">
            <span class="text-base-content text-sm font-medium">主题</span>
            <ThemeToggle />
          </label>
        </section>
        <section aria-label="另一个主题入口" class="w-full max-w-xs space-y-3">
          <label class="flex flex-col gap-2">
            <span class="text-base-content text-sm font-medium">主题</span>
            <ThemeToggle />
          </label>
          <output aria-label="已保存的主题模式" class="ui-text-muted text-xs">{{ mode }}</output>
        </section>
      </div>
    `,
  }),
})

SharedSetting.test('keeps every entry synchronized after selecting a mode', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const first = within(canvas.getByRole('region', { name: '主题入口' })).getByRole('combobox', { name: '主题' })
  const second = within(canvas.getByRole('region', { name: '另一个主题入口' })).getByRole('combobox', { name: '主题' })

  await userEvent.selectOptions(first, 'light')
  await waitFor(() => {
    expect(first).toHaveValue('light')
    expect(second).toHaveValue('light')
    expect(canvas.getByLabelText('已保存的主题模式')).toHaveTextContent('light')
  })
  await userEvent.selectOptions(second, 'dark')
  await waitFor(() => {
    expect(first).toHaveValue('dark')
    expect(second).toHaveValue('dark')
    expect(canvas.getByLabelText('已保存的主题模式')).toHaveTextContent('dark')
  })
})
