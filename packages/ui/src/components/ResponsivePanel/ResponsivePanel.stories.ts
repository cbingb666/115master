import type { ResponsivePanelProps } from '@115master/ui'
import { Button, ResponsivePanel } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'

const meta = preview.meta({
  title: 'UI/ResponsivePanel',
  component: ResponsivePanel,
  args: {
    title: 'File display options',
    placement: 'bottom-end',
  } satisfies ResponsivePanelProps,
  argTypes: {
    title: { control: 'text' },
    placement: { control: 'select', options: ['top', 'top-start', 'top-end', 'right', 'right-start', 'right-end', 'bottom', 'bottom-start', 'bottom-end', 'left', 'left-start', 'left-end'] },
  },
  render: (args: ResponsivePanelProps) => ({
    components: { Button, ResponsivePanel },
    setup() {
      const result = ref('idle')
      const sort = ref('oldest')

      return { args, result, sort }
    },
    template: `
      <main aria-label="Responsive Panel behavior" class="flex min-h-80 flex-col items-center justify-center gap-3 p-8">
        <ResponsivePanel v-bind="args">
          <template #target="trigger">
            <Button v-bind="trigger">Open options</Button>
          </template>
          <template #default="{ close }">
            <section aria-label="Display options" class="w-80 space-y-4 p-4">
              <fieldset class="space-y-2">
                <legend class="font-semibold">Sort files</legend>
                <label class="flex items-center gap-2">
                  <input v-model="sort" name="sort" type="radio" value="oldest">
                  Oldest first
                </label>
                <label class="flex items-center gap-2">
                  <input v-model="sort" name="sort" type="radio" value="newest">
                  Newest first
                </label>
              </fieldset>
              <Button @click="result = sort; close()">Apply</Button>
            </section>
          </template>
        </ResponsivePanel>
        <output aria-live="polite" data-ui-responsive-panel-result>{{ result }}</output>
      </main>
    `,
  }),
  parameters: {
    docs: {
      description: {
        component:
          '承载复合控件的响应式临时面板；桌面使用锚定 Popup，紧凑视口使用 Modal Drawer。它不提供菜单语义、菜单布局或隐式选择关闭。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '复合内容',
})

Default.test('renders neutral composite content and keeps close explicit', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const trigger = canvas.getByRole('button', { name: 'File display options' })
  const result = canvasElement.querySelector<HTMLOutputElement>('[data-ui-responsive-panel-result]')

  if (!result)
    throw new Error('Responsive Panel story did not render its observable outcome')

  await expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
  await userEvent.click(trigger)

  const panel = await canvas.findByRole('dialog', { name: 'File display options' })
  const newest = canvas.getByRole('radio', { name: 'Newest first' })

  await expect(panel).toHaveAttribute('data-ui-responsive-panel')
  await expect(canvas.queryByRole('menu')).not.toBeInTheDocument()

  await userEvent.click(newest)
  await expect(newest).toBeChecked()
  await expect(panel).toBeInTheDocument()

  await userEvent.click(canvas.getByRole('button', { name: 'Apply' }))
  await expect(result).toHaveTextContent('newest')
  await waitFor(async () => {
    await expect(canvas.queryByRole('dialog', { name: 'File display options' })).not.toBeInTheDocument()
  })
  await expect(trigger).toHaveFocus()
})
