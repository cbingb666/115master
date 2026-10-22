import type { Share } from '@115master/drive115'
import type { DndSourceBindings } from '@115master/ui'
import type { CDPSession } from '@vitest/browser-playwright'
import { createModalService, DndRoot, ModalHost, PopupHost } from '@115master/ui'
import { createPinia, disposePinia } from 'pinia'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { computed, createApp, h, onBeforeUnmount, onMounted, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { FileDndSource } from '@/components/FileDnd'
import { useShortcutStore } from '@/store/shortcutList'
import { actressFaceCache } from '@/utils/cache/actressFaceCache'
import { drive115 } from '@/utils/drive115Instance'
import preview from '../../../.storybook/preview'
import SiderContent from './SiderContent'

const meta = preview.meta({
  title: 'App/SiderContent',
  component: SiderContent,
  tags: ['autodocs', 'test'],
  parameters: {
    controls: { disable: true },
    docs: { description: { component: '侧栏快捷入口支持点击导航、整行拖动排序和文件投放；拖动达到阈值后才排序，右键保持原有操作菜单。' } },
  },
  render: () => ({
    setup() {
      const container = ref<HTMLElement>()
      const requests = ref(0)
      const dropped = ref('尚未移动')
      const failure = ref('无错误')
      const pinia = createPinia()
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [
          { name: 'drive', path: '/drive/:area?/:cid?', component: { render: () => null } },
          { name: 'trash', path: '/drive/trash', component: { render: () => null } },
        ],
      })
      const route = computed(() => router.currentRoute.value.fullPath)
      const shortcuts = drive115.file.getShortcuts
      const sort = drive115.file.sortShortcut
      const space = drive115.file.getFilesIndexInfo
      const labels = drive115.tag.getLabels
      const avatars = actressFaceCache.getActressData
      const files = drive115.file.getFilesWithFallback
      let items = [
        { file_id: 'zip', file_name: 'Test Zip', sort: '30' },
        { file_id: 'video', file_name: 'Test Video', sort: '20' },
        { file_id: 'cloud', file_name: '云下载', sort: '10' },
      ]
      drive115.file.getShortcuts = fn(async (): Promise<Awaited<ReturnType<typeof shortcuts>>> => ({
        state: true,
        code: 0,
        message: '',
        data: { list: items.map(item => ({ ...item })) },
      }))
      drive115.file.sortShortcut = fn(async (params: Parameters<typeof sort>[0]): Promise<Awaited<ReturnType<typeof sort>>> => {
        requests.value += 1
        items = items.map(item => item.file_id === params.file_id ? { ...item, sort: String(params.sort) } : item)
          .sort((a, b) => Number(b.sort) - Number(a.sort))
        return { state: true, code: 0, message: '' }
      })
      drive115.file.getFilesIndexInfo = fn(async (): Promise<Awaited<ReturnType<typeof space>>> => ({
        state: true,
        code: 0,
        message: '',
        data: { space_info: {
          all_use: { size: 1024, size_format: '1 KB' },
          all_total: { size: 4096, size_format: '4 KB' },
          all_remain: { size: 3072, size_format: '3 KB' },
        } },
      }))
      drive115.tag.getLabels = fn(async (): Promise<Awaited<ReturnType<typeof labels>>> => ({ state: true, code: 0, message: '', data: { list: [] } }))
      actressFaceCache.getActressData = fn(async () => ({ imageMap: [], timestamp: Number.MAX_SAFE_INTEGER }))
      drive115.file.getFilesWithFallback = fn(async (): Promise<Awaited<ReturnType<typeof files>>> => ({
        state: true,
        code: 0,
        message: '',
        count: 0,
        file_count: 0,
        folder_count: 0,
        offset: 0,
        cur: 1,
        data: [],
        path: [],
        order: 'file_name',
        is_asc: 1,
        fc_mix: 1,
      }))
      const shortcutsStore = useShortcutStore(pinia)
      const order = computed(() => shortcutsStore.items.map(item => item.name).join(' → '))
      const modal = createModalService({
        messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '此项为必填。' },
        onError: error => failure.value = error instanceof Error ? error.message : String(error),
      })
      const app = createApp({
        render: () => h(PopupHost, {}, {
          default: () => h(DndRoot, {}, {
            default: () => h(ModalHost, { service: modal }, {
              default: () => [
                h('aside', { class: 'flex h-[34rem] w-64 flex-col' }, [h(SiderContent, {
                  onDragMove: (cid, files) => dropped.value = `${files[0]?.n} → ${cid}`,
                })]),
                h(FileDndSource, { items: () => [{ fid: 'demo', fc: 1, n: '演示视频.mp4', ico: 'mp4' } as Share.Entity.FilesItem] }, {
                  default: ({ sourceProps }: { sourceProps: DndSourceBindings }) => h('button', { ...sourceProps, type: 'button', class: 'btn mt-4' }, '拖动演示文件'),
                }),
              ],
            }),
          }),
        }),
      })
      app.config.errorHandler = error => failure.value = error instanceof Error ? error.message : String(error)
      let mounted = false
      let disposed = false
      onMounted(async () => {
        await router.push('/drive/0')
        if (disposed || !container.value)
          return
        app.use(pinia).use(router).mount(container.value)
        mounted = true
      })
      onBeforeUnmount(() => {
        disposed = true
        if (mounted)
          app.unmount()
        disposePinia(pinia)
        drive115.file.getShortcuts = shortcuts
        drive115.file.sortShortcut = sort
        drive115.file.getFilesIndexInfo = space
        drive115.tag.getLabels = labels
        actressFaceCache.getActressData = avatars
        drive115.file.getFilesWithFallback = files
      })
      return { container, route, requests, order, dropped, failure }
    },
    template: `
      <div class="flex flex-wrap items-start gap-8">
        <div ref="container" />
        <div class="space-y-2 text-sm">
          <output class="block" aria-label="当前位置">{{ route }}</output>
          <output class="block" aria-label="快捷入口顺序">{{ order }}</output>
          <output class="block" aria-label="排序请求次数">{{ requests }}</output>
          <output class="block" aria-label="文件移动结果">{{ dropped }}</output>
          <output class="block" aria-label="场景错误">{{ failure }}</output>
        </div>
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '快捷入口排序' })

async function mouse(type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', element: Element, dy = 0) {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const rect = element.getBoundingClientRect()
  const frame = window.frameElement?.getBoundingClientRect()
  await session.send('Input.dispatchMouseEvent', {
    type,
    x: (rect.left + rect.width / 2) * (frame ? frame.width / window.innerWidth : 1) + (frame?.x ?? 0),
    y: (rect.top + rect.height / 2 + dy) * (frame ? frame.height / window.innerHeight : 1) + (frame?.y ?? 0),
    button: type === 'mouseMoved' ? 'none' : 'left',
    buttons: type === 'mouseReleased' ? 0 : 1,
    clickCount: type === 'mouseMoved' ? 0 : 1,
  })
}

Default.test('drags the whole shortcut row to reorder without navigating', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const source = await canvas.findByRole('link', { name: 'Test Zip' })
  const target = canvas.getByRole('link', { name: '云下载' })
  try {
    await mouse('mousePressed', source)
    await mouse('mouseMoved', source, 8)
    await mouse('mouseMoved', target)
    await mouse('mouseReleased', target)
    await waitFor(() => expect(canvas.getByLabelText('快捷入口顺序')).toHaveTextContent('Test Video → 云下载 → Test Zip'))
    await expect(canvas.getByLabelText('排序请求次数')).toHaveTextContent('1')
    await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/0')
    await expect(canvas.getByLabelText('场景错误')).toHaveTextContent('无错误')
    await mouse('mouseMoved', canvas.getByLabelText('当前位置'))
    await waitFor(() => expect(canvas.getByText('拖动排序').checkVisibility({ opacityProperty: true })).toBe(false))
  }
  finally {
    await mouse('mouseReleased', source)
  }
})

Default.test('keeps clicks, slight movement, and the shortcut context menu working', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const source = await canvas.findByRole('link', { name: 'Test Zip' })
  await mouse('mousePressed', source)
  await mouse('mouseMoved', source, 2)
  await mouse('mouseReleased', source, 2)
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/zip'))
  await expect(canvas.getByLabelText('排序请求次数')).toHaveTextContent('0')
  await mouse('mouseMoved', canvas.getByLabelText('当前位置'))
  await waitFor(() => expect(canvas.getByText('拖动排序').checkVisibility({ opacityProperty: true })).toBe(false))
  await userEvent.pointer({ target: source, keys: '[MouseRight]' })
  const screen = within(canvasElement.ownerDocument.body)
  await waitFor(() => expect(screen.getByRole('menuitem', { name: '删除' })).toBeVisible())
  await userEvent.keyboard('{Escape}')
  await expect(canvas.getByLabelText('排序请求次数')).toHaveTextContent('0')
})

Default.test('supports keyboard sorting and keeps file drops independent from sorting', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const source = await canvas.findByRole('link', { name: 'Test Zip' })
  await mouse('mouseMoved', canvas.getByLabelText('当前位置'))
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  await session.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
  await session.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
  source.focus()
  await waitFor(() => expect(canvas.getByText('拖动排序').checkVisibility({ opacityProperty: true })).toBe(true))
  await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
  await waitFor(() => expect(canvas.getByLabelText('快捷入口顺序')).toHaveTextContent('Test Video → Test Zip → 云下载'))
  await expect(source).toHaveFocus()
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/0')
  const file = canvas.getByRole('button', { name: '拖动演示文件' })
  const target = canvas.getByRole('link', { name: '云下载' })
  try {
    await mouse('mousePressed', file)
    await mouse('mouseMoved', file, -8)
    await mouse('mouseMoved', target)
    await expect(target).toHaveAttribute('data-drop-zone', 'true')
    await mouse('mouseReleased', target)
    await waitFor(() => expect(canvas.getByLabelText('文件移动结果')).toHaveTextContent('演示视频.mp4 → cloud'))
    await expect(canvas.getByLabelText('排序请求次数')).toHaveTextContent('1')
  }
  finally {
    await mouse('mouseReleased', file)
  }
})
