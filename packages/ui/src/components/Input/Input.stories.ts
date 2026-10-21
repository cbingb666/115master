import type { ButtonSize, InputShape, InputSize, InputVariant } from '@115master/ui'
import type { CDPSession } from '@vitest/browser-playwright'
import { Button, Input } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'

const sizes = ['xs', 'sm', 'md', 'lg', 'xl'] as const satisfies readonly InputSize[]
const shapes = ['default', 'pill'] as const satisfies readonly InputShape[]
const variants = ['default', 'plain'] as const satisfies readonly InputVariant[]
const examples = [
  { size: 'xs', label: 'Inline value', description: 'Inline edits and terse values', action: undefined },
  { size: 'sm', label: 'Compact filter', description: 'Dense menus and short numeric fields', action: 'xs' },
  { size: 'md', label: 'Form title', description: 'Default forms and toolbar search', action: 'xs' },
  { size: 'lg', label: 'Account name', description: 'Primary entry and touch interfaces', action: 'sm' },
  { size: 'xl', label: 'Prominent entry', description: 'Reserved for prominent entry points', action: 'md' },
] as const satisfies readonly { size: InputSize, label: string, description: string, action: ButtonSize | undefined }[]

const meta = preview.meta({
  title: 'UI/Input',
  component: Input,
  args: {
    variant: 'default',
    size: 'md',
    shape: 'default',
  },
  argTypes: {
    variant: { control: 'inline-radio', options: variants },
    size: { control: 'inline-radio', options: sizes },
    shape: { control: 'inline-radio', options: shapes },
    modelValue: { control: 'text' },
    modelModifiers: { control: false },
  },
  render: args => ({
    components: { Input },
    setup: () => ({ args }),
    template: `
      <div class="max-w-md p-6">
        <label class="grid gap-2 text-sm">
          <span>Title</span>
          <Input v-bind="args" placeholder="Enter a title" />
        </label>
      </div>
    `,
  }),
  parameters: {
    docs: {
      description: {
        component: 'Input 是保留原生属性与事件的单行文本控件；默认使用不透明主题表面并填满容器，plain 可嵌入已有表面的面板，仅用底部强调线标识焦点。前后缀由 slot 组合；标签、校验文案与清空动作由调用方提供，aria-invalid 声明错误状态。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '默认',
})

export const Autofill = meta.story({
  name: '浏览器自动填充',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Input },
    template: `
      <form aria-label="Saved credentials" class="grid max-w-md gap-4 bg-base-200 p-6" @submit.prevent>
        <label class="grid gap-2 text-sm">
          <span>Account</span>
          <Input size="lg" name="username" autocomplete="username" value="example" class="ui-story-autofill-account" />
        </label>
        <label class="grid gap-2 text-sm">
          <span>Password</span>
          <Input size="lg" name="password" type="password" autocomplete="current-password" value="example" class="ui-story-autofill-password" />
        </label>
        <label class="grid gap-2 text-sm">
          <span>Embedded account</span>
          <Input variant="plain" name="embedded" autocomplete="username" value="example" class="ui-story-autofill-embedded" />
        </label>
      </form>
    `,
  }),
})

Autofill.test('keeps autofilled credentials on a continuous theme surface', async ({ canvasElement }) => {
  const { cdp, page } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const canvas = within(canvasElement)
  await session.send('DOM.enable')
  await session.send('CSS.enable')
  const { nodes } = await session.send('DOM.getFlattenedDocument', { depth: -1, pierce: true })

  for (const [name, selector] of [
    ['Account', '.ui-story-autofill-account'],
    ['Password', '.ui-story-autofill-password'],
    ['Embedded account', '.ui-story-autofill-embedded'],
  ]) {
    const input = canvas.getByLabelText(name) as HTMLInputElement
    const surface = canvasElement.querySelector<HTMLElement>(selector)!
    input.scrollIntoView({ block: 'center' })
    const node = nodes.find(node => node.nodeName === 'INPUT' && node.attributes?.[node.attributes.indexOf('name') + 1] === input.name)!
    await session.send('CSS.forcePseudoState', { nodeId: node.nodeId, forcedPseudoClasses: ['autofill'] })

    try {
      await expect(input.matches(':autofill')).toBe(true)
      for (const focused of [false, true]) {
        if (focused)
          input.focus()
        const screenshot = await page.elementLocator(surface).screenshot({ save: false, scale: 'css' })
        const image = new Image()
        image.src = `data:image/png;base64,${screenshot}`
        await image.decode()
        const context = document.createElement('canvas').getContext('2d')!
        context.canvas.width = image.width
        context.canvas.height = image.height
        context.drawImage(image, 0, 0)
        /** An inset browser fill must not paint a second surface inside the field. */
        const pixel = context.getImageData(image.width - 30, Math.floor(image.height / 2), 1, 1).data
        const reference = document.createElement('canvas').getContext('2d')!
        reference.fillStyle = getComputedStyle(name === 'Embedded account' ? canvas.getByRole('form') : surface).backgroundColor
        reference.fillRect(0, 0, 1, 1)
        await expect(Array.from(pixel)).toEqual(Array.from(reference.getImageData(0, 0, 1, 1).data))
        await expect(getComputedStyle(input).webkitTextFillColor).toBe(getComputedStyle(surface).color)
      }
    }
    finally {
      input.blur()
      await session.send('CSS.forcePseudoState', { nodeId: node.nodeId, forcedPseudoClasses: [] })
    }
  }
})

export const Sizes = meta.story({
  name: '尺寸',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, Input },
    setup: () => ({ examples }),
    template: `
      <section aria-label="Input sizes" class="grid w-full max-w-2xl gap-6 p-6">
        <div v-for="example in examples" :key="example.size" :data-ui-input-size="example.size" class="grid gap-2">
          <label :for="'ui-input-size-' + example.size" class="text-sm font-medium">{{ example.size }} · {{ example.label }}</label>
          <div class="flex items-center gap-2">
            <Input :id="'ui-input-size-' + example.size" :size="example.size" :placeholder="example.label" class="ui-story-input-surface min-w-0 flex-1">
              <template v-if="example.action" #suffix>
                <Button :size="example.action" variant="ghost" :aria-label="'Clear ' + example.label">Clear</Button>
              </template>
            </Input>
            <Button :size="example.size" :aria-label="'Apply ' + example.label">Apply</Button>
          </div>
          <p class="text-xs text-base-content/70">{{ example.description }}</p>
        </div>
      </section>
    `,
  }),
})

Sizes.test('aligns deliberate field sizes with buttons and contains suffix actions on opaque surfaces', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const context = document.createElement('canvas').getContext('2d')!

  for (const [size, height, font, line, padding] of [
    ['xs', 24, 12, 16, 8],
    ['sm', 32, 14, 20, 10],
    ['md', 40, 16, 24, 12],
    ['lg', 48, 16, 24, 16],
    ['xl', 56, 18, 28, 20],
  ] as const) {
    const fixture = canvasElement.querySelector<HTMLElement>(`[data-ui-input-size="${size}"]`)!
    const surface = fixture.querySelector<HTMLElement>('.ui-story-input-surface')!
    const input = within(fixture).getByRole('textbox')
    const action = within(fixture).getByRole('button', { name: /^Apply / })
    const suffix = within(fixture).queryByRole('button', { name: /^Clear / })
    const style = getComputedStyle(surface)
    const bounds = surface.getBoundingClientRect()
    const adjacent = action.getBoundingClientRect()

    context.clearRect(0, 0, 1, 1)
    context.fillStyle = style.backgroundColor
    context.fillRect(0, 0, 1, 1)
    await expect(context.getImageData(0, 0, 1, 1).data[3]).toBe(255)
    await expect(style.boxShadow).toBe('none')
    await expect(style.backdropFilter).toBe('none')
    await expect(bounds.height).toBe(height)
    await expect(adjacent.height).toBe(height)
    await expect(adjacent.top).toBe(bounds.top)
    await expect(getComputedStyle(input).fontSize).toBe(`${font}px`)
    await expect(getComputedStyle(input).lineHeight).toBe(`${line}px`)
    await expect(style.paddingInlineStart).toBe(`${padding}px`)
    await expect(style.paddingInlineEnd).toBe(`${padding}px`)

    if (suffix) {
      const bounds = suffix.getBoundingClientRect()
      await expect(bounds.top).toBeGreaterThanOrEqual(surface.getBoundingClientRect().top + 1)
      await expect(bounds.bottom).toBeLessThanOrEqual(surface.getBoundingClientRect().bottom - 1)
      await expect(bounds.right).toBeLessThan(surface.getBoundingClientRect().right)
    }
  }

  await expect(canvas.queryByRole('button', { name: 'Clear Inline value' })).not.toBeInTheDocument()
})

export const Content = meta.story({
  name: '前后缀组合',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Input },
    template: `
      <section aria-label="Input content" class="grid max-w-md gap-4 p-6">
        <label class="grid gap-2 text-sm">
          <span>Search</span>
          <Input type="search" shape="pill" placeholder="Search entries">
            <template #prefix>
              <svg aria-hidden="true" viewBox="0 0 16 16" class="size-4" fill="none" stroke="currentColor" stroke-width="1.5">
                <circle cx="6.5" cy="6.5" r="4.5" />
                <path d="m10 10 4 4" />
              </svg>
            </template>
          </Input>
        </label>
        <label class="grid gap-2 text-sm">
          <span>Website</span>
          <Input placeholder="example" aria-describedby="ui-input-domain-help">
            <template #prefix><span aria-hidden="true">https://</span></template>
            <template #suffix><span aria-hidden="true">.com</span></template>
          </Input>
          <span id="ui-input-domain-help" class="text-xs text-base-content/70">Enter the name between https:// and .com.</span>
        </label>
      </section>
    `,
  }),
})

export const States = meta.story({
  name: '状态',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Input },
    template: `
      <section aria-label="Input states" class="grid max-w-md gap-4 p-6">
        <label class="grid gap-2 text-sm">
          <span>Editable</span>
          <Input value="Editable value" />
        </label>
        <label class="grid gap-2 text-sm">
          <span>Required title</span>
          <Input required aria-invalid="true" aria-describedby="ui-input-title-error" />
          <span id="ui-input-title-error" class="text-xs text-base-content">Enter a title.</span>
        </label>
        <label class="grid gap-2 text-sm">
          <span>Disabled</span>
          <Input disabled value="Unavailable value" />
        </label>
        <label class="grid gap-2 text-sm">
          <span>Read only</span>
          <Input readonly value="Read-only value" />
        </label>
      </section>
    `,
  }),
})

export const Responsive = meta.story({
  name: '短字段与流动搜索',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Input },
    template: `
      <section aria-label="Input responsive widths" class="grid w-full max-w-2xl gap-6 p-6">
        <label class="grid gap-2 text-sm">
          <span>Page number</span>
          <span data-ui-input-fixed class="w-20">
            <Input size="sm" type="number" min="1" value="1" class="ui-story-input-fixed" />
          </span>
        </label>
        <label class="grid gap-2 text-sm">
          <span>Search entries</span>
          <span data-ui-input-fluid class="min-w-0">
            <Input type="search" shape="pill" placeholder="Search entries" class="ui-story-input-fluid">
              <template #prefix>
                <svg aria-hidden="true" viewBox="0 0 16 16" class="size-4" fill="none" stroke="currentColor" stroke-width="1.5">
                  <circle cx="6.5" cy="6.5" r="4.5" />
                  <path d="m10 10 4 4" />
                </svg>
              </template>
            </Input>
          </span>
        </label>
      </section>
    `,
  }),
})

Responsive.test('fills the available width for short fields and fluid search', async ({ canvasElement }) => {
  const fixed = canvasElement.querySelector<HTMLElement>('[data-ui-input-fixed]')!
  const fluid = canvasElement.querySelector<HTMLElement>('[data-ui-input-fluid]')!
  const short = canvasElement.querySelector<HTMLElement>('.ui-story-input-fixed')!
  const search = canvasElement.querySelector<HTMLElement>('.ui-story-input-fluid')!

  await expect(short.getBoundingClientRect().width).toBe(80)
  await expect(short.getBoundingClientRect().width).toBe(fixed.getBoundingClientRect().width)
  await expect(search.getBoundingClientRect().width).toBe(fluid.getBoundingClientRect().width)
  await expect(search.getBoundingClientRect().width).toBeGreaterThan(short.getBoundingClientRect().width)
})

export const Embedded = meta.story({
  name: '嵌入面板的搜索',
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story: '当面板已提供表面与轮廓时，plain 仅保留输入布局和底部聚焦提示，避免再叠加一层输入框。',
      },
    },
  },
  render: () => ({
    components: { Button, Input },
    setup() {
      const value = ref('')

      return { value }
    },
    template: `
      <div class="grid w-full max-w-2xl gap-4 bg-base-200 p-6">
        <Button class="justify-self-start">Start embedded search</Button>
        <section aria-label="Search panel" class="rounded-2xl border border-base-300 bg-base-100">
          <header class="p-4">
            <label for="ui-input-embedded" class="sr-only">Search entries</label>
            <Input id="ui-input-embedded" v-model="value" type="search" size="lg" variant="plain" placeholder="Search entries" class="ui-story-input-embedded">
              <template #prefix>
                <svg aria-hidden="true" viewBox="0 0 16 16" class="size-5" fill="none" stroke="currentColor" stroke-width="1.5">
                  <circle cx="6.5" cy="6.5" r="4.5" />
                  <path d="m10 10 4 4" />
                </svg>
              </template>
              <template #suffix>
                <Button size="sm" variant="ghost" aria-label="Clear embedded query" @click="value = ''">Clear</Button>
              </template>
            </Input>
          </header>
          <div class="border-t border-base-300 p-4 text-sm">
            Current query: <output aria-live="polite" data-ui-input-embedded-value>{{ value || 'No query' }}</output>
          </div>
        </section>
      </div>
    `,
  }),
})

Embedded.test('embeds without a second frame and keeps keyboard focus on the bottom edge', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const input = canvas.getByRole('searchbox', { name: 'Search entries' })
  const surface = canvasElement.querySelector<HTMLElement>('.ui-story-input-embedded')!
  const context = document.createElement('canvas').getContext('2d')!
  const opacity = (color: string) => {
    context.clearRect(0, 0, 1, 1)
    context.fillStyle = color
    context.fillRect(0, 0, 1, 1)
    return context.getImageData(0, 0, 1, 1).data[3]
  }
  const resting = getComputedStyle(surface)

  await expect(opacity(resting.backgroundColor)).toBe(0)
  await expect(resting.borderRadius).toBe('0px')
  await expect(resting.boxShadow).toBe('none')
  await expect(resting.backdropFilter).toBe('none')
  await expect(surface.getBoundingClientRect().height).toBe(48)
  for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
    await expect(Number.parseFloat(resting[`border${side}Width`]) === 0 || opacity(resting[`border${side}Color`]) === 0).toBe(true)
  }

  canvas.getByRole('button', { name: 'Start embedded search' }).focus()
  await userEvent.tab()
  await expect(input).toHaveFocus()
  await waitFor(() => {
    const focused = getComputedStyle(surface)
    expect(opacity(focused.backgroundColor)).toBe(0)
    expect(Number.parseFloat(focused.borderBottomWidth)).toBeGreaterThanOrEqual(1)
    expect(opacity(focused.borderBottomColor)).toBeGreaterThan(0)
    expect(focused.outlineStyle === 'none' || Number.parseFloat(focused.outlineWidth) === 0 || opacity(focused.outlineColor) === 0).toBe(true)
    expect(focused.boxShadow).toBe('none')
    for (const side of ['Top', 'Right', 'Left'] as const)
      expect(Number.parseFloat(focused[`border${side}Width`]) === 0 || opacity(focused[`border${side}Color`]) === 0).toBe(true)
  })
  await userEvent.keyboard('Example')
  await expect(input).toHaveValue('Example')
  await expect(canvas.getByRole('status')).toHaveTextContent('Example')
  await userEvent.tab()
  await expect(canvas.getByRole('button', { name: 'Clear embedded query' })).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  await expect(input).toHaveValue('')
  await expect(canvas.getByRole('status')).toHaveTextContent('No query')
})

export const Behavior = meta.story({
  name: '键盘输入与清空',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, Input },
    setup() {
      const value = ref('')

      return { value }
    },
    template: `
      <section aria-label="Input behavior" class="grid max-w-md gap-4 p-6">
        <Button class="justify-self-start">Start keyboard navigation</Button>
        <div class="grid gap-2 text-sm">
          <label for="ui-input-query">Query</label>
          <Input id="ui-input-query" v-model="value" name="query" placeholder="Enter a query">
            <template #suffix>
              <Button size="xs" variant="ghost" aria-label="Clear query" @click="value = ''">Clear</Button>
            </template>
          </Input>
        </div>
        <label class="grid gap-2 text-sm">
          <span>Disabled value</span>
          <Input disabled value="Unavailable" />
        </label>
        <label class="grid gap-2 text-sm">
          <span>Reference value</span>
          <Input readonly value="Reference" />
        </label>
        <span class="text-sm">Current value: <output aria-live="polite" data-ui-input-value>{{ value || 'Empty' }}</output></span>
      </section>
    `,
  }),
})

Behavior.test('supports keyboard editing and a suffix action while preserving unavailable fields', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const input = canvas.getByRole('textbox', { name: 'Query' })
  const clear = canvas.getByRole('button', { name: 'Clear query' })
  const disabled = canvas.getByRole('textbox', { name: 'Disabled value' })
  const readonly = canvas.getByRole('textbox', { name: 'Reference value' })
  const output = canvas.getByRole('status')

  canvas.getByRole('button', { name: 'Start keyboard navigation' }).focus()
  await userEvent.tab()
  await expect(input).toHaveFocus()
  await userEvent.keyboard('Example')
  await expect(input).toHaveValue('Example')
  await expect(output).toHaveTextContent('Example')

  await userEvent.tab()
  await expect(clear).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  await expect(input).toHaveValue('')
  await expect(output).toHaveTextContent('Empty')

  await expect(disabled).toBeDisabled()
  await userEvent.tab()
  await expect(readonly).toHaveFocus()
  await userEvent.keyboard('Changed')
  await expect(readonly).toHaveValue('Reference')
  await expect(disabled).toHaveValue('Unavailable')
})
