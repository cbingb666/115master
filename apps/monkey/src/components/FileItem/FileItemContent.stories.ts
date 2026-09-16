import type { Share } from '@115master/drive115'
import { expect, within } from 'storybook/test'
import preview from '../../../.storybook/preview'
import FileItemContent from './FileItemContent'

const data = {
  fid: 'sample',
  fc: 1,
  n: '旅行记录.mp4',
  m: 1,
  fl: [{ id: 'travel', name: '旅行', color: '#ff6666' }],
} as Share.Entity.FilesItem

const meta = preview.meta({
  title: 'App/FileItemContent',
  component: FileItemContent,
  args: { data, pathSelect: false },
  render: args => ({
    components: { FileItemContent },
    setup: () => ({ args }),
    template: '<div class="group flex w-64 flex-col" data-view-type="card"><FileItemContent v-bind="args" /></div>',
  }),
  parameters: {
    docs: { description: { component: '文件条目的名称、状态和标签。卡片中的标签紧随状态，间距不随文件名行数变化。' } },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({})

export const FilenameLengths = meta.story({
  name: '不同文件名长度',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { FileItemContent },
    setup: () => ({
      files: [data, { ...data, fid: 'long', n: '旅行记录-春季山间徒步与沿途风景合集.mp4' }],
    }),
    template: `
      <div class="grid w-[34rem] grid-cols-2 gap-8" role="list" aria-label="文件卡片">
        <div v-for="file in files" :key="file.fid" class="group flex min-w-0 flex-col" data-view-type="card" role="listitem">
          <FileItemContent :data="file" :path-select="false" />
        </div>
      </div>
    `,
  }),
})

FilenameLengths.test('keeps tags close to stars across filename lengths', async ({ canvasElement }) => {
  const cards = within(canvasElement).getAllByRole('listitem')
  const gaps = cards.map((card) => {
    const star = within(card).getByText('已星标').getBoundingClientRect()
    const tag = within(card).getByRole('button', { name: '筛选标签：旅行' }).getBoundingClientRect()
    return tag.top - star.bottom
  })
  await expect(gaps[0]).toBeCloseTo(gaps[1]!, 0)
  for (const gap of gaps) {
    await expect(gap).toBeGreaterThanOrEqual(1)
    await expect(gap).toBeLessThanOrEqual(3)
  }
})

export const ListMetadata = meta.story({
  name: '列表状态与标签同行',
  args: { data: { ...data, is_top: 1 } },
  render: args => ({
    components: { FileItemContent },
    setup: () => ({ args }),
    template: '<div class="group w-[34rem]" data-view-type="list"><FileItemContent v-bind="args" /></div>',
  }),
})

ListMetadata.test('keeps status and tags on the same list row', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const top = canvas.getByText('已置顶').getBoundingClientRect()
  const star = canvas.getByText('已星标').getBoundingClientRect()
  const tag = canvas.getByRole('button', { name: '筛选标签：旅行' }).getBoundingClientRect()
  await expect(top.top).toBeCloseTo(star.top, 0)
  await expect(tag.top).toBeCloseTo(star.top, 0)
  await expect(tag.left).toBeGreaterThan(star.right)
})
