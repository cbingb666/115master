import type { Share } from '@115master/drive115'
import { I } from '@/icons'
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
  args: { path: [], parent: undefined, fallback: '搜索结果', icon: I.SEARCH },
})

export const Avatar = meta.story({
  name: '演员头像',
  args: {
    path: [
      { cid: '0', pid: '0', name: '根目录' },
      { cid: '1001', pid: '0', name: '演员示例' },
    ].map(item => ({ ...item, aid: '1', p_cid: item.pid, isp: '', iss: '', fv: '', fvs: '' } satisfies Share.Entity.PathItem)),
    parent: '0',
    avatar: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#dbeafe"/><path d="M12 30a20 20 0 0 1 40 0v26H12z" fill="#334155"/><path d="M10 64c0-22 44-22 44 0" fill="#60a5fa"/><ellipse cx="32" cy="29" rx="13" ry="17" fill="#f5d0b5"/><path d="M18 27c-1-22 30-24 29 0-12-2-18-13-18-13s-2 10-11 13" fill="#334155"/></svg>')}`,
  },
})

export const AvatarUnavailable = Avatar.extend({
  name: '头像不可用时回退图标',
  args: { avatar: 'data:image/png;base64,invalid' },
})
