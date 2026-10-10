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
    await Promise.all(row.getAnimations().map(animation => animation.finished))
    const hovered = getComputedStyle(row).backgroundColor
    await expect(hovered).not.toBe(before)
    colors.push(hovered)
    await outside.hover()
    await Promise.all(row.getAnimations().map(animation => animation.finished))
    await expect(getComputedStyle(row).backgroundColor).toBe(before)
  }
  await expect(colors[0]).toBe(colors[1])
  await expect(colors[2]).toBe(colors[3])
  await expect(colors[2]).not.toBe(colors[0])
})
