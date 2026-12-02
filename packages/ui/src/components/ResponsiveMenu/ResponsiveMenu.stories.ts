import type { ResponsiveMenuProps } from '@115master/ui'
import { Button, PopupHost, ResponsiveMenu } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'

const meta = preview.meta({
  title: 'UI/ResponsiveMenu',
  component: ResponsiveMenu,
  args: {
    title: 'Available actions',
  },
  argTypes: {
    title: { control: 'text' },
  },
  render: (args: ResponsiveMenuProps) => ({
    components: { Button, PopupHost, ResponsiveMenu },
    setup() {
      const result = ref('idle')

      return { args, result }
    },
    template: `
      <PopupHost>
        <main aria-label="Responsive Menu behavior" class="flex min-h-80 flex-col items-center justify-center gap-3 p-8">
          <ResponsiveMenu :title="args.title">
            <template #target="trigger">
              <Button v-bind="trigger">Open actions</Button>
            </template>
            <template #default>
              <li role="none">
                <button type="button" role="menuitem" @click="result = 'renamed'">Rename</button>
              </li>
              <li role="none">
                <button type="button" role="menuitem" @click="result = 'copied'">Copy</button>
              </li>
            </template>
          </ResponsiveMenu>
          <output aria-live="polite" data-ui-responsive-menu-result>{{ result }}</output>
        </main>
      </PopupHost>
    `,
  }),
  parameters: {
    docs: {
      description: {
        component:
          '由锚点触发的响应式操作菜单；桌面使用当前 Theme 的 Popup Host，紧凑视口使用 Modal Host 下的 bottom Drawer。应用提供标题、触发器和菜单项，不提供挂载节点或 Modal 服务。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '默认与响应式行为',
})

Default.test('switches surfaces by viewport and preserves dismissal, focus and selection behavior', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const compact = !window.matchMedia('(min-width: 40rem)').matches
  const trigger = canvas.getByRole('button', { name: 'Available actions' })
  const result = canvasElement.querySelector<HTMLOutputElement>('[data-ui-responsive-menu-result]')

  if (!result)
    throw new Error('Responsive Menu story did not render its observable outcome')

  await expect(trigger).toHaveAttribute('aria-haspopup', compact ? 'dialog' : 'menu')
  trigger.focus()
  await userEvent.click(trigger)

  let menu = await canvas.findByRole('menu', { name: 'Available actions' })
  let rename = canvas.getByRole('menuitem', { name: 'Rename' })

  if (compact) {
    const drawer = canvas.getByRole('dialog', { name: 'Available actions' })

    await expect(drawer).toHaveAttribute('data-ui-responsive-menu', 'drawer')
    await expect(drawer).toHaveAttribute('data-ui-drawer-placement', 'bottom')
    await expect(drawer.querySelector('.ui-field-group')).not.toBeNull()
  }
  else {
    await expect(menu).toHaveAttribute('data-ui-responsive-menu', 'dropdown')
    await expect(menu.closest('[data-ui-popup-host]')).not.toBeNull()
  }

  await waitFor(async () => {
    await expect(menu).toHaveFocus()
  })
  await userEvent.keyboard('{ArrowDown}')
  await expect(rename).toHaveFocus()

  await userEvent.keyboard('{Escape}')
  await waitFor(async () => {
    await expect(canvas.queryByRole('menu', { name: 'Available actions' })).not.toBeInTheDocument()
  })
  await expect(trigger).toHaveFocus()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')

  await userEvent.click(trigger)
  menu = await canvas.findByRole('menu', { name: 'Available actions' })
  rename = within(menu).getByRole('menuitem', { name: 'Rename' })
  await userEvent.click(rename)
  await expect(result).toHaveTextContent('renamed')
  await waitFor(async () => {
    await expect(canvas.queryByRole('menu', { name: 'Available actions' })).not.toBeInTheDocument()
  })
  await expect(trigger).toHaveFocus()
})

Default.test('opens the desktop menu at its anchor without interpolating placement', async ({ canvasElement }) => {
  if (!window.matchMedia('(min-width: 40rem)').matches)
    return

  const canvas = within(canvasElement)
  const trigger = canvas.getByRole('button', { name: 'Available actions' })
  const frames: { opacity: number, right: number, top: number }[] = []
  let count = 0
  const settled = new Promise<void>((resolve) => {
    trigger.addEventListener('click', () => {
      const sample = () => {
        const menu = canvasElement.querySelector<HTMLElement>('[data-ui-popup][data-ui-responsive-menu="dropdown"]')

        if (menu) {
          const rect = menu.getBoundingClientRect()

          frames.push({
            opacity: Number(getComputedStyle(menu).opacity),
            right: rect.right,
            top: rect.top,
          })
        }
        count += 1
        if (frames.some(frame => frame.opacity >= 0.999) || count >= 40) {
          resolve()
          return
        }
        requestAnimationFrame(sample)
      }

      requestAnimationFrame(sample)
    }, { capture: true, once: true })
  })

  await userEvent.click(trigger)
  await settled

  const visible = frames.filter(frame => frame.opacity > 0.05)
  const final = visible[visible.length - 1]
  if (!final)
    throw new Error('Responsive Menu never became visible')

  const triggerRect = trigger.getBoundingClientRect()
  await expect(final.opacity).toBeGreaterThanOrEqual(0.999)
  await expect(Math.abs(final.right - triggerRect.right)).toBeLessThanOrEqual(1)
  await expect(Math.abs(final.top - triggerRect.bottom - 8)).toBeLessThanOrEqual(1)

  /** The bottom-end popup scales around its top-right corner. */
  const right = visible.map(frame => frame.right)
  const top = visible.map(frame => frame.top)
  await expect(Math.max(...right) - Math.min(...right)).toBeLessThanOrEqual(1)
  await expect(Math.max(...top) - Math.min(...top)).toBeLessThanOrEqual(1)
})
