import type { DialogMaterial, DialogProps, DialogSize } from '@115master/ui'
import type { CDPSession } from '@vitest/browser-playwright'
import { Button, Dialog, DialogHeader, Input } from '@115master/ui'
import { useArgs } from 'storybook/preview-api'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'

const sizes = [
  'sm',
  'md',
  'lg',
  'xl',
  'full',
] as const satisfies readonly DialogSize[]

const materials = ['panel', 'canvas'] as const satisfies readonly DialogMaterial[]

async function hidden(dialog: HTMLElement) {
  await waitFor(() => expect(dialog).not.toHaveAttribute('open'))
}

const meta = preview.meta({
  title: 'UI/Dialog',
  component: Dialog,
  args: {
    open: false,
    size: 'md',
    material: 'panel',
    immersive: true,
    inset: true,
    closeOnEscape: true,
    closeOnBackdrop: true,
  },
  argTypes: {
    open: { control: 'boolean' },
    title: { control: 'text' },
    description: { control: 'text' },
    label: { control: 'text' },
    size: { control: 'inline-radio', options: sizes },
    material: { control: 'inline-radio', options: materials },
    immersive: { control: 'boolean' },
    inset: { control: 'boolean' },
    closeOnEscape: { control: 'boolean' },
    closeOnBackdrop: { control: 'boolean' },
    initialFocus: { control: false },
  },
  render: (args) => {
    const [, update] = useArgs<DialogProps>()

    return {
      components: { Button, Dialog },
      setup: () => ({
        args,
        set: (open: boolean) => update({ open }),
      }),
      template: `
        <main aria-label="Default Dialog" class="flex min-h-80 items-center justify-center p-6">
          <Button
            aria-haspopup="dialog"
            :aria-expanded="args.open"
            @click="set(true)"
          >
            Open Dialog
          </Button>

          <Dialog
            v-bind="args"
            aria-label="Default Dialog"
            @update:open="set"
          >
            <p>Use the controls to explore the Dialog contract.</p>

            <template #actions>
              <Button color="primary" variant="solid" @click="set(false)">Close Dialog</Button>
            </template>
          </Dialog>
        </main>
      `,
    }
  },
  parameters: {
    docs: {
      description: {
        component:
          '结构化任务表面，用于确认、输入、选择与聚焦流程；默认使用沉浸式头尾渐变，并按标题和操作区的实际高度预留内容空间。紧凑视口呈现为 bottom sheet。自带滚动布局的内容可设置 inset=false；immersive=false 可恢复普通布局。业务文案、操作语义和命令式编排由应用或 Modal Service 提供。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '默认',
})

export const Canvas = meta.story({
  name: '页面底色',
  args: { material: 'canvas' },
})

export const Sizes = meta.story({
  name: '尺寸与响应式呈现',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, Dialog },
    setup() {
      const open = ref<DialogSize>()
      const phase = ref('idle')

      function show(size: DialogSize) {
        open.value = size
        phase.value = `${size} opening`
      }

      return { open, phase, show, sizes }
    },
    template: `
      <main aria-label="Dialog sizes" class="flex min-h-80 flex-col items-center justify-center gap-3 p-6">
        <div class="flex flex-wrap justify-center gap-3">
          <Button
            v-for="size in sizes"
            :key="size"
            aria-haspopup="dialog"
            :aria-expanded="open === size"
            @click="show(size)"
          >
            Open {{ size }}
          </Button>
        </div>
        <span>
          Phase:
          <output aria-live="polite" data-ui-dialog-size-phase>{{ phase }}</output>
        </span>

        <Dialog
          v-for="size in sizes"
          :key="size"
          :open="open === size"
          :size="size"
          :title="size.toUpperCase() + ' Dialog'"
          :description="size + ' responsive presentation'"
          @update:open="open = $event ? size : undefined"
          @opened="phase = size + ' opened'"
          @closed="phase = size + ' closed'"
        >
          <p>The content keeps its own layout and scrolling decisions.</p>

          <template #actions>
            <Button @click="open = undefined">Close {{ size }}</Button>
          </template>
        </Dialog>
      </main>
    `,
  }),
})

Sizes.test('proves sizes and responsive presentation', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const desktop = window.matchMedia('(min-width: 40rem)').matches
  const phase = canvasElement.querySelector<HTMLOutputElement>('[data-ui-dialog-size-phase]')
  const widths: number[] = []

  if (!phase)
    throw new Error('Dialog sizes story did not render its observable phase')

  for (const size of sizes) {
    await userEvent.click(canvas.getByRole('button', { name: `Open ${size}` }))
    const dialog = await canvas.findByRole('dialog', { name: `${size.toUpperCase()} Dialog` })
    const panel = dialog.querySelector<HTMLElement>('[data-ui-dialog-panel]')

    if (!panel)
      throw new Error(`${size} Dialog did not render its public panel`)

    await expect(dialog).toHaveAttribute('data-ui-dialog-size', size)
    await expect(dialog).toHaveAttribute('data-ui-dialog-placement', desktop ? 'center' : 'bottom')
    await waitFor(() => expect(phase).toHaveTextContent(`${size} opened`))
    await waitFor(() => expect(panel).toBeVisible())
    await expect(getComputedStyle(dialog).alignItems).toBe(desktop ? 'center' : 'flex-end')
    await waitFor(() => expect(panel.getBoundingClientRect().width).toBeCloseTo(panel.offsetWidth, 0))
    widths.push(panel.getBoundingClientRect().width)

    await userEvent.click(canvas.getByRole('button', { name: `Close ${size}` }))
    await hidden(dialog)
  }

  if (!desktop) {
    for (const width of widths)
      await expect(width).toBeCloseTo(window.innerWidth, 0)
    return
  }

  for (const [index, width] of widths.slice(1).entries())
    await expect(width).toBeGreaterThanOrEqual((widths[index] ?? 0) - 1)
  await expect(widths[widths.length - 1] ?? 0).toBeGreaterThan(widths[0] ?? 0)
})

export const Content = meta.story({
  name: '标题、描述与可访问名称',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, Dialog },
    setup() {
      const open = ref('')

      return { open }
    },
    template: `
      <main aria-label="Dialog content" class="flex min-h-80 flex-wrap items-center justify-center gap-3 p-6">
        <Button aria-haspopup="dialog" :aria-expanded="open === 'props'" @click="open = 'props'">
          Open prop content
        </Button>
        <Button aria-haspopup="dialog" :aria-expanded="open === 'slots'" @click="open = 'slots'">
          Open slot content
        </Button>
        <Button aria-haspopup="dialog" :aria-expanded="open === 'label'" @click="open = 'label'">
          Open label-only Dialog
        </Button>

        <Dialog
          :open="open === 'props'"
          :immersive="false"
          title="Prop title"
          description="Prop description"
          @update:open="open = $event ? 'props' : ''"
        >
          <p>Default slot content.</p>

          <template #actions>
            <Button @click="open = ''">Close prop content</Button>
          </template>
        </Dialog>

        <Dialog
          :open="open === 'slots'"
          @update:open="open = $event ? 'slots' : ''"
        >
          <template #title>Slot title</template>
          <template #description>Slot description</template>
          <p>Default slot content.</p>

          <template #actions>
            <Button @click="open = ''">Close slot content</Button>
          </template>
        </Dialog>

        <Dialog
          :open="open === 'label'"
          label="Label-only Dialog"
          @update:open="open = $event ? 'label' : ''"
        >
          <p>The accessible name does not require a visible heading.</p>

          <template #actions>
            <Button @click="open = ''">Close label-only Dialog</Button>
          </template>
        </Dialog>
      </main>
    `,
  }),
})

Content.test('proves prop, slot, and label-only accessible names', async ({ canvasElement }) => {
  const canvas = within(canvasElement)

  await userEvent.click(canvas.getByRole('button', { name: 'Open prop content' }))
  let dialog = await canvas.findByRole('dialog', { name: 'Prop title' })
  let title = canvas.getByRole('heading', { name: 'Prop title' })
  let description = canvas.getByText('Prop description')

  await expect(dialog).toHaveAttribute('aria-labelledby', title.id)
  await expect(dialog).toHaveAttribute('aria-describedby', description.id)
  await expect(dialog).not.toHaveAttribute('data-ui-dialog-immersive')
  await userEvent.click(canvas.getByRole('button', { name: 'Close prop content' }))
  await hidden(dialog)

  await userEvent.click(canvas.getByRole('button', { name: 'Open slot content' }))
  dialog = await canvas.findByRole('dialog', { name: 'Slot title' })
  title = canvas.getByRole('heading', { name: 'Slot title' })
  description = canvas.getByText('Slot description')

  await expect(dialog).toHaveAttribute('data-ui-dialog-immersive', 'true')
  await expect(dialog).toHaveAttribute('aria-labelledby', title.id)
  await expect(dialog).toHaveAttribute('aria-describedby', description.id)
  await waitFor(() => {
    const content = within(dialog).getByText('Default slot content.').getBoundingClientRect()
    expect(content.top).toBeGreaterThanOrEqual(description.getBoundingClientRect().bottom)
    expect(content.bottom).toBeLessThanOrEqual(within(dialog).getByRole('button', { name: 'Close slot content' }).getBoundingClientRect().top)
  })
  await userEvent.click(canvas.getByRole('button', { name: 'Close slot content' }))
  await hidden(dialog)

  await userEvent.click(canvas.getByRole('button', { name: 'Open label-only Dialog' }))
  dialog = await canvas.findByRole('dialog', { name: 'Label-only Dialog' })

  await expect(dialog).toHaveAttribute('aria-label', 'Label-only Dialog')
  await expect(dialog).not.toHaveAttribute('aria-labelledby')
  await expect(dialog).toHaveAttribute('data-ui-dialog-immersive', 'true')
  await expect(within(dialog).queryByRole('heading')).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: 'Close label-only Dialog' }))
  await hidden(dialog)
})

export const Overflow = meta.story({
  name: '滚动边界',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, Dialog },
    setup() {
      const open = ref(false)
      const items = Array.from({ length: 40 }, (_, index) => index + 1)
      const expanded = ref(false)

      return { expanded, items, open }
    },
    template: `
      <main
        aria-label="Dialog overflow"
        class="h-screen overflow-y-auto"
        data-ui-dialog-background
      >
        <div class="flex min-h-[200vh] items-start justify-center p-6">
          <Button aria-haspopup="dialog" :aria-expanded="open" @click="open = true">
            Open overflow Dialog
          </Button>

          <Dialog
            :open="open"
            title="Overflow Dialog"
            :description="expanded ? 'A longer description that wraps across multiple lines on compact screens, while the first and last content items remain reachable without being covered by the fixed header and actions.' : undefined"
            @update:open="open = $event"
          >
            <a href="#overflow-end">Jump to end</a>
            <Button @click="expanded = true">Expand description</Button>
            <p v-for="item in items" :key="item">Scrollable item {{ item }}</p>
            <span id="overflow-end">End of scrollable content</span>

            <template #actions>
              <p v-if="expanded" class="w-full">Additional actions can wrap onto another row.</p>
              <Button @click="open = false">Close overflow Dialog</Button>
            </template>
          </Dialog>
        </div>
      </main>
    `,
  }),
})

Overflow.test('contains boundary scrolling inside the Dialog', async ({ canvasElement }) => {
  const canvas = within(canvasElement)

  await userEvent.click(canvas.getByRole('button', { name: 'Open overflow Dialog' }))
  const dialog = await canvas.findByRole('dialog', { name: 'Overflow Dialog' })
  const title = canvas.getByRole('heading', { name: 'Overflow Dialog' })
  const scroller = within(dialog).getByText('Scrollable item 40').parentElement

  if (!scroller)
    throw new Error('Overflow Dialog did not render its content scroller')

  await expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight)
  await expect(getComputedStyle(scroller).overscrollBehavior).toBe('contain none')
  await expect(dialog).toHaveAttribute('data-ui-dialog-immersive', 'true')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Expand description' }))
  const start = within(dialog).getByRole('link', { name: 'Jump to end' })
  const end = within(dialog).getByText('End of scrollable content')
  const description = within(dialog).getByText(/A longer description/)
  const actions = within(dialog).getByText('Additional actions can wrap onto another row.')
  scroller.scrollTop += 1
  await waitFor(() => {
    expect(start.getBoundingClientRect().top).toBeGreaterThanOrEqual(description.getBoundingClientRect().bottom)
    expect(start.getBoundingClientRect().left).toBeCloseTo(title.getBoundingClientRect().left, 0)
    const track = dialog.querySelector('[data-ui-scrollbar-track="y"]')
    expect(track).toBeVisible()
    expect(track?.getBoundingClientRect().top).toBeGreaterThanOrEqual(description.getBoundingClientRect().bottom)
    expect(track?.getBoundingClientRect().bottom).toBeLessThanOrEqual(actions.getBoundingClientRect().top)
  })
  await Promise.all(dialog.getAnimations({ subtree: true })
    .filter(animation => animation.timeline === document.timeline)
    .map(animation => animation.finished))
  const position = title.getBoundingClientRect().top
  await waitFor(() => {
    scroller.scrollTop = scroller.scrollHeight
    expect(end.getBoundingClientRect().bottom).toBeLessThanOrEqual(actions.getBoundingClientRect().top)
    expect(end.getBoundingClientRect().top).toBeGreaterThanOrEqual(description.getBoundingClientRect().bottom)
    expect(title.getBoundingClientRect().top).toBeCloseTo(position, 0)
  })
})

export const Lifecycle = meta.story({
  name: '受控生命周期与焦点',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, Dialog },
    setup() {
      const open = ref(false)
      const phase = ref('idle')

      return { open, phase }
    },
    template: `
      <main aria-label="Dialog lifecycle" class="flex min-h-80 flex-col items-center justify-center gap-3 p-6">
        <Button aria-haspopup="dialog" :aria-expanded="open" @click="open = true">
          Open lifecycle Dialog
        </Button>
        <span>
          Phase:
          <output aria-live="polite" data-ui-dialog-phase>{{ phase }}</output>
        </span>

        <Dialog
          :open="open"
          title="Move selected files?"
          description="The selected files will remain available in the recycle bin."
          initial-focus="#dialog-confirm"
          @update:open="open = $event"
          @opened="phase = 'opened'"
          @closed="phase = 'closed'"
        >
          <p>Choose where the selected files should go next.</p>

          <template #actions>
            <Button color="neutral" @click="open = false">Cancel move</Button>
            <Button id="dialog-confirm" color="primary" @click="open = false">
              Move to recycle bin
            </Button>
          </template>
        </Dialog>
      </main>
    `,
  }),
})

Lifecycle.test('proves controlled state, lifecycle, and focus behavior', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const trigger = canvas.getByRole('button', { name: 'Open lifecycle Dialog' })
  const phase = canvasElement.querySelector<HTMLOutputElement>('[data-ui-dialog-phase]')

  if (!phase)
    throw new Error('Dialog lifecycle story did not render its observable phase')

  trigger.focus()
  await userEvent.click(trigger)

  const dialog = await canvas.findByRole('dialog', { name: 'Move selected files?' })
  const title = canvas.getByRole('heading', { name: 'Move selected files?' })
  const description = canvas.getByText('The selected files will remain available in the recycle bin.')
  const confirm = canvas.getByRole('button', { name: 'Move to recycle bin' })

  await expect(dialog).toHaveAttribute('open')
  await expect(dialog).toHaveAttribute('aria-modal', 'true')
  await expect(dialog).toHaveAttribute('aria-labelledby', title.id)
  await expect(dialog).toHaveAttribute('aria-describedby', description.id)
  await expect(dialog.matches(':modal')).toBe(true)
  await waitFor(() => expect(confirm).toHaveFocus())
  await waitFor(() => expect(phase).toHaveTextContent('opened'))

  trigger.focus()
  await expect(dialog.contains(document.activeElement)).toBe(true)

  await userEvent.click(canvas.getByRole('button', { name: 'Cancel move' }))
  await hidden(dialog)
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(trigger).toHaveFocus()
  await expect(phase).toHaveTextContent('closed')
})

export const Dismissal = meta.story({
  name: 'Escape 与蒙层关闭策略',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, Dialog, Input },
    setup() {
      const open = ref('')
      const reason = ref('none')

      function show(value: 'default' | 'escape' | 'backdrop') {
        open.value = value
        reason.value = 'none'
      }

      return { open, reason, show }
    },
    template: `
      <main aria-label="Dialog dismissal" class="flex min-h-80 flex-col items-center justify-center gap-3 p-6">
        <div class="flex flex-wrap justify-center gap-3">
          <Button aria-haspopup="dialog" :aria-expanded="open === 'default'" @click="show('default')">
            Open default policy
          </Button>
          <Button aria-haspopup="dialog" :aria-expanded="open === 'escape'" @click="show('escape')">
            Open Escape-protected
          </Button>
          <Button aria-haspopup="dialog" :aria-expanded="open === 'backdrop'" @click="show('backdrop')">
            Open backdrop-protected
          </Button>
        </div>
        <span>
          Close reason:
          <output aria-live="polite" data-ui-dialog-reason>{{ reason }}</output>
        </span>

        <Dialog
          :open="open === 'default'"
          title="Default close policy"
          description="Escape and backdrop clicks both request a close."
          @update:open="open = $event ? 'default' : ''"
          @close="reason = $event"
        >
          <Input aria-label="Draft name" value="Unsaved name" />
          <template #actions>
            <Button @click="open = ''">Close default policy</Button>
          </template>
        </Dialog>

        <Dialog
          :open="open === 'escape'"
          title="Escape-protected policy"
          description="Escape remains available to the application, but does not request a close."
          :close-on-escape="false"
          @update:open="open = $event ? 'escape' : ''"
          @close="reason = $event"
        >
          <template #actions>
            <Button @click="open = ''">Close Escape-protected</Button>
          </template>
        </Dialog>

        <Dialog
          :open="open === 'backdrop'"
          title="Backdrop-protected policy"
          description="Backdrop clicks remain available to the application, but do not request a close."
          :close-on-backdrop="false"
          @update:open="open = $event ? 'backdrop' : ''"
          @close="reason = $event"
        >
          <template #actions>
            <Button @click="open = ''">Close backdrop-protected</Button>
          </template>
        </Dialog>
      </main>
    `,
  }),
})

Dismissal.test('proves Escape and backdrop close policies', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const reason = canvasElement.querySelector<HTMLOutputElement>('[data-ui-dialog-reason]')

  if (!reason)
    throw new Error('Dialog dismissal story did not render its observable close reason')

  await userEvent.click(canvas.getByRole('button', { name: 'Open default policy' }))
  let dialog = await canvas.findByRole('dialog', { name: 'Default close policy' })
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(reason).toHaveTextContent('escape'))
  await hidden(dialog)

  await userEvent.click(canvas.getByRole('button', { name: 'Open default policy' }))
  dialog = await canvas.findByRole('dialog', { name: 'Default close policy' })
  await userEvent.click(dialog)
  await waitFor(() => expect(reason).toHaveTextContent('backdrop'))
  await hidden(dialog)

  await userEvent.click(canvas.getByRole('button', { name: 'Open Escape-protected' }))
  dialog = await canvas.findByRole('dialog', { name: 'Escape-protected policy' })
  await userEvent.keyboard('{Escape}')
  await expect(dialog).toHaveAttribute('open')
  await expect(reason).toHaveTextContent('none')
  await userEvent.click(canvas.getByRole('button', { name: 'Close Escape-protected' }))
  await hidden(dialog)

  await userEvent.click(canvas.getByRole('button', { name: 'Open backdrop-protected' }))
  dialog = await canvas.findByRole('dialog', { name: 'Backdrop-protected policy' })
  await userEvent.click(dialog)
  await expect(dialog).toHaveAttribute('open')
  await expect(reason).toHaveTextContent('none')
  await userEvent.click(canvas.getByRole('button', { name: 'Close backdrop-protected' }))
  await hidden(dialog)
})

Dismissal.test('keeps IME Escape in the dialog and closes after composition ends', async ({ canvasElement }) => {
  const { cdp, userEvent: native } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const canvas = within(canvasElement)
  const trigger = canvas.getByRole('button', { name: 'Open default policy' })
  await userEvent.click(trigger)
  const dialog = await canvas.findByRole('dialog', { name: 'Default close policy' })
  const input = within(dialog).getByRole('textbox', { name: 'Draft name' }) as HTMLInputElement
  const reason = canvasElement.querySelector('[data-ui-dialog-reason]')
  await userEvent.click(input)
  input.setSelectionRange(input.value.length, input.value.length)

  try {
    await session.send('Input.imeSetComposition', { text: '拼音', selectionStart: 2, selectionEnd: 2 })
    await expect(input).toHaveValue('Unsaved name拼音')
    await native.keyboard('{Escape}')
    await expect(dialog).toHaveAttribute('open')
    await expect(reason).toHaveTextContent('none')
  }
  finally {
    // CDP supplies the IME cancellation without depending on an OS input method.
    await session.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  }

  await expect(input).toHaveValue('Unsaved name')
  await expect(input).toHaveFocus()
  await native.keyboard('{Escape}')
  await hidden(dialog)
  await expect(reason).toHaveTextContent('escape')
  await expect(trigger).toHaveFocus()
})

Dismissal.test('preserves input when a pointer gesture crosses the backdrop', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: 'Open default policy' }))
  const dialog = await canvas.findByRole('dialog', { name: 'Default close policy' })
  const input = within(dialog).getByRole('textbox', { name: 'Draft name' })
  const reason = canvasElement.querySelector('[data-ui-dialog-reason]')

  await userEvent.pointer([
    { keys: '[MouseLeft>]', target: input },
    { target: dialog },
    { keys: '[/MouseLeft]', target: dialog },
  ])
  await expect(reason).toHaveTextContent('none')
  await expect(dialog).toHaveAttribute('open')
  await expect(input).toHaveValue('Unsaved name')

  await userEvent.pointer([
    { keys: '[MouseLeft>]', target: dialog },
    { keys: '[/MouseLeft]', target: input },
  ])
  await expect(reason).toHaveTextContent('none')
  await expect(dialog).toHaveAttribute('open')

  await userEvent.click(dialog)
  await waitFor(() => expect(reason).toHaveTextContent('backdrop'))
  await hidden(dialog)
})

export const Unmounting = meta.story({
  name: '卸载时恢复焦点',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, Dialog },
    setup() {
      const open = ref(false)
      const mounted = ref(true)

      function show() {
        mounted.value = true
        open.value = true
      }

      function remove() {
        mounted.value = false
        open.value = false
      }

      return { mounted, open, remove, show }
    },
    template: `
      <main aria-label="Unmounting Dialog" class="flex min-h-80 items-center justify-center p-6">
        <Button aria-haspopup="dialog" :aria-expanded="open" @click="show">
          Open unmounting Dialog
        </Button>

        <Dialog
          v-if="mounted"
          :open="open"
          title="Unmounting Dialog"
          @update:open="open = $event"
        >
          <p>Unmounting restores focus to the element that opened the Dialog.</p>

          <template #actions>
            <Button @click="remove">Unmount Dialog</Button>
          </template>
        </Dialog>
      </main>
    `,
  }),
})

Unmounting.test('restores focus when the Dialog unmounts', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const trigger = canvas.getByRole('button', { name: 'Open unmounting Dialog' })

  trigger.focus()
  await userEvent.click(trigger)
  await userEvent.click(await canvas.findByRole('button', { name: 'Unmount Dialog' }))

  await waitFor(() => expect(canvas.queryByRole('dialog')).not.toBeInTheDocument())
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(trigger).toHaveFocus()
})

export const ImmersiveHeader = meta.story({
  name: '沉浸式自定义头部',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, Dialog, DialogHeader },
    setup() {
      const open = ref(false)

      return { open }
    },
    template: `
      <main aria-label="Immersive Dialog header" class="flex min-h-80 items-center justify-center p-6">
        <Button aria-haspopup="dialog" :aria-expanded="open" @click="open = true">
          Open immersive Dialog
        </Button>

        <Dialog
          v-model:open="open"
          label="Immersive custom header Dialog"
          :inset="false"
          size="lg"
        >
          <div class="h-72 overflow-y-auto" data-ui-dialog-immersive-scroll>
            <DialogHeader aria-label="Immersive custom header">
              <div class="px-5 py-3 font-semibold" data-ui-dialog-header-content>
                Custom header content
              </div>
            </DialogHeader>
            <div class="min-h-[36rem] p-5">Scrollable Dialog content</div>
          </div>

          <template #actions>
            <Button variant="ghost" @click="open = false">Close immersive Dialog</Button>
          </template>
        </Dialog>
      </main>
    `,
  }),
})

ImmersiveHeader.test('owns the compact handle safe area and immersive header fade', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const compact = !window.matchMedia('(min-width: 40rem)').matches

  await userEvent.click(canvas.getByRole('button', { name: 'Open immersive Dialog' }))
  const dialog = await canvas.findByRole('dialog', { name: 'Immersive custom header Dialog' })
  const header = within(dialog).getByRole('banner', { name: 'Immersive custom header' })
  const content = dialog.querySelector<HTMLElement>('[data-ui-dialog-header-content]')
  const handle = dialog.querySelector<HTMLElement>('[data-ui-dialog-drag-handle]')
  const actions = dialog.querySelector<HTMLElement>('.ui-dialog__actions')

  if (!content || !handle || !actions)
    throw new Error('Immersive Dialog did not render its public header composition')

  await waitFor(() => expect(header).toBeVisible())
  await waitFor(() => {
    const height = getComputedStyle(content).getPropertyValue('--ui-dialog-actions-height')
    expect(Number.parseFloat(height)).toBeCloseTo(actions.offsetHeight, 0)
  })

  if (compact) {
    await expect(handle).toBeVisible()
    const bounds = handle.getBoundingClientRect()
    const target = document.elementFromPoint(
      bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2,
    )

    await expect(target === handle || handle.contains(target)).toBe(true)
    await expect(Math.abs(header.getBoundingClientRect().y - bounds.y)).toBeLessThanOrEqual(1)
    await expect(Math.abs(content.getBoundingClientRect().y - bounds.bottom)).toBeLessThanOrEqual(1)
  }
  else {
    await expect(handle).not.toBeVisible()
    await expect(content.getBoundingClientRect().y - header.getBoundingClientRect().y).toBeCloseTo(0, 0)
  }

  await userEvent.click(within(dialog).getByRole('button', { name: 'Close immersive Dialog' }))
  await hidden(dialog)
})

export const ReducedMotion = meta.story({
  name: '减少动态效果',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, Dialog },
    setup() {
      const open = ref(false)
      const phase = ref('idle')

      return { open, phase }
    },
    template: `
      <main aria-label="Reduced motion Dialog" class="flex min-h-80 flex-col items-center justify-center gap-3 p-6">
        <Button aria-haspopup="dialog" :aria-expanded="open" @click="open = true">
          Open reduced motion Dialog
        </Button>
        <span>
          Phase:
          <output aria-live="polite" data-ui-dialog-reduced-phase>{{ phase }}</output>
        </span>

        <Dialog
          :open="open"
          title="Reduced motion Dialog"
          description="Reduced motion settles opening and closing without a visible transition delay."
          @update:open="open = $event"
          @opened="phase = 'opened'"
          @closed="phase = 'closed'"
        >
          <template #actions>
            <Button @click="open = false">Close reduced motion Dialog</Button>
          </template>
        </Dialog>
      </main>
    `,
  }),
})

export const CompactSheet = meta.story({
  name: '紧凑视口 Sheet 手势',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, Dialog },
    setup() {
      const open = ref(false)
      const reason = ref('none')
      return { open, reason }
    },
    template: `
      <main aria-label="Compact Dialog Sheet" class="flex min-h-80 flex-col items-center justify-center gap-3 p-6">
        <Button @click="open = true">Open compact Dialog</Button>
        <output class="sr-only" aria-live="polite" data-ui-dialog-swipe-reason>{{ reason }}</output>
        <Dialog
          v-model:open="open"
          title="Compact Dialog"
          @close="reason = $event"
        >
          <p>Dialog semantics retain one Modal identity while the compact presentation behaves as a Sheet.</p>
          <template #actions>
            <Button @click="open = false">Close compact Dialog</Button>
          </template>
        </Dialog>
      </main>
    `,
  }),
})

CompactSheet.test('adds swipe dismissal only to the compact Dialog presentation', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const compact = !window.matchMedia('(min-width: 40rem)').matches
  const reason = canvasElement.querySelector<HTMLOutputElement>('[data-ui-dialog-swipe-reason]')

  if (!reason)
    throw new Error('Compact Dialog did not render its swipe outcome')

  await userEvent.click(canvas.getByRole('button', { name: 'Open compact Dialog' }))
  const dialog = canvas.getByRole('dialog', { name: 'Compact Dialog' })
  const handle = dialog.querySelector<HTMLElement>('[data-ui-dialog-drag-handle]')

  if (!handle)
    throw new Error('Compact Dialog did not expose its responsive handle')
  if (compact)
    await expect(handle).toBeVisible()
  else await expect(handle).not.toBeVisible()

  if (!compact) {
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close compact Dialog' }))
    await hidden(dialog)
    return
  }

  const bounds = handle.getBoundingClientRect()
  const options = {
    bubbles: true,
    button: 0,
    clientX: bounds.x + bounds.width / 2,
    isPrimary: true,
    pointerId: 1,
    pointerType: 'touch',
  }

  handle.dispatchEvent(new PointerEvent('pointerdown', { ...options, clientY: bounds.y + bounds.height / 2 }))
  handle.dispatchEvent(new PointerEvent('pointermove', { ...options, clientY: bounds.y + bounds.height / 2 + 120 }))
  handle.dispatchEvent(new PointerEvent('pointerup', { ...options, clientY: bounds.y + bounds.height / 2 + 120 }))
  await waitFor(() => expect(reason).toHaveTextContent('swipe'))
  await hidden(dialog)
})

ReducedMotion.test('proves reduced-motion lifecycle settlement', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const phase = canvasElement.querySelector<HTMLOutputElement>('[data-ui-dialog-reduced-phase]')

  if (!phase)
    throw new Error('Reduced motion Dialog story did not render its observable phase')

  await userEvent.click(canvas.getByRole('button', { name: 'Open reduced motion Dialog' }))
  const dialog = await canvas.findByRole('dialog', { name: 'Reduced motion Dialog' })

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    await expect(phase).toHaveTextContent('opened')
  else await waitFor(() => expect(phase).toHaveTextContent('opened'))

  await userEvent.click(canvas.getByRole('button', { name: 'Close reduced motion Dialog' }))
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    await expect(phase).toHaveTextContent('closed')
  else await waitFor(() => expect(phase).toHaveTextContent('closed'))
  await expect(dialog).not.toHaveAttribute('open')
})
