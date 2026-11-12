import { Button } from '@115master/ui'
import { I, Icon } from '@/icons'
import preview from '../../../.storybook/preview'
import FileSortSelector from './FileSortSelector'

const meta = preview.meta({
  title: 'App/FileSortSelector',
  component: FileSortSelector,
  tags: ['autodocs', 'test'],
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component: '在文件工具栏中打开排序面板；入口始终使用统一的排序语义图标，当前排序方式通过可访问名称和提示说明。',
      },
    },
  },
})

export const Default = meta.story({
  name: '工具栏上下文',
  render: () => ({
    components: { Button, FileSortSelector, Icon },
    setup: () => ({ I, sort: () => {} }),
    template: `
      <div class="ui-surface-panel mx-auto flex w-fit items-center gap-1 rounded-box p-2">
        <Button variant="ghost" shape="circle" aria-label="刷新">
          <Icon :name="I.RESTART" />
        </Button>
        <Button variant="ghost" shape="circle" aria-label="搜索">
          <Icon :name="I.SEARCH" />
        </Button>
        <Button variant="ghost" shape="circle" aria-label="新建文件夹">
          <Icon :name="I.NEW_FOLDER" />
        </Button>
        <Button variant="ghost" shape="circle" aria-label="标签">
          <Icon :name="I.TAG" />
        </Button>
        <Button variant="ghost" shape="circle" aria-label="筛选">
          <Icon :name="I.FILTER" />
        </Button>
        <FileSortSelector
          order="user_utime"
          :asc="0"
          :fc_mix="1"
          :on-sort="sort"
        />
        <Button variant="ghost" shape="circle" aria-label="列表视图">
          <Icon :name="I.LIST" />
        </Button>
      </div>
    `,
  }),
})
