import type { Share } from '@115master/drive115'
import { DndMonitor, DndRoot } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import { I } from '@/icons'
import preview from '../../../.storybook/preview'
import { FileDndSource, FileDndTarget } from '../FileDnd'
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

export const DragPath = meta.story({
  name: '拖到覆盖列表的路径',
  render: args => ({
    components: { DndMonitor, DndRoot, FileDndSource, FileDndTarget, FilePath },
    setup() {
      const result = ref('尚未移动')
      return {
        args,
        result,
        items: () => [{ fid: 'video', fc: 1, iv: 1, n: '演示视频.mp4', ico: 'mp4' } as Share.Entity.FilesItem],
        move: (cid: string) => result.value = `移动到 ${cid}`,
      }
    },
    template: `
      <DndRoot>
        <DndMonitor v-slot="{ active }">
          <FilePath v-bind="args" :dragging="active" @drag-move="move" />
        </DndMonitor>
        <FileDndTarget cid="background" @drop="move('background')">
          <template #default="{ targetProps, hovering }">
            <div v-bind="targetProps" aria-label="列表文件夹" :data-drop-zone="hovering"
              class="bg-base-200 data-[drop-zone=true]:ring-primary h-72 rounded-lg p-4 data-[drop-zone=true]:ring-2">
              列表文件夹
            </div>
          </template>
        </FileDndTarget>
        <FileDndSource :items="items">
          <template #default="{ sourceProps }">
            <button v-bind="sourceProps" class="btn mt-4">拖动演示视频</button>
          </template>
        </FileDndSource>
        <output data-app-path-drop class="block">{{ result }}</output>
      </DndRoot>
    `,
  }),
})

DragPath.test('highlights and drops on the visible path instead of the covered list', async ({ canvasElement }) => {
  const user = userEvent.setup()
  const canvas = within(canvasElement)
  const page = within(canvasElement.ownerDocument.body)
  const source = canvas.getByRole('button', { name: '拖动演示视频' })
  const anchor = canvas.getByRole('button', { name: '查看路径，当前：旅行记录' })
  const background = canvas.getByLabelText('列表文件夹')
  const center = (element: Element) => {
    const rect = element.getBoundingClientRect()
    return { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }
  }
  await user.pointer({ keys: '[MouseLeft>]', target: source, coords: center(source) })
  await user.pointer({ target: background, coords: center(background) })
  await user.pointer({ target: anchor, coords: center(anchor) })
  const path = await page.findByRole('navigation', { name: '目录层级' })
  await waitFor(() => expect(path.getBoundingClientRect().height).toBeGreaterThan(0))
  const current = within(path).getByText('当前')
  await user.pointer({ target: current, coords: center(current) })
  await expect(background).toHaveAttribute('data-drop-zone', 'false')
  await user.pointer({ keys: '[/MouseLeft]', target: current, coords: center(current) })
  await expect(canvas.getByRole('status')).toHaveTextContent('尚未移动')

  await user.pointer({ keys: '[MouseLeft>]', target: source, coords: center(source) })
  await user.pointer({ target: background, coords: center(background) })
  await user.pointer({ target: anchor, coords: center(anchor) })
  const reopened = within(await page.findByRole('navigation', { name: '目录层级' })).getByRole('button', { name: '视频收藏' })
  await waitFor(() => expect(reopened.getBoundingClientRect().height).toBeGreaterThan(0))
  await user.pointer({ target: reopened, coords: center(reopened) })
  await expect(reopened).toHaveAttribute('data-drop-zone', 'true')
  await expect(background).toHaveAttribute('data-drop-zone', 'false')
  await user.pointer({ keys: '[/MouseLeft]', target: reopened, coords: center(reopened) })
  await expect(canvas.getByRole('status')).toHaveTextContent('移动到 1001')
})
