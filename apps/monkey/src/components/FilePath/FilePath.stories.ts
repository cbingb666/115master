import type { Share } from '@115master/drive115'
import type { CDPSession } from '@vitest/browser-playwright'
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

export const Root = meta.story({
  name: '仅一级目录',
  args: {
    path: [{ cid: '0', pid: '0', name: '根目录', aid: '1', p_cid: '0', isp: '', iss: '', fv: '', fvs: '' }],
    parent: undefined,
  },
})

Root.test('一级目录只显示当前位置，不提供路径下拉', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByText('根目录')).toBeVisible()
  await expect(canvas.queryByRole('button', { name: '查看路径，当前：根目录' })).not.toBeInTheDocument()
})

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
      const moves = ref(0)
      return {
        args,
        result,
        moves,
        items: () => [{ fid: 'video', fc: 1, iv: 1, n: '演示视频.mp4', ico: 'mp4' } as Share.Entity.FilesItem],
        move: (cid: string) => {
          moves.value += 1
          result.value = `移动到 ${cid}`
        },
      }
    },
    template: `
      <DndRoot>
        <DndMonitor v-slot="{ active }">
          <FilePath v-bind="args" :dragging="active" @drag-move="move" />
          <span aria-label="拖拽状态">{{ active ? '拖拽中' : '空闲' }}</span>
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
        <span aria-label="移动次数">{{ moves }}</span>
      </DndRoot>
    `,
  }),
})

DragPath.test('highlights and drops on the visible path instead of the covered list', async ({ canvasElement }) => {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const canvas = within(canvasElement)
  const page = within(canvasElement.ownerDocument.body)
  const source = canvas.getByRole('button', { name: '拖动演示视频' })
  const anchor = canvas.getByRole('button', { name: '查看路径，当前：旅行记录' })
  const background = canvas.getByLabelText('列表文件夹')
  /** 原生鼠标事件由浏览器命中拖拽光标层，不能直接向被遮挡的路径按钮派发。 */
  const mouse = async (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', element: Element) => {
    const rect = element.getBoundingClientRect()
    const frame = window.frameElement?.getBoundingClientRect()
    await session.send('Input.dispatchMouseEvent', {
      type,
      x: (rect.left + rect.width / 2) * (frame ? frame.width / window.innerWidth : 1) + (frame?.x ?? 0),
      y: (rect.top + rect.height / 2) * (frame ? frame.height / window.innerHeight : 1) + (frame?.y ?? 0),
      button: type === 'mouseMoved' ? 'none' : 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: type === 'mouseMoved' ? 0 : 1,
    })
  }
  const open = async () => {
    await mouse('mousePressed', source)
    await mouse('mouseMoved', background)
    await waitFor(() => expect(canvas.getByLabelText('拖拽状态')).toHaveTextContent('拖拽中'))
    await mouse('mouseMoved', anchor)
    const path = await page.findByRole('navigation', { name: '目录层级' })
    await waitFor(() => expect(path.getBoundingClientRect().height).toBeGreaterThan(0))
    return within(path)
  }
  try {
    const current = (await open()).getByText('当前')
    await mouse('mouseMoved', current)
    await expect(background).toHaveAttribute('data-drop-zone', 'false')
    await mouse('mouseReleased', current)
    await waitFor(() => expect(canvas.getByLabelText('拖拽状态')).toHaveTextContent('空闲'))
    await expect(canvas.getByRole('status')).toHaveTextContent('尚未移动')
    await expect(canvas.getByLabelText('移动次数')).toHaveTextContent('0')

    const parent = (await open()).getByRole('button', { name: '视频收藏' })
    await mouse('mouseMoved', parent)
    await expect(parent).toHaveAttribute('data-drop-zone', 'true')
    await expect(background).toHaveAttribute('data-drop-zone', 'false')
    await mouse('mouseReleased', parent)
    await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('移动到 1001'))
    await expect(canvas.getByLabelText('移动次数')).toHaveTextContent('1')
    await expect(canvas.getByLabelText('拖拽状态')).toHaveTextContent('空闲')
    await expect(page.queryByRole('navigation', { name: '目录层级' })).not.toBeInTheDocument()

    await userEvent.click(anchor)
    const reopened = within(await page.findByRole('navigation', { name: '目录层级' })).getByRole('button', { name: '视频收藏' })
    await expect(reopened).toHaveAttribute('data-drop-zone', 'false')
    await userEvent.click(anchor)
    await mouse('mousePressed', source)
    await mouse('mouseMoved', background)
    await expect(background).toHaveAttribute('data-drop-zone', 'true')
    await mouse('mouseReleased', background)
    await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('移动到 background'))
    await expect(canvas.getByLabelText('移动次数')).toHaveTextContent('2')
    await expect(canvas.getByLabelText('拖拽状态')).toHaveTextContent('空闲')
    await expect(background).toHaveAttribute('data-drop-zone', 'false')
  }
  finally {
    await mouse('mouseReleased', source)
  }
})
