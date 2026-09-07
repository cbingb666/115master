import type { Share } from '@115master/drive115'
import { expect, userEvent, within } from 'storybook/test'
import { ref, watch } from 'vue'
import preview from '../../../.storybook/preview'
import RecycleItem from './RecycleItem.vue'

const item: Share.Entity.RbItem = {
  id: '1001',
  file_name: '旅行计划.pdf',
  type: '1',
  file_size: '1048576',
  dtime: '1788739200',
  status: '0',
  cid: 0,
  parent_name: '旅行资料',
}

const meta = preview.meta({
  title: 'App/RecycleItem',
  component: RecycleItem,
  tags: ['autodocs', 'test'],
  args: { item, selected: false, view: 'list' },
  argTypes: {
    view: { control: 'inline-radio', options: ['list', 'card'] },
  },
  parameters: {
    docs: { description: { component: '回收站文件或文件夹条目，展示原目录和删除时间，通过选择框通知调用方；条目自身不打开或还原文件。' } },
  },
  render: args => ({
    components: { RecycleItem },
    setup() {
      const selected = ref(args.selected)
      watch(() => args.selected, value => selected.value = value)
      return { args, selected, toggle: (value: boolean) => selected.value = value }
    },
    template: `
      <div class="p-6">
        <ul :class="args.view === 'card' ? 'max-w-64' : 'max-w-3xl'">
          <RecycleItem v-bind="args" :selected="selected" @toggle="toggle" />
        </ul>
        <output data-app-recycle-item-result>{{ selected ? '已选择' : '未选择' }}</output>
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '列表条目', args: { item } })
export const Card = Default.extend({ name: '卡片条目', args: { view: 'card' } })
export const Restoring = Default.extend({
  name: '文件夹还原中',
  args: { item: { ...item, type: '2', status: '-1', file_name: '归档资料' } },
})

Default.test('selects an entry with the keyboard', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const checkbox = canvas.getByRole('checkbox', { name: '选择 旅行计划.pdf' })
  checkbox.focus()
  await userEvent.keyboard(' ')
  await expect(checkbox).toBeChecked()
  await expect(canvas.getByText('已选择', { exact: true })).toBeVisible()
})
