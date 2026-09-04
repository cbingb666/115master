import { Button, Popup, PopupHost } from '@115master/ui'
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
  await expect(radius).toBeLessThanOrEqual(16)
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
