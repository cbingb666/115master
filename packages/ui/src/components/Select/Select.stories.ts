import type { SelectOption, SelectProps, SelectSize, SelectVariant } from '@115master/ui'
import { Select } from '@115master/ui'
import { expect, userEvent, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'

const sizes = ['xs', 'sm', 'md', 'lg', 'xl'] as const satisfies readonly SelectSize[]
const variants = ['default', 'ghost'] as const satisfies readonly SelectVariant[]

const themeOptions = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
] as const satisfies readonly SelectOption<'system' | 'light' | 'dark'>[]

const speedOptions = [
  { value: 1, label: '1.0x' },
  { value: 1.5, label: '1.5x' },
  { value: 2, label: '2.0x' },
] as const satisfies readonly SelectOption<1 | 1.5 | 2>[]

const meta = preview.meta({
  title: 'UI/Select',
  component: Select,
  args: {
    size: 'md',
    variant: 'default',
    options: themeOptions,
    modelValue: 'system',
  },
  argTypes: {
    size: { control: 'inline-radio', options: sizes },
    variant: { control: 'inline-radio', options: variants },
    options: { control: false },
    modelValue: { control: 'inline-radio', options: ['system', 'light', 'dark'] },
  },
  render: (args: Partial<SelectProps<string | number>>) => ({
    components: { Select },
    setup() {
      const value = ref(args.modelValue)
      return { args, value }
    },
    template: `
      <div class="max-w-md p-6">
        <label class="grid gap-2 text-sm">
          <span>外观主题</span>
          <Select v-bind="args" v-model="value" />
        </label>
      </div>
    `,
  }),
  parameters: {
    docs: {
      description: {
        component: 'Select 保留平台原生 select 菜单与 forms.css 材质，支持泛型选项收窄（含数字选项）与默认插槽自定义 option。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '默认',
})

export const SizesAndVariants = meta.story({
  name: '尺寸、变体与嵌套主题',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Select },
    setup: () => ({ sizes, themeOptions }),
    template: `
      <section aria-label="Select sizes and variants" class="grid max-w-2xl gap-6 p-6">
        <div class="grid gap-4">
          <label v-for="size in sizes" :key="size" class="grid gap-1.5 text-sm">
            <span>{{ size }}</span>
            <Select :size="size" :options="themeOptions" model-value="system" />
          </label>
        </div>
        <div class="grid gap-4 rounded-xl bg-base-200 p-4">
          <label class="grid gap-1.5 text-sm">
            <span>Ghost 变体</span>
            <Select variant="ghost" size="sm" :options="themeOptions" model-value="light" />
          </label>
          <label class="grid gap-1.5 text-sm">
            <span>错误态</span>
            <Select aria-invalid="true" :options="themeOptions" model-value="dark" />
          </label>
          <label class="grid gap-1.5 text-sm">
            <span>禁用态</span>
            <Select disabled :options="themeOptions" model-value="system" />
          </label>
        </div>
        <div class="grid gap-4 sm:grid-cols-2">
          <div data-theme="light" class="rounded-xl bg-base-100 p-4 text-base-content">
            <label class="grid gap-2 text-sm">
              <span>浅色主题表面</span>
              <Select data-story-select-theme="light" size="sm" :options="themeOptions" model-value="light" />
            </label>
          </div>
          <div data-theme="dark" class="rounded-xl bg-base-100 p-4 text-base-content">
            <label class="grid gap-2 text-sm">
              <span>深色主题表面</span>
              <Select data-story-select-theme="dark" size="sm" :options="themeOptions" model-value="dark" />
            </label>
          </div>
        </div>
      </section>
    `,
  }),
})

SizesAndVariants.test('resolves distinct select surfaces across nested light and dark themes', async ({ canvasElement }) => {
  const lightSelect = canvasElement.querySelector<HTMLSelectElement>('[data-story-select-theme="light"]')!
  const darkSelect = canvasElement.querySelector<HTMLSelectElement>('[data-story-select-theme="dark"]')!

  await expect(getComputedStyle(lightSelect).backgroundColor).not.toBe(getComputedStyle(darkSelect).backgroundColor)
})

const mixedIdentityOptions = [
  { value: 1, label: '数字 1' },
  { value: '1', label: '字符串 1' },
] as const satisfies readonly SelectOption<1 | '1'>[]

export const Behavior = meta.story({
  name: '收窄值派发与默认插槽',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Select },
    setup() {
      const speed = ref<1 | 1.5 | 2>(1)
      const theme = ref<'system' | 'light' | 'dark'>('system')
      const language = ref('zh')
      const mixed = ref<1 | '1'>(1)
      return { language, mixed, mixedIdentityOptions, speed, speedOptions, theme, themeOptions }
    },
    template: `
      <section aria-label="Select behavior" class="grid max-w-md gap-4 p-6">
        <div class="grid gap-2 text-sm">
          <label for="ui-select-speed">默认倍速</label>
          <Select id="ui-select-speed" v-model="speed" :options="speedOptions" />
        </div>
        <div class="grid gap-2 text-sm">
          <label for="ui-select-theme">外观主题</label>
          <Select id="ui-select-theme" v-model="theme" :options="themeOptions" />
        </div>
        <div class="grid gap-2 text-sm">
          <label for="ui-select-mixed">同名混合类型</label>
          <Select id="ui-select-mixed" v-model="mixed" :options="mixedIdentityOptions" />
        </div>
        <div class="grid gap-2 text-sm">
          <label for="ui-select-lang">字幕语言</label>
          <Select id="ui-select-lang" v-model="language">
            <option value="zh">简体中文</option>
            <option value="ja">日本語</option>
            <option value="en">English</option>
          </Select>
        </div>
        <span class="text-sm">当前值：<output aria-live="polite">{{ typeof speed }}:{{ speed }} / {{ theme }} / {{ typeof mixed }}:{{ mixed }} / {{ language }}</output></span>
      </section>
    `,
  }),
})

Behavior.test('emits narrowed numeric and string values and supports slot options', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const speedSelect = canvas.getByRole('combobox', { name: '默认倍速' })
  const themeSelect = canvas.getByRole('combobox', { name: '外观主题' })
  const mixedSelect = canvas.getByRole('combobox', { name: '同名混合类型' }) as HTMLSelectElement
  const langSelect = canvas.getByRole('combobox', { name: '字幕语言' })
  const output = canvas.getByRole('status')

  await expect(output).toHaveTextContent('number:1 / system / number:1 / zh')

  await userEvent.selectOptions(speedSelect, '2')
  await expect(output).toHaveTextContent('number:2 / system / number:1 / zh')

  await userEvent.selectOptions(themeSelect, 'dark')
  await expect(output).toHaveTextContent('number:2 / dark / number:1 / zh')

  await userEvent.selectOptions(mixedSelect, mixedSelect.options[1]!)
  await expect(output).toHaveTextContent('number:2 / dark / string:1 / zh')

  await userEvent.selectOptions(mixedSelect, mixedSelect.options[0]!)
  await expect(output).toHaveTextContent('number:2 / dark / number:1 / zh')

  await userEvent.selectOptions(langSelect, 'ja')
  await expect(output).toHaveTextContent('number:2 / dark / number:1 / ja')
})
