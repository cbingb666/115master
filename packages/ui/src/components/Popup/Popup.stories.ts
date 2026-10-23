import { Button, Dialog, Popup, PopupHost, ResponsiveMenu, ResponsivePanel } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref, shallowRef } from 'vue'
import preview from '../../../.storybook/preview'

const meta = preview.meta({
  title: 'UI/Popup',
  component: Popup,
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component:
          'Popup 是锚定元素或坐标的非模态临时交互表面；可见 Glass 材质默认拥有语义圆角，PopupHost 按打开顺序协调 Escape、外部点击和焦点返回，但不使页面 inert。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Stack = meta.story({
  name: '非模态 LIFO 与焦点返回',
  render: () => ({
    components: { Button, Popup, PopupHost },
    setup() {
      const first = ref(false)
      const second = ref(false)
      const firstTrigger = shallowRef<HTMLElement>()
      const secondTrigger = shallowRef<HTMLElement>()

      return { first, firstTrigger, second, secondTrigger }
    },
    template: `
      <PopupHost>
        <main aria-label="Popup Stack" class="flex min-h-80 items-center justify-center gap-3 p-6">
          <Button ref="firstTrigger" @click="first = true">Open first Popup</Button>
          <Popup
            v-model:open="first"
            :anchor="firstTrigger"
            aria-label="First Popup"
          >
            <div class="space-y-3 p-4">
              <p>First Popup content</p>
              <Button ref="secondTrigger" @click="second = true">Open second Popup</Button>
            </div>
          </Popup>
          <Popup
            v-model:open="second"
            :anchor="secondTrigger"
            aria-label="Second Popup"
          >
            <div class="p-4">Second Popup content</div>
          </Popup>
        </main>
      </PopupHost>
    `,
  }),
})

Stack.test('dismisses interactive Popups in LIFO order and restores each trigger', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const firstTrigger = canvas.getByRole('button', { name: 'Open first Popup' })

  await userEvent.click(firstTrigger)
  const first = canvas.getByRole('dialog', { name: 'First Popup' })

  await waitFor(() => expect(first).toBeVisible())
  const radius = Number.parseFloat(getComputedStyle(first).borderTopLeftRadius)

  await expect(radius).toBeGreaterThan(0)
  await expect(radius).toBeLessThanOrEqual(window.matchMedia('(min-width: 40rem)').matches ? 12 : 16)
  const secondTrigger = canvas.getByRole('button', { name: 'Open second Popup' })
  await userEvent.click(secondTrigger)
  await waitFor(() => expect(canvas.getByRole('dialog', { name: 'Second Popup' })).toBeVisible())

  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(canvas.queryByRole('dialog', { name: 'Second Popup' })).not.toBeInTheDocument())
  await expect(secondTrigger).toHaveFocus()
  await expect(canvas.getByRole('dialog', { name: 'First Popup' })).toBeVisible()

  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(canvas.queryByRole('dialog', { name: 'First Popup' })).not.toBeInTheDocument())
  await expect(firstTrigger).toHaveFocus()
})

export const InDialog = meta.story({
  name: '弹窗内的下拉关闭隔离',
  render: () => ({
    components: { Button, Dialog, ResponsiveMenu, ResponsivePanel },
    setup() {
      const open = ref(false)
      const actions = ref(0)

      return { open, actions }
    },
    template: `
      <main aria-label="Popup dismissal in Dialog" class="p-6">
        <Button @click="open = true">Open Dialog</Button>
        <output aria-live="polite" data-ui-popup-actions>{{ actions }}</output>
        <Dialog v-model:open="open" title="Parent Dialog">
          <div class="flex flex-wrap items-center gap-3">
            <ResponsivePanel title="Display options">
              <template #target="trigger"><Button v-bind="trigger">Options</Button></template>
              <template #default="{ close }">
                <div class="p-4"><Button @click="close">Apply</Button></div>
              </template>
            </ResponsivePanel>
            <ResponsiveMenu title="Available actions">
              <template #target="trigger"><Button v-bind="trigger">Actions</Button></template>
              <li role="none"><button type="button" role="menuitem" @click="actions++">Run action</button></li>
            </ResponsiveMenu>
            <Button @pointerdown="actions++" @click="actions++">Underlying action</Button>
          </div>
        </Dialog>
      </main>
    `,
  }),
})

InDialog.test('dismisses dropdowns without activating underlying controls', async ({ canvasElement }) => {
  if (!window.matchMedia('(min-width: 40rem)').matches)
    return

  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: 'Open Dialog' }))
  const dialog = await canvas.findByRole('dialog', { name: 'Parent Dialog' })
  await waitFor(() => expect(dialog).toBeVisible())
  const action = canvas.getByRole('button', { name: 'Underlying action' })
  const result = canvas.getByRole('status')

  for (const name of ['Display options', 'Available actions']) {
    const trigger = canvas.getByRole('button', { name })
    await userEvent.click(trigger)
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(action)
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await expect(result).toHaveTextContent('0')
    await expect(dialog).toBeVisible()
    await expect(trigger).toHaveFocus()
  }

  await userEvent.click(action)
  await expect(result).toHaveTextContent('2')
})

InDialog.test('consumes the first backdrop click without closing the parent Dialog', async ({ canvasElement }) => {
  if (!window.matchMedia('(min-width: 40rem)').matches)
    return

  const canvas = within(canvasElement)
  for (const name of ['Display options', 'Available actions']) {
    await userEvent.click(canvas.getByRole('button', { name: 'Open Dialog' }))
    const dialog = await canvas.findByRole('dialog', { name: 'Parent Dialog' })
    await waitFor(() => expect(dialog).toBeVisible())
    const trigger = canvas.getByRole('button', { name })
    await userEvent.click(trigger)
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')

    await userEvent.click(dialog)
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await expect(dialog).toHaveAttribute('open')
    await expect(trigger).toHaveFocus()

    await userEvent.click(dialog)
    await waitFor(() => expect(dialog).not.toHaveAttribute('open'))
  }
})
