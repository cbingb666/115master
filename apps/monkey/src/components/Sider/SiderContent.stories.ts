import type { Share } from '@115master/drive115'
import type { DndSourceBindings } from '@115master/ui'
import type { CDPSession } from '@vitest/browser-playwright'
import { createModalService, DndRoot, ModalHost, PopupHost } from '@115master/ui'
import { createPinia, disposePinia } from 'pinia'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { computed, createApp, defineComponent, h, onBeforeUnmount, onMounted, provide, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { FileDndSource } from '@/components/FileDnd'
import { Layout } from '@/components/Layout'
import { createDriveSession, driveStoreKey } from '@/store/driveList'
import { useShortcutStore } from '@/store/shortcutList'
import { useTagStore } from '@/store/tagList'
import { actressFaceCache } from '@/utils/cache/actressFaceCache'
import { drive115 } from '@/utils/drive115Instance'
import preview from '../../../.storybook/preview'
import Sider from './Sider'
import SiderContent from './SiderContent'

const meta = preview.type<{ args: { shell: boolean, longNames: boolean } }>().meta({
  title: 'App/SiderContent',
  component: SiderContent,
  args: { shell: false, longNames: false },
  beforeEach: () => {
    localStorage.removeItem('115Master_sider_shortcuts_expanded')
    localStorage.removeItem('115Master_sider_tags_expanded')
    return () => {
      localStorage.removeItem('115Master_sider_shortcuts_expanded')
      localStorage.removeItem('115Master_sider_tags_expanded')
    }
  },
  tags: ['autodocs', 'test'],
  parameters: {
    controls: { disable: true },
    docs: { description: { component: '侧栏快捷入口支持点击导航、通过左侧图标拖动排序和文件投放。拖动图标在对应入口悬停或键盘聚焦时显示。快捷入口和标签的更多按钮在悬停、键盘聚焦或菜单打开时显示，触屏常显。' } },
  },
  render: args => ({
    setup() {
      const container = ref<HTMLElement>()
      const requests = ref(0)
      const dropped = ref('尚未移动')
      const tagged = ref('尚未添加标签')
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
        { file_id: 'zip', file_name: args.longNames ? '旅行摄影素材与尚未整理的原始视频文件夹' : 'Test Zip', sort: '30' },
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
      drive115.tag.getLabels = fn(async (): Promise<Awaited<ReturnType<typeof labels>>> => ({ state: true, code: 0, message: '', data: { list: [{ id: '7', name: '待整理', color: '#8964FF', sort: 1 }] } }))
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
      const content = () => h(SiderContent, {
        onDragMove: (cid, files) => dropped.value = `${files[0]?.n} → ${cid}`,
        onDragTag: (tagId, files) => tagged.value = `${files[0]?.n} → ${tagId}`,
      })
      const app = createApp({
        render: () => h(PopupHost, {}, {
          default: () => h(DndRoot, {}, {
            default: () => h(ModalHost, { service: modal }, {
              default: () => [
                args.shell
                  ? h(Layout, null, { default: () => h(Sider, null, { default: content }) })
                  : h('aside', { class: 'bg-base-200 flex h-[42rem] w-[248px] flex-col rounded-2xl border border-base-content/10 px-3 pb-3' }, [content()]),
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
      return { container, route, requests, order, dropped, tagged, failure, shell: args.shell }
    },
    template: `
      <div class="flex flex-wrap items-start gap-8" :class="shell ? 'sm:ml-64' : ''">
        <div ref="container" />
        <div class="space-y-2 text-sm">
          <output class="block" aria-label="当前位置">{{ route }}</output>
          <output class="block" aria-label="快捷入口顺序">{{ order }}</output>
          <output class="block" aria-label="排序请求次数">{{ requests }}</output>
          <output class="block" aria-label="文件移动结果">{{ dropped }}</output>
          <output class="block" aria-label="标签投放结果">{{ tagged }}</output>
          <output class="block" aria-label="场景错误">{{ failure }}</output>
        </div>
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '快捷入口排序与更多操作' })

Default.test('opens the offline task center without replacing new download', async ({ canvasElement }) => {
  const { offlineTasksOpen } = await import('@/components/OfflineTasks/runtime')
  const canvas = within(canvasElement.ownerDocument.body)
  offlineTasksOpen.value = false
  try {
    await userEvent.click(canvas.getByRole('button', { name: '下载任务' }))
    await expect(offlineTasksOpen.value).toBe(true)
    await expect(canvas.getByRole('button', { name: '离线下载' })).toBeVisible()
  }
  finally {
    offlineTasksOpen.value = false
  }
})

export const Shell = meta.story({ name: '完整侧栏与移动抽屉', args: { shell: true } })

export const LongNames = meta.story({ name: '长目录名与拖动图标', args: { longNames: true } })

async function shortNavigation(canvasElement: HTMLElement, width: number) {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const screen = within(canvasElement.ownerDocument.body)
  try {
    await page.viewport(width, 600)
    if (width < 640)
      await userEvent.click(await screen.findByRole('button', { name: '打开菜单' }))
    const logo = await screen.findByRole('img', { name: '115Master' })
    const createTag = await screen.findByRole('button', { name: '新建标签' })
    const space = screen.getByRole('group', { name: '存储空间' })
    const middle = screen.getByRole('region')
    const offline = screen.getByRole('button', { name: '离线下载' })
    const files = screen.getByRole('link', { name: '全部文件' })
    await waitFor(() => expect(document.getAnimations().some(animation => animation.playState === 'running')).toBe(false))
    const initialLogoTop = logo.getBoundingClientRect().top
    const initialOfflineTop = offline.getBoundingClientRect().top
    const initialFilesTop = files.getBoundingClientRect().top
    const initialSpaceTop = space.getBoundingClientRect().top
    createTag.focus()
    await waitFor(() => {
      expect(middle.scrollTop).toBeGreaterThan(0)
      expect(createTag.getBoundingClientRect().bottom).toBeLessThanOrEqual(space.getBoundingClientRect().top)
    })
    await expect(logo.getBoundingClientRect().top).toBeCloseTo(initialLogoTop, 0)
    await expect(offline.getBoundingClientRect().top).toBeCloseTo(initialOfflineTop, 0)
    await expect(files.getBoundingClientRect().top).toBeCloseTo(initialFilesTop, 0)
    await expect(createTag).toHaveFocus()
    await expect(space.getBoundingClientRect().top).toBeCloseTo(initialSpaceTop, 0)
    await expect(screen.getByRole('link', { name: '返回 115 官方页面' })).toBeVisible()
    await expect(screen.getByRole('button', { name: '偏好设置' })).toBeVisible()
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
}

Shell.test('keeps header and footer fixed while scrolling the middle in a short desktop window', async ({ canvasElement }) => {
  await shortNavigation(canvasElement, 682)
})

Shell.test('keeps header and footer fixed while scrolling the middle in a short mobile window', async ({ canvasElement }) => {
  await shortNavigation(canvasElement, 390)
})

Default.test('reveals only the hovered shortcut handle without shifting its name', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const first = await canvas.findByRole('link', { name: 'Test Zip' })
  const second = canvas.getByRole('link', { name: 'Test Video' })
  const firstHint = canvas.getByRole('button', { name: '拖动排序：Test Zip' })
  const secondHint = canvas.getByRole('button', { name: '拖动排序：Test Video' })
  const name = within(first).getByText('Test Zip')
  const bounds = name.getBoundingClientRect()
  const tag = canvas.getByRole('link', { name: '待整理' })
  const tagName = within(tag).getByText('待整理')
  await expect(bounds.x - first.getBoundingClientRect().x).toBeCloseTo(tagName.getBoundingClientRect().x - tag.getBoundingClientRect().x, 0)
  await expect(canvas.queryByText('拖动排序')).not.toBeInTheDocument()
  await page.elementLocator(canvas.getByRole('button', { name: '快捷入口' })).hover()
  await waitFor(() => {
    expect(firstHint.checkVisibility({ opacityProperty: true })).toBe(false)
    expect(secondHint.checkVisibility({ opacityProperty: true })).toBe(false)
  })
  await page.elementLocator(first).hover()
  await waitFor(() => expect(firstHint.checkVisibility({ opacityProperty: true })).toBe(true))
  await expect(secondHint.checkVisibility({ opacityProperty: true })).toBe(false)
  await expect(name.getBoundingClientRect().x).toBe(bounds.x)
  await expect(name.getBoundingClientRect().width).toBe(bounds.width)
  await page.elementLocator(second).hover()
  await waitFor(() => {
    expect(firstHint.checkVisibility({ opacityProperty: true })).toBe(false)
    expect(secondHint.checkVisibility({ opacityProperty: true })).toBe(true)
  })
})

Default.test('adds a tag to dropped files without sorting shortcuts or navigating', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const target = await canvas.findByRole('link', { name: '待整理' })
  const file = canvas.getByRole('button', { name: '拖动演示文件' })
  try {
    await mouse('mousePressed', file)
    await mouse('mouseMoved', file, -8)
    await mouse('mouseMoved', target)
    await expect(target).toHaveAttribute('data-drop-zone', 'true')
    const more = canvas.getByRole('button', { name: '更多操作：待整理' })
    await mouse('mouseMoved', more)
    await expect(target).toHaveAttribute('data-drop-zone', 'true')
    await mouse('mouseReleased', more)
    await waitFor(() => expect(canvas.getByLabelText('标签投放结果')).toHaveTextContent('演示视频.mp4 → 7'))
    await expect(canvas.getByLabelText('排序请求次数')).toHaveTextContent('0')
    await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/0')
  }
  finally {
    await mouse('mouseReleased', file)
  }
})

Default.test('collapses groups independently and restores their links when expanded', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const shortcut = await canvas.findByRole('link', { name: 'Test Zip' })
  const tag = canvas.getByRole('link', { name: '待整理' })
  const shortcuts = canvas.getByRole('button', { name: '快捷入口' })
  const tags = canvas.getByRole('button', { name: '标签' })
  await expect(within(shortcuts).queryByText('3')).not.toBeInTheDocument()
  await expect(within(tags).queryByText('1')).not.toBeInTheDocument()
  await userEvent.click(shortcuts)
  await expect(shortcuts).toHaveAttribute('aria-expanded', 'false')
  await expect(shortcut).not.toBeVisible()
  await expect(within(shortcuts).queryByText('3')).not.toBeInTheDocument()
  await expect(tag).toBeVisible()
  await userEvent.click(tags)
  await expect(tag).not.toBeVisible()
  await expect(within(tags).queryByText('1')).not.toBeInTheDocument()
  await userEvent.click(shortcuts)
  await userEvent.click(tags)
  await expect(shortcut).toBeVisible()
  await expect(tag).toBeVisible()
})

Default.test('reaches new tag after the tag list and hides it with the collapsed group', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const nav = within(await canvas.findByRole('navigation', { name: '标签' }))
  const more = nav.getByRole('button', { name: '更多操作：待整理' })
  const create = nav.getByRole('button', { name: '新建标签' })
  more.focus()
  await userEvent.keyboard('{Tab}')
  await expect(create).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  const dialog = await screen.findByRole('dialog', { name: '新建标签' })
  await waitFor(() => expect(dialog).toBeVisible())
  await userEvent.click(screen.getByRole('button', { name: '取消' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '新建标签' })).not.toBeInTheDocument())
  await userEvent.click(nav.getByRole('button', { name: '标签' }))
  await expect(create).not.toBeVisible()
  await userEvent.click(nav.getByRole('button', { name: '标签' }))
  await expect(create).toBeVisible()
})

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

Default.test('drags only the shortcut handle to reorder without navigating', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const source = await canvas.findByRole('link', { name: 'Test Zip' })
  const target = canvas.getByRole('link', { name: '云下载' })
  const handle = canvas.getByRole('button', { name: '拖动排序：Test Zip' })
  await mouse('mouseMoved', source)
  await mouse('mouseMoved', handle)
  await expect(getComputedStyle(handle).cursor).toBe('grab')
  try {
    await mouse('mousePressed', handle)
    await expect(getComputedStyle(handle).cursor).toBe('grabbing')
    await mouse('mouseMoved', handle, 8)
    await mouse('mouseMoved', target)
    await mouse('mouseReleased', target)
    await waitFor(() => expect(canvas.getByLabelText('快捷入口顺序')).toHaveTextContent('Test Video → 云下载 → Test Zip'))
    await expect(canvas.getByLabelText('排序请求次数')).toHaveTextContent('1')
    await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/0')
    await expect(canvas.getByLabelText('场景错误')).toHaveTextContent('无错误')
    await mouse('mouseMoved', canvas.getByLabelText('当前位置'))
    await waitFor(() => expect(handle.checkVisibility({ opacityProperty: true })).toBe(false))
  }
  finally {
    await mouse('mouseReleased', source)
  }
})

Default.test('does not sort when dragging the shortcut name', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const source = await canvas.findByRole('link', { name: 'Test Zip' })
  const target = canvas.getByRole('link', { name: '云下载' })
  try {
    await mouse('mousePressed', source)
    await mouse('mouseMoved', source, 8)
    await mouse('mouseMoved', target)
    await mouse('mouseReleased', target)
    await expect(canvas.getByLabelText('快捷入口顺序')).toHaveTextContent('Test Zip → Test Video → 云下载')
    await expect(canvas.getByLabelText('排序请求次数')).toHaveTextContent('0')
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
  await waitFor(() => expect(canvas.getByRole('button', { name: '拖动排序：Test Zip' }).checkVisibility({ opacityProperty: true })).toBe(false))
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
  await waitFor(() => expect(canvas.getByRole('button', { name: '拖动排序：Test Zip' }).checkVisibility({ opacityProperty: true })).toBe(true))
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

Default.test('reveals shortcut actions and opens by mouse or keyboard without navigating or sorting', async ({ canvasElement }) => {
  const { page, userEvent: input } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const link = await canvas.findByRole('link', { name: 'Test Zip' })
  const button = canvas.getByRole('button', { name: '更多操作：Test Zip' })
  await page.elementLocator(canvas.getByLabelText('当前位置')).hover()
  await expect(getComputedStyle(button).opacity).toBe('0')
  const text = within(link).getByText('Test Zip')
  const bounds = text.getBoundingClientRect()
  await page.elementLocator(link).hover()
  await expect(getComputedStyle(button).opacity).toBe('1')
  await expect(getComputedStyle(canvas.getByRole('button', { name: '更多操作：Test Video' })).opacity).toBe('0')
  await expect(text.getBoundingClientRect().x).toBe(bounds.x)
  await expect(text.getBoundingClientRect().width).toBe(bounds.width)
  // 在按钮上超过排序阈值的移动也不能启动链接的拖动排序。
  try {
    await mouse('mousePressed', button)
    await mouse('mouseMoved', button, 8)
    await mouse('mouseReleased', button, 8)
  }
  finally {
    await mouse('mouseReleased', button)
  }
  const menu = await screen.findByRole('menu', { name: '快捷入口操作' })
  await waitFor(() => expect(within(menu).getByRole('menuitem', { name: '删除' })).toBeVisible())
  await waitFor(() => expect(menu.getBoundingClientRect().top).toBeCloseTo(button.getBoundingClientRect().bottom, 0))
  await page.elementLocator(menu).hover()
  await expect(getComputedStyle(button).opacity).toBe('1')
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  await page.elementLocator(canvas.getByLabelText('当前位置')).click()
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await expect(getComputedStyle(button).opacity).toBe('0')

  link.focus()
  await input.keyboard('{Tab}')
  await expect(button).toHaveFocus()
  await expect(getComputedStyle(button).opacity).toBe('1')
  for (const key of ['{Enter}', ' ']) {
    await input.keyboard(key)
    await screen.findByRole('menu', { name: '快捷入口操作' })
    await waitFor(() => expect(screen.getByRole('menu', { name: '快捷入口操作' })).toBeVisible())
    await input.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    await expect(button).toHaveFocus()
  }
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/0')
  await expect(canvas.getByLabelText('快捷入口顺序')).toHaveTextContent('Test Zip → Test Video → 云下载')
  await expect(canvas.getByLabelText('排序请求次数')).toHaveTextContent('0')
  await expect(canvas.getByLabelText('场景错误')).toHaveTextContent('无错误')
})

Default.test('keeps shortcut actions visible on touch devices', async ({ canvasElement }) => {
  await touch(canvasElement, '快捷入口')
})

export const Tags = meta.story({
  name: '标签更多操作',
  render: () => ({
    setup() {
      const container = ref<HTMLElement>()
      const pinia = createPinia()
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [
          { path: '/', redirect: '/drive?tags=7' },
          { path: '/drive/:cid?', name: 'drive', component: { render: () => null } },
          { path: '/drive/trash', name: 'trash', component: { render: () => null } },
        ],
      })
      const route = computed(() => router.currentRoute.value.fullPath)
      useTagStore(pinia).tags = [
        { id: '7', name: '颜狗', color: '#8964FF', sort: 1 },
        { id: '8', name: 'Uncensored', color: '#3DBA82', sort: 2 },
        { id: '9', name: '很长的标签名称用来确认更多按钮不会覆盖文字或导致布局跳动', color: '#FF8C1A', sort: 3 },
      ]
      // 空快捷入口不请求外部服务，也不触发头像库查询。
      useShortcutStore(pinia).loading = true
      const space = drive115.file.getFilesIndexInfo
      drive115.file.getFilesIndexInfo = fn(async (): Promise<Awaited<ReturnType<typeof space>>> => ({
        state: true,
        code: 0,
        message: '',
        data: {
          space_info: {
            all_use: { size: 1024, size_format: '1 KB' },
            all_total: { size: 4096, size_format: '4 KB' },
            all_remain: { size: 3072, size_format: '3 KB' },
          },
        },
      }))
      const modal = createModalService({
        messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '此项为必填。' },
        onError: error => console.error(error),
      })
      const Content = defineComponent({
        setup() {
          // 侧栏场景不挂载文件列表会话，因此不请求文件数据。
          provide(driveStoreKey, createDriveSession(undefined, router))
          return () => h(PopupHost, null, {
            default: () => h(DndRoot, null, {
              default: () => h(ModalHost, { service: modal }, { default: () => h(SiderContent) }),
            }),
          })
        },
      })
      const app = createApp(Content).use(pinia).use(router)
      let disposed = false
      let mounted = false
      onMounted(async () => {
        await router.push('/drive?tags=7')
        if (!disposed && container.value) {
          app.mount(container.value)
          mounted = true
        }
      })
      onBeforeUnmount(() => {
        disposed = true
        if (mounted)
          app.unmount()
        disposePinia(pinia)
        drive115.file.getFilesIndexInfo = space
      })
      return { container, route }
    },
    template: `
      <div class="flex items-start gap-6">
        <aside ref="container" aria-label="侧栏示例" class="bg-base-200 flex h-[32rem] w-60 flex-none flex-col rounded-2xl px-2" />
        <output aria-label="当前位置">{{ route }}</output>
      </div>
    `,
  }),
})

Tags.test('keeps more visible while its menu is open and hides it after mouse dismissal', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const nav = within(await canvas.findByRole('navigation', { name: '标签' }))
  const button = nav.getByRole('button', { name: '更多操作：Uncensored' })
  const link = nav.getByRole('link', { name: 'Uncensored' })
  const selected = nav.getByRole('link', { name: '颜狗' })
  const background = getComputedStyle(selected).backgroundColor
  await expect(background).not.toBe(getComputedStyle(link).backgroundColor)
  await page.elementLocator(canvas.getByLabelText('当前位置')).hover()
  await waitFor(() => expect(getComputedStyle(button).opacity).toBe('0'))
  const text = within(link).getByText('Uncensored')
  const bounds = text.getBoundingClientRect()
  await page.elementLocator(link).hover()
  await waitFor(() => expect(getComputedStyle(button).opacity).toBe('1'))
  await expect(text.getBoundingClientRect().width).toBe(bounds.width)
  await expect(text.getBoundingClientRect().x).toBe(bounds.x)
  await page.elementLocator(button).click()
  const menu = await screen.findByRole('menu', { name: '标签操作' })
  await waitFor(() => {
    expect(within(menu).getByRole('menuitem', { name: '编辑' })).toBeVisible()
    expect(within(menu).getByRole('menuitem', { name: '删除' })).toBeVisible()
  })
  await waitFor(() => expect(menu.getBoundingClientRect().top).toBeCloseTo(button.getBoundingClientRect().bottom, 0))
  await page.elementLocator(menu).hover()
  await expect(getComputedStyle(button).opacity).toBe('1')
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive?tags=7')
  await expect(getComputedStyle(selected).backgroundColor).toBe(background)
  await page.elementLocator(canvas.getByLabelText('当前位置')).click()
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
  await expect(getComputedStyle(button).opacity).toBe('0')
  await expect(button).toHaveAttribute('aria-expanded', 'false')
})

Tags.test('opens with Enter and Space after tabbing from the tag link and restores focus on Escape', async ({ canvasElement }) => {
  const { userEvent: input } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const nav = within(await canvas.findByRole('navigation', { name: '标签' }))
  const link = nav.getByRole('link', { name: 'Uncensored' })
  const button = nav.getByRole('button', { name: '更多操作：Uncensored' })
  link.focus()
  await input.keyboard('{Tab}')
  await expect(button).toHaveFocus()
  await expect(getComputedStyle(button).opacity).toBe('1')
  for (const key of ['{Enter}', ' ']) {
    await input.keyboard(key)
    await screen.findByRole('menu', { name: '标签操作' })
    await waitFor(() => expect(screen.getByRole('menu', { name: '标签操作' })).toBeVisible())
    await input.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    await expect(button).toHaveFocus()
  }
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive?tags=7')
})

Tags.test('keeps more visible on touch devices regardless of viewport width', async ({ canvasElement }) => {
  await touch(canvasElement, '标签')
})

async function touch(canvasElement: HTMLElement, section: string) {
  const canvas = within(canvasElement)
  const nav = await canvas.findByRole('navigation', { name: section })
  const styles = [...document.querySelectorAll('style')].map(style => style.outerHTML).join('')
  const theme = nav.closest('[data-theme]')?.getAttribute('data-theme') ?? 'dark'
  const expected = [...nav.querySelectorAll('button[aria-haspopup="menu"]')].map(button => ({
    label: button.getAttribute('aria-label'),
    opacity: '1',
    pointer: 'auto',
  }))
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  /** 在独立页面检查真实渲染结果的触屏样式，不修改共享测试页的设备能力。 */
  const { targetId } = await session.send('Target.createTarget', { url: 'about:blank', background: true })
  const { sessionId } = await session.send('Target.attachToTarget', { targetId, flatten: false })
  const messages = new Map<number, unknown>()
  const receive = (event: { sessionId: string, message: string }) => {
    if (event.sessionId !== sessionId)
      return
    const message = JSON.parse(event.message) as { id: number }
    messages.set(message.id, message)
  }
  session.on('Target.receivedMessageFromTarget', receive)
  try {
    await session.send('Target.sendMessageToTarget', {
      sessionId,
      message: JSON.stringify({ id: 1, method: 'Emulation.setTouchEmulationEnabled', params: { enabled: true, maxTouchPoints: 1 } }),
    })
    await session.send('Target.sendMessageToTarget', {
      sessionId,
      message: JSON.stringify({
        id: 2,
        method: 'Runtime.evaluate',
        params: {
          returnByValue: true,
          expression: `(() => {
            document.head.innerHTML = ${JSON.stringify(styles)};
            document.body.setAttribute('data-theme', ${JSON.stringify(theme)});
            document.body.innerHTML = ${JSON.stringify(nav.outerHTML)};
            return {
              hover: matchMedia('(hover: hover)').matches,
              points: navigator.maxTouchPoints,
              buttons: [...document.querySelectorAll('button[aria-haspopup="menu"]')].map(button => ({
                label: button.getAttribute('aria-label'),
                opacity: getComputedStyle(button).opacity,
                pointer: getComputedStyle(button).pointerEvents,
              })),
            };
          })()`,
        },
      }),
    })
    await waitFor(() => expect(messages.has(2)).toBe(true))
    await expect(messages.get(2)).toMatchObject({ result: { result: { value: { hover: false, points: 1, buttons: expected } } } })
  }
  finally {
    session.off('Target.receivedMessageFromTarget', receive)
    await session.send('Target.closeTarget', { targetId })
  }
}
