import type { SwitchSize } from '@115master/ui'
import { Button, Switch } from '@115master/ui'
import { expect, userEvent, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'

const sizes = ['xs', 'sm', 'md', 'lg'] as const satisfies readonly SwitchSize[]

const meta = preview.meta({
  title: 'UI/Switch',
  component: Switch,
  args: {
    size: 'md',
    modelValue: false,
  },
  argTypes: {
    size: { control: 'inline-radio', options: sizes },
    modelValue: { control: 'boolean' },
  },
  render: args => ({
    components: { Switch },
    setup() {
      const checked = ref(Boolean(args.modelValue))
      return { args, checked }
    },
    template: `
      <div class="max-w-md p-6">
        <label class="flex items-center justify-between gap-4 text-sm">
          <span>自动播放下一集</span>
          <Switch v-bind="args" v-model="checked" />
        </label>
      </div>
    `,
  }),
  parameters: {
    docs: {
      description: {
        component: 'Switch 基于原生 checkbox 与 role="switch"，共享 forms.css 的 toggle 材质，支持受控 v-model 与非受控 checked/change 用法。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '默认',
})

export const Sizes = meta.story({
  name: '尺寸',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Switch },
    setup: () => ({ sizes }),
    template: `
      <section aria-label="Switch sizes" class="grid max-w-md gap-4 p-6">
        <label v-for="size in sizes" :key="size" class="flex items-center justify-between gap-4 text-sm">
          <span>{{ size }}</span>
          <Switch :size="size" checked />
        </label>
      </section>
    `,
  }),
})

export const States = meta.story({
  name: '状态与嵌套主题',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Switch },
    template: `
      <section aria-label="Switch states" class="grid max-w-2xl gap-6 p-6">
        <div class="grid gap-3 rounded-xl bg-base-200 p-4">
          <label class="flex items-center justify-between gap-4 text-sm">
            <span>已关闭</span>
            <Switch />
          </label>
          <label class="flex items-center justify-between gap-4 text-sm">
            <span>已开启</span>
            <Switch checked />
          </label>
          <label class="flex items-center justify-between gap-4 text-sm">
            <span>禁用（关闭）</span>
            <Switch disabled />
          </label>
          <label class="flex items-center justify-between gap-4 text-sm">
            <span>禁用（开启）</span>
            <Switch disabled checked />
          </label>
        </div>
        <div class="grid gap-4 sm:grid-cols-2">
          <div data-theme="light" class="rounded-xl bg-base-100 p-4 text-base-content">
            <label class="flex items-center justify-between gap-3 text-sm">
              <span>浅色主题表面</span>
              <Switch data-story-switch-theme="light" />
            </label>
          </div>
          <div data-theme="dark" class="rounded-xl bg-base-100 p-4 text-base-content">
            <label class="flex items-center justify-between gap-3 text-sm">
              <span>深色主题表面</span>
              <Switch data-story-switch-theme="dark" />
            </label>
          </div>
        </div>
      </section>
    `,
  }),
})

States.test('resolves distinct toggle surfaces across nested light and dark themes', async ({ canvasElement }) => {
  const lightToggle = canvasElement.querySelector<HTMLInputElement>('[data-story-switch-theme="light"]')!
  const darkToggle = canvasElement.querySelector<HTMLInputElement>('[data-story-switch-theme="dark"]')!

  const lightBg = getComputedStyle(lightToggle).backgroundColor
  const darkBg = getComputedStyle(darkToggle).backgroundColor
  await expect(lightBg).not.toBe(darkBg)
})

export const Behavior = meta.story({
  name: '键盘切换与主色契约',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, Switch },
    setup() {
      const enabled = ref(false)
      return { enabled }
    },
    template: `
      <section aria-label="Switch behavior" class="grid max-w-md gap-4 p-6">
        <Button class="justify-self-start">聚焦起点</Button>
        <div class="flex items-center justify-between gap-4 text-sm">
          <label for="ui-switch-behavior" class="cursor-pointer">硬件解码</label>
          <Switch id="ui-switch-behavior" v-model="enabled" aria-describedby="ui-switch-help" />
        </div>
        <p id="ui-switch-help" class="ui-text-muted text-xs">按空格键或点击标签均可切换开关状态。</p>
        <div class="flex items-center justify-between gap-4 text-sm">
          <label for="ui-switch-disabled">锁定项</label>
          <Switch id="ui-switch-disabled" disabled :model-value="false" />
        </div>
        <span class="text-sm">当前状态：<output aria-live="polite">{{ enabled ? '已开启' : '已关闭' }}</output></span>
      </section>
    `,
  }),
})

Behavior.test('toggles aria-checked on Space and inherits --color-primary as --input-color', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const toggle = canvas.getByRole('switch', { name: '硬件解码' }) as HTMLInputElement
  const output = canvas.getByRole('status')

  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(toggle).not.toBeChecked()

  canvas.getByRole('button', { name: '聚焦起点' }).focus()
  await userEvent.tab()
  await expect(toggle).toHaveFocus()

  await userEvent.keyboard(' ')
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect(toggle).toBeChecked()
  await expect(output).toHaveTextContent('已开启')

  const style = getComputedStyle(toggle)
  const inputColor = style.getPropertyValue('--input-color').trim()
  const primaryColor = style.getPropertyValue('--color-primary').trim()
  await expect(primaryColor).not.toBe('')
  await expect(inputColor).toBe(primaryColor)

  await userEvent.keyboard(' ')
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(toggle).not.toBeChecked()
  await expect(output).toHaveTextContent('已关闭')

  await userEvent.click(canvas.getByText('硬件解码'))
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect(output).toHaveTextContent('已开启')
})
