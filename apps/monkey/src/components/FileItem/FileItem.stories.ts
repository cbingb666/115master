import type { Share } from '@115master/drive115'
import { ActionMenu, DndRoot } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { reactive, ref } from 'vue'
import { I, Icon } from '@/icons'
import preview from '../../../.storybook/preview'
import { useFileSelection } from '../FileList/useFileSelection'
import FileItem from './FileItem'
import FileItemThumbnail from './FileItemThumbnail'

const data = {
  fid: 'sample',
  fc: 1,
  iv: 0,
  n: '旅行记录.txt',
  pc: 'sample',
} as Share.Entity.FilesItem

const meta = preview.meta({
  title: 'App/FileItem',
  component: FileItem,
  args: { data },
  render: args => ({
    components: { DndRoot, FileItem },
    setup: () => ({ args }),
    template: '<DndRoot><div role="list" aria-label="文件列表"><FileItem v-bind="args" /></div></DndRoot>',
  }),
  parameters: {
    docs: { description: { component: '网盘文件条目，提供列表、卡片及选中态反馈。列表交替底色在悬停时统一高亮。' } },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({})

export const Metadata = meta.story({
  name: '大小与修改时间',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { DndRoot, FileItem },
    setup: () => ({
      files: [
        { ...data, fid: 'small', n: '示例文件.txt', s: 1024, t: new Date(2020, 0, 1, 8).getTime() },
        { ...data, fid: 'long', n: '旅行记录-春季山间徒步与沿途风景合集-归档记录.txt', s: 2 * 1024 ** 2, t: new Date(2021, 0, 1, 8).getTime(), m: 1, fl: [{ id: 'travel', name: '旅行', color: '#ff6666' }] },
        { ...data, fid: 'no-size', n: '未提供大小.txt', t: new Date(2022, 0, 1, 8).getTime() },
        { ...data, fid: 'large', n: '归档记录.txt', s: 1.25 * 1024 ** 3, t: new Date(2023, 0, 1, 8).getTime() },
      ] as Share.Entity.FilesItem[],
    }),
    template: `
      <DndRoot>
        <div class="p-4" role="list" aria-label="文件列表">
          <FileItem v-for="(file, index) in files" :key="file.fid" :data="file" :index="index" />
        </div>
      </DndRoot>
    `,
  }),
})

Metadata.test('separates sizes and dates without overflowing narrow file rows', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    for (const width of [320, 390]) {
      await page.viewport(width, 844)
      const rows = within(canvasElement).getAllByRole('listitem')
      for (const [index, row] of rows.entries()) {
        const bounds = row.getBoundingClientRect()
        const date = within(row).getByText(`${2020 + index}-01-01 08:00`)
        const time = date.getBoundingClientRect()
        await expect(time.left).toBeGreaterThanOrEqual(bounds.left)
        await expect(time.right).toBeLessThanOrEqual(bounds.right)
        await expect(date.scrollWidth).toBeLessThanOrEqual(date.clientWidth)
        await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
        if (index === 2)
          continue
        const size = within(row).getByText(['1 KB', '2 MB', '', '1.25 GB'][index]!).getBoundingClientRect()
        await expect(size.left).toBeGreaterThanOrEqual(bounds.left)
        await expect(size.right).toBeLessThanOrEqual(bounds.right)
        if (Math.abs(time.top - size.top) < 1) {
          await expect(time.left - size.right).toBeGreaterThanOrEqual(8)
          continue
        }
        await expect(time.top - size.bottom).toBeGreaterThanOrEqual(1)
      }
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Metadata.test('aligns desktop modification times with the right edge of each row', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(1024, 844)
    for (const [index, row] of within(canvasElement).getAllByRole('listitem').entries()) {
      const date = within(row).getByText(`${2020 + index}-01-01 08:00`)
      const range = document.createRange()
      range.selectNodeContents(date)
      await expect(Math.abs(range.getBoundingClientRect().right - row.getBoundingClientRect().right)).toBeLessThanOrEqual(1)
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

export const StripedRows = meta.story({
  name: '斑马纹与选中态',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { DndRoot, FileItem },
    setup: () => ({
      files: Array.from({ length: 4 }, (_, index) => ({ ...data, fid: `file-${index}`, n: `记录 ${index + 1}.txt` })),
    }),
    template: `
      <DndRoot>
        <p>文件列表悬停反馈</p>
        <div role="list" aria-label="文件列表">
          <FileItem v-for="(file, index) in files" :key="file.fid" :data="file" :index="index" :checked="index >= 2" />
        </div>
      </DndRoot>
    `,
  }),
})

StripedRows.test('highlights both stripes on hover and preserves selection', async ({ canvasElement }) => {
  /** 原生指针移动才能触发浏览器 CSS :hover。 */
  const { page } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const rows = canvas.getAllByRole('listitem')
  const outside = page.getByText('文件列表悬停反馈')
  await outside.hover()
  const colors: string[] = []
  for (const row of rows) {
    const before = getComputedStyle(row).backgroundColor
    await page.elementLocator(row).hover()
    await expect(row.getAnimations()).toHaveLength(0)
    const hovered = getComputedStyle(row).backgroundColor
    await expect(hovered).not.toBe(before)
    colors.push(hovered)
    await outside.hover()
    await expect(row.getAnimations()).toHaveLength(0)
    await expect(getComputedStyle(row).backgroundColor).toBe(before)
  }
  await expect(colors[0]).toBe(colors[1])
  await expect(colors[2]).toBe(colors[3])
  await expect(colors[2]).not.toBe(colors[0])
})

export const MoreActions = meta.story({
  name: '列表更多操作',
  args: { viewType: 'list' },
  parameters: { controls: { disable: true } },
  render: args => ({
    components: { ActionMenu, DndRoot, FileItem, FileItemThumbnail, Icon },
    setup() {
      const files = [
        { ...data, ico: 'txt', fid: 'notes', n: '旅行记录.txt', s: 1024, t: new Date(2020, 0, 1, 8).getTime() },
        { ...data, ico: 'txt', fid: 'long', n: '旅行记录-春季山间徒步与沿途风景合集-归档记录.txt', s: 1024 ** 2, t: new Date(2020, 0, 1, 8).getTime() },
        // 通过缩略图插槽提供确定的封面错误状态，避免访问封面接口。
        { ...data, ico: 'mp4', fid: 'archive', n: '旅行资料.mp4', s: 1024 ** 3, t: new Date(2020, 0, 1, 8).getTime() },
      ] as Share.Entity.FilesItem[]
      const selected = reactive(new Set<Share.Entity.FilesItem>())
      const container = ref<HTMLElement>()
      const opened = ref('无')
      const result = ref('无')
      const selection = useFileSelection({
        items: files,
        selected,
        set: (item, checked) => checked ? selected.add(item) : selected.delete(item),
        clear: () => selected.clear(),
        container: () => container.value,
        onActivate: item => opened.value = item.n,
      })
      const groups = [[
        { id: 'rename', label: '重命名', onSelect: () => { result.value = `重命名：${[...selected].map(item => item.n).join('、')}` } },
        { id: 'delete', label: '删除', onSelect: () => { result.value = `删除：${[...selected].map(item => item.n).join('、')}` } },
      ]]
      return { args, files, container, selected, opened, result, groups, I, ...selection }
    },
    template: `
      <DndRoot>
        <div ref="container">
          <p>点击文件打开，更多按钮显示原有文件操作。</p>
          <div role="list" aria-label="文件列表" :class="args.viewType === 'card' ? 'grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-4' : ''">
            <FileItem v-for="(file, index) in files" :key="index" v-bind="itemProps(file, false)" :view-type="args.viewType" :select-mode="selectMode" :index="index">
              <template #thumbnail="thumbnail">
                <FileItemThumbnail v-if="index === 2" v-bind="thumbnail" :data="{ ...thumbnail.data, iv: 1 }" :is-video="true" video-cover-error="视频未转码，无法获取封面" />
                <Icon v-else :name="I.DOCUMENT" size="custom" class="ui-text-muted size-14 group-data-[view-type=card]:size-[61%]" />
              </template>
            </FileItem>
          </div>
          <p>打开文件：<output aria-label="打开文件">{{ opened }}</output></p>
          <p>已选数量：<output aria-label="已选数量">{{ selected.size }}</output></p>
          <p>菜单结果：<output aria-label="菜单结果">{{ result }}</output></p>
          <ActionMenu aria-label="文件操作" :groups="groups" v-model:open="contextmenuShow" :position="contextmenuPosition" />
        </div>
      </DndRoot>
    `,
  }),
})

export const MoreCards = MoreActions.extend({
  name: '卡片更多操作',
  args: { viewType: 'card' },
})

MoreCards.test('reveals a selectable checkbox on hover and keyboard focus with compact actions', async ({ canvasElement }) => {
  const { page, userEvent: input } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const row = canvas.getAllByRole('listitem')[0]!
  const checkbox = within(row).getByRole('checkbox', { name: '选择 旅行记录.txt' })
  const more = within(row).getByRole('button', { name: '更多操作：旅行记录.txt' })
  const outside = page.elementLocator(canvas.getByLabelText('打开文件'))
  await outside.hover()
  await waitFor(() => expect(getComputedStyle(checkbox).opacity).toBe('0'))
  await page.elementLocator(row).hover()
  await waitFor(() => expect(getComputedStyle(checkbox).opacity).toBe('1'))
  await expect(getComputedStyle(checkbox).pointerEvents).toBe('auto')
  await expect(more.getBoundingClientRect().width).toBeLessThanOrEqual(24)
  await expect(more.getBoundingClientRect().height).toBeLessThanOrEqual(24)
  await page.elementLocator(checkbox).click()
  await expect(canvas.getByLabelText('已选数量')).toHaveTextContent('1')
  await outside.hover()
  await expect(getComputedStyle(checkbox).opacity).toBe('1')
  await page.elementLocator(checkbox).click()
  await outside.hover()
  await waitFor(() => expect(getComputedStyle(checkbox).opacity).toBe('0'))
  within(row).getByRole('link').focus()
  await input.keyboard('{Shift>}{Tab}{/Shift}')
  await expect(checkbox).toHaveFocus()
  await waitFor(() => expect(getComputedStyle(checkbox).opacity).toBe('1'))
  await input.keyboard(' ')
  await expect(canvas.getByLabelText('已选数量')).toHaveTextContent('1')
  await expect(canvas.getByLabelText('打开文件')).toHaveTextContent('无')
})

async function pointer({ canvasElement }: { canvasElement: HTMLElement }) {
  const { page } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const rows = canvas.getAllByRole('listitem')
  const button = within(rows[0]!).getByRole('button', { name: '更多操作：旅行记录.txt' })
  const text = within(rows[0]!).getByText('旅行记录.txt')
  await page.elementLocator(canvas.getByLabelText('打开文件')).hover()
  await expect(getComputedStyle(button).opacity).toBe('0')
  const bounds = text.getBoundingClientRect()
  await page.elementLocator(rows[0]!).hover()
  await expect(getComputedStyle(button).opacity).toBe('1')
  await expect(text.getBoundingClientRect().x).toBe(bounds.x)
  await expect(text.getBoundingClientRect().width).toBe(bounds.width)
  await page.elementLocator(button).click()
  await waitFor(() => expect(screen.getByRole('menuitem', { name: '重命名' })).toBeVisible())
  await expect(screen.getByRole('menuitem', { name: '删除' })).toBeVisible()
  await expect(canvas.getByLabelText('打开文件')).toHaveTextContent('无')
  await expect(canvas.getByLabelText('已选数量')).toHaveTextContent('1')
  await page.elementLocator(canvas.getByLabelText('打开文件')).hover()
  await expect(getComputedStyle(button).opacity).toBe('1')
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  await page.elementLocator(canvas.getByLabelText('打开文件')).click()
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await expect(getComputedStyle(button).opacity).toBe('0')
  await userEvent.click(canvas.getByRole('checkbox', { name: '选择 旅行资料.mp4' }))
  await page.elementLocator(rows[0]!).hover()
  await page.elementLocator(button).click()
  await expect(canvas.getByLabelText('已选数量')).toHaveTextContent('2')
  await waitFor(() => expect(screen.getByRole('menuitem', { name: '删除' })).toBeVisible())
  await userEvent.click(screen.getByRole('menuitem', { name: '删除' }))
  await expect(canvas.getByLabelText('菜单结果')).toHaveTextContent('删除：旅行记录.txt、旅行资料.mp4')
  await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'false'))
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    for (const width of [320, 390, 1024]) {
      await page.viewport(width, 844)
      for (const row of rows)
        await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
      await page.elementLocator(rows[2]!).hover()
      const more = within(rows[2]!).getByRole('button', { name: '更多操作：旅行资料.mp4' }).getBoundingClientRect()
      const error = within(rows[2]!).getByRole('button', { name: /^查看视频封面加载错误/ }).getBoundingClientRect()
      await expect(more.right <= error.left || more.left >= error.right || more.bottom <= error.top || more.top >= error.bottom).toBe(true)
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
}

async function keyboard({ canvasElement }: { canvasElement: HTMLElement }) {
  const { userEvent: input } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const row = canvas.getAllByRole('listitem')[0]!
  const button = within(row).getByRole('button', { name: '更多操作：旅行记录.txt' })
  within(row).getByRole('link').focus()
  await input.keyboard('{Tab}')
  await expect(button).toHaveFocus()
  await expect(getComputedStyle(button).opacity).toBe('1')
  for (const key of ['{Enter}', ' ']) {
    await input.keyboard(key)
    await waitFor(() => expect(screen.getByRole('menu', { name: '文件操作' })).toBeVisible())
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    await input.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    await expect(button).toHaveFocus()
    await expect(button).toHaveAttribute('aria-expanded', 'false')
    await expect(getComputedStyle(button).opacity).toBe('1')
  }
  await expect(canvas.getByLabelText('打开文件')).toHaveTextContent('无')
}

MoreActions.test('keeps actions visible while the menu is open and hides them after mouse dismissal without changing selection', pointer)
MoreCards.test('keeps actions visible while the menu is open and hides them after mouse dismissal without changing selection', pointer)
MoreActions.test('opens with Enter and Space and restores focus on Escape', keyboard)
MoreCards.test('opens with Enter and Space and restores focus on Escape', keyboard)
