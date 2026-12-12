import { Button, Modal } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'

const meta = preview.meta({
  title: 'UI/Modal',
  component: Modal,
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component:
          'Modal 只表达阻断外部操作的行为与生命周期；默认 slot 拥有表面结构，结构化任务使用 Dialog，边缘表面使用 Drawer。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '任意阻塞表面',
  render: () => ({
    components: { Button, Modal },
    setup() {
      const open = ref(false)
      const reason = ref('none')
      return { open, reason }
    },
    template: `
      <main aria-label="Generic Modal" class="flex min-h-80 flex-col items-center justify-center gap-3 p-6">
        <Button @click="open = true">Open generic Modal</Button>
        <output aria-live="polite" data-ui-modal-reason>{{ reason }}</output>
        <Modal v-model:open="open" label="Generic Modal surface" @close="reason = $event">
          <section class="ui-surface-panel rounded-box min-w-64 p-6">
            <h2>Custom surface</h2>
            <Button class="mt-4" @click="open = false">Close generic Modal</Button>
          </section>
        </Modal>
      </main>
    `,
  }),
})

Default.test('blocks through the shared Modal Stack without imposing Dialog structure', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const trigger = canvas.getByRole('button', { name: 'Open generic Modal' })
  const reason = canvasElement.querySelector<HTMLOutputElement>('[data-ui-modal-reason]')

  if (!reason)
    throw new Error('Generic Modal did not render its close outcome')

  trigger.focus()
  await userEvent.click(trigger)
  const modal = canvas.getByRole('dialog', { name: 'Generic Modal surface' })

  await expect(modal).toHaveAttribute('data-ui-modal-kind', 'modal')
  await waitFor(() => expect(within(modal).getByRole('heading', { name: 'Custom surface' })).toBeVisible())
  await waitFor(() => expect(getComputedStyle(modal, '::backdrop').opacity).toBe('0.42'))
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(reason).toHaveTextContent('escape'))
  await waitFor(() => expect(modal).not.toHaveAttribute('open'))
  await expect(trigger).toHaveFocus()
})
