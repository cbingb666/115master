import type { Share } from '@115master/drive115'
import type { CDPSession } from '@vitest/browser-playwright'
import { createModalService, DndRoot, ModalHost, PopupHost } from '@115master/ui'
import { createPinia, disposePinia } from 'pinia'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { computed, createApp, defineComponent, h, nextTick, onBeforeUnmount, onMounted, ref, Teleport } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import { actressFaceCache } from '@/utils/cache/actressFaceCache'
import { drive115 } from '@/utils/drive115Instance'
import preview from '../../.storybook/preview'
import DriveHistoryHost from './DriveHistoryHost'
import { createAppModalService } from './modalAdapter'
import { routes } from './routes'

const meta = preview.meta({
  title: 'App/DriveHistoryHost',
  component: DriveHistoryHost,
  tags: ['autodocs', 'test'],
  parameters: {
    controls: { disable: true },
    docs: { description: { component: '真实网盘历史宿主配合独立 Router、Pinia 和外部 115 fixture。后退显示原页面和原滚动位置，前进刷新数据，弹窗历史不刷新列表。' } },
  },
})

export const Navigation = meta.story({
  name: '目录与弹窗历史',
  render: () => ({
    setup() {
      const container = ref<HTMLElement>()
      const actions = ref<HTMLElement>()
      const requests = ref(0)
      const failure = ref('无错误')
      const router = createRouter({ history: createMemoryHistory(), routes })
      const pinia = createPinia()
      const route = computed(() => router.currentRoute.value.fullPath)
      const files = drive115.file.getFilesWithFallback
      const shortcuts = drive115.file.getShortcuts
      const space = drive115.file.getFilesIndexInfo
      const labels = drive115.tag.getLabels
      const targets = drive115.file.getMoveTargets
      const info = drive115.file.getFileInfo
      const avatars = actressFaceCache.getActressData
      // 头像库使用确定的数据库快照，目录场景不访问远程数据库或发送宿主通知。
      actressFaceCache.getActressData = fn(async () => ({ imageMap: [], timestamp: Number.MAX_SAFE_INTEGER }))
      const preferences = ['115Master_pageSize', '115Master_drive_list_load_mode', '115Master_drive_view_type', '115Master_file_browser_view_type']
        .map(key => ({ key, value: localStorage.getItem(key) }))
      localStorage.setItem('115Master_pageSize', '80')
      localStorage.setItem('115Master_drive_list_load_mode', 'pagination')
      localStorage.setItem('115Master_drive_view_type', 'list')
      localStorage.setItem('115Master_file_browser_view_type', 'list')

      drive115.file.getFilesWithFallback = fn(async (params: Parameters<typeof files>[0]): Promise<Awaited<ReturnType<typeof files>>> => {
        requests.value += 1
        const folders = params.nf === '1'
        const count = params.cid === 'empty' || params.type === 2 ? 0 : 80
        const offset = params.offset ?? 0
        return {
          state: true,
          code: 0,
          message: '',
          count,
          file_count: folders ? 0 : count,
          folder_count: folders ? count : 0,
          offset,
          cur: 1,
          data: Array.from({ length: folders ? Math.min(count - offset, params.limit ?? 20) : count }, (_, index): Share.Entity.FilesItem => ({
            ...(folders
              ? { fc: 0 as const, cid: params.cid === 'a' && index + offset === 39 ? 'b' : `${params.cid}-${offset + index}` }
              : { fc: 1 as const, fid: `${params.cid}-${index}` }),
            n: folders
              ? `${String(params.cid).toUpperCase()}-目录-${offset + index + 1}`
              : `${String(params.cid).toUpperCase()}-文件-${index + 1}.png`,
            ns: '',
            m: 0,
            ico: folders ? 'folder' : 'png',
            pc: `${params.cid}-${index}`,
            s: 1024,
            t: 1700000000,
            tu: 1700000000,
            current_time: 1700000000,
            play_long: 0,
            sha: '',
            iv: 0,
            pid: String(params.cid),
            is_top: 0,
            u: !folders && params.cid === 'b' && index === 0
              ? 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="160" height="120"%3E%3Crect width="160" height="120" fill="%233b82f6"/%3E%3C/svg%3E'
              : '',
            score: 0,
          })),
          path: folders
            ? ['0', 'a', ...(params.cid === 'b' ? ['b'] : [])].map((cid, index): Share.Entity.PathItem => ({
                cid,
                name: cid === '0' ? '根目录' : `目录 ${cid.toUpperCase()}`,
                aid: '1',
                pid: index === 2 ? 'a' : '0',
                p_cid: '0',
                isp: '',
                iss: '',
                fv: '',
                fvs: '',
              }))
            : [],
          order: 'file_name',
          is_asc: 1,
          fc_mix: 1,
        }
      })
      drive115.file.getShortcuts = fn(async (): Promise<Awaited<ReturnType<typeof shortcuts>>> => ({ state: true, code: 0, message: '', data: { list: [] } }))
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
      drive115.tag.getLabels = fn(async (): Promise<Awaited<ReturnType<typeof labels>>> => ({ state: true, code: 0, message: '', data: { list: [] } }))
      drive115.file.getMoveTargets = fn(async (): Promise<Awaited<ReturnType<typeof targets>>> => ({ state: true, code: 0, message: '', data: { list: [], total: 0 } }))
      drive115.file.getFileInfo = fn(async (): Promise<Awaited<ReturnType<typeof info>>> => ({
        state: true,
        code: 0,
        message: '',
        data: {
          size: '1KB',
          count: '0',
          folder_count: '0',
          ptime: '1700000000',
          utime: '1700000000',
          paths: [{ file_id: '0', file_name: '根目录' }, { file_id: 'a', file_name: '目录 A' }],
        },
      }))

      const fail = (error: unknown) => failure.value = error instanceof Error ? error.message : String(error)
      const modal = createAppModalService(createModalService({
        messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '此项为必填。' },
        onError: fail,
      }), router, fail)
      const Opener = defineComponent({
        setup() {
          const browser = useFileBrowserDialog()
          return () => actions.value && h(Teleport, { to: actions.value }, h('button', {
            type: 'button',
            class: 'btn',
            onClick: () => void browser.pick({ intent: 'move', initialCid: 'a' }).catch(fail),
          }, '选择移动目录'))
        },
      })
      const app = createApp({
        render: () => h(PopupHost, {}, {
          default: () => h(DndRoot, {}, {
            default: () => h(ModalHost, { service: modal }, { default: () => [h(DriveHistoryHost), h(Opener)] }),
          }),
        }),
      })
      app.config.errorHandler = fail
      let disposed = false
      let mounted = false
      onMounted(async () => {
        await router.push('/drive/a')
        if (!disposed && container.value) {
          app.use(pinia).use(router).mount(container.value)
          mounted = true
        }
      })
      onBeforeUnmount(() => {
        disposed = true
        if (mounted)
          app.unmount()
        disposePinia(pinia)
        drive115.file.getFilesWithFallback = files
        drive115.file.getShortcuts = shortcuts
        drive115.file.getFilesIndexInfo = space
        drive115.tag.getLabels = labels
        drive115.file.getMoveTargets = targets
        drive115.file.getFileInfo = info
        actressFaceCache.getActressData = avatars
        preferences.forEach(({ key, value }) => value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value))
      })
      return {
        container,
        actions,
        requests,
        failure,
        router,
        route,
        marker: () => router.push({ query: { ...router.currentRoute.value.query, _modal: 'history-fixture' } }),
      }
    },
    template: `
      <div class="space-y-4">
        <div class="flex flex-wrap items-center gap-3">
          <button type="button" class="btn" @click="router.push('/drive/b')">进入目录 B</button>
          <button type="button" class="btn" @click="router.push('/drive/empty')">进入空目录</button>
          <button type="button" class="btn" @click="router.back()">后退一步</button>
          <button type="button" class="btn" @click="router.forward()">前进一步</button>
          <button type="button" class="btn" @click="marker">打开弹窗历史标记</button>
          <span ref="actions" />
          <output aria-label="列表请求次数">列表请求 {{ requests }} 次</output>
          <output aria-label="当前位置">{{ route }}</output>
          <output aria-label="场景错误">{{ failure }}</output>
        </div>
        <section aria-label="网盘历史场景" class="relative h-[40rem] overflow-hidden [contain:layout]"><div ref="container" /></section>
      </div>
    `,
  }),
})

Navigation.test('opens file attributes from the context menu and action bar and hides the action for multiple selections', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
  const row = canvas.getByText('A-文件-1.png').closest<HTMLElement>('[role="listitem"]')!
  await userEvent.pointer({ target: row, keys: '[MouseRight]' })
  await userEvent.click(await screen.findByRole('menuitem', { name: '查看信息' }))
  const info = await screen.findByRole('dialog', { name: '文件信息' })
  await waitFor(() => expect(within(info).getByText('A-文件-1.png')).toBeVisible())
  await expect(within(info).getByText('a-0', { exact: true })).toBeVisible()
  await userEvent.click(within(info).getByRole('button', { name: /^关闭$/ }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '文件信息' })).not.toBeInTheDocument())
  await userEvent.click(canvas.getByRole('button', { name: '查看信息' }))
  const reopened = await screen.findByRole('dialog', { name: '文件信息' })
  await waitFor(() => expect(within(reopened).getByText('a-0', { exact: true })).toBeVisible())
  await userEvent.click(within(reopened).getByRole('button', { name: /^关闭$/ }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '文件信息' })).not.toBeInTheDocument())
  const second = canvas.getByText('A-文件-2.png').closest<HTMLElement>('[role="listitem"]')!
  await userEvent.click(within(second).getByRole('checkbox'))
  await expect(canvas.queryByRole('button', { name: '查看信息' })).not.toBeInTheDocument()
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 1 次')
})

Navigation.test('distinguishes filtered results from an empty folder and clears the desktop filter', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
  await userEvent.click(canvas.getByRole('button', { name: '筛选文件类型，当前全部' }))
  await userEvent.click(await screen.findByRole('radio', { name: '图片' }))
  await expect(await canvas.findByText('没有符合条件的文件')).toBeVisible()
  await expect(canvas.queryByText('暂无文件')).not.toBeInTheDocument()
  const clear = canvas.getByRole('button', { name: '清除筛选' })
  clear.focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/a')
  await expect(canvas.getByRole('button', { name: '筛选文件类型，当前全部' })).toBeVisible()
  await expect(canvas.queryByRole('button', { name: '清除筛选' })).not.toBeInTheDocument()

  await userEvent.click(canvas.getByRole('button', { name: '进入空目录' }))
  await expect(await canvas.findByText('暂无文件')).toBeVisible()
  const empty = within(canvasElement.querySelector<HTMLElement>('[data-app-drive-active="true"]')!)
  await expect(empty.queryByText('没有符合条件的文件')).not.toBeInTheDocument()
  await expect(empty.queryByRole('button', { name: '清除筛选' })).not.toBeInTheDocument()
  await expect(canvas.getByLabelText('场景错误')).toHaveTextContent('无错误')
})

Navigation.test('keeps the mobile filter chip and its clear action working', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  await page.viewport(390, 844)
  try {
    const canvas = within(canvasElement)
    const screen = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
    await userEvent.click(canvas.getByRole('button', { name: '更多操作' }))
    const dialog = await screen.findByRole('dialog', { name: '更多操作' })
    await userEvent.click(within(dialog).getByRole('button', { name: '文件类型，当前全部' }))
    await userEvent.click(await within(dialog).findByRole('radio', { name: '图片' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '关闭更多操作' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '更多操作' })).not.toBeInTheDocument())
    await expect(await canvas.findByText('没有符合条件的文件')).toBeVisible()
    await expect(canvas.getByRole('button', { name: '编辑文件类型筛选，当前图片' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: '清除筛选' })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: '清除文件类型筛选' }))
    await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
    await expect(canvas.queryByRole('button', { name: '清除文件类型筛选' })).not.toBeInTheDocument()
    await expect(canvas.queryByText('没有符合条件的文件')).not.toBeInTheDocument()
    await expect(canvas.getByLabelText('场景错误')).toHaveTextContent('无错误')
  }
  finally {
    await page.viewport(1280, 720)
  }
})

Navigation.test('restores the file browser after inspecting a folder without changing its selection or scroll', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
  await userEvent.click(canvas.getByRole('button', { name: '选择移动目录' }))
  const dialog = await screen.findByRole('dialog', { name: '移动到' })
  await waitFor(() => expect(within(dialog).getByText('A-目录-1')).toBeVisible())
  await waitFor(() => expect(dialog).toHaveAttribute('data-ui-modal-state', 'open'))
  const scroll = dialog.querySelector<HTMLElement>('[data-file-browser-scroll]')!
  scroll.scrollTop = 240
  scroll.dispatchEvent(new Event('scroll'))
  await waitFor(() => expect(scroll.scrollTop).toBe(240))
  const offset = scroll.scrollTop
  const row = within(dialog).getByText('A-目录-7').closest<HTMLElement>('[role="listitem"]')!
  const bounds = row.getBoundingClientRect()
  await userEvent.pointer({ target: row, keys: '[MouseRight]', coords: { clientX: bounds.x + bounds.width / 2, clientY: bounds.y + bounds.height / 2 } })
  const inspect = await screen.findByRole('menuitem', { name: '查看信息' })
  await waitFor(() => {
    const box = inspect.getBoundingClientRect()
    expect(inspect.contains(inspect.ownerDocument.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))).toBe(true)
  })
  await expect(scroll.scrollTop).toBe(offset)
  await userEvent.click(inspect)
  const info = await screen.findByRole('dialog', { name: '文件夹信息' })
  await waitFor(() => expect(within(info).getByText('A-目录-7')).toBeVisible())
  await expect(within(info).getByText('a-6', { exact: true })).toBeVisible()
  await expect(dialog).toHaveAttribute('inert')
  await userEvent.click(within(info).getByRole('button', { name: /^关闭$/ }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '文件夹信息' })).not.toBeInTheDocument())
  await waitFor(() => expect(dialog).toHaveAttribute('data-ui-modal-state', 'open'))
  await expect(dialog).not.toHaveAttribute('inert')
  await waitFor(() => expect(scroll.scrollTop).toBe(offset))
  await waitFor(() => expect(within(dialog).getByText('A-目录-7')).toBeVisible())
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 2 次')
  await expect(within(dialog).getByRole('button', { name: '移动到此目录' })).toBeEnabled()
  await expect(dialog.contains(dialog.ownerDocument.activeElement)).toBe(true)
  await userEvent.click(within(dialog).getByRole('button', { name: '取消' }))
  await expect(canvas.getByLabelText('场景错误')).toHaveTextContent('无错误')
})

Navigation.test('keeps the dialog scrollbar on the native rendering path during wheel scrolling', async ({ canvasElement }) => {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
  await userEvent.click(canvas.getByRole('button', { name: '选择移动目录' }))
  const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '移动到' })
  await waitFor(() => expect(within(dialog).getByText('A-目录-1')).toBeVisible())
  const scroll = dialog.querySelector<HTMLElement>('[data-file-browser-scroll]')!
  // Standard scrollbar styling lets Chromium move the thumb on the compositor
  // while the main thread renders virtual rows. WebKit pseudo-elements do not.
  await expect(getComputedStyle(scroll).scrollbarWidth).toBe('thin')
  await expect(getComputedStyle(scroll).scrollbarColor).not.toBe('auto')
  const box = scroll.getBoundingClientRect()
  const frame = window.frameElement?.getBoundingClientRect()
  await session.send('Input.synthesizeScrollGesture', {
    x: box.x + box.width / 2 + (frame?.x ?? 0),
    y: box.y + box.height / 2 + (frame?.y ?? 0),
    yDistance: -400,
    speed: 800,
    gestureSourceType: 'mouse',
  })
  await waitFor(() => expect(scroll.scrollTop).toBeGreaterThan(300))
  await expect(within(dialog).getByText('A-目录-10')).toBeVisible()
  await expect(canvas.getByLabelText('场景错误')).toHaveTextContent('无错误')
  await userEvent.click(within(dialog).getByRole('button', { name: '取消' }))
})

Navigation.test('retains dialog directory views on back and restores the underlying drive when closed', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
  const drive = canvasElement.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
  drive.scrollTop = drive.scrollHeight
  drive.dispatchEvent(new Event('scroll'))
  await waitFor(() => expect(canvas.getByText('A-文件-80.png')).toBeVisible())
  const offset = drive.scrollTop
  const row = canvas.getByText('A-文件-80.png').closest('[role="listitem"]')

  await userEvent.click(canvas.getByRole('button', { name: '选择移动目录' }))
  const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '移动到' })
  await waitFor(() => expect(within(dialog).getByText('A-目录-1')).toBeVisible())
  await expect(within(dialog).queryByRole('button', { name: '返回上级目录' })).not.toBeInTheDocument()
  const history = within(within(dialog).getByRole('group', { name: '浏览历史' }))
  await expect(history.getAllByRole('button')).toHaveLength(2)
  await waitFor(() => expect(history.getByRole('button', { name: '后退' })).toBeEnabled())
  await expect(history.getByRole('button', { name: '前进' })).toBeDisabled()
  await userEvent.click(within(dialog).getByRole('button', { name: '下一页' }))
  await waitFor(() => expect(within(dialog).getByText('A-目录-21')).toBeVisible())
  const first = dialog.querySelector<HTMLElement>('[data-app-file-browser-active="true"]')!
  const scroll = first.querySelector<HTMLElement>('[data-file-browser-scroll]')!
  scroll.scrollTop = scroll.scrollHeight
  scroll.dispatchEvent(new Event('scroll'))
  await waitFor(() => expect(within(first).getByText('A-目录-40')).toBeVisible())
  await expect(scroll.scrollTop).toBeGreaterThan(100)
  const position = scroll.scrollTop
  const folder = within(first).getByText('A-目录-40').closest('[role="listitem"]')
  await userEvent.click(within(first).getByText('A-目录-40'))
  await waitFor(() => expect(within(dialog).getByText('B-目录-1')).toBeVisible())
  const second = dialog.querySelector<HTMLElement>('[data-app-file-browser-active="true"]')!
  const child = within(second).getByText('B-目录-1').closest<HTMLElement>('[role="listitem"]')!
  await expect(second.querySelector('[data-file-browser-path]')).toHaveTextContent('目录 B')
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 4 次')
  await expect(first).toHaveAttribute('inert')
  await expect(dialog.querySelector('[data-file-browser-pagination] [aria-current="page"]')).toHaveTextContent('1')

  await userEvent.click(within(second).getByRole('button', { name: '后退' }))
  await waitFor(() => expect(first).toHaveAttribute('data-app-file-browser-active', 'true'))
  await nextTick()
  for (let frame = 0; frame < 3; frame++) {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    await expect(dialog.querySelector('[data-app-file-browser-active="true"]')).toBe(first)
    await expect(scroll.scrollTop).toBe(position)
    await expect(within(first).getByText('A-目录-40').closest('[role="listitem"]')).toBe(folder)
    await expect(child.checkVisibility({ opacityProperty: true, visibilityProperty: true })).toBe(false)
  }
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 4 次')

  await expect(dialog.querySelector('[data-file-browser-pagination] [aria-current="page"]')).toHaveTextContent('2')
  await userEvent.click(within(first).getByRole('button', { name: '前进' }))
  await waitFor(() => expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 5 次'))
  await expect(dialog.querySelector('[data-app-file-browser-active="true"]')).toBe(second)
  await expect(within(second).getByText('B-目录-1').closest('[role="listitem"]')).toBe(child)
  await waitFor(() => expect(child.checkVisibility({ opacityProperty: true, visibilityProperty: true })).toBe(true))
  await userEvent.click(within(dialog).getByRole('button', { name: '取消' }))
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent(/^\/drive\/a$/))
  await expect(canvasElement.querySelector('[data-app-drive-active="true"]')).toBe(drive)
  await expect(drive.scrollTop).toBe(offset)
  await expect(canvas.getByText('A-文件-80.png').closest('[role="listitem"]')).toBe(row)
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 5 次')
  await expect(canvas.getByLabelText('场景错误')).toHaveTextContent('无错误')
})

Navigation.test('does not paint the previous empty state from the first restored frame', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
  const parent = canvasElement.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
  parent.scrollTop = parent.scrollHeight
  parent.dispatchEvent(new Event('scroll'))
  await waitFor(() => expect(canvas.getByText('A-文件-80.png')).toBeVisible())
  const offset = parent.scrollTop
  const row = canvas.getByText('A-文件-80.png').closest('[role="listitem"]')
  await userEvent.click(canvas.getByRole('button', { name: '进入空目录' }))
  const empty = (await canvas.findByText('暂无文件')).closest<HTMLElement>('[data-ui-empty]')!
  await expect(empty.checkVisibility({ opacityProperty: true, visibilityProperty: true })).toBe(true)
  await userEvent.click(canvas.getByRole('button', { name: '后退一步' }))
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/a'))
  await nextTick()
  for (let frame = 0; frame < 3; frame++) {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    await expect(canvasElement.querySelector('[data-app-drive-active="true"]')).toBe(parent)
    await expect(empty.checkVisibility({ opacityProperty: true, visibilityProperty: true })).toBe(false)
    await expect(parent.scrollTop).toBe(offset)
    await expect(canvas.getByText('A-文件-80.png').closest('[role="listitem"]')).toBe(row)
  }
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 2 次')
})

Navigation.test('does not paint the previous card image from the first restored frame', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
  const parent = canvasElement.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
  parent.scrollTop = parent.scrollHeight
  parent.dispatchEvent(new Event('scroll'))
  await waitFor(() => expect(canvas.getByText('A-文件-80.png')).toBeVisible())
  const offset = parent.scrollTop
  const row = canvas.getByText('A-文件-80.png').closest('[role="listitem"]')
  await userEvent.click(canvas.getByRole('button', { name: '进入目录 B' }))
  await waitFor(() => expect(canvas.getByText('B-文件-1.png')).toBeVisible())
  const visit = canvasElement.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
  await userEvent.click(within(visit).getByRole('button', { name: '切换布局，当前列表' }))
  const thumbnail = visit.querySelector<HTMLElement>('[data-ui-image]')!
  await waitFor(() => {
    const image = thumbnail.querySelector('img')!
    expect(image.complete && image.naturalWidth > 0).toBe(true)
    expect(thumbnail.checkVisibility({ opacityProperty: true, visibilityProperty: true })).toBe(true)
  })
  const height = visit.clientHeight
  await userEvent.click(canvas.getByRole('button', { name: '后退一步' }))
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/a'))
  await nextTick()
  for (let frame = 0; frame < 3; frame++) {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    await expect(thumbnail.checkVisibility({ opacityProperty: true, visibilityProperty: true })).toBe(false)
    await expect(canvasElement.querySelector('[data-app-drive-active="true"]')).toBe(parent)
    await expect(parent.scrollTop).toBe(offset)
    await expect(canvas.getByText('A-文件-80.png').closest('[role="listitem"]')).toBe(row)
    await expect(visit.clientHeight).toBe(height)
  }
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 2 次')
  await userEvent.click(canvas.getByRole('button', { name: '前进一步' }))
  await waitFor(() => expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 3 次'))
  await expect(visit.querySelector('[data-ui-image]')).toBe(thumbnail)
  await waitFor(() => expect(thumbnail.checkVisibility({ opacityProperty: true, visibilityProperty: true })).toBe(true))
})

Navigation.test('retains the actual drive page on back and only refreshes directory forward navigation', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 1 次'))
  await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
  const first = canvasElement.querySelector<HTMLElement>('[data-app-drive-active="true"]')
  if (!first)
    throw new Error('DriveHistoryHost did not expose its active scroll container')
  first.scrollTop = first.scrollHeight
  first.dispatchEvent(new Event('scroll'))
  await waitFor(() => expect(canvas.getByText('A-文件-80.png')).toBeVisible())
  await expect(first.scrollTop).toBeGreaterThan(100)
  const header = first.querySelector('[data-ui-header-content]')
  if (!header)
    throw new Error('Drive page did not render its public Header')
  await waitFor(() => expect(Number(getComputedStyle(header, '::before').opacity)).toBeGreaterThan(0))
  const offset = first.scrollTop
  const row = canvas.getByText('A-文件-80.png').closest('[role="listitem"]')

  await userEvent.click(canvas.getByRole('button', { name: '进入目录 B' }))
  await waitFor(() => expect(canvas.getByText('B-文件-1.png')).toBeVisible())
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 2 次')
  await expect(first).toHaveAttribute('inert')

  await userEvent.click(canvas.getByRole('button', { name: '后退一步' }))
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/a'))
  await nextTick()
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  await expect(canvasElement.querySelector('[data-app-drive-active="true"]')).toBe(first)
  await expect(first.scrollTop).toBe(offset)
  await expect(canvas.getByText('A-文件-80.png').closest('[role="listitem"]')).toBe(row)
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 2 次')

  await userEvent.click(canvas.getByRole('button', { name: '前进一步' }))
  await waitFor(() => expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 3 次'))
  await waitFor(() => expect(canvas.getByText('B-文件-1.png')).toBeVisible())
  const second = canvasElement.querySelector('[data-app-drive-active="true"]')
  await userEvent.click(canvas.getByRole('button', { name: '打开弹窗历史标记' }))
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('_modal=history-fixture'))
  await expect(canvasElement.querySelector('[data-app-drive-active="true"]')).toBe(second)
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 3 次')
  await userEvent.click(canvas.getByRole('button', { name: '后退一步' }))
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('_modal='))
  await userEvent.click(canvas.getByRole('button', { name: '前进一步' }))
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('_modal=history-fixture'))
  await expect(canvasElement.querySelector('[data-app-drive-active="true"]')).toBe(second)
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 3 次')
  await expect(canvas.getByLabelText('场景错误')).toHaveTextContent('无错误')
})
