import type { Share } from '@115master/drive115'
import type { DndSourceBindings } from '@115master/ui'
import type { CDPSession } from '@vitest/browser-playwright'
import { createModalService, DndRoot, ModalHost, PopupHost } from '@115master/ui'
import { createPinia, disposePinia } from 'pinia'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { computed, createApp, defineComponent, h, onBeforeUnmount, onMounted, provide, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { FileDndSource } from '@/components/FileDnd'
import { createDriveSession, driveStoreKey } from '@/store/driveList'
import { useShortcutStore } from '@/store/shortcutList'
import { useTagStore } from '@/store/tagList'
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
    docs: { description: { component: '侧栏快捷入口支持点击导航、整行拖动排序和文件投放；拖动达到阈值后才排序，右键保持原有操作菜单。快捷入口和标签的更多按钮在悬停、键盘聚焦或菜单打开时显示，触屏常显。' } },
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

export const Default = meta.story({ name: '快捷入口排序与更多操作' })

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
          return () => h(PopupHost, null, { default: () => h(ModalHost, { service: modal }, { default: () => h(SiderContent) }) })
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
