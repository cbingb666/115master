import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { expect, userEvent, within } from 'storybook/test'
import { computed, ref } from 'vue'
import { I } from '@/icons'
import preview from '../../../../../.storybook/preview'
import FileActionMenu from './FileActionMenu.vue'
import { groupFileActions } from './groups'

const actions = [
  { id: 'star', label: '星标', icon: I.STAR },
  { id: 'tag', label: '打标签', icon: I.TAG },
  { id: 'move', label: '移动', icon: I.MOVE },
  { id: 'improve', label: '提到上级', icon: I.FILE_IMPROVE },
  { id: 'rename', label: '重命名', icon: I.RENAME },
  { id: 'download', label: '下载', icon: I.DOWNLOAD },
  { id: 'info', label: '查看信息', icon: I.TOAST_INFO },
  { id: 'delete', label: '删除', icon: I.DELETE, tone: 'destructive' as const },
]

const meta = preview.meta({
  title: 'App/VideoFileActionMenu',
  component: FileActionMenu,
  args: {
    groups: groupFileActions(actions.map(action => ({ ...action, onAction: () => {} })), true),
    ctx: {} as PlayerContext,
  },
  tags: ['autodocs', 'test'],
  parameters: {
    docs: { description: { component: '播放器文件操作工具栏：加载与目录可用性只改变按钮状态，保持按钮位置和表面尺寸稳定。' } },
  },
})

export const Default = meta.story({ name: '文件操作' })

export const Loading = meta.story({
  name: '加载与根目录',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { FileActionMenu },
    setup() {
      const phase = ref('loading')
      const selected = ref('尚未操作')
      const groups = computed(() => groupFileActions(actions.map(action => ({
        ...action,
        disabled: phase.value === 'loading',
        disabledReason: phase.value === 'loading' ? '文件信息未就绪' : undefined,
        onAction: () => { selected.value = action.label },
      })), phase.value === 'ready'))
      return { phase, selected, groups, ctx: {} as PlayerContext }
    },
    template: `
      <div class="space-y-6 p-6">
        <label class="flex items-center gap-3">
          数据状态
          <select v-model="phase" class="select appearance-none">
            <option value="loading">加载中</option>
            <option value="ready">已就绪</option>
            <option value="root">根目录</option>
          </select>
        </label>
        <div class="flex justify-end">
          <FileActionMenu :groups="groups" :ctx="ctx" />
        </div>
        <output aria-live="polite">{{ selected }}</output>
      </div>
    `,
  }),
})

Loading.test('keeps button positions stable across loading, ready and root states', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const buttons = canvas.getAllByRole('button')
  const positions = buttons.map(button => button.getBoundingClientRect())
  await expect(buttons).toHaveLength(8)
  for (const button of buttons)
    await expect(button).toBeDisabled()
  await expect(canvas.getByRole('status')).toHaveTextContent('尚未操作')

  for (const phase of ['ready', 'root', 'loading']) {
    await userEvent.selectOptions(canvas.getByRole('combobox', { name: '数据状态' }), phase)
    await expect(canvas.getAllByRole('button')).toEqual(buttons)
    for (const [index, button] of buttons.entries()) {
      const box = button.getBoundingClientRect()
      await expect(box.x).toBeCloseTo(positions[index].x, 1)
      await expect(box.y).toBeCloseTo(positions[index].y, 1)
      await expect(box.width).toBeCloseTo(positions[index].width, 1)
      await expect(box.height).toBeCloseTo(positions[index].height, 1)
      await expect((button as HTMLButtonElement).disabled).toBe(phase === 'loading' || (phase === 'root' && button.getAttribute('aria-label') === '提到上级'))
    }
    if (phase === 'root')
      await expect(canvas.getByRole('button', { name: '提到上级' })).toHaveAttribute('title', '已在根目录')
    if (phase !== 'loading') {
      await userEvent.click(canvas.getByRole('button', { name: '查看信息' }))
      await expect(canvas.getByRole('status')).toHaveTextContent('查看信息')
      await userEvent.click(canvas.getByRole('button', { name: '下载' }))
      await expect(canvas.getByRole('status')).toHaveTextContent('下载')
    }
  }
  await expect(canvas.getByRole('status')).toHaveTextContent('下载')
})
