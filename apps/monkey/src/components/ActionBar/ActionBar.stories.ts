import type { ActionMenuGroup } from '@115master/ui'
import { Pill } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import { I } from '@/icons'
import { actionIcon } from '@/utils/action'
import preview from '../../../.storybook/preview'
import ActionBar from './ActionBar'

const groups = [
  [
    { id: 'move', label: '移动', leading: actionIcon(I.MOVE), onSelect: () => {} },
    { id: 'improve', label: '提到上级', leading: actionIcon(I.FILE_IMPROVE), onSelect: () => {} },
  ],
  [
    { id: 'download', label: '下载', leading: actionIcon(I.DOWNLOAD), onSelect: () => {} },
    { id: 'info', label: '文件信息', leading: actionIcon(I.FILE_INFO), onSelect: () => {} },
  ],
  [
    { id: 'delete', label: '删除', leading: actionIcon(I.DELETE), tone: 'destructive', onSelect: () => {} },
  ],
] satisfies ActionMenuGroup[]

const meta = preview.meta({
  title: 'UI/ActionBar',
  component: ActionBar,
  render: args => ({
    components: { ActionBar, Pill },
    setup: () => ({ args }),
    template: `
      <div class="flex min-h-48 items-center justify-center bg-base-200 p-6">
        <Pill as="div" variant="floating" size="md" class="p-0">
          <ActionBar v-bind="args" />
        </Pill>
      </div>
    `,
  }),
  parameters: {
    docs: {
      description: {
        component:
          '通用分组操作栏：统一处理操作分组、显隐、激活状态与异步加载反馈。默认由调用方提供承载表面；solid 在功能组之间显示细竖线。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Grouped = meta.story({
  name: '分组操作',
  args: { groups },
})

export const Solid = meta.story({
  name: '分组分隔',
  args: {
    variant: 'solid',
    groups: [
      [
        { id: 'top', label: '置顶', leading: actionIcon(I.TOP), onSelect: () => {} },
        { id: 'star', label: '星标', leading: actionIcon(I.STAR), onSelect: () => {} },
        { id: 'tag', label: '打标签', leading: actionIcon(I.TAG), onSelect: () => {} },
      ],
      ...groups,
    ],
  },
  render: args => ({
    components: { ActionBar, Pill },
    setup: () => ({ args }),
    template: '<div class="flex min-h-48 items-center justify-center bg-base-100 p-6"><Pill as="div" variant="floating" size="md" class="p-0"><ActionBar v-bind="args" /></Pill></div>',
  }),
})

export const Async = meta.story({
  name: '异步操作',
  args: {
    groups: [[
      {
        id: 'download',
        label: '下载',
        leading: actionIcon(I.DOWNLOAD),
        onSelect: () => new Promise(resolve => setTimeout(resolve, 1200)),
      },
    ]],
  },
})

export const Overflow = meta.story({
  name: '窄屏文件操作',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { ActionBar, Pill },
    setup() {
      const selected = ref('尚未操作')
      const groups = ([
        [
          ['top', '置顶', I.TOP],
          ['star', '星标', I.STAR],
          ['tag', '打标签', I.TAG],
        ],
        [
          ['move', '移动', I.MOVE],
          ['improve', '提到上级', I.FILE_IMPROVE],
          ['rename', '重命名', I.RENAME],
        ],
        [
          ['download', '下载', I.DOWNLOAD],
          ['info', '文件信息', I.FILE_INFO],
        ],
        [
          ['delete', '删除', I.DELETE],
        ],
      ] as const).map(group => group.map(([id, label, icon]) => ({
        id,
        label,
        leading: actionIcon(icon),
        onSelect: () => { selected.value = label },
      }))) satisfies ActionMenuGroup[]
      return { groups, selected }
    },
    template: `
      <section aria-label="窄屏文件操作" class="w-80 max-w-full">
        <Pill as="div" variant="floating" size="md" class="max-w-full p-0">
          <ActionBar :groups="groups" variant="solid" role="group" aria-label="文件操作" />
        </Pill>
        <output aria-live="polite" data-app-action-bar-result>{{ selected }}</output>
      </section>
    `,
  }),
})

Overflow.test('keeps every file action reachable in a narrow container', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const region = canvas.getByRole('region', { name: '窄屏文件操作' })
  const bar = canvas.getByRole('group', { name: '文件操作' })
  await expect(bar.getBoundingClientRect().right).toBeLessThanOrEqual(region.getBoundingClientRect().right + 1)
  const last = canvas.getByRole('button', { name: '删除' })
  last.focus()
  await expect(last).toHaveFocus()
  await waitFor(() => expect(last.getBoundingClientRect().right).toBeLessThanOrEqual(bar.getBoundingClientRect().right + 1))
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByRole('status')).toHaveTextContent('删除')
  const download = canvas.getByRole('button', { name: '下载' })
  download.focus()
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByRole('status')).toHaveTextContent('下载')
})
