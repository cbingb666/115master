import type { SegmentedControlOption, SegmentedControlProps, SegmentedControlSize } from '@115master/ui'
import { Button, SegmentedControl } from '@115master/ui'
import { expect, userEvent, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'

const sizes = ['sm', 'md'] as const satisfies readonly SegmentedControlSize[]

const viewOptions = [
  { value: 'list', label: '列表' },
  { value: 'card', label: '卡片' },
  { value: 'compact', label: '紧凑' },
] as const satisfies readonly SegmentedControlOption<'list' | 'card' | 'compact'>[]

const colorOptions = [
  { value: '#ffffff', label: '白色', swatch: '#ffffff' },
  { value: '#fde047', label: '黄色', swatch: '#fde047' },
  { value: '#45d6e8', label: '青色', swatch: '#45d6e8' },
  { value: '#70d65b', label: '绿色', swatch: '#70d65b' },
] as const

const partialDisabledOptions = [
  { value: 'stroke', label: '描边' },
  { value: 'glow', label: '发光', disabled: true },
  { value: 'shadow', label: '阴影' },
] as const

const meta = preview.meta({
  title: 'UI/SegmentedControl',
  component: SegmentedControl,
  args: {
    size: 'md',
    disabled: false,
    options: viewOptions,
    modelValue: 'list',
  } satisfies SegmentedControlProps,
  argTypes: {
    size: { control: 'inline-radio', options: sizes },
    disabled: { control: 'boolean' },
    options: { control: false },
    modelValue: { control: 'inline-radio', options: ['list', 'card', 'compact'] },
  },
  render: (args: SegmentedControlProps) => ({
    components: { SegmentedControl },
    setup() {
      const value = ref(args.modelValue)
      return { args, value }
    },
    template: `
      <div class="max-w-md p-6">
        <SegmentedControl
          v-bind="args"
          v-model="value"
          aria-label="视图模式"
        />
      </div>
    `,
  }),
  parameters: {
    docs: {
      description: {
        component: 'SegmentedControl 基于原生 radio 组实现，天然支持单 Tab 停靠与方向键漫游，并可通过 #option 插槽渲染图标或色点。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '默认',
})

export const SizesAndSlots = meta.story({
  name: '尺寸、自定义选项与嵌套主题',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { SegmentedControl },
    setup() {
      const smValue = ref<'list' | 'card' | 'compact'>('list')
      const mdValue = ref<'list' | 'card' | 'compact'>('card')
      const color = ref<(typeof colorOptions)[number]['value']>('#ffffff')
      return { color, colorOptions, mdValue, smValue, viewOptions }
    },
    template: `
      <section aria-label="SegmentedControl variants" class="grid max-w-2xl gap-6 p-6">
        <div class="grid gap-3">
          <span class="text-sm font-medium">sm</span>
          <SegmentedControl v-model="smValue" size="sm" :options="viewOptions" aria-label="小尺寸分段控件" />
        </div>
        <div class="grid gap-3">
          <span class="text-sm font-medium">md</span>
          <SegmentedControl v-model="mdValue" size="md" :options="viewOptions" aria-label="默认尺寸分段控件" />
        </div>
        <div class="grid gap-3">
          <span class="text-sm font-medium">#option 作用域插槽</span>
          <SegmentedControl v-model="color" size="sm" class="w-44 grid-flow-row grid-cols-2" :options="colorOptions" aria-label="字幕颜色">
            <template #option="{ option }">
              <span
                aria-hidden="true"
                class="size-2.5 shrink-0 rounded-full ring-1 ring-black/20 ring-inset"
                :style="{ backgroundColor: option.swatch }"
              />
              <span>{{ option.label }}</span>
            </template>
          </SegmentedControl>
        </div>
        <div class="grid gap-3">
          <span class="text-sm font-medium">整组禁用</span>
          <SegmentedControl :model-value="'list'" disabled :options="viewOptions" aria-label="禁用分段控件" />
        </div>
        <div class="grid gap-4 sm:grid-cols-2">
          <div data-theme="light" class="rounded-xl bg-base-100 p-4 text-base-content">
            <SegmentedControl
              data-story-segmented-theme="light"
              :model-value="'list'"
              size="sm"
              :options="viewOptions"
              aria-label="浅色主题分段控件"
            />
          </div>
          <div data-theme="dark" class="rounded-xl bg-base-100 p-4 text-base-content">
            <SegmentedControl
              data-story-segmented-theme="dark"
              :model-value="'list'"
              size="sm"
              :options="viewOptions"
              aria-label="深色主题分段控件"
            />
          </div>
        </div>
      </section>
    `,
  }),
})

SizesAndSlots.test('resolves distinct track surfaces across nested light and dark themes', async ({ canvasElement }) => {
  const lightTrack = canvasElement.querySelector<HTMLElement>('[data-story-segmented-theme="light"]')!
  const darkTrack = canvasElement.querySelector<HTMLElement>('[data-story-segmented-theme="dark"]')!

  await expect(getComputedStyle(lightTrack).backgroundColor).not.toBe(getComputedStyle(darkTrack).backgroundColor)
})

SizesAndSlots.test('keeps a gap between adjacent options in both sizes', async ({ canvasElement }) => {
  const canvas = within(canvasElement)

  for (const name of ['小尺寸分段控件', '默认尺寸分段控件']) {
    const group = within(canvas.getByRole('radiogroup', { name }))
    const list = group.getByRole('radio', { name: '列表' }).getBoundingClientRect()
    const card = group.getByRole('radio', { name: '卡片' }).getBoundingClientRect()
    await expect(card.left).toBeGreaterThan(list.right)
  }
})

SizesAndSlots.test('keeps gaps between options across columns and rows', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const colors = within(canvas.getByRole('radiogroup', { name: '字幕颜色' }))
  const white = colors.getByRole('radio', { name: '白色' }).getBoundingClientRect()
  const yellow = colors.getByRole('radio', { name: '黄色' }).getBoundingClientRect()
  const cyan = colors.getByRole('radio', { name: '青色' }).getBoundingClientRect()

  await expect(yellow.left).toBeGreaterThan(white.right)
  await expect(cyan.top).toBeGreaterThan(white.bottom)
})

export const Behavior = meta.story({
  name: '方向键漫游与单 Tab 停靠',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, SegmentedControl },
    setup() {
      const mode = ref<'list' | 'card' | 'compact'>('list')
      const outline = ref<'stroke' | 'glow' | 'shadow'>('stroke')
      return { mode, outline, partialDisabledOptions, viewOptions }
    },
    template: `
      <section aria-label="SegmentedControl behavior" class="grid max-w-md gap-4 p-6">
        <Button class="justify-self-start">前置按钮</Button>
        <SegmentedControl v-model="mode" :options="viewOptions" aria-label="文件布局" />
        <Button class="justify-self-start">后置按钮</Button>
        <SegmentedControl v-model="outline" size="sm" :options="partialDisabledOptions" aria-label="描边风格" />
        <span class="text-sm">当前选择：<output aria-live="polite">{{ mode }} / {{ outline }}</output></span>
      </section>
    `,
  }),
})

Behavior.test('roves focus and selection with ArrowRight/ArrowLeft and keeps a single Tab stop', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const listRadio = canvas.getByRole('radio', { name: '列表' })
  const cardRadio = canvas.getByRole('radio', { name: '卡片' })
  const strokeRadio = canvas.getByRole('radio', { name: '描边' })
  const shadowRadio = canvas.getByRole('radio', { name: '阴影' })
  const output = canvas.getByRole('status')

  canvas.getByRole('button', { name: '前置按钮' }).focus()
  await userEvent.tab()
  await expect(listRadio).toHaveFocus()
  await expect(listRadio).toBeChecked()

  await userEvent.keyboard('{ArrowRight}')
  await expect(cardRadio).toHaveFocus()
  await expect(cardRadio).toBeChecked()
  await expect(output).toHaveTextContent('card / stroke')

  await userEvent.keyboard('{ArrowLeft}')
  await expect(listRadio).toHaveFocus()
  await expect(listRadio).toBeChecked()
  await expect(output).toHaveTextContent('list / stroke')

  await userEvent.tab()
  await expect(canvas.getByRole('button', { name: '后置按钮' })).toHaveFocus()

  await userEvent.tab()
  await expect(strokeRadio).toHaveFocus()
  await userEvent.keyboard('{ArrowRight}')
  await expect(shadowRadio).toHaveFocus()
  await expect(shadowRadio).toBeChecked()
  await expect(output).toHaveTextContent('list / shadow')
})
