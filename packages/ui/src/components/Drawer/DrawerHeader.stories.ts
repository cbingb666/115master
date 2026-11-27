import type { DrawerHeaderButtonHandle, DrawerHeaderSeparator } from '@115master/ui'
import {
  Button,
  Drawer,
  DrawerBackButton,
  DrawerCloseButton,
  DrawerHeader,
  DrawerHeaderEnd,
  DrawerHeaderStart,
  DrawerTitle,
  Pill,
} from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'

const meta = preview.meta({
  title: 'UI/DrawerHeader',
  component: DrawerHeader,
  tags: ['autodocs', 'test'],
})

export const Compact = meta.story({
  name: '紧凑底部抽屉',
  render: () => ({
    components: { Button, Drawer, DrawerHeader, DrawerTitle },
    setup: () => ({ open: ref(false) }),
    template: `
      <main class="flex min-h-80 items-center justify-center p-6">
        <Button aria-haspopup="dialog" @click="open = true">打开排序</Button>
        <Drawer v-model:open="open" label="排序" placement="bottom" size="sm">
          <DrawerHeader><DrawerTitle>排序</DrawerTitle></DrawerHeader>
          <div class="px-5">按名称排列</div>
        </Drawer>
      </main>
    `,
  }),
})

Compact.test('renders the default heading directly in a title-only bottom drawer header', async ({ canvasElement }) => {
  const canvas = within(canvasElement)

  await userEvent.click(canvas.getByRole('button', { name: '打开排序' }))
  const drawer = await canvas.findByRole('dialog', { name: '排序' })
  const title = within(drawer).getByRole('heading', { name: '排序', level: 2 })
  const header = title.parentElement

  await expect(drawer).toHaveAttribute('data-ui-drawer-placement', 'bottom')
  await expect(title).toHaveAttribute('data-ui-drawer-title')
  await expect(header?.tagName).toBe('HEADER')
  await expect(header).toHaveAttribute('data-ui-drawer-header-separator', 'none')
  await expect(getComputedStyle(title).whiteSpace).toBe('normal')
  await expect(within(drawer).queryByRole('button')).not.toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(drawer).not.toHaveAttribute('open'))
})

export const Composition = meta.story({
  name: '返回、标题、徽标与操作',
  render: () => ({
    components: { Button, Drawer, DrawerBackButton, DrawerCloseButton, DrawerHeader, DrawerHeaderEnd, DrawerHeaderStart, DrawerTitle, Pill },
    setup() {
      const open = ref(false)
      const details = ref(true)
      const count = ref(3)
      const backButton = ref<DrawerHeaderButtonHandle>()
      const closeButton = ref<DrawerHeaderButtonHandle>()

      function show() {
        details.value = true
        count.value = 3
        open.value = true
      }

      function goBack() {
        details.value = false
        closeButton.value?.focus({ preventScroll: true })
      }

      return { backButton, closeButton, count, details, goBack, open, show }
    },
    template: `
      <main class="flex min-h-80 items-center justify-center p-6">
        <Button aria-haspopup="dialog" @click="show">打开目录</Button>
        <Drawer v-model:open="open" label="目录" placement="end" initial-focus="#drawer-header-refresh"
          @opened="backButton?.focus({ preventScroll: true })">
          <DrawerHeader>
            <DrawerHeaderStart>
              <DrawerBackButton v-if="details" ref="backButton" label="返回" @click="goBack" />
              <DrawerTitle>{{ details ? '目录详情' : '我的文件' }}</DrawerTitle>
              <Pill v-if="details" variant="soft" size="sm">{{ count }} 项</Pill>
            </DrawerHeaderStart>
            <DrawerHeaderEnd>
              <Button id="drawer-header-refresh" variant="ghost" size="sm" :disabled="!details" @click="count++">刷新</Button>
              <DrawerCloseButton ref="closeButton" label="关闭" aria-label="关闭目录" title="关闭目录面板"
                class="directory-close" @click="open = false">
                <span aria-hidden="true">×</span>
              </DrawerCloseButton>
            </DrawerHeaderEnd>
          </DrawerHeader>
        </Drawer>
      </main>
    `,
  }),
})

Composition.test('forwards button attributes and clicks, and exposes both focus handles', async ({ canvasElement }) => {
  const canvas = within(canvasElement)

  await userEvent.click(canvas.getByRole('button', { name: '打开目录' }))
  const drawer = await canvas.findByRole('dialog', { name: '目录' })
  const content = within(drawer)
  const back = content.getByRole('button', { name: '返回' })
  const refresh = content.getByRole('button', { name: '刷新' })
  const close = content.getByRole('button', { name: '关闭目录' })

  await expect(back.parentElement).toHaveAttribute('data-ui-drawer-header-start')
  await expect(back).toHaveAttribute('title', '返回')
  await expect(back.querySelector('[data-ui-drawer-header-icon]')).toHaveAttribute('aria-hidden', 'true')
  await expect(close.parentElement).toHaveAttribute('data-ui-drawer-header-end')
  await expect(close).toHaveAttribute('title', '关闭目录面板')
  await expect(close).toHaveClass('ui-drawer-header__close', 'directory-close')
  await expect(close).toHaveTextContent('×')
  await expect(close.querySelector('[data-ui-drawer-header-icon]')).toBeNull()
  await waitFor(() => expect(back).toHaveFocus())
  await userEvent.click(refresh)
  await expect(content.getByText('4 项')).toBeVisible()
  await userEvent.click(back)
  await expect(content.getByRole('heading', { name: '我的文件' })).toBeVisible()
  await expect(close).toHaveFocus()
  await userEvent.click(close)
  await waitFor(() => expect(drawer).not.toHaveAttribute('open'))
})

const separators: DrawerHeaderSeparator[] = ['none', 'divider', 'fade']

export const Separators = meta.story({
  name: '分隔样式',
  render: () => ({
    components: { DrawerHeader, DrawerTitle },
    setup: () => ({ separators }),
    template: `
      <main class="grid max-w-3xl gap-4 p-6 sm:grid-cols-3">
        <section v-for="separator in separators" :key="separator" class="ui-surface-panel rounded-box">
          <DrawerHeader :separator="separator"><DrawerTitle as="p">{{ separator }}</DrawerTitle></DrawerHeader>
          <div class="bg-base-200 rounded-b-box p-5">抽屉内容</div>
        </section>
      </main>
    `,
  }),
})

Separators.test('applies the line or non-interactive fade only when requested', async ({ canvasElement }) => {
  const canvas = within(canvasElement)

  for (const separator of separators) {
    const title = canvas.getByText(separator)
    const header = title.parentElement

    if (!header)
      throw new Error(`DrawerHeader did not render the ${separator} separator`)

    const style = getComputedStyle(header)
    const fade = getComputedStyle(header, '::after')

    await expect(title.tagName).toBe('P')
    await expect(header).toHaveAttribute('data-ui-drawer-header-separator', separator)
    await expect(Number.parseFloat(style.borderBottomWidth) > 0).toBe(separator === 'divider')
    if (separator === 'fade') {
      await expect(fade.backgroundImage).toContain('linear-gradient(')
      await expect(fade.pointerEvents).toBe('none')
    }
    else {
      await expect(fade.content).toBe('none')
    }
  }
})

export const OverlayHandle = meta.story({
  name: '避开覆盖式拖拽手柄',
  render: () => ({
    components: { Button, Drawer, DrawerCloseButton, DrawerHeader, DrawerTitle },
    setup: () => ({ nested: ref(false), open: ref(false) }),
    template: `
      <main class="flex min-h-80 items-center justify-center p-6">
        <Button aria-haspopup="dialog" @click="open = true">打开筛选</Button>
        <Drawer v-model:open="open" label="筛选" placement="bottom" size="sm" overlay-handle
          style="--ui-drawer-handle-size: 2rem">
          <DrawerHeader>
            <DrawerTitle>筛选</DrawerTitle>
            <DrawerCloseButton label="关闭筛选" @click="open = false" />
          </DrawerHeader>
          <div class="px-5">
            <Button variant="soft" size="sm" @click="nested = true">打开嵌套抽屉</Button>
          </div>
          <Drawer v-model:open="nested" :modal="false" label="子筛选" placement="bottom" size="sm">
            <DrawerHeader>
              <DrawerTitle>子筛选</DrawerTitle>
              <DrawerCloseButton label="关闭子筛选" @click="nested = false" />
            </DrawerHeader>
            <div class="px-5">默认非覆盖手柄</div>
          </Drawer>
        </Drawer>
      </main>
    `,
  }),
})

OverlayHandle.test('adds the configured handle height only to the owning overlay-handle header', async ({ canvasElement }) => {
  const canvas = within(canvasElement)

  await userEvent.click(canvas.getByRole('button', { name: '打开筛选' }))
  const drawer = await canvas.findByRole('dialog', { name: '筛选' })
  const content = within(drawer)
  const title = content.getByRole('heading', { name: '筛选' })
  const header = title.parentElement
  const handle = drawer.querySelector('[data-ui-drawer-drag-handle]')
  const close = content.getByRole('button', { name: '关闭筛选' })

  if (!header || !handle)
    throw new Error('Drawer did not render the header and overlay handle')

  const handleBounds = handle.getBoundingClientRect()
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)

  await expect(drawer).toHaveAttribute('data-ui-drawer-overlay-handle')
  await expect(handleBounds.height).toBeCloseTo(2 * rem)
  await expect(Number.parseFloat(getComputedStyle(header).paddingBlockStart)).toBeCloseTo(handleBounds.height + 0.5 * rem)
  await expect(title.getBoundingClientRect().top).toBeGreaterThan(handleBounds.bottom)
  await expect(close.getBoundingClientRect().top).toBeGreaterThan(handleBounds.bottom)
  await expect(close.querySelector('[data-ui-drawer-header-icon]')).toHaveAttribute('aria-hidden', 'true')

  await userEvent.click(content.getByRole('button', { name: '打开嵌套抽屉' }))
  const nested = await canvas.findByRole('dialog', { name: '子筛选' })
  const nestedHeader = within(nested).getByRole('heading', { name: '子筛选' }).parentElement

  if (!nestedHeader)
    throw new Error('Nested Drawer did not render its header')

  await expect(Number.parseFloat(getComputedStyle(nestedHeader).paddingBlockStart)).toBeCloseTo(0.5 * rem)
  await userEvent.click(within(nested).getByRole('button', { name: '关闭子筛选' }))
  await waitFor(() => expect(nested).not.toHaveAttribute('open'))

  await userEvent.click(close)
  await waitFor(() => expect(drawer).not.toHaveAttribute('open'))
})
