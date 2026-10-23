import type {
  ContextMenuMaterial,
  ContextMenuPosition,
  ContextMenuProps,
} from '@115master/ui'
import { ContextMenu, PopupHost } from '@115master/ui'
import { useArgs } from 'storybook/preview-api'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'
import { reactive, ref } from 'vue'
import preview from '../../../.storybook/preview'

const content = `
  <ul aria-label="常用操作" role="group">
    <li role="none"><button type="button" role="menuitem">编辑</button></li>
    <li role="none"><button type="button" role="menuitem">复制</button></li>
  </ul>
  <hr class="border-base-content/10 mx-2 my-1" role="separator" />
  <ul aria-label="其他操作" role="group">
    <li role="none"><button type="button" role="menuitem">删除</button></li>
  </ul>
`

const materials = [
  'floating',
  'overlay',
] as const satisfies readonly ContextMenuMaterial[]

function useMenu() {
  const open = ref(false)
  const position = ref({ x: 0, y: 0 } satisfies ContextMenuPosition)

  function show(event: MouseEvent) {
    position.value = { x: event.clientX, y: event.clientY }
    open.value = true
  }

  return { open, position, show }
}

async function invoke(trigger: HTMLElement, position?: ContextMenuPosition) {
  const rect = trigger.getBoundingClientRect()

  await fireEvent.contextMenu(trigger, {
    clientX: position?.x ?? rect.left + rect.width / 2,
    clientY: position?.y ?? rect.top + rect.height / 2,
  })
}

const meta = preview.meta({
  title: 'UI/ContextMenu',
  component: ContextMenu,
  args: {
    material: 'floating',
    open: false,
    position: { x: 0, y: 0 },
  },
  argTypes: {
    material: { control: 'inline-radio', options: materials },
    open: { control: 'boolean' },
    position: { control: 'object' },
    to: { control: false },
  },
  render: (args) => {
    const [, update] = useArgs<ContextMenuProps>()

    return {
      components: { ContextMenu, PopupHost },
      setup() {
        function show(event: MouseEvent) {
          update({
            open: true,
            position: { x: event.clientX, y: event.clientY },
          })
        }

        return {
          args,
          set: (open: boolean) => update({ open }),
          show,
        }
      },
      template: `
        <PopupHost>
          <main aria-label="默认 Context Menu" class="flex min-h-80 items-center justify-center p-8">
            <button
              class="btn"
              type="button"
              aria-haspopup="menu"
              :aria-expanded="args.open"
              @click="show"
              @contextmenu.prevent="show"
            >
              打开菜单
            </button>
            <ContextMenu
              v-bind="args"
              aria-label="默认操作"
              @update:open="set"
            >
              ${content}
            </ContextMenu>
          </main>
        </PopupHost>
      `,
    }
  },
  parameters: {
    docs: {
      description: {
        component:
          '由坐标与受控 open 状态驱动的 Popup，用于在指针位置呈现上下文操作。它负责 Popup Host、视口避让、滚动锁定、焦点循环、关闭语义与材质选择；应用仍拥有菜单项内容与业务动作。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '默认',
})

export const Materials = meta.story({
  name: '材质',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { ContextMenu, PopupHost },
    setup() {
      const open = reactive({ floating: false, overlay: false })
      const position = ref({ x: 0, y: 0 } satisfies ContextMenuPosition)

      function show(material: ContextMenuMaterial, event: MouseEvent) {
        position.value = { x: event.clientX, y: event.clientY }
        open.floating = material === 'floating'
        open.overlay = material === 'overlay'
      }

      return { open, position, show }
    },
    template: `
      <PopupHost>
        <main aria-label="Context Menu 材质" class="grid min-h-80 grid-cols-2 gap-6 bg-linear-to-br from-primary/60 via-secondary/40 to-neutral p-8">
          <button
            class="btn self-center"
            type="button"
            aria-haspopup="menu"
            :aria-expanded="open.floating"
            @click="show('floating', $event)"
            @contextmenu.prevent="show('floating', $event)"
          >
            Floating 菜单
          </button>
          <button
            class="btn self-center"
            type="button"
            aria-haspopup="menu"
            :aria-expanded="open.overlay"
            @click="show('overlay', $event)"
            @contextmenu.prevent="show('overlay', $event)"
          >
            Overlay 菜单
          </button>
          <ContextMenu
            v-model:open="open.floating"
            :position="position"
            material="floating"
            aria-label="Floating 材质操作"
          >
            ${content}
          </ContextMenu>
          <ContextMenu
            v-model:open="open.overlay"
            :position="position"
            material="overlay"
            aria-label="Overlay 材质操作"
          >
            ${content}
          </ContextMenu>
        </main>
      </PopupHost>
    `,
  }),
})

Materials.test('renders distinct floating and media overlay materials', async ({ canvasElement }) => {
  const canvas = within(canvasElement)

  await invoke(canvas.getByRole('button', { name: 'Floating 菜单' }))
  let menu = await canvas.findByRole('menu', { name: 'Floating 材质操作' })
  const background = getComputedStyle(menu).backgroundColor
  await expect(getComputedStyle(within(menu).getByRole('menuitem', { name: '编辑' })).borderTopLeftRadius).toBe(window.matchMedia('(min-width: 40rem)').matches ? '8px' : '16px')
  await expect(getComputedStyle(menu).backdropFilter).toBe('none')
  await userEvent.keyboard('{Escape}')
  await waitFor(async () => {
    await expect(canvas.queryByRole('menu')).not.toBeInTheDocument()
  })

  await invoke(canvas.getByRole('button', { name: 'Overlay 菜单' }))
  menu = await canvas.findByRole('menu', { name: 'Overlay 材质操作' })
  await expect(getComputedStyle(within(menu).getByRole('menuitem', { name: '编辑' })).borderTopLeftRadius).toBe(window.matchMedia('(min-width: 40rem)').matches ? '8px' : '16px')
  await expect(getComputedStyle(menu).backgroundColor).not.toBe(background)
  await expect(getComputedStyle(menu).backdropFilter).not.toBe('none')
  await userEvent.keyboard('{Escape}')
})

export const Positioning = meta.story({
  name: '坐标定位与视口避让',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { ContextMenu, PopupHost },
    setup: useMenu,
    template: `
      <PopupHost>
        <main aria-label="Context Menu 定位" class="flex min-h-80 items-center justify-center p-8">
          <button
            class="btn"
            type="button"
            aria-haspopup="menu"
            :aria-expanded="open"
            @click="show"
            @contextmenu.prevent="show"
          >
            在坐标处打开
          </button>
          <ContextMenu
            v-model:open="open"
            :position="position"
            aria-label="定位操作"
          >
            ${content}
          </ContextMenu>
        </main>
      </PopupHost>
    `,
  }),
})

Positioning.test('positions at coordinates and avoids viewport edges', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const trigger = canvas.getByRole('button', { name: '在坐标处打开' })

  await invoke(trigger, { x: 120, y: 80 })
  let menu = await canvas.findByRole('menu', { name: '定位操作' })
  await waitFor(() => {
    const rect = menu.getBoundingClientRect()
    expect(rect.left).toBeCloseTo(120, 0)
    expect(rect.top).toBeCloseTo(80, 0)
  })
  await userEvent.keyboard('{Escape}')
  await waitFor(async () => {
    await expect(canvas.queryByRole('menu')).not.toBeInTheDocument()
  })

  await invoke(trigger, { x: window.innerWidth - 1, y: window.innerHeight - 1 })
  menu = await canvas.findByRole('menu', { name: '定位操作' })
  await waitFor(async () => {
    const rect = menu.getBoundingClientRect()

    await expect(rect.left).toBeGreaterThanOrEqual(0)
    await expect(rect.top).toBeGreaterThanOrEqual(0)
    await expect(rect.right).toBeLessThanOrEqual(window.innerWidth)
    await expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight)
  })
  await userEvent.keyboard('{Escape}')
  await waitFor(async () => {
    await expect(canvas.queryByRole('menu')).not.toBeInTheDocument()
  })
})

export const KeyboardNavigation = meta.story({
  name: '键盘焦点循环',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { ContextMenu, PopupHost },
    setup: useMenu,
    template: `
      <PopupHost>
        <main aria-label="Context Menu 键盘交互" class="flex min-h-80 items-center justify-center p-8">
          <button
            class="btn"
            type="button"
            aria-haspopup="menu"
            :aria-expanded="open"
            @click="show"
            @contextmenu.prevent="show"
          >
            打开键盘菜单
          </button>
          <ContextMenu
            v-model:open="open"
            :position="position"
            aria-label="键盘操作"
          >
            <ul aria-label="键盘操作项" role="group">
              <li role="none"><button type="button" role="menuitem">第一项</button></li>
              <li role="none"><button type="button" role="menuitem" disabled>不可用项</button></li>
              <li role="none"><button type="button" role="menuitem">最后一项</button></li>
            </ul>
          </ContextMenu>
        </main>
      </PopupHost>
    `,
  }),
})

KeyboardNavigation.test('cycles keyboard focus and restores the trigger', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const trigger = canvas.getByRole('button', { name: '打开键盘菜单' })

  trigger.focus()
  await invoke(trigger)
  const menu = await canvas.findByRole('menu', { name: '键盘操作' })
  const first = canvas.getByRole('menuitem', { name: '第一项' })
  const disabled = canvas.getByRole('menuitem', { name: '不可用项' })
  const last = canvas.getByRole('menuitem', { name: '最后一项' })
  await waitFor(async () => {
    await expect(menu).toHaveFocus()
  })
  await expect(disabled).toBeDisabled()

  await userEvent.keyboard('{ArrowDown}')
  await expect(first).toHaveFocus()
  await userEvent.keyboard('{ArrowDown}')
  await expect(last).toHaveFocus()
  await userEvent.keyboard('{ArrowDown}')
  await expect(first).toHaveFocus()
  await userEvent.keyboard('{ArrowUp}')
  await expect(last).toHaveFocus()
  await userEvent.keyboard('{Home}')
  await expect(first).toHaveFocus()
  await userEvent.keyboard('{End}')
  await expect(last).toHaveFocus()
  await userEvent.tab()
  await expect(first).toHaveFocus()
  await userEvent.tab({ shift: true })
  await expect(last).toHaveFocus()

  await userEvent.keyboard('{Escape}')
  await waitFor(async () => {
    await expect(canvas.queryByRole('menu')).not.toBeInTheDocument()
  })
  await expect(trigger).toHaveFocus()
})

export const Dismissal = meta.story({
  name: '关闭原因与焦点恢复',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { ContextMenu, PopupHost },
    setup() {
      const menu = useMenu()
      const reason = ref('idle')

      return { ...menu, reason }
    },
    template: `
      <PopupHost>
        <main aria-label="Context Menu 关闭语义" class="flex min-h-80 flex-col items-center justify-center gap-3 p-8">
          <button
            class="btn"
            type="button"
            aria-haspopup="menu"
            :aria-expanded="open"
            @click="show"
            @contextmenu.prevent="show"
          >
            打开待关闭菜单
          </button>
          <span>
            关闭原因：<output aria-live="polite" data-ui-context-menu-reason>{{ reason }}</output>
          </span>
          <ContextMenu
            v-model:open="open"
            :position="position"
            aria-label="待关闭操作"
            @close="reason = $event"
          >
            ${content}
          </ContextMenu>
        </main>
      </PopupHost>
    `,
  }),
})

Dismissal.test('reports Escape and outside dismissal', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const trigger = canvas.getByRole('button', { name: '打开待关闭菜单' })
  const reason = canvasElement.querySelector<HTMLOutputElement>('[data-ui-context-menu-reason]')

  if (!reason)
    throw new Error('Context Menu dismissal story did not render its observable outcome')

  trigger.focus()
  await invoke(trigger)
  await canvas.findByRole('menu', { name: '待关闭操作' })
  await userEvent.click(canvas.getByRole('main', { name: 'Context Menu 关闭语义' }))
  await waitFor(async () => {
    await expect(canvas.queryByRole('menu')).not.toBeInTheDocument()
  })
  await expect(reason).toHaveTextContent('outside')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(trigger).toHaveFocus()

  await invoke(trigger)
  await canvas.findByRole('menu', { name: '待关闭操作' })
  await userEvent.keyboard('{Escape}')
  await waitFor(async () => {
    await expect(canvas.queryByRole('menu')).not.toBeInTheDocument()
  })
  await expect(reason).toHaveTextContent('escape')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(trigger).toHaveFocus()
})

export const ScrollLocking = meta.story({
  name: '滚动容器锁定',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { ContextMenu, PopupHost },
    setup: useMenu,
    template: `
      <PopupHost>
        <main aria-label="Context Menu 滚动锁定" class="flex min-h-80 items-center justify-center p-8">
          <div data-ui-context-menu-scroll class="h-44 w-72 overflow-y-auto border border-base-content/20 p-4">
            <div class="flex h-96 items-start justify-center pt-8">
              <button
                class="btn"
                type="button"
                aria-haspopup="menu"
                :aria-expanded="open"
                @click="show"
                @contextmenu.prevent="show"
              >
                在滚动区打开
              </button>
            </div>
          </div>
          <ContextMenu
            v-model:open="open"
            :position="position"
            aria-label="滚动区操作"
          >
            ${content}
          </ContextMenu>
        </main>
      </PopupHost>
    `,
  }),
})

ScrollLocking.test('locks and restores the targeted scroll container', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const trigger = canvas.getByRole('button', { name: '在滚动区打开' })
  const scroll = canvasElement.querySelector<HTMLElement>('[data-ui-context-menu-scroll]')

  if (!scroll)
    throw new Error('Context Menu scroll fixture did not render')

  scroll.scrollTop = 24
  await expect(getComputedStyle(scroll).overflowY).toBe('auto')
  await invoke(trigger)
  await canvas.findByRole('menu', { name: '滚动区操作' })
  await expect(getComputedStyle(scroll).overflowY).toBe('auto')

  const wheel = new WheelEvent('wheel', {
    bubbles: true,
    cancelable: true,
    deltaY: 80,
  })
  scroll.dispatchEvent(wheel)
  await expect(wheel.defaultPrevented).toBe(true)

  scroll.scrollTop = 80
  await fireEvent.scroll(scroll)
  await waitFor(async () => {
    await expect(scroll.scrollTop).toBe(24)
  })

  await userEvent.keyboard('{Escape}')
  await waitFor(async () => {
    await expect(canvas.queryByRole('menu')).not.toBeInTheDocument()
  })
  await expect(getComputedStyle(scroll).overflowY).toBe('auto')

  scroll.scrollTop = 80
  await fireEvent.scroll(scroll)
  await expect(scroll.scrollTop).toBe(80)
  scroll.scrollTop = 0
})

export const OverlayTargets = meta.story({
  name: 'Theme Host、显式目标与 body 回退',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { ContextMenu, PopupHost },
    setup() {
      const open = reactive({ body: false, host: false, target: false })
      const position = ref({ x: 0, y: 0 } satisfies ContextMenuPosition)
      const target = ref<HTMLDivElement>()

      function show(key: keyof typeof open, event: MouseEvent) {
        position.value = { x: event.clientX, y: event.clientY }
        open[key] = true
      }

      return { open, position, show, target }
    },
    template: `
      <main aria-label="Context Menu 浮层目标" class="flex min-h-80 items-center justify-center gap-3 p-8">
        <PopupHost>
          <button
            class="btn"
            type="button"
            aria-haspopup="menu"
            :aria-expanded="open.host"
            @click="show('host', $event)"
            @contextmenu.prevent="show('host', $event)"
          >
            Host 菜单
          </button>
          <button
            class="btn"
            type="button"
            aria-haspopup="menu"
            :aria-expanded="open.target"
            @click="show('target', $event)"
            @contextmenu.prevent="show('target', $event)"
          >
            显式目标菜单
          </button>
          <div ref="target" data-ui-context-menu-target></div>
          <ContextMenu
            v-model:open="open.host"
            :position="position"
            aria-label="Host 操作"
          >
            ${content}
          </ContextMenu>
          <ContextMenu
            v-model:open="open.target"
            :position="position"
            :to="target"
            aria-label="显式目标操作"
          >
            ${content}
          </ContextMenu>
        </PopupHost>
        <button
          class="btn"
          type="button"
          aria-haspopup="menu"
          :aria-expanded="open.body"
          @click="show('body', $event)"
          @contextmenu.prevent="show('body', $event)"
        >
          body 回退菜单
        </button>
        <ContextMenu
          v-model:open="open.body"
          :position="position"
          to="body"
          aria-label="body 回退操作"
        >
          ${content}
        </ContextMenu>
      </main>
    `,
  }),
})

OverlayTargets.test('resolves explicit, hosted, and fallback targets', async ({ canvasElement, globals }) => {
  const canvas = within(canvasElement)
  const host = canvas.getByRole('button', { name: 'Host 菜单' }).closest<HTMLElement>('[data-ui-popup-host]')
  const target = canvasElement.querySelector<HTMLElement>('[data-ui-context-menu-target]')

  if (!host || !target)
    throw new Error('Context Menu popup fixtures did not render')

  await invoke(canvas.getByRole('button', { name: 'Host 菜单' }))
  let menu = await canvas.findByRole('menu', { name: 'Host 操作' })
  await expect(menu.closest('[data-ui-popup-positioner]')?.parentElement).toBe(host)
  await expect(host.closest('[data-theme]')).toHaveAttribute('data-theme', globals.theme === 'dark' ? 'dark' : 'light')
  await userEvent.keyboard('{Escape}')
  await waitFor(async () => {
    await expect(canvas.queryByRole('menu')).not.toBeInTheDocument()
  })

  await invoke(canvas.getByRole('button', { name: '显式目标菜单' }))
  menu = await canvas.findByRole('menu', { name: '显式目标操作' })
  await expect(menu.closest('[data-ui-popup-positioner]')?.parentElement).toBe(target)
  await userEvent.keyboard('{Escape}')
  await waitFor(async () => {
    await expect(canvas.queryByRole('menu')).not.toBeInTheDocument()
  })

  await invoke(canvas.getByRole('button', { name: 'body 回退菜单' }))
  const body = within(document.body)
  menu = await body.findByRole('menu', { name: 'body 回退操作' })
  await expect(menu.closest('[data-ui-popup-positioner]')?.parentElement).toBe(document.body)
  await userEvent.keyboard('{Escape}')
  await waitFor(async () => {
    await expect(body.queryByRole('menu', { name: 'body 回退操作' })).not.toBeInTheDocument()
  })
})
