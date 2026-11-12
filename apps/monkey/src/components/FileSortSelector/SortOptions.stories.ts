import preview from '../../../.storybook/preview'
import SortOptions from './SortOptions'

const meta = preview.meta({
  title: 'App/SortOptions',
  component: SortOptions,
  tags: ['autodocs', 'test'],
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component: '展示文件排序字段、方向与目录置顶状态；图标用于识别字段类别，实际选择状态由行底色和单选框共同表达。',
      },
    },
  },
})

export const Default = meta.story({
  name: '默认',
  render: () => ({
    components: { SortOptions },
    setup: () => ({ sort: () => {} }),
    template: `
      <div class="ui-surface-floating mx-auto w-fit overflow-hidden rounded-box">
        <SortOptions
          order="user_utime"
          :asc="0"
          :fc_mix="0"
          :on-sort="sort"
        />
      </div>
    `,
  }),
})
