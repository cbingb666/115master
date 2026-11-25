import type {
  PaginationLabels,
  PaginationProps,
} from '@115master/ui'
import { Pagination, Pill } from '@115master/ui'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'

const labels: PaginationLabels = {
  previousPage: 'Previous page',
  nextPage: 'Next page',
  jumpToPage: 'Jump to page',
  pageSize: 'Items per page',
  pageSizeOption: size => `${size} / page`,
}

const meta = preview.meta({
  title: 'UI/Pagination',
  component: Pagination,
  args: {
    currentPage: 1,
    currentPageSize: 30,
    total: 90,
    variant: 'ghost',
    labels,
    onCurrentPageChange: () => {},
  } satisfies PaginationProps,
  argTypes: {
    variant: { control: 'inline-radio', options: ['ghost', 'solid'] },
  },
  render: args => ({
    components: { Pagination },
    setup: () => ({ args }),
    template: '<div class="flex min-h-48 items-center justify-center bg-base-200 p-6"><Pagination v-bind="args" /></div>',
  }),
  parameters: {
    docs: {
      description: {
        component:
          'Pagination 是受控的响应式页码导航。默认根据总条目数和每页数量计算页数，也可通过 pageCount 传入页数，或传入 null 表示页数未知。compact 固定使用紧凑布局。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '默认',
})

export const ManyPages = meta.story({
  name: '大量页码',
  args: {
    currentPage: 50,
    total: 5000,
  },
})

export const Solid = meta.story({
  name: '实心工具栏',
  args: { variant: 'solid', currentPage: 50, total: 5000 },
  render: args => ({
    components: { Pagination },
    setup: () => ({ args }),
    template: '<div class="flex min-h-48 items-center justify-center bg-base-100 p-6"><Pagination v-bind="args" /></div>',
  }),
})

export const SolidSmall = Solid.extend({
  name: '紧凑实心工具栏',
  args: { size: 'sm', currentPage: 1, total: 1230 },
})

export const SolidSmallWithPageSize = SolidSmall.extend({
  name: '紧凑实心工具栏与每页数量',
  args: {
    pageSizeOptions: [30, 50, 100, 1000],
    onCurrentPageSizeChange: fn(),
  },
  render: args => ({
    components: { Pagination },
    setup() {
      const page = ref(args.currentPage ?? 1)
      const size = ref(args.currentPageSize ?? 30)
      function changeSize(value: number) {
        size.value = value
        page.value = 1
        args.onCurrentPageSizeChange?.(value)
      }
      return { args, page, size, changeSize }
    },
    template: `
      <div class="flex min-h-48 items-center justify-center bg-base-100 p-6">
        <Pagination
          v-bind="args"
          :current-page="page"
          :current-page-size="size"
          :on-current-page-change="value => page = value"
          :on-current-page-size-change="changeSize"
        />
      </div>
    `,
  }),
})

SolidSmall.test('keeps compact controls inset within the solid surface', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)

  try {
    for (const width of [1280, 375]) {
      await page.viewport(width, 800)
      const surface = canvasElement.querySelector<HTMLElement>('[data-ui-pagination]')

      if (!surface)
        throw new Error('Compact solid pagination did not render its surface')

      const jump = canvas.getByRole('textbox', { name: 'Jump to page' })
      if (width === 1280) {
        await expect(canvas.getByRole('button', { current: 'page' })).toHaveTextContent('1')
        await expect(canvas.getByRole('button', { name: '41' })).toBeVisible()
      }
      if (width === 375)
        await expect(jump).toHaveAttribute('placeholder', '1/41')

      const bounds = surface.getBoundingClientRect()
      await expect(bounds.height).toBe(40)
      const controls = [...canvas.getAllByRole('button'), jump]
      await Promise.all(controls.map(async (control) => {
        const rect = control.getBoundingClientRect()
        await expect(rect.top - bounds.top).toBeGreaterThanOrEqual(4)
        await expect(bounds.bottom - rect.bottom).toBeGreaterThanOrEqual(4)
        if (control instanceof HTMLButtonElement)
          await expect(rect.height).toBe(32)
      }))
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

export const Floating = meta.story({
  name: '浮动表面组合',
  args: {
    currentPage: 5,
    total: 300,
  },
  render: args => ({
    components: { Pagination, Pill },
    setup: () => ({ args }),
    template: `
      <div class="flex min-h-48 items-center justify-center bg-base-200 p-6">
        <Pill as="div" variant="floating" size="md" class="h-auto p-0">
          <Pagination v-bind="args" />
        </Pill>
      </div>
    `,
  }),
})

Floating.test('preserves the current page fill during keyboard focus', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const current = canvas.queryByRole('button', { current: 'page' })

  // Narrow layouts show the page summary instead of individual page buttons.
  if (!current)
    return

  const background = getComputedStyle(current).backgroundColor
  const other = canvas.getByRole('button', { name: '1' })
  await userEvent.hover(other)
  await waitFor(() => {
    expect(getComputedStyle(other).backgroundColor).not.toBe(background)
  })
  await userEvent.unhover(other)
  current.focus()
  await expect(current).toHaveFocus()
  await waitFor(() => {
    expect(getComputedStyle(current).backgroundColor).toBe(background)
  })
  await expect(current).toHaveAttribute('aria-current', 'page')
})

export const LargePageNumbers = Floating.extend({
  name: '长页码',
  args: {
    currentPage: 123456,
    total: 29999970,
  },
})

export const Small = meta.story({
  name: '紧凑尺寸',
  args: {
    currentPage: 3,
    total: 150,
    size: 'sm',
  },
})

export const Compact = meta.story({
  name: '固定紧凑布局',
  args: { compact: true, size: 'sm', currentPage: 2, pageCount: 12, onCurrentPageChange: fn() },
})

Compact.test('uses the supplied page count and keeps the jump field visible', async ({ args, canvasElement }) => {
  const canvas = within(canvasElement)
  const jump = canvas.getByRole('textbox', { name: 'Jump to page' })
  await expect(jump).toHaveAttribute('placeholder', '2 / 12')
  await expect(canvas.queryByRole('button', { current: 'page' })).toBeNull()
  await userEvent.type(jump, '12{Enter}')
  await expect(args.onCurrentPageChange).toHaveBeenCalledWith(12)
})

export const Disabled = Compact.extend({
  name: '暂停分页操作',
  args: {
    disabled: true,
    pageSizeOptions: [30, 50],
    onCurrentPageSizeChange: fn(),
  },
})

Disabled.test('disables the arrows, jump field and page size selector', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('button', { name: 'Previous page' })).toBeDisabled()
  await expect(canvas.getByRole('button', { name: 'Next page' })).toBeDisabled()
  await expect(canvas.getByRole('textbox', { name: 'Jump to page' })).toBeDisabled()
  await expect(canvas.getByRole('combobox', { name: 'Items per page' })).toBeDisabled()
})

export const Behavior = meta.story({
  name: '导航契约',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Pagination },
    setup() {
      const page = ref(5)
      return { labels, page }
    },
    template: `
      <main aria-label="Pagination behavior" class="flex min-h-48 flex-col items-center justify-center gap-4 bg-base-200 p-6">
        <Pagination
          :current-page="page"
          :current-page-size="30"
          :total="300"
          :labels="labels"
          :on-current-page-change="value => page = value"
        />
        <output data-ui-pagination-result aria-live="polite">{{ page }}</output>
      </main>
    `,
  }),
})

Behavior.test('changes pages by button and jump input', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const result = canvasElement.querySelector<HTMLOutputElement>('[data-ui-pagination-result]')

  if (!result)
    throw new Error('Pagination behavior story did not render its observable outcome')

  const jump = canvas.getByRole('textbox', { name: 'Jump to page' })
  const placeholder = jump.getAttribute('placeholder')
  await expect(placeholder).toBeTruthy()
  await userEvent.click(jump)
  await expect(jump).toHaveAttribute('placeholder', '')
  await userEvent.tab()
  await expect(jump).toHaveAttribute('placeholder', placeholder)

  await userEvent.click(canvas.getByRole('button', { name: 'Next page' }))
  await expect(result).toHaveTextContent('6')

  await userEvent.type(canvas.getByRole('textbox', { name: 'Jump to page' }), '9{Enter}')
  await expect(result).toHaveTextContent('9')
})

Behavior.test('filters letters and ignores invalid jump destinations', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const jump = canvas.getByRole('textbox', { name: 'Jump to page' })
  const result = canvasElement.querySelector<HTMLOutputElement>('[data-ui-pagination-result]')

  if (!result)
    throw new Error('Pagination behavior story did not render its observable outcome')

  await userEvent.type(jump, 'abc')
  await expect(jump).toHaveValue('')

  for (const value of ['0', '11', '5']) {
    await userEvent.type(jump, `${value}{Enter}`)
    await expect(jump).toHaveValue('')
    await expect(result).toHaveTextContent('5')
  }
})

Behavior.test('expands the desktop inline jump input on focus and collapses on blur', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)

  try {
    await page.viewport(1280, 800)
    const current = canvas.getByRole('button', { current: 'page' })
    const jump = canvas.getByRole('textbox', { name: 'Jump to page' })
    const jumpField = jump.parentElement

    if (!jumpField)
      throw new Error('Jump input did not render inside its field container')

    const buttonWidth = current.getBoundingClientRect().width
    const idleWidth = jumpField.getBoundingClientRect().width
    await expect(Math.abs(idleWidth - buttonWidth)).toBeLessThanOrEqual(1)

    await userEvent.click(jump)
    await waitFor(() => {
      expect(jumpField.getBoundingClientRect().width).toBeGreaterThan(idleWidth + 16)
    })

    await userEvent.tab()
    await waitFor(() => {
      expect(Math.abs(jumpField.getBoundingClientRect().width - idleWidth)).toBeLessThanOrEqual(1)
    })

    await userEvent.click(jump)
    await userEvent.type(jump, '9')
    await userEvent.tab()
    await waitFor(() => {
      expect(jumpField.getBoundingClientRect().width).toBeGreaterThan(idleWidth + 16)
    })
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

export const PageSize = meta.story({
  name: '每页数量',
  args: { pageSizeOptions: [30, 50, 100, 200, 500, 1000] },
  render: args => ({
    components: { Pagination },
    setup() {
      const page = ref(3)
      const size = ref(30)
      function changeSize(value: number) {
        size.value = value
        page.value = 1
      }
      return { args, page, size, changeSize }
    },
    template: `
      <div class="flex min-h-48 items-center justify-center bg-base-200 p-4">
        <Pagination
          v-bind="args"
          class="max-w-full"
          :current-page="page"
          :current-page-size="size"
          :on-current-page-change="value => page = value"
          :on-current-page-size-change="changeSize"
        />
      </div>
    `,
  }),
})

PageSize.test('changes page size and keeps the selector available for a single page', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const select = canvas.getByRole('combobox', { name: 'Items per page' })
  const label = canvasElement.querySelector<HTMLElement>('.ui-pagination__size-label')
  const forcedColors = window.matchMedia('(forced-colors: active)').matches
  const initialWidth = select.getBoundingClientRect().width
  await expect(label).toHaveTextContent('30 / page')
  select.focus()
  await expect(select).toHaveFocus()
  await userEvent.selectOptions(select, '100')
  await expect(select).toHaveValue('100')
  await expect(label).toHaveTextContent('100 / page')
  await expect(canvas.getByRole('button', { name: 'Previous page' })).toBeDisabled()
  await expect(canvas.getByRole('button', { name: 'Next page' })).toBeDisabled()
  await userEvent.selectOptions(select, '1000')
  await expect(select).toHaveValue('1000')
  await expect(label).toHaveTextContent('1000 / page')
  if (!forcedColors)
    await expect(select.getBoundingClientRect().width).toBeGreaterThan(initialWidth)
  await userEvent.selectOptions(select, '30')
  await expect(label).toHaveTextContent('30 / page')
  await expect(canvas.getByRole('button', { name: 'Next page' })).toBeEnabled()
  if (!forcedColors)
    await expect(Math.abs(select.getBoundingClientRect().width - initialWidth)).toBeLessThanOrEqual(1)
  const bounds = select.getBoundingClientRect()
  await expect(bounds.left).toBeGreaterThanOrEqual(0)
  await expect(bounds.right).toBeLessThanOrEqual(window.innerWidth)
})
