import type { Share } from '@115master/drive115'
import { expect, waitFor, within } from 'storybook/test'
import preview from '../../../.storybook/preview'
import TrashItem from './TrashItem'

const items = ([
  { file_name: '照片.jpg', type: '1' },
  { file_name: '动画.gif', type: '1' },
  { file_name: '旅行资料', type: '2' },
] satisfies Pick<Share.Entity.RbItem, 'file_name' | 'type'>[]).map((item, index) => ({
  ...item,
  id: String(index),
  file_size: '1024',
  dtime: '1700000000',
  status: '0' as const,
  cid: 0,
  parent_name: '相册',
})) satisfies Share.Entity.RbItem[]

const meta = preview.meta({
  title: 'App/TrashItem',
  component: TrashItem,
  tags: ['autodocs', 'test'],
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component: '回收站文件条目展示文件类型、原位置与删除时间。卡片占位区保持统一比例，不随文件图标的固有尺寸增高；图片使用绿色，与蓝色文件夹区分。',
      },
    },
  },
})

export const Cards = meta.story({
  name: '图片与文件夹卡片',
  render: () => ({
    components: { TrashItem },
    setup: () => ({ items, toggle: () => {} }),
    template: `
      <ul aria-label="回收站卡片" class="grid w-270 max-w-full grid-cols-3 gap-4">
        <TrashItem v-for="item in items" :key="item.id" :item="item" view="card" :on-toggle="toggle" />
      </ul>
    `,
  }),
})

Cards.test('keeps image placeholders aligned with folders', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => {
    const bounds = items.map((item) => {
      const button = canvas.getByRole('button', { name: item.file_name })
      const icon = button.querySelector('svg')
      expect(icon).not.toBeNull()
      const title = within(button).getByText(item.file_name).getBoundingClientRect()
      const card = button.getBoundingClientRect()
      expect(icon!.getBoundingClientRect().height).toBeLessThan(card.width * 9 / 16)
      return { top: title.top, width: card.width, offset: title.top - card.top, color: getComputedStyle(icon!).fill }
    })
    bounds.forEach((bound) => {
      expect(Math.abs(bound.top - bounds[0]!.top)).toBeLessThan(1)
      expect(Math.abs(bound.offset - bound.width * 9 / 16 - 12)).toBeLessThan(1)
    })
    expect(bounds[0]!.color).toBe(bounds[1]!.color)
    expect(bounds[0]!.color).not.toBe(bounds[2]!.color)
  })
})
