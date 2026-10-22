import type { Share } from '@115master/drive115'
import { DndRoot } from '@115master/ui'
import { expect, within } from 'storybook/test'
import preview from '../../../.storybook/preview'
import FileItem from './FileItem'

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
