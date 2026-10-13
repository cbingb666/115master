import type { TextareaSize } from '@115master/ui'
import { Button, Textarea } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'

const sizes = ['xs', 'sm', 'md', 'lg', 'xl'] as const satisfies readonly TextareaSize[]
const examples = [
  { size: 'xs', label: 'Inline note' },
  { size: 'sm', label: 'Compact description' },
  { size: 'md', label: 'Form description' },
  { size: 'lg', label: 'Primary description' },
  { size: 'xl', label: 'Prominent description' },
] as const satisfies readonly { size: TextareaSize, label: string }[]

const meta = preview.meta({
  title: 'UI/Textarea',
  component: Textarea,
  args: {
    size: 'md',
  },
  argTypes: {
    size: { control: 'inline-radio', options: sizes },
    modelValue: { control: 'text' },
    modelModifiers: { control: false },
  },
  render: args => ({
    components: { Textarea },
    setup: () => ({ args }),
    template: `
      <div class="max-w-md p-6">
        <label class="grid gap-2 text-sm">
          <span>Description</span>
          <Textarea v-bind="args" placeholder="Enter a description" />
        </label>
      </div>
    `,
  }),
  parameters: {
    docs: {
      description: {
        component: 'Textarea 是保留原生属性与事件的多行文本控件；使用不透明主题表面，默认填满容器，rows 决定初始行数，Enter 保留换行语义。标签、校验文案与提交动作由调用方提供，aria-invalid 声明错误状态。',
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
    components: { Button, Textarea },
    setup: () => ({ examples }),
    template: `
      <section aria-label="Textarea sizes" class="grid w-full max-w-2xl gap-6 p-6">
        <div v-for="example in examples" :key="example.size" :data-ui-textarea-size="example.size" class="grid gap-2">
          <h3 class="text-sm font-medium">{{ example.size }} · {{ example.label }}</h3>
          <div class="flex items-start gap-2">
            <Textarea :size="example.size" :rows="1" :aria-label="example.label + ' single line'" placeholder="One row" class="ui-story-textarea-single min-w-0 flex-1" />
            <Button :size="example.size" :aria-label="'Apply ' + example.label">Apply</Button>
          </div>
          <Textarea :size="example.size" :rows="3" :aria-label="example.label + ' multiline'" placeholder="Three rows" class="ui-story-textarea-multiline" />
        </div>
      </section>
    `,
  }),
})

Sizes.test('keeps opaque textarea density aligned with buttons while native rows control height', async ({ canvasElement }) => {
  const context = document.createElement('canvas').getContext('2d')!

  for (const [size, height, font, line, padding] of [
    ['xs', 24, 12, 16, 3],
    ['sm', 32, 14, 20, 5],
    ['md', 40, 16, 24, 7],
    ['lg', 48, 16, 24, 11],
    ['xl', 56, 18, 28, 13],
  ] as const) {
    const fixture = canvasElement.querySelector<HTMLElement>(`[data-ui-textarea-size="${size}"]`)!
    const single = within(fixture).getByRole('textbox', { name: /single line$/ })
    const multiple = within(fixture).getByRole('textbox', { name: /multiline$/ })
    const action = within(fixture).getByRole('button', { name: /^Apply / })
    const style = getComputedStyle(single)

    context.clearRect(0, 0, 1, 1)
    context.fillStyle = style.backgroundColor
    context.fillRect(0, 0, 1, 1)
    await expect(context.getImageData(0, 0, 1, 1).data[3]).toBe(255)
    await expect(style.boxShadow).toBe('none')
    await expect(style.backdropFilter).toBe('none')
    await expect(single.getBoundingClientRect().height).toBe(height)
    await expect(action.getBoundingClientRect().height).toBe(height)
    await expect(action.getBoundingClientRect().top).toBe(single.getBoundingClientRect().top)
    await expect(multiple.getBoundingClientRect().height).toBe(height + line * 2)
    await expect(multiple.getBoundingClientRect().width).toBe(fixture.getBoundingClientRect().width)
    await expect(style.fontSize).toBe(`${font}px`)
    await expect(style.lineHeight).toBe(`${line}px`)
    await expect(style.paddingBlockStart).toBe(`${padding}px`)
    await expect(style.paddingBlockEnd).toBe(`${padding}px`)
  }
})

export const States = meta.story({
  name: '状态',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Textarea },
    template: `
      <section aria-label="Textarea states" class="grid max-w-md gap-4 p-6">
        <label class="grid gap-2 text-sm">
          <span>Editable</span>
          <Textarea :rows="2" value="Editable description" />
        </label>
        <label class="grid gap-2 text-sm">
          <span>Required description</span>
          <Textarea :rows="2" required aria-invalid="true" aria-describedby="ui-textarea-description-error" />
          <span id="ui-textarea-description-error" class="text-xs text-base-content">Enter a description.</span>
        </label>
        <label class="grid gap-2 text-sm">
          <span>Disabled</span>
          <Textarea :rows="2" disabled value="Unavailable description" />
        </label>
        <label class="grid gap-2 text-sm">
          <span>Read only</span>
          <Textarea :rows="2" readonly value="Read-only description" />
        </label>
      </section>
    `,
  }),
})

export const ScrollContainer = meta.story({
  name: '滚动容器内聚焦',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { Textarea },
    template: `
      <section aria-label="Scrollable form" class="max-w-xl bg-base-200 p-6">
        <div class="max-h-48 overflow-y-auto" data-ui-textarea-scroll>
          <label class="grid gap-3 text-sm">
            <span>Links</span>
            <Textarea :rows="5" placeholder="Enter one link per line" />
          </label>
        </div>
      </section>
    `,
  }),
})

ScrollContainer.test('keeps the focus indicator inside a field flush with its scroll container', async ({ canvasElement }) => {
  const field = within(canvasElement).getByRole('textbox', { name: 'Links' })
  const container = canvasElement.querySelector<HTMLElement>('[data-ui-textarea-scroll]')!
  await userEvent.click(field)
  await expect(field).toHaveFocus()
  await expect(field.getBoundingClientRect().left).toBe(container.getBoundingClientRect().left)
  await expect(field.getBoundingClientRect().right).toBe(container.getBoundingClientRect().right)
  await waitFor(() => expect(getComputedStyle(field).outlineColor).not.toBe('rgba(0, 0, 0, 0)'))
  const style = getComputedStyle(field)
  await expect(style.outlineStyle).toBe('solid')
  await expect(Number.parseFloat(style.outlineWidth)).toBeGreaterThan(0)
  await expect(Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset)).toBeLessThanOrEqual(0)
})

export const Behavior = meta.story({
  name: '多行键盘输入',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, Textarea },
    setup() {
      const value = ref('')

      return { value }
    },
    template: `
      <section aria-label="Textarea behavior" class="grid max-w-md gap-4 p-6">
        <Button class="justify-self-start">Start keyboard navigation</Button>
        <label class="grid gap-2 text-sm">
          <span>Notes</span>
          <Textarea v-model="value" :rows="3" name="notes" placeholder="Enter notes" />
        </label>
        <label class="grid gap-2 text-sm">
          <span>Disabled notes</span>
          <Textarea disabled :rows="2" value="Unavailable" />
        </label>
        <label class="grid gap-2 text-sm">
          <span>Reference notes</span>
          <Textarea readonly :rows="2" value="Reference" />
        </label>
        <span class="text-sm">Current value: <output aria-live="polite" class="whitespace-pre-wrap" data-ui-textarea-value>{{ value || 'Empty' }}</output></span>
      </section>
    `,
  }),
})

Behavior.test('preserves multiline keyboard editing and skips disabled fields', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const input = canvas.getByRole('textbox', { name: 'Notes' })
  const disabled = canvas.getByRole('textbox', { name: 'Disabled notes' })
  const readonly = canvas.getByRole('textbox', { name: 'Reference notes' })
  const output = canvas.getByRole('status')

  canvas.getByRole('button', { name: 'Start keyboard navigation' }).focus()
  await userEvent.tab()
  await expect(input).toHaveFocus()
  await userEvent.keyboard('First line{Enter}Second line')
  await expect(input).toHaveValue('First line\nSecond line')
  await expect(output).toHaveTextContent('First line Second line')

  await expect(disabled).toBeDisabled()
  await userEvent.tab()
  await expect(readonly).toHaveFocus()
  await userEvent.keyboard('Changed')
  await expect(readonly).toHaveValue('Reference')
  await expect(disabled).toHaveValue('Unavailable')
})
