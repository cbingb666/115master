import type { FileBrowserLocationsProps } from './FileBrowserLocations'
import type { LocationGroup } from './locationCatalog'
import { expect, userEvent, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../../.storybook/preview'
import FileBrowserLocations from './FileBrowserLocations'

const groups = [
  {
    key: 'root',
    label: '位置',
    order: 10,
    state: 'ready',
    items: [{ key: 'root:0', label: '根目录', cid: '0' }],
  },
  {
    key: 'shortcuts',
    label: '快捷入口',
    order: 20,
    state: 'ready',
    items: [
      { key: 'shortcut:1001', label: '动漫', cid: '1001' },
      { key: 'shortcut:1002', label: '电影', cid: '1002' },
      { key: 'shortcut:1003', label: '字幕', cid: '1003' },
      { key: 'shortcut:1004', label: '临时下载', cid: '1004' },
    ],
  },
] as const satisfies readonly LocationGroup[]

const meta = preview.meta({
  title: 'App/FileBrowserLocations',
  component: FileBrowserLocations,
  args: {
    activeCid: '1002',
    groups,
    variant: 'rail',
  } satisfies FileBrowserLocationsProps,
  argTypes: {
    variant: { control: 'inline-radio', options: ['rail', 'strip'] },
    groups: { control: false },
    onOpen: { control: false },
    onRetry: { control: false },
  },
  render: args => ({
    components: { FileBrowserLocations },
    setup() {
      const target = ref(args.activeCid)
      const open = (cid: string) => target.value = cid
      return { args, open, target }
    },
    template: `
      <div :class="args.variant === 'rail' ? 'h-96 w-52' : 'w-[23.5rem]'">
        <FileBrowserLocations v-bind="args" class="h-full" :on-open="open" />
        <output class="sr-only" aria-live="polite" data-app-file-browser-location>{{ target }}</output>
      </div>
    `,
  }),
  parameters: {
    docs: {
      description: {
        component:
          '目录选择器的位置导航：桌面端渲染分组侧栏，移动端渲染可展开入口条；点击只发出目录导航意图，不负责提交移动或保存。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '桌面位置侧栏',
})

Default.test('opens a location without submitting the picker', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const target = canvasElement.querySelector<HTMLOutputElement>('[data-app-file-browser-location]')
  if (!target)
    throw new Error('FileBrowserLocations story did not render its navigation outcome')

  await userEvent.click(canvas.getByRole('button', { name: '位置：根目录' }))
  await expect(target).toHaveTextContent('0')
})

export const MobileOverflow = meta.story({
  name: '移动位置入口溢出',
  args: {
    variant: 'strip',
  },
  parameters: {
    controls: { disable: true },
  },
})

export const Avatars = meta.story({
  name: '演员头像快捷入口',
  args: {
    avatars: {
      动漫: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#dbeafe"/><path d="M12 30a20 20 0 0 1 40 0v26H12z" fill="#334155"/><path d="M10 64c0-22 44-22 44 0" fill="#60a5fa"/><ellipse cx="32" cy="29" rx="13" ry="17" fill="#f5d0b5"/><path d="M18 27c-1-22 30-24 29 0-12-2-18-13-18-13s-2 10-11 13" fill="#334155"/></svg>')}`,
    },
  },
})

export const RefreshError = meta.story({
  name: '快捷入口刷新失败',
  args: {
    groups: [
      groups[0],
      {
        ...groups[1],
        state: 'stale',
        error: { message: '快捷入口刷新失败', retryable: true },
      },
    ],
  },
  parameters: {
    controls: { disable: true },
  },
})
