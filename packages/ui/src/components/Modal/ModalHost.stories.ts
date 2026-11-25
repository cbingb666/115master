import { Button, Dialog, Drawer, useModal, useModalAdapter } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'

const meta = preview.meta({
  title: 'Integrations/ModalHost',
  component: Drawer,
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component:
          'ModalHost 按打开顺序协调同一 Vue 应用内的模态表面。新表面默认挂起当前栈顶，也可以通过 keepPreviousVisible 让紧邻的原生模态层留在遮罩后。关闭后恢复上一层及其焦点。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const MixedStacks = meta.story({
  name: '混合表面栈与焦点回链',
  render: () => ({
    components: { Button, Dialog, Drawer },
    setup() {
      const parent = ref(false)
      const child = ref<'dialog' | 'drawer' | ''>('')

      function show() {
        parent.value = true
        child.value = ''
      }

      function closeParent() {
        parent.value = false
      }

      return { child, closeParent, parent, show }
    },
    template: `
      <main aria-label="Modal Host behavior" class="flex min-h-80 items-center justify-center p-6">
        <Button @click="show">Open parent Drawer</Button>

        <Drawer
          :open="parent"
          label="Parent Drawer"
          @update:open="parent = $event"
        >
          <div class="flex h-full flex-col gap-3 p-6">
            <Button @click="child = 'dialog'">Open child Dialog</Button>
            <Button @click="child = 'drawer'">Open child Drawer</Button>
            <Button class="mt-auto" @click="parent = false">Close parent Drawer</Button>
          </div>
        </Drawer>

        <Dialog
          :open="child === 'dialog'"
          label="Child Dialog"
          @update:open="child = $event ? 'dialog' : ''"
        >
          <div class="space-y-3">
            <p>The parent keeps its state while suspended outside the native top layer.</p>
            <Button @click="closeParent">Request parent close</Button>
          </div>
          <template #actions>
            <Button @click="child = ''">Close child Dialog</Button>
          </template>
        </Dialog>

        <Drawer
          :open="child === 'drawer'"
          label="Child Drawer"
          placement="bottom"
          @update:open="child = $event ? 'drawer' : ''"
        >
          <div class="flex min-h-48 flex-col gap-3 p-6">
            <p>A Drawer can also be the top child.</p>
            <Button @click="closeParent">Request parent close under Drawer</Button>
            <Button class="mt-auto" @click="child = ''">Close child Drawer</Button>
          </div>
        </Drawer>
      </main>
    `,
  }),
})

function visibleBackdrops(canvas: HTMLElement) {
  return canvas.querySelectorAll('[open][data-ui-modal-backdrop="true"]')
}

MixedStacks.test('coordinates mixed surfaces as a strict LIFO stack with a complete focus chain', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const trigger = canvas.getByRole('button', { name: 'Open parent Drawer' })

  trigger.focus()
  await userEvent.click(trigger)
  let parent = canvas.getByRole('dialog', { name: 'Parent Drawer' })
  let opener = within(parent).getByRole('button', { name: 'Open child Dialog' })
  const childRoot = canvasElement.querySelector<HTMLDialogElement>('[aria-label="Child Dialog"]')
  const changes: string[] = []
  const observer = new MutationObserver(records => records.forEach((record) => {
    const target = record.target as HTMLDialogElement

    changes.push(`${target.ariaLabel}:${target.open ? 'open' : 'closed'}`)
  }))

  if (!childRoot)
    throw new Error('Mixed Modal stack did not render the child Dialog root')

  await expect(visibleBackdrops(canvasElement)).toHaveLength(1)
  await expect(parent).not.toHaveAttribute('inert')
  observer.observe(canvasElement, {
    attributeFilter: ['open'],
    attributes: true,
    subtree: true,
  })
  await userEvent.click(opener)
  await waitFor(() => expect(childRoot).toHaveAttribute('open'))

  let child = canvas.getByRole('dialog', { name: 'Child Dialog' })

  await expect(parent).not.toHaveAttribute('open')
  await expect(changes).toEqual([
    'Parent Drawer:closed',
    'Child Dialog:open',
  ])
  await expect(parent).toHaveAttribute('inert')
  await expect(parent).toHaveAttribute('data-ui-modal-backdrop', 'false')
  await expect(child).not.toHaveAttribute('inert')
  await expect(child).toHaveAttribute('data-ui-modal-backdrop', 'true')
  await expect(visibleBackdrops(canvasElement)).toHaveLength(1)
  changes.length = 0
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(child).not.toHaveAttribute('open'))
  await waitFor(() => expect(parent).toHaveAttribute('open'))
  await expect(changes).toEqual([
    'Child Dialog:closed',
    'Parent Drawer:open',
  ])
  await waitFor(() => expect(opener).toHaveFocus())
  await expect(parent).not.toHaveAttribute('inert')
  observer.disconnect()

  opener = within(parent).getByRole('button', { name: 'Open child Drawer' })
  await userEvent.click(opener)
  child = await canvas.findByRole('dialog', { name: 'Child Drawer' })
  await expect(parent).toHaveAttribute('inert')
  await expect(visibleBackdrops(canvasElement)).toHaveLength(1)
  await userEvent.click(within(child).getByRole('button', { name: 'Close child Drawer' }))
  await waitFor(() => expect(child).not.toHaveAttribute('open'))
  await waitFor(() => expect(opener).toHaveFocus())

  await userEvent.click(within(parent).getByRole('button', { name: 'Close parent Drawer' }))
  await waitFor(() => expect(parent).not.toHaveAttribute('open'))
  await waitFor(() => expect(trigger).toHaveFocus())

  await userEvent.click(trigger)
  parent = canvas.getByRole('dialog', { name: 'Parent Drawer' })
  await userEvent.click(within(parent).getByRole('button', { name: 'Open child Dialog' }))
  child = await canvas.findByRole('dialog', { name: 'Child Dialog' })
  await userEvent.click(within(child).getByRole('button', { name: 'Request parent close' }))
  await expect(parent).not.toHaveAttribute('open')
  await expect(parent).toHaveAttribute('data-ui-modal-state', 'suspended')
  await expect(parent).toHaveAttribute('inert')
  await expect(child).not.toHaveAttribute('inert')
  await expect(child).toHaveAttribute('data-ui-modal-backdrop', 'true')
  await expect(visibleBackdrops(canvasElement)).toHaveLength(1)
  await userEvent.click(within(child).getByRole('button', { name: 'Close child Dialog' }))
  await waitFor(() => expect(child).not.toHaveAttribute('open'))
  await waitFor(() => expect(parent).not.toHaveAttribute('open'))
  await waitFor(() => expect(trigger).toHaveFocus())
})

export const RetainedPreviousSurface = meta.story({
  name: '保留紧邻的模态背景与焦点',
  render: () => ({
    components: { Button, Dialog, Drawer },
    setup() {
      const parent = ref(false)
      const child = ref(false)
      const keys = ref(0)
      const viewer = ref<HTMLElement>()
      const modal = useModal()
      const adapter = useModalAdapter()

      function confirm() {
        void modal.confirm({ title: 'Stack confirmation', keepPreviousVisible: true })
      }

      function openViewer() {
        const element = viewer.value
        if (!element)
          return
        element.hidden = false
        adapter.open({
          element,
          close: () => {
            element.hidden = true
            adapter.settle()
          },
        })
      }

      return { adapter, child, confirm, keys, openViewer, parent, viewer }
    },
    template: `
      <Button @click="parent = true">Open background Drawer</Button>
      <Drawer v-model:open="parent" label="Background Drawer" @keydown="keys++">
        <Button @click="child = true">Open nested Dialog</Button>
        <output data-parent-keys>{{ keys }}</output>
        <Dialog v-model:open="child" label="Nested Dialog" keep-previous-visible>
          <div class="flex flex-col gap-2">
            <Button>Nested action</Button>
            <Button @click="confirm">Open stack confirmation</Button>
            <Button @click="openViewer">Open external viewer</Button>
          </div>
        </Dialog>
      </Drawer>
      <div ref="viewer" role="dialog" aria-label="External viewer" tabindex="-1" hidden>
        <Button @click="adapter.request">Close external viewer</Button>
      </div>
    `,
  }),
})

RetainedPreviousSurface.test('retains only the previous surface and restores focus across a native and external stack', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const opener = canvas.getByRole('button', { name: 'Open background Drawer' })
  await userEvent.click(opener)
  const parent = await canvas.findByRole('dialog', { name: 'Background Drawer' })
  const nestedOpener = within(parent).getByRole('button', { name: 'Open nested Dialog' })
  await userEvent.click(nestedOpener)
  const nested = await canvas.findByRole('dialog', { name: 'Nested Dialog' })
  const nestedAction = within(nested).getByRole('button', { name: 'Nested action' })
  const keys = parent.querySelector('[data-parent-keys]')

  await expect(parent).toBeVisible()
  await expect(parent).toHaveAttribute('inert')
  await expect(visibleBackdrops(canvasElement)).toHaveLength(1)
  nestedAction.focus()
  nestedOpener.focus()
  await expect(nestedAction).toHaveFocus()
  await userEvent.keyboard('x')
  await expect(keys).toHaveTextContent('0')

  const confirmOpener = within(nested).getByRole('button', { name: 'Open stack confirmation' })
  await userEvent.click(confirmOpener)
  await canvas.findByRole('dialog', { name: 'Stack confirmation' })
  await expect(getComputedStyle(parent).visibility).toBe('hidden')
  await expect(getComputedStyle(nested).visibility).toBe('visible')
  await expect(nested).toHaveAttribute('inert')
  await expect(visibleBackdrops(canvasElement)).toHaveLength(1)
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(confirmOpener).toHaveFocus())
  await expect(parent).toBeVisible()

  const viewerOpener = within(nested).getByRole('button', { name: 'Open external viewer' })
  await userEvent.click(viewerOpener)
  const viewer = await canvas.findByRole('dialog', { name: 'External viewer' })
  await expect(viewer).toHaveFocus()
  await expect(visibleBackdrops(canvasElement)).toHaveLength(0)
  await userEvent.click(within(viewer).getByRole('button', { name: 'Close external viewer' }))
  await waitFor(() => expect(viewerOpener).toHaveFocus())
  await expect(parent).toBeVisible()
  await expect(parent).toHaveAttribute('inert')
  await expect(visibleBackdrops(canvasElement)).toHaveLength(1)

  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(nestedOpener).toHaveFocus())
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(opener).toHaveFocus())
})
