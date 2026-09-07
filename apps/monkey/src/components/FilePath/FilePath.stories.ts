import type { Share } from '@115master/drive115'
import preview from '../../../.storybook/preview'
import FilePath from './FilePath'

const meta = preview.meta({
  title: 'App/FilePath',
  component: FilePath,
  args: {
    path: [
      { cid: '0', pid: '0', name: '根目录' },
      { cid: '1001', pid: '0', name: '视频收藏' },
      { cid: '1002', pid: '1001', name: '旅行记录' },
    ].map(item => ({ ...item, aid: '1', p_cid: item.pid, isp: '', iss: '', fv: '', fvs: '' } satisfies Share.Entity.PathItem)),
    parent: '1001',
    onNavigate: () => {},
  },
  render: args => ({
    components: { FilePath },
    setup: () => ({ args }),
    template: '<div class="max-w-sm"><FilePath v-bind="args" /></div>',
  }),
  parameters: {
    docs: {
      description: {
        component: '目录导航包含返回上级、当前位置和完整路径入口。尚无目录信息时用双行骨架占位；调用方提供的替代标题保持可见。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({ name: '目录路径' })

export const Loading = meta.story({
  name: '加载目录',
  args: { path: [], parent: undefined },
})

export const Fallback = meta.story({
  name: '替代标题',
  args: { path: [], parent: undefined, fallback: '搜索结果' },
})
