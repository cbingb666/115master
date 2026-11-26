import type { EmptyLayout, EmptyProps } from '@115master/ui'
import { Button, Empty } from '@115master/ui'
import preview from '../../../.storybook/preview'

const layouts = [
  'page',
  'panel',
  'compact',
] as const satisfies readonly EmptyLayout[]

const meta = preview.meta({
  title: 'UI/Empty',
  component: Empty,
  args: {
    layout: 'panel',
    title: '暂无文件',
    description: '拖入文件即可上传，或先新建文件夹',
  } satisfies EmptyProps,
  argTypes: {
    layout: { control: 'inline-radio', options: layouts },
  },
  render: args => ({
    components: { Empty },
    setup: () => ({ args }),
    template: '<Empty v-bind="args" />',
  }),
  parameters: {
    docs: {
      description: {
        component:
          'Empty 是居中的空状态，继承所在表面与主题。page 用于整页或主内容区，panel 用于面板、列表和卡片，compact 用于下拉、建议列表等短区域且不显示图标。调用方拥有标题、可选说明、装饰图标和操作。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '默认',
})

export const Layouts = meta.story({
  name: '布局',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, Empty },
    setup: () => ({ layouts }),
    template: `
      <div class="grid gap-4 p-6 sm:grid-cols-3">
        <div v-for="layout in layouts" :key="layout" class="bg-base-200 rounded-box">
          <Empty :layout="layout" :title="layout" description="换个关键词试试">
            <template #actions>
              <Button size="sm" variant="soft">修改搜索条件</Button>
            </template>
          </Empty>
        </div>
      </div>
    `,
  }),
})

export const CustomIcon = meta.story({
  name: '自定义图标',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Empty },
    template: `
      <Empty layout="page" title="没有找到匹配的文件">
        <template #icon>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="11" cy="11" r="7" />
            <path d="m16 16 4 4" stroke-linecap="round" />
          </svg>
        </template>
      </Empty>
    `,
  }),
})
