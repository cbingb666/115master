import type { Share } from '@115master/drive115'
import type { CDPSession } from '@vitest/browser-playwright'
import { createModalService, DndRoot, ModalHost, PopupHost, setMotionPreference } from '@115master/ui'
import { createPinia, disposePinia } from 'pinia'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { computed, createApp, defineComponent, h, nextTick, onBeforeUnmount, onMounted, ref, Teleport } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import GlobalSearchDialog from '@/components/GlobalSearch/GlobalSearchDialog'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'
import { useTagStore } from '@/store/tagList'
import { actressFaceDB } from '@/utils/actressFaceDB'
import { actressFaceCache } from '@/utils/cache/actressFaceCache'
import { drive115 } from '@/utils/drive115Instance'
import { userSettings } from '@/utils/userSettings'
import preview from '../../.storybook/preview'
import DriveHistoryHost from './DriveHistoryHost'
import { createAppModalService } from './modalAdapter'
import { routes } from './routes'
import TaskEntryDock from './TaskEntryDock'

const portrait = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#dbeafe"/><path d="M12 30a20 20 0 0 1 40 0v26H12z" fill="#334155"/><path d="M10 64c0-22 44-22 44 0" fill="#60a5fa"/><ellipse cx="32" cy="29" rx="13" ry="17" fill="#f5d0b5"/><path d="M18 27c-1-22 30-24 29 0-12-2-18-13-18-13s-2 10-11 13" fill="#334155"/></svg>')}`

const meta = preview.type<{ args: { location: string, outcome: 'results' | 'empty' | 'error' | 'loading', actress?: boolean, total?: number, fullscreen?: boolean, completion?: 'error' | 'empty' } }>().meta({
  title: 'App/DriveHistoryHost',
  component: DriveHistoryHost,
  tags: ['autodocs', 'test'],
  args: { location: '/drive/a', outcome: 'results' },
  parameters: {
    controls: { disable: true },
    docs: { description: { component: '真实网盘历史宿主配合独立 Router、Pinia 和外部 115 fixture。后退显示原页面和原滚动位置，前进刷新数据，弹窗历史不刷新列表。' } },
  },
})

export const Navigation = meta.story({
  name: '目录与弹窗历史',
  render: args => ({
    setup() {
      const container = ref<HTMLElement>()
      const actions = ref<HTMLElement>()
      const requests = ref(0)
      const failure = ref('无错误')
      const router = createRouter({ history: createMemoryHistory(), routes })
      const pinia = createPinia()
      const pending = ref(false)
      let complete: (() => void) | undefined
      let reloads = 0
      async function waitForCompletion() {
        pending.value = true
        await new Promise<void>((resolve) => {
          complete = resolve
        })
        pending.value = false
        if (args.completion === 'error')
          throw new Error('模拟加载失败')
      }
      function reload() {
        if (args.location === '/tags')
          return useTagStore(pinia).load()
        return router.push(args.location.includes('/search/')
          ? `/drive/search/0?keyword=progress-${++reloads}`
          : `/drive/progress-${++reloads}`)
      }
      const route = computed(() => router.currentRoute.value.fullPath)
      const files = drive115.file.getFilesWithFallback
      const searchFiles = drive115.file.searchFiles
      const trash = drive115.file.getRbList
      const search = useGlobalSearch()
      const savedSearch = { show: search.show.value, word: search.word.value, filters: search.filters.value, history: search.history.value, command: search.command.value, limit: userSettings.value.searchHistoryLimit }
      search.close()
      userSettings.value.searchHistoryLimit = 10
      search.history.value = ['旅行记录', '旅行照片', '会议记录']
      const shortcuts = drive115.file.getShortcuts
      const space = drive115.file.getFilesIndexInfo
      const labels = drive115.tag.getLabels
      const targets = drive115.file.getMoveTargets
      const info = drive115.file.getFileInfo
      const top = drive115.file.topFiles
      const star = drive115.file.starFiles
      let pinned = 1
      let starred: 0 | 1 = 1
      drive115.file.topFiles = fn(async (params): Promise<Awaited<ReturnType<typeof top>>> => {
        pinned = params.top
        return { state: true, code: 0, message: '' }
      })
      drive115.file.starFiles = fn(async (params): Promise<Awaited<ReturnType<typeof star>>> => {
        starred = params.star === '1' ? 1 : 0
        return { state: true, code: 0, message: '' }
      })
      const avatars = actressFaceCache.getActressData
      const actresses = actressFaceDB.findActress
      // 头像库使用确定的数据库快照，目录场景不访问远程数据库或发送宿主通知。
      actressFaceCache.getActressData = fn(async () => ({ imageMap: [], timestamp: Number.MAX_SAFE_INTEGER }))
      actressFaceDB.findActress = fn(async name => args.actress && name === '演员示例' ? { url: portrait, folder: 'fixture', filename: 'avatar.svg', timestamp: 0 } : undefined)
      const preferences = ['115Master_file_page_size', '115Master_drive_list_load_mode', '115Master_drive_view_type', '115Master_file_browser_view_type']
        .map(key => ({ key, value: localStorage.getItem(key) }))
      localStorage.setItem('115Master_file_page_size', '80')
      localStorage.setItem('115Master_drive_list_load_mode', 'pagination')
      localStorage.setItem('115Master_drive_view_type', 'list')
      localStorage.setItem('115Master_file_browser_view_type', 'list')

      drive115.file.getFilesWithFallback = fn(async (params: Parameters<typeof files>[0]): Promise<Awaited<ReturnType<typeof files>>> => {
        requests.value += 1
        if (args.completion)
          await waitForCompletion()
        if (params.star && args.outcome === 'error' && requests.value === 1)
          throw new Error('网络连接中断，请重试')
        const folders = params.nf === '1'
        const count = params.cid === 'empty' || params.type === 2 || (params.star && args.outcome === 'empty') ? 0 : args.total ?? (folders ? 160 : 80)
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
          data: Array.from({ length: Math.max(0, Math.min(count - offset, params.limit ?? 80)) }, (_, index): Share.Entity.FilesItem => ({
            ...(folders
              ? { fc: 0 as const, cid: params.cid === 'a' && index + offset === 159 ? 'b' : `${params.cid}-${offset + index}` }
              : { fc: 1 as const, fid: `${params.cid}-${offset + index}` }),
            n: folders
              ? `${String(params.cid).toUpperCase()}-目录-${offset + index + 1}`
              : `${String(params.cid).toUpperCase()}-文件-${offset + index + 1}.png`,
            ns: '',
            m: folders && params.cid === 'a' && offset + index === 159 ? starred : params.star ? 1 : 0,
            ico: folders ? 'folder' : 'png',
            pc: `${params.cid}-${offset + index}`,
            s: 1024,
            t: 1700000000,
            tu: 1700000000,
            current_time: 1700000000,
            play_long: 0,
            sha: '',
            iv: 0,
            pid: String(params.cid),
            is_top: folders && params.cid === 'a' && offset + index === 159 ? pinned : 0,
            u: !folders && params.cid === 'b' && index === 0
              ? 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="160" height="120"%3E%3Crect width="160" height="120" fill="%233b82f6"/%3E%3C/svg%3E'
              : '',
            score: 0,
          })),
          path: folders || args.location === '/drive/b'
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
            : params.cid === '0' ? [{ cid: '0', name: '根目录', aid: '1', pid: '0', p_cid: '0', isp: '', iss: '', fv: '', fvs: '' }] : [],
          order: 'file_name',
          is_asc: 1,
          fc_mix: 1,
        }
      })
      drive115.file.getRbList = fn(async (params): Promise<Awaited<ReturnType<typeof trash>>> => {
        requests.value += 1
        const count = args.total ?? 80
        const offset = params.offset ?? 0
        const limit = params.limit ?? 80
        return {
          state: true,
          code: 0,
          message: '',
          error: '',
          count: String(count),
          rb_pass: 1,
          offset,
          page_size: limit,
          order: 'dtime',
          is_asc: 0,
          data: Array.from({ length: Math.max(0, Math.min(count - offset, limit)) }, (_, index): Share.Entity.RbItem => ({
            id: `trash-${offset + index}`,
            file_name: `已删除文件-${offset + index + 1}.png`,
            type: '1',
            file_size: '1048576',
            dtime: '1790812800',
            status: '0',
            cid: 0,
            parent_name: '根目录',
            ico: 'png',
          })),
        }
      })
      drive115.file.getShortcuts = fn(async (): Promise<Awaited<ReturnType<typeof shortcuts>>> => ({ state: true, code: 0, message: '', data: { list: [] } }))
      drive115.file.searchFiles = fn(async (params, signal): Promise<Awaited<ReturnType<typeof searchFiles>>> => {
        requests.value += 1
        if (args.completion)
          await waitForCompletion()
        if (args.outcome === 'loading')
          return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }))
        if (args.outcome === 'error' && requests.value === 1)
          throw new Error('网络连接中断，请重试')
        const count = args.completion === 'empty' || args.outcome === 'empty' ? 0 : 83
        const offset = params.offset ?? 0
        return {
          state: true,
          code: 0,
          message: '',
          count,
          data: Array.from({ length: Math.max(0, Math.min(count - offset, params.limit ?? 80)) }, (_, index): Share.Entity.FilesItem => ({
            fc: 1,
            fid: `search-${offset + index}`,
            cid: '42',
            pid: '42',
            n: `${offset + index === 1 ? '旅行途中记录的山川湖海与城市街景-完整版-2026-10' : '旅行照片'}-${offset + index + 1}.png`,
            ns: '',
            pc: `search-${offset + index}`,
            ico: 'png',
            m: 0,
            is_top: 0,
            iv: 0,
            s: (index + 1) * 1048576,
            t: 1790812800,
            tu: 1790812800,
            current_time: 1790812800,
            play_long: 0,
            sha: '',
            u: '',
            score: 0,
            fl: [{ id: 'coast', name: '海岸', color: '', sort: '0', create_time: 1790812800, update_time: 1790812800 }],
          })),
          order: params.o ?? 'file_name',
          is_asc: params.asc ?? 1,
        }
      })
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
      drive115.tag.getLabels = fn(async (): Promise<Awaited<ReturnType<typeof labels>>> => {
        if (args.completion && args.location === '/tags')
          await waitForCompletion()
        return { state: true, code: 0, message: '', data: { list: args.location.includes('/search/') ? [{ id: 'travel', name: '旅行', color: '', sort: 0 }, { id: 'coast', name: '海岸', color: '', sort: 1 }] : [] } }
      })
      drive115.file.getMoveTargets = fn(async (): Promise<Awaited<ReturnType<typeof targets>>> => ({ state: true, code: 0, message: '', data: { list: [], total: 0 } }))
      drive115.file.getFileInfo = fn(async (params): Promise<Awaited<ReturnType<typeof info>>> => ({
        state: true,
        code: 0,
        message: '',
        data: {
          ...(params.cid === '42' ? { file_name: args.actress ? '演员示例' : '旅行归档', file_category: 0 } : {}),
          size: '1KB',
          count: '0',
          folder_count: '0',
          ptime: args.location.includes('/search/') ? '1790812800' : '1700000000',
          utime: args.location.includes('/search/') ? '1790812800' : '1700000000',
          paths: [{ file_id: '0', file_name: '根目录' }, params.cid === '42' ? { file_id: '42', file_name: args.actress ? '演员示例' : '旅行归档' } : { file_id: 'a', file_name: '目录 A' }],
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
            default: () => h(ModalHost, { service: modal }, { default: () => [h(DriveHistoryHost), h(Opener), ...(args.location.includes('/search/') ? [h(TaskEntryDock), h(GlobalSearchDialog)] : [])] }),
          }),
        }),
      })
      app.config.errorHandler = fail
      let disposed = false
      let mounted = false
      onMounted(async () => {
        await router.push(args.location)
        if (!disposed && container.value) {
          app.use(pinia).use(router).mount(container.value)
          mounted = true
        }
      })
      onBeforeUnmount(() => {
        disposed = true
        complete?.()
        if (mounted)
          app.unmount()
        disposePinia(pinia)
        drive115.file.getFilesWithFallback = files
        drive115.file.searchFiles = searchFiles
        drive115.file.getRbList = trash
        search.show.value = savedSearch.show
        search.word.value = savedSearch.word
        search.filters.value = savedSearch.filters
        userSettings.value.searchHistoryLimit = savedSearch.limit
        search.history.value = savedSearch.history
        search.command.value = savedSearch.command
        drive115.file.getShortcuts = shortcuts
        drive115.file.getFilesIndexInfo = space
        drive115.tag.getLabels = labels
        drive115.file.getMoveTargets = targets
        drive115.file.getFileInfo = info
        drive115.file.topFiles = top
        drive115.file.starFiles = star
        actressFaceCache.getActressData = avatars
        actressFaceDB.findActress = actresses
        preferences.forEach(({ key, value }) => value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value))
      })
      return {
        container,
        actions,
        requests,
        failure,
        router,
        route,
        completion: args.completion,
        pending,
        complete: () => complete?.(),
        reload,
        fullscreen: !args.completion && (args.fullscreen || args.location.includes('/search/')),
        scrolling: args.location === '/drive/trash',
        marker: () => router.push({ query: { ...router.currentRoute.value.query, _modal: 'history-fixture' } }),
      }
    },
    template: `
      <div class="space-y-4">
        <div :class="fullscreen ? 'sr-only focus-within:not-sr-only' : 'flex flex-wrap items-center gap-3'">
          <button type="button" class="btn" @click="router.push('/drive/b')">进入目录 B</button>
          <button type="button" class="btn" @click="router.push('/drive/empty')">进入空目录</button>
          <button type="button" class="btn" @click="router.back()">后退一步</button>
          <button type="button" class="btn" @click="router.forward()">前进一步</button>
          <button type="button" class="btn" @click="marker">打开弹窗历史标记</button>
          <template v-if="completion">
            <button type="button" class="btn" :disabled="!pending" @click="complete">返回加载结果</button>
            <button type="button" class="btn" :disabled="pending" @click="reload">重新加载</button>
          </template>
          <span ref="actions" />
          <output aria-label="列表请求次数">列表请求 {{ requests }} 次</output>
          <output aria-label="当前位置">{{ route }}</output>
          <output aria-label="场景错误">{{ failure }}</output>
        </div>
        <section aria-label="网盘历史场景" :class="fullscreen ? ['fixed inset-0', scrolling ? 'overflow-y-auto overscroll-contain' : 'overflow-hidden [contain:layout]'] : 'relative h-[40rem] overflow-hidden [contain:layout]'"><div ref="container" /></section>
      </div>
    `,
  }),
})

export const PathMenu = Navigation.extend({
  name: '路径菜单状态',
  args: { location: '/drive/b' },
})

PathMenu.test('路径右键显示真实状态，操作后从当前位置和下拉层级重开均更新', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(canvasElement.ownerDocument.body)
  const trigger = await canvas.findByRole('button', { name: '查看路径，当前：目录 B' })
  async function open(hierarchy: boolean) {
    await waitFor(() => expect(page.queryByRole('menu', { name: '文件操作' })).not.toBeInTheDocument())
    let target = trigger
    if (hierarchy) {
      await userEvent.click(trigger)
      const navigation = await page.findByRole('navigation', { name: '目录层级' })
      target = within(navigation).getByText('目录 B')
    }
    const bounds = target.getBoundingClientRect()
    await userEvent.pointer({ target, keys: '[MouseRight]', coords: { clientX: bounds.x + bounds.width / 2, clientY: bounds.y + bounds.height / 2 } })
    const menu = await page.findByRole('menu', { name: '文件操作' })
    await waitFor(() => expect(menu).toBeVisible())
    return within(menu)
  }
  for (const hierarchy of [false, true]) {
    let menu = await open(hierarchy)
    await userEvent.click(await menu.findByRole('menuitem', { name: hierarchy ? '置顶' : '取消置顶' }))
    menu = await open(hierarchy)
    await expect(await menu.findByRole('menuitem', { name: hierarchy ? '取消置顶' : '置顶' })).toBeVisible()
    await userEvent.click(await menu.findByRole('menuitem', { name: hierarchy ? '星标' : '取消星标' }))
    menu = await open(hierarchy)
    await expect(await menu.findByRole('menuitem', { name: hierarchy ? '取消星标' : '星标' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page.queryByRole('menu', { name: '文件操作' })).not.toBeInTheDocument())
  }
  await expect(canvas.getByLabelText('场景错误')).toHaveTextContent('无错误')
})

export const FolderLoadingFailure = Navigation.extend({
  name: '文件加载失败时完整收尾',
  args: { location: '/drive/progress-start', completion: 'error' },
})

export const TagsLoadingFailure = Navigation.extend({
  name: '标签加载失败时完整收尾',
  args: { location: '/tags', completion: 'error' },
})

export const EmptySearchCompletion = Navigation.extend({
  name: '搜索无结果时完整收尾',
  args: { location: '/drive/search/0?keyword=progress-start', completion: 'empty', total: 0 },
})

async function completeLoading(canvasElement: HTMLElement, outcome: RegExp) {
  const canvas = within(canvasElement)
  const indicator = () => canvasElement.querySelector<HTMLElement>('[data-ui-progress-bar]')
  try {
    for (const mode of ['standard', 'reduce'] as const) {
      setMotionPreference(mode)
      await expect(document.documentElement).toHaveAttribute('data-ui-motion', mode)
      if (mode === 'reduce')
        await userEvent.click(canvas.getByRole('button', { name: '重新加载' }))
      const finish = await canvas.findByRole('button', { name: '返回加载结果' })
      await waitFor(() => expect(finish).toBeEnabled())
      await waitFor(() => expect(indicator()).not.toBeNull())
      const bar = indicator()!
      await expect(bar).toBeVisible()
      await expect(canvasElement.querySelectorAll('[data-ui-progress-bar]')).toHaveLength(1)
      const start = bar.getBoundingClientRect().left
      await waitFor(() => expect(bar.getBoundingClientRect().left).not.toBe(start))
      const track = canvasElement.querySelector<HTMLElement>('[data-ui-progress]')!
      const right = track.getBoundingClientRect().right
      let furthest = start
      let opacity = 1
      let frame = 0
      function sample() {
        if (!bar.isConnected)
          return
        furthest = Math.max(furthest, bar.getBoundingClientRect().left)
        opacity = Math.min(opacity, Number(getComputedStyle(bar).opacity))
      }
      function tick() {
        sample()
        frame = requestAnimationFrame(tick)
      }
      track.addEventListener('transitionend', sample, true)
      frame = requestAnimationFrame(tick)
      try {
        await userEvent.click(finish)
        await expect(indicator()).toBe(bar)
        await waitFor(() => expect(canvas.queryAllByText(outcome).some(element => !element.closest('[aria-hidden="true"]'))).toBe(true))
        await expect(indicator()).toBe(bar)
        await waitFor(() => expect(indicator()).toBeNull())
        await expect(furthest).toBeGreaterThanOrEqual(right - 1)
        await expect(opacity).toBe(1)
      }
      finally {
        cancelAnimationFrame(frame)
        track.removeEventListener('transitionend', sample, true)
      }
    }
  }
  finally {
    setMotionPreference('system')
  }
}

FolderLoadingFailure.test('keeps loading moving and completes its sweep when failure feedback appears in both motion modes', async ({ canvasElement }) => completeLoading(canvasElement, /模拟加载失败/))
TagsLoadingFailure.test('keeps loading moving and completes its sweep when failure feedback appears in both motion modes', async ({ canvasElement }) => completeLoading(canvasElement, /模拟加载失败/))
EmptySearchCompletion.test('keeps loading moving and completes its sweep when empty search feedback appears in both motion modes', async ({ canvasElement }) => completeLoading(canvasElement, /没有找到匹配的文件/))

export const AllFiles = Navigation.extend({
  name: '全部文件',
  args: { location: '/drive/0', total: 83, fullscreen: true },
})

export const Starred = AllFiles.extend({
  name: '星标',
  args: { location: '/drive/star/0' },
})

// 定向验收文件页与筛选浮层；侧栏已有的选中文字对比度问题不属于本次改动。
export const DirectoryFilters = Navigation.extend({
  name: '当前目录筛选',
  parameters: { a11y: { test: 'error', context: { exclude: ['nav[aria-label="文件导航"]'] } } },
})

export const DirectoryStarred = Navigation.extend({
  name: '当前目录仅星标',
  parameters: { a11y: { test: 'error', context: { exclude: ['nav[aria-label="文件导航"]'] } } },
  args: { location: '/drive/a?star=1' },
})

export const DirectoryStarredEmpty = DirectoryStarred.extend({
  name: '当前目录无星标',
  args: { outcome: 'empty' },
})

export const DirectoryStarredError = DirectoryStarred.extend({
  name: '当前目录星标加载失败',
  args: { outcome: 'error' },
})

export const DirectoryTagged = Navigation.extend({
  name: '标签筛选与星标互斥',
  parameters: { a11y: { test: 'error', context: { exclude: ['nav[aria-label="文件导航"]'] } } },
  args: { location: '/drive/a?tags=travel' },
})

async function checkStarScope(help: HTMLElement) {
  const body = within(document.body)
  await expect(body.queryByText('仅查看当前目录，不含子目录')).not.toBeInTheDocument()
  if (window.innerWidth >= 640) {
    help.focus()
    await userEvent.keyboard('{Enter}')
  }
  else {
    await userEvent.click(help)
  }
  const details = within(await body.findByRole('dialog', { name: '星标筛选范围' }))
  await waitFor(() => expect(details.getByText('仅查看当前目录，不含子目录')).toBeVisible())
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(body.queryByRole('dialog', { name: '星标筛选范围' })).not.toBeInTheDocument())
}

DirectoryStarred.test('clears current directory stars from the narrow screen chip', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const body = within(document.body)
  try {
    await page.viewport(390, 844)
    await canvas.findByText('A-文件-1.png')
    await userEvent.click(canvas.getByRole('button', { name: '更多操作' }))
    const dialog = within(await body.findByRole('dialog', { name: '更多操作' }))
    await expect(dialog.getByRole('button', { name: '标签筛选，关闭星标筛选后可用' })).toHaveAttribute('aria-disabled', 'true')
    await waitFor(() => expect(dialog.getByText('关闭星标筛选后可用')).toBeVisible())
    await userEvent.click(dialog.getByRole('button', { name: '筛选，当前全部类型、仅星标' }))
    const toggle = await dialog.findByRole('switch', { name: '仅星标' })
    await expect(toggle).toBeChecked()
    await waitFor(() => expect(toggle).toBeVisible())
    await checkStarScope(dialog.getByRole('button', { name: '星标筛选范围' }))
    await expect(toggle).toBeChecked()
    await userEvent.click(toggle)
    await waitFor(() => expect(toggle).not.toBeChecked())
    await waitFor(() => expect(toggle).toBeVisible())
    await userEvent.click(toggle)
    await waitFor(() => expect(toggle).toBeChecked())
    await userEvent.click(dialog.getByRole('button', { name: '关闭更多操作' }))
    await waitFor(() => expect(body.queryByRole('dialog', { name: '更多操作' })).not.toBeInTheDocument())
    const clear = canvas.getByRole('button', { name: '清除星标筛选' })
    clear.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('star='))
    await expect(canvas.queryByRole('button', { name: '清除星标筛选' })).not.toBeInTheDocument()
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

DirectoryTagged.test('explains why stars are unavailable while filtering tags at both widths', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const body = within(document.body)
  try {
    await canvas.findByText('旅行照片-1.png')
    for (const width of [1280, 390]) {
      await page.viewport(width, 844)
      if (width === 390)
        await userEvent.click(canvas.getByRole('button', { name: '更多操作' }))
      await userEvent.click(body.getByRole('button', { name: '筛选，当前全部类型' }))
      const dialog = within(await body.findByRole('dialog', { name: width === 390 ? '更多操作' : '筛选' }))
      await expect(await dialog.findByRole('switch', { name: '仅星标' })).toBeDisabled()
      await waitFor(() => expect(dialog.getByText('清除标签筛选后可用')).toBeVisible())
      await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('tags=travel')
      if (width === 390)
        await userEvent.click(dialog.getByRole('button', { name: '关闭更多操作' }))
      else
        await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(body.queryByRole('switch', { name: '仅星标' })).not.toBeInTheDocument())
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

DirectoryStarredEmpty.test('recovers from an empty current directory star filter', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(await canvas.findByText('当前目录暂无星标文件')).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '清除星标筛选' }))
  await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
  await expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('star=')
})

DirectoryStarredError.test('keeps current directory stars on refresh after a failed request', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(await canvas.findByText(/网络连接中断，请重试/)).toBeVisible()
  await expect(canvas.queryByText('当前目录暂无星标文件')).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '刷新' }))
  await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('star=1')
})

DirectoryFilters.test('filters current directory stars and preserves the filter through history', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(document.body)
  await canvas.findByText('A-文件-1.png')
  await userEvent.click(canvas.getByRole('button', { name: '筛选，当前全部类型' }))
  const panel = within(await body.findByRole('dialog', { name: '筛选' }))
  const toggle = panel.getByRole('switch', { name: '仅星标' })
  await waitFor(() => expect(toggle).toBeVisible())
  toggle.focus()
  await userEvent.keyboard(' ')
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('star=1'))
  await expect(toggle).toBeChecked()
  await checkStarScope(panel.getByRole('button', { name: '星标筛选范围' }))
  await expect(toggle).toBeChecked()
  await userEvent.click(panel.getByRole('radio', { name: '视频' }))
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=4'))
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('star=1')
  await userEvent.click(canvas.getByRole('button', { name: '筛选，当前视频、仅星标' }))
  await userEvent.click(within(await body.findByRole('dialog', { name: '筛选' })).getByRole('radio', { name: '全部' }))
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('type='))
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('star=1')
  await expect(canvas.getByRole('button', { name: '筛选标签，关闭星标筛选后可用' })).toHaveAttribute('aria-disabled', 'true')
  await userEvent.hover(canvas.getByRole('button', { name: '筛选标签，关闭星标筛选后可用' }))
  await expect(await body.findByRole('tooltip', { name: '筛选标签，关闭星标筛选后可用' })).toBeVisible()
  canvas.getByRole('button', { name: '筛选标签，关闭星标筛选后可用' }).focus()
  await userEvent.keyboard('{Enter}')
  await expect(body.queryByRole('dialog', { name: '标签筛选' })).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '进入目录 B' }))
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/b'))
  await expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('star=')
  await userEvent.click(canvas.getByRole('button', { name: '后退一步' }))
  await waitFor(() => expect(canvas.getByRole('button', { name: '筛选，当前全部类型、仅星标' })).toBeVisible())
  await userEvent.click(canvas.getByRole('button', { name: '刷新' }))
  await waitFor(() => expect(canvas.getByRole('button', { name: '刷新' })).toBeEnabled())
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('star=1')
  await userEvent.click(canvas.getByRole('button', { name: '筛选，当前全部类型、仅星标' }))
  await waitFor(() => expect(body.getByRole('switch', { name: '仅星标' })).toBeVisible())
})

export const Trash = AllFiles.extend({
  name: '回收站',
  args: { location: '/drive/trash' },
  beforeEach: async () => {
    await import('../pages/trash/trash')
  },
})

async function layout(canvasElement: HTMLElement, scenario: { role: 'button' | 'heading' | 'group', title: string, list: string, file: string, action: string }) {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  try {
    await canvas.findByRole('list', { name: scenario.list })
    for (const width of [1280, 320, 1280]) {
      await page.viewport(width, 800)
      const title = await canvas.findByRole(scenario.role, { name: scenario.title })
      await expect(title).toBeVisible()
      const header = title.closest<HTMLElement>('[data-ui-header-content]')
      if (!header)
        throw new Error('Page title is outside the header')
      const label = scenario.role === 'group' ? within(title).getByText('根目录') : title
      const refresh = within(header).getByRole('button', { name: /^刷新/ })
      await expect(label.getBoundingClientRect().width).toBeGreaterThan(0)
      await expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(refresh.getBoundingClientRect().left)
      await expect(title.getBoundingClientRect().left).toBeGreaterThanOrEqual(0)
      await expect(title.getBoundingClientRect().right).toBeLessThanOrEqual(width)
      const next = canvas.getByRole('button', { name: '下一页' })
      await waitFor(() => expect(next).toBeVisible())
      await expect(canvas.queryByRole('button', { name: /每页数量/ })).not.toBeInTheDocument()
      const pageSize = canvas.getByRole('combobox', { name: '每页数量' })
      await expect(pageSize).toBeVisible()
      await waitFor(() => {
        const select = pageSize.getBoundingClientRect()
        const button = next.getBoundingClientRect()
        expect(Math.abs(select.top + select.height / 2 - button.top - button.height / 2)).toBeLessThan(1)
      })
      await expect(next.getBoundingClientRect().right).toBeLessThanOrEqual(width)
      await expect(pageSize.getBoundingClientRect().right).toBeLessThanOrEqual(width)
      if (width === 1280) {
        await expect(canvas.getByRole('button', { name: '切换布局，当前列表' })).toBeVisible()
        continue
      }
      const more = canvas.getByRole('button', { name: '更多操作' })
      await expect(more).toBeVisible()
      await expect(more.getBoundingClientRect().right).toBeLessThanOrEqual(width)
      await userEvent.click(more)
      const dialog = await body.findByRole('dialog', { name: '更多操作' })
      await waitFor(() => expect(within(dialog).getByRole('radiogroup', { name: '布局' })).toBeVisible())
      await expect(within(dialog).queryByText('每页数量')).not.toBeInTheDocument()
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(body.queryByRole('dialog', { name: '更多操作' })).not.toBeInTheDocument())
      const menu = canvas.getByRole('button', { name: '打开菜单' })
      await expect(menu.getBoundingClientRect().bottom + 12).toBeLessThanOrEqual(pageSize.getBoundingClientRect().top)
    }
    await userEvent.click(canvas.getByRole('button', { name: '下一页' }))
    await expect(canvas.getByRole('button', { name: '下一页' })).toBeDisabled()
    const list = canvas.getByRole('list', { name: scenario.list })
    const target = scenario.list === '回收站文件'
      ? await within(list).findByRole('button', { name: scenario.file })
      : await within(list).findByRole('checkbox', { name: `选择 ${scenario.file}` })
    await expect(target).toBeVisible()
    target.focus()
    await userEvent.keyboard(' ')
    const exit = await canvas.findByRole('button', { name: '退出多选' })
    await expect(exit).toHaveTextContent('1 项')
    const all = canvas.getByRole('button', { name: '全选' })
    for (const width of [1280, 320]) {
      await page.viewport(width, 800)
      await waitFor(async () => {
        await expect(exit).toBeVisible()
        await expect(all).toBeVisible()
        await expect(exit.getBoundingClientRect().left).toBeGreaterThanOrEqual(width / 2)
        for (const control of [exit, all]) {
          await expect(control.getBoundingClientRect().left).toBeGreaterThanOrEqual(0)
          await expect(control.getBoundingClientRect().right).toBeLessThanOrEqual(width)
        }
      })
    }
    await userEvent.click(all)
    await expect(exit).toHaveTextContent('3 项')
    await waitFor(() => expect(canvas.queryByRole('button', { name: '全选' })).not.toBeInTheDocument())
    const action = canvas.getByRole('button', { name: scenario.action })
    await waitFor(() => expect(action).toBeVisible())
    action.focus()
    await waitFor(() => expect(canvas.getByRole('button', { name: '打开菜单' }).getBoundingClientRect().bottom + 12).toBeLessThanOrEqual(action.getBoundingClientRect().top))
    await userEvent.click(exit)
    await expect(canvas.getByRole(scenario.role, { name: scenario.title })).toBeVisible()
    await expect(canvas.getByRole('button', { name: '上一页' })).toBeEnabled()
    await expect(canvas.getByLabelText('场景错误')).toHaveTextContent('无错误')
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
}

AllFiles.test('keeps header controls, pagination and selection actions reachable on desktops and small phones', async ({ canvasElement }) => {
  await layout(canvasElement, { role: 'group', title: '当前位置：根目录', list: '文件列表', file: '0-文件-81.png', action: '删除' })
})

Starred.test('keeps header controls, pagination and selection actions reachable on desktops and small phones', async ({ canvasElement }) => {
  await layout(canvasElement, { role: 'heading', title: '星标', list: '文件列表', file: '0-文件-81.png', action: '删除' })
})

Trash.test('keeps header controls, pagination and selection actions reachable on desktops and small phones', async ({ canvasElement }) => {
  await layout(canvasElement, { role: 'heading', title: '回收站', list: '回收站文件', file: '已删除文件-81.png', action: '彻底删除' })
})

export const Search = Navigation.extend({
  name: '搜索结果',
  args: { location: '/drive/search/42?keyword=旅行&type=2&tags=travel&date=2026-10&page=2' },
})

export const SearchAvatars = Search.extend({
  name: '演员目录搜索结果',
  args: { actress: true },
})

SearchAvatars.test('shows the parent actress avatar in both layouts and opens that folder when the avatar is clicked', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  try {
    await page.viewport(1280, 800)
    const listed = await canvas.findByRole('button', { name: '打开所在文件夹：旅行照片-81.png' })
    await waitFor(() => expect(listed.querySelector('img')?.getAttribute('src')).toBe(portrait))
    await userEvent.click(canvas.getByRole('button', { name: '切换布局，当前列表' }))
    await waitFor(() => expect(canvas.getByRole('button', { name: '切换布局，当前卡片' })).toBeVisible())
    const location = canvas.getByRole('button', { name: '打开所在文件夹：旅行照片-81.png' })
    await waitFor(() => expect(location).toHaveTextContent('演员示例'))
    await waitFor(() => expect(location.querySelector('img')?.getAttribute('src')).toBe(portrait))
    const image = location.querySelector<HTMLImageElement>('img')!
    await waitFor(() => expect(image.complete && image.naturalWidth > 0).toBe(true))
    await userEvent.click(image)
    await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent(/^\/drive\/42$/))
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

export const SearchEmpty = Search.extend({
  name: '搜索无结果',
  args: { location: '/drive/search/0?keyword=未命中的文件', outcome: 'empty' },
})

export const SearchFilters = Search.extend({
  name: '仅筛选搜索',
  args: { location: '/drive/search/42?tags=travel', outcome: 'empty' },
})

export const SearchError = Search.extend({
  name: '搜索失败',
  args: { location: '/drive/search/0?keyword=旅行', outcome: 'error' },
})

export const SearchLoading = Search.extend({
  name: '搜索加载中',
  args: { location: '/drive/search/0?keyword=旅行', outcome: 'loading' },
})

export const SearchIncomplete = Search.extend({
  name: '搜索条件不完整',
  args: { location: '/drive/search/42?type=4' },
})

export const SearchLong = Search.extend({
  name: '长搜索词与窄屏',
  args: { location: `/drive/search/42?keyword=${'旅行途中记录的山川湖海与城市街景'.repeat(4)}&type=2&tags=travel&date=2026-10` },
})

Search.test('returns from search to the previous directory only when a page can be restored', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  try {
    await page.viewport(1280, 800)
    await canvas.findByRole('combobox', { name: '搜索文件' })
    await expect(canvas.queryByRole('button', { name: '返回上一页' })).not.toBeInTheDocument()
    await userEvent.click(await canvas.findByRole('button', { name: '打开所在文件夹：旅行照片-81.png' }))
    await canvas.findByRole('list', { name: '文件列表' })
    const directory = canvasElement.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
    directory.scrollTop = 160
    directory.dispatchEvent(new Event('scroll'))
    const offset = directory.scrollTop
    await userEvent.keyboard('{Control>}k{/Control}')
    const dialog = await body.findByRole('dialog', { name: '全局搜索' })
    await userEvent.type(within(dialog).getByRole('combobox', { name: '搜索文件' }), '山川')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument())
    await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent(/^\/drive\/search\/0\?/))
    const back = await canvas.findByRole('button', { name: '返回上一页' })
    const input = canvas.getByRole('combobox', { name: '搜索文件' })
    for (const width of [1280, 320]) {
      await page.viewport(width, 800)
      await expect(back).toBeVisible()
      await expect(canvas.getByRole('heading', { name: '搜索' })).toBeVisible()
      const previous = back.getBoundingClientRect()
      const field = input.getBoundingClientRect()
      await expect(previous.right <= field.left || previous.bottom <= field.top).toBe(true)
    }
    const requests = canvas.getByLabelText('列表请求次数').textContent
    await userEvent.click(back)
    await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent(/^\/drive\/42$/))
    await expect(canvasElement.querySelector('[data-app-drive-active="true"]')).toBe(directory)
    await expect(directory.scrollTop).toBe(offset)
    await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent(requests!)
    canvas.getByRole('button', { name: '前进一步' }).focus()
    await userEvent.keyboard('{Enter}')
    await expect(await canvas.findByRole('button', { name: '返回上一页' })).toBeVisible()
    await expect(canvas.getByRole('combobox', { name: '搜索文件' })).toHaveValue('山川')
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Search.test('keeps the layout switch beside search without duplicating it in More on phones and desktops', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  try {
    for (const [width, current, next] of [[320, '列表', '卡片'], [1280, '卡片', '列表']] as const) {
      await page.viewport(width, 800)
      const toggle = await canvas.findByRole('button', { name: `切换布局，当前${current}` })
      await waitFor(() => expect(toggle).toBeVisible())
      await expect(toggle.getBoundingClientRect().right).toBeLessThanOrEqual(width)
      await userEvent.click(toggle)
      await expect(await canvas.findByRole('button', { name: `切换布局，当前${next}` })).toBeVisible()
      await userEvent.click(canvas.getByRole('button', { name: '更多操作' }))
      const dialog = await body.findByRole('dialog', { name: '更多操作' })
      await expect(within(dialog).queryByRole('radiogroup', { name: '布局' })).not.toBeInTheDocument()
      await userEvent.click(within(dialog).getByRole('button', { name: '关闭更多操作' }))
      await waitFor(() => expect(body.queryByRole('dialog', { name: '更多操作' })).not.toBeInTheDocument())
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Search.test('routes result search shortcuts inline with global and directory scopes', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  const input = await canvas.findByRole('combobox', { name: '搜索文件' })
  const list = await canvas.findByRole('list', { name: '文件列表' })
  for (const modifier of ['Control', 'Meta']) {
    list.focus()
    await userEvent.keyboard(`{${modifier}>}k{/${modifier}}`)
    const panel = await canvas.findByRole('region', { name: '搜索建议' })
    await expect(input).toHaveFocus()
    await expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument()
    await expect(within(panel).getByRole('button', { name: '搜索范围：全部文件' })).toBeVisible()
    await expect(within(panel).getByRole('button', { name: '移除类型：图片' })).toBeVisible()
    await expect(within(panel).getByRole('button', { name: '移除标签：旅行' })).toBeVisible()
    await expect(within(panel).getByRole('button', { name: '移除创建日期：2026-10' })).toBeVisible()
    if (modifier === 'Control') {
      await expect(input).toHaveValue('旅行')
      await userEvent.clear(input)
      await userEvent.type(input, '山川')
    }
    await userEvent.keyboard(`{${modifier}>}{Shift>}k{/Shift}{/${modifier}}`)
    await expect(input).toHaveFocus()
    await expect(input).toHaveValue('山川')
    await expect(within(panel).getByRole('button', { name: '搜索范围：当前目录' })).toBeVisible()
    await userEvent.keyboard(`{${modifier}>}k{/${modifier}}`)
    await expect(input).toHaveFocus()
    await expect(panel).toBeVisible()
    await expect(within(panel).getByRole('button', { name: '搜索范围：全部文件' })).toBeVisible()
    await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/search/42?')
    await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('page=2')
    await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 1 次')
  }
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/search/0?'))
  await expect(canvas.getByRole('combobox', { name: '搜索文件' })).toHaveValue('山川')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=2')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('tags=travel')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('date=2026-10')
})

Search.test('keeps result search shortcuts on the active history visit', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  const previous = await canvas.findByRole('combobox', { name: '搜索文件' })
  previous.focus()
  await userEvent.clear(previous)
  await userEvent.type(previous, '山川')
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('page=2'))
  const input = canvas.getByRole('combobox', { name: '搜索文件' })
  await expect(input).not.toBe(previous)
  await expect(previous.isConnected).toBe(true)
  canvas.getByRole('list', { name: '文件列表' }).focus()
  await userEvent.keyboard('{Control>}{Shift>}k{/Shift}{/Control}')
  await expect(await canvas.findByRole('region', { name: '搜索建议' })).toBeVisible()
  await expect(input).toHaveFocus()
  await expect(previous).not.toHaveFocus()
  await expect(input).toHaveValue('山川')
  await expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument()
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 2 次')
})

Search.test('ignores result search shortcuts during composition', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  const input = await canvas.findByRole('combobox', { name: '搜索文件' })
  input.focus()
  const panel = await canvas.findByRole('region', { name: '搜索建议' })
  input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  for (const modifier of ['ctrlKey', 'metaKey']) {
    for (const shiftKey of [false, true])
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', [modifier]: true, shiftKey, bubbles: true }))
  }
  await expect(panel).toBeVisible()
  await expect(within(panel).getByRole('button', { name: '搜索范围：当前目录' })).toBeVisible()
  input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
  await userEvent.keyboard('{Escape}')
  input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  for (const modifier of ['ctrlKey', 'metaKey']) {
    for (const shiftKey of [false, true])
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', [modifier]: true, shiftKey, bubbles: true }))
  }
  await expect(canvas.queryByRole('region', { name: '搜索建议' })).not.toBeInTheDocument()
  await expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument()
  await expect(input).toHaveValue('旅行')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('page=2')
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 1 次')
  input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
})

Search.test('opens search suggestions beneath the focused result input without a modal', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  const input = await canvas.findByRole('combobox', { name: '搜索文件' })
  await expect(input).toHaveValue('旅行')
  await expect(input).toHaveAttribute('aria-expanded', 'false')
  input.focus()
  const panel = await canvas.findByRole('region', { name: '搜索建议' })
  await expect(input).toHaveFocus()
  await expect(input).toHaveAttribute('aria-expanded', 'true')
  await expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument()
  await expect(panel.getBoundingClientRect().top).toBeGreaterThanOrEqual(input.getBoundingClientRect().bottom)
  await userEvent.clear(input)
  await userEvent.type(input, '山川')
  input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  for (const key of ['Enter', 'Escape', 'ArrowDown'])
    input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, isComposing: true }))
  await expect(panel).toBeVisible()
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('page=2')
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 1 次')
  input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(canvas.queryByRole('region', { name: '搜索建议' })).not.toBeInTheDocument())
  await expect(input).toHaveValue('山川')
  await userEvent.click(input)
  await expect(await canvas.findByRole('region', { name: '搜索建议' })).toBeVisible()
  await userEvent.click(canvas.getByRole('status', { name: '搜索状态' }))
  await waitFor(() => expect(canvas.queryByRole('region', { name: '搜索建议' })).not.toBeInTheDocument())
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('page=2')
  await userEvent.click(input)
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('page=2'))
  await expect(canvas.getByRole('combobox', { name: '搜索文件' })).toHaveValue('山川')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=2')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('tags=travel')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('date=2026-10')
  await expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument()
})

Search.test('completes filters inline with the keyboard and closes suggestions when focus leaves', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const input = await canvas.findByRole('combobox', { name: '搜索文件' })
  input.focus()
  await userEvent.clear(input)
  await userEvent.type(input, '旅行 @ty')
  await userEvent.keyboard('{Tab}')
  await expect(input).toHaveFocus()
  await expect(input).toHaveValue('@type:')
  const panel = await canvas.findByRole('region', { name: '搜索建议' })
  await expect(within(panel).getByRole('option', { name: '视频' })).toBeVisible()
  await userEvent.keyboard('{ArrowDown}{Enter}')
  await expect(input).toHaveValue('旅行')
  await expect(within(panel).getByRole('button', { name: '移除类型：视频' })).toBeVisible()
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=2')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('page=2')
  await userEvent.tab({ shift: true })
  await expect(input).not.toHaveFocus()
  await waitFor(() => expect(canvas.queryByRole('region', { name: '搜索建议' })).not.toBeInTheDocument())
})

Search.test('submits the current keyword after inline suggestions are dismissed', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const input = await canvas.findByRole('combobox', { name: '搜索文件' })
  input.focus()
  await canvas.findByRole('region', { name: '搜索建议' })
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(canvas.queryByRole('region', { name: '搜索建议' })).not.toBeInTheDocument())
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('page=2'))
  await expect(canvas.getByRole('combobox', { name: '搜索文件' })).toHaveValue('旅行')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=2')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('tags=travel')
})

Search.test('submits the current keyword with the inline search button', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const input = await canvas.findByRole('combobox', { name: '搜索文件' })
  await userEvent.click(input)
  await userEvent.clear(input)
  await userEvent.type(input, '山川')
  await userEvent.click(canvas.getByRole('button', { name: /^搜索$/ }))
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('page=2'))
  await expect(canvas.getByRole('combobox', { name: '搜索文件' })).toHaveValue('山川')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=2')
})

Search.test('keeps inline actions visible while keyboard focus moves from input to clear and search', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const input = await canvas.findByRole('combobox', { name: '搜索文件' })
  await userEvent.click(input)
  await canvas.findByRole('region', { name: '搜索建议' })
  await userEvent.tab()
  await expect(canvas.getByRole('button', { name: '清除输入' })).toHaveFocus()
  await expect(canvas.getByRole('region', { name: '搜索建议' })).toBeVisible()
  await userEvent.tab()
  await expect(canvas.getByRole('button', { name: /^搜索$/ })).toHaveFocus()
  await expect(canvas.getByRole('region', { name: '搜索建议' })).toBeVisible()
})

Search.test('reopens dismissed suggestions before selecting history with arrow keys', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const input = await canvas.findByRole('combobox', { name: '搜索文件' })
  input.focus()
  await canvas.findByRole('region', { name: '搜索建议' })
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(canvas.queryByRole('region', { name: '搜索建议' })).not.toBeInTheDocument())
  await userEvent.keyboard('{ArrowDown}')
  const panel = await canvas.findByRole('region', { name: '搜索建议' })
  await expect(input).toHaveAttribute('aria-expanded', 'true')
  const option = within(panel).getByRole('option', { selected: true })
  await expect(option).toBeVisible()
  await expect(input).toHaveAttribute('aria-activedescendant', option.id)
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('page=2')
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('page=2'))
})

Search.test('preserves an unsubmitted keyword when filter controls open inline suggestions', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const input = await canvas.findByRole('combobox', { name: '搜索文件' })
  input.focus()
  await userEvent.clear(input)
  await userEvent.type(input, '山川')
  await userEvent.click(canvas.getByRole('button', { name: '筛选，已应用 3 项' }))
  const panel = await canvas.findByRole('region', { name: '搜索建议' })
  await userEvent.click(within(panel).getByRole('option', { name: '文件类型' }))
  await userEvent.click(within(panel).getByRole('option', { name: '视频' }))
  await expect(input).toHaveValue('山川')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('page=2')
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 1 次')
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=4'))
  await expect(canvas.getByRole('combobox', { name: '搜索文件' })).toHaveValue('山川')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/search/42?keyword=')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=4')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('tags=travel')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('date=2026-10')
  await expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('page=2')
})

Search.test('removes draft filters when pointer controls do not take focus', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const input = await canvas.findByRole('combobox', { name: '搜索文件' })
  await userEvent.clear(input)
  await userEvent.type(input, '321 @type:video')
  await userEvent.keyboard('{Enter}')
  const panel = await canvas.findByRole('region', { name: '搜索建议' })
  /** Safari does not focus buttons on pointer activation. Model that browser boundary. */
  const unfocusable = (event: MouseEvent) => {
    if (event.defaultPrevented || !(event.target instanceof Node) || !panel.contains(event.target))
      return
    event.preventDefault()
    input.blur()
  }
  canvasElement.ownerDocument.addEventListener('mousedown', unfocusable)
  try {
    for (const name of ['移除类型：视频', '移除标签：旅行', '移除创建日期：2026-10']) {
      await page.elementLocator(within(panel).getByRole('button', { name })).click()
      await waitFor(() => expect(within(panel).queryByRole('button', { name })).not.toBeInTheDocument())
      await expect(panel).toBeVisible()
      await expect(input).toHaveFocus()
      await expect(input).toHaveValue('321')
    }
    await page.elementLocator(within(panel).getByRole('button', { name: '搜索范围：当前目录' })).click()
    await expect(within(panel).getByRole('option', { name: '全部文件' })).toBeVisible()
    await page.elementLocator(within(panel).getByRole('option', { name: '全部文件' })).click()
    await expect(input).toHaveValue('321')
    await expect(input).toHaveFocus()
    await expect(within(panel).getByRole('button', { name: '搜索范围：全部文件' })).toBeVisible()
    await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=2')
    await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('page=2')
    await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 1 次')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/search/0?keyword=321'))
    await expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('type=')
    await expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('tags=')
    await expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('date=')
  }
  finally {
    canvasElement.ownerDocument.removeEventListener('mousedown', unfocusable)
  }
})

Search.test('preserves the search draft when file information opens and closes', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  const input = await canvas.findByRole('combobox', { name: '搜索文件' })
  await userEvent.clear(input)
  await userEvent.type(input, '山川 @type:video')
  await userEvent.keyboard('{Enter}')
  await expect(input).toHaveValue('山川')
  const more = await canvas.findByRole('button', { name: '更多操作：旅行照片-81.png' })
  await expect(within(more.closest<HTMLElement>('[role="listitem"]')!).queryByRole('button', { name: /^查看完整名称/ })).not.toBeInTheDocument()
  more.focus()
  await userEvent.keyboard('{Enter}')
  await userEvent.click(await body.findByRole('menuitem', { name: '文件信息' }))
  const dialog = await body.findByRole('dialog', { name: '文件信息' })
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('_modal='))
  await expect(input).toHaveValue('山川')
  await userEvent.click(within(dialog).getByRole('button', { name: /^关闭$/ }))
  await waitFor(() => expect(body.queryByRole('dialog', { name: '文件信息' })).not.toBeInTheDocument())
  await expect(input).toHaveValue('山川')
  await userEvent.click(input)
  const panel = await canvas.findByRole('region', { name: '搜索建议' })
  await expect(within(panel).getByRole('button', { name: '移除类型：视频' })).toBeVisible()
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=2')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('page=2')
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 1 次')
})

Search.test('keeps inline commands reachable in a short touch viewport', async ({ canvasElement }) => {
  const { page, cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  try {
    await page.viewport(844, 390)
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    await waitFor(() => expect(window.matchMedia('(pointer: coarse)').matches).toBe(true))
    const input = await canvas.findByRole('combobox', { name: '搜索文件' })
    await userEvent.clear(input)
    await userEvent.type(input, '@')
    await page.viewport(844, 180)
    const panel = await canvas.findByRole('region', { name: '搜索建议' })
    await waitFor(() => expect(panel.getBoundingClientRect().bottom).toBeLessThanOrEqual(180))
    for (const name of ['文件类型', '视频', '搜索范围', '全部文件']) {
      if (name === '搜索范围')
        await userEvent.type(input, '@')
      const option = within(panel).getByRole('option', { name })
      option.scrollIntoView({ block: 'nearest' })
      await waitFor(() => {
        const box = option.getBoundingClientRect()
        expect(box.height).toBeGreaterThanOrEqual(44)
        expect(option.contains(canvasElement.ownerDocument.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))).toBe(true)
      })
      await userEvent.click(option)
    }
    const scope = within(panel).getByRole('button', { name: '搜索范围：全部文件' })
    scope.scrollIntoView({ block: 'nearest' })
    await waitFor(() => {
      const box = scope.getBoundingClientRect()
      expect(scope.contains(canvasElement.ownerDocument.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))).toBe(true)
    })
    await expect(within(panel).getByRole('button', { name: '移除类型：视频' })).toBeInTheDocument()
    await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=2')
    await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 1 次')
  }
  finally {
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    await page.viewport(viewport.width, viewport.height)
  }
})

Search.test('keeps the keyword, count and scope visible with combined filters and resets pagination when removing one', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('combobox', { name: '搜索文件' })).toBeVisible())
  await waitFor(() => expect(canvas.getByRole('status', { name: '搜索状态' })).toHaveTextContent(/共\s*83\s*项/))
  await expect(await canvas.findByRole('button', { name: '修改搜索范围：旅行归档（含子目录）' })).toBeVisible()
  await expect(canvas.getByRole('status', { name: '搜索状态' })).toHaveTextContent(/81–83.*83/)
  await expect(canvas.getByRole('button', { name: '编辑创建日期：2026-10' })).toHaveTextContent('创建于 2026-10')
  await userEvent.click(canvas.getByRole('button', { name: '移除类型：图片' }))
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('type='))
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('keyword=')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('tags=travel')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('date=2026-10')
  await expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('page=2')
  canvas.getByRole('button', { name: '后退一步' }).focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=2'))
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('page=2')
  await expect(canvas.getByRole('button', { name: '移除类型：图片' })).toBeVisible()
  canvas.getByRole('combobox', { name: '搜索文件' }).focus()
})

Search.test('opens the relevant completion list for scope, filters and individual filter edits', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(await canvas.findByRole('button', { name: '修改搜索范围：旅行归档（含子目录）' }))
  const dialog = await canvas.findByRole('region', { name: '搜索建议' })
  await expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument()
  const input = canvas.getByRole('combobox', { name: '搜索文件' })
  await expect(input).toHaveValue('@scope:')
  await expect(within(dialog).getByRole('option', { name: '全部文件' })).toBeInTheDocument()
  await expect(within(dialog).getByRole('option', { name: '当前目录' })).toBeInTheDocument()
  await userEvent.keyboard('{Escape}{Escape}')
  await waitFor(() => expect(canvas.queryByRole('region', { name: '搜索建议' })).not.toBeInTheDocument())
  await userEvent.click(canvas.getByRole('button', { name: '筛选，已应用 3 项' }))
  const filters = await canvas.findByRole('region', { name: '搜索建议' })
  await expect(canvas.getByRole('combobox', { name: '搜索文件' })).toHaveValue('@')
  await expect(within(filters).getByRole('option', { name: '文件类型' })).toBeInTheDocument()
  await userEvent.keyboard('{Escape}{Escape}')
  await waitFor(() => expect(canvas.queryByRole('region', { name: '搜索建议' })).not.toBeInTheDocument())
  await userEvent.click(canvas.getByRole('button', { name: '编辑类型：图片' }))
  const edit = await canvas.findByRole('region', { name: '搜索建议' })
  await expect(canvas.getByRole('combobox', { name: '搜索文件' })).toHaveValue('@type:')
  await userEvent.click(within(edit).getByRole('option', { name: '视频' }))
  await expect(canvas.getByRole('combobox', { name: '搜索文件' })).toHaveValue('旅行')
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=4'))
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('tags=travel')
})

Search.test('retains search context and usable filter controls while scrolling on phones and tablets', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  try {
    await userEvent.click(await canvas.findByRole('button', { name: '1' }))
    for (const [width, height] of [[390, 844], [768, 1024], [1024, 768]]) {
      await page.viewport(width, height)
      const scroll = canvasElement.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
      scroll.scrollTop = 400
      scroll.dispatchEvent(new Event('scroll'))
      await waitFor(() => expect(scroll.scrollTop).toBe(400))
      const scope = canvas.getByRole('button', { name: '修改搜索范围：旅行归档（含子目录）' })
      const status = canvas.getByRole('status', { name: '搜索状态' })
      await expect(scope.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
      await expect(status.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
      await expect(canvas.getByRole('button', { name: '筛选，已应用 3 项' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(width < 640 ? 44 : 32)
      await expect(canvas.getByLabelText('搜索条件').getBoundingClientRect().right).toBeLessThanOrEqual(width)
      await expect(canvas.getByRole('button', { name: '编辑类型：图片' })).toBeVisible()
      await expect(canvas.getByRole('button', { name: '编辑标签：旅行' })).toBeVisible()
      if (width < 640)
        await expect(canvas.getByRole('button', { name: '编辑标签：旅行' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Search.test('edits existing tags as a multi-selection without changing the keyword or other filters', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(await canvas.findByRole('button', { name: '编辑标签：旅行' }))
  const dialog = await canvas.findByRole('region', { name: '搜索建议' })
  await expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument()
  const input = canvas.getByRole('combobox', { name: '搜索文件' })
  await expect(input).toHaveValue('#')
  await userEvent.click(within(dialog).getByRole('option', { name: '旅行' }))
  await userEvent.click(within(dialog).getByRole('button', { name: '应用标签' }))
  await expect(input).toHaveValue('旅行')
  await expect(within(dialog).queryByRole('button', { name: '移除标签：旅行' })).not.toBeInTheDocument()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('tags='))
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=2')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('date=2026-10')
})

Search.test('keeps filter controls comfortable to touch on wide tablets', async ({ canvasElement }) => {
  const { page, cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  try {
    await page.viewport(1024, 768)
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    await waitFor(() => expect(window.matchMedia('(pointer: coarse)').matches).toBe(true))
    for (const name of ['筛选，已应用 3 项', '修改搜索范围：旅行归档（含子目录）', '编辑标签：旅行', '移除标签：旅行']) {
      const control = await canvas.findByRole('button', { name })
      await expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
      await expect(control.getBoundingClientRect().width).toBeGreaterThanOrEqual(44)
    }
  }
  finally {
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    await page.viewport(viewport.width, viewport.height)
  }
})

Search.test('keeps floating buttons above full-width pagination and selection actions on phones', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  try {
    for (const width of [320, 390]) {
      await page.viewport(width, 844)
      await waitFor(() => expect(canvas.getByRole('textbox', { name: '跳转到页码' })).toBeVisible())
      const menu = canvas.getByRole('button', { name: '打开菜单' })
      const upload = canvas.getByRole('button', { name: '打开上传任务' })
      const offline = canvas.getByRole('button', { name: '打开离线任务' })
      const pagination = canvasElement.querySelector<HTMLElement>('[data-app-drive-active="true"] [data-ui-pagination]')!
      await waitFor(() => expect(menu.getBoundingClientRect().bottom + 12).toBeLessThanOrEqual(pagination.getBoundingClientRect().top))
      await expect(upload.getBoundingClientRect().bottom + 12).toBeLessThanOrEqual(menu.getBoundingClientRect().top)
      await expect(offline.getBoundingClientRect().bottom + 12).toBeLessThanOrEqual(upload.getBoundingClientRect().top)
      await waitFor(() => expect(Math.abs(pagination.getBoundingClientRect().left + pagination.getBoundingClientRect().width / 2 - width / 2)).toBeLessThan(1))
      canvas.getByRole('list', { name: '文件列表' }).focus()
      await userEvent.keyboard('{Control>}a{/Control}')
      const remove = await canvas.findByRole('button', { name: '删除' })
      remove.focus()
      await waitFor(() => expect(menu.getBoundingClientRect().bottom + 12).toBeLessThanOrEqual(remove.getBoundingClientRect().top))
      const actions = canvasElement.querySelector<HTMLElement>('[data-app-drive-active="true"] [data-ui-floating-dock]')!
      await waitFor(() => expect(Math.abs(actions.getBoundingClientRect().left + actions.getBoundingClientRect().width / 2 - width / 2)).toBeLessThan(1))
      await waitFor(() => expect(actions.getBoundingClientRect().right).toBeGreaterThan(menu.getBoundingClientRect().left))
      await expect(actions.getBoundingClientRect().left).toBeGreaterThanOrEqual(8)
      await expect(actions.getBoundingClientRect().right).toBeLessThanOrEqual(width - 8)
      await userEvent.click(canvas.getByRole('button', { name: '退出多选' }))
      await expect(canvas.getByRole('button', { name: '筛选，已应用 3 项' })).toBeVisible()
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Search.test('keeps the query and conditions stable when entering and leaving selection mode', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  try {
    await canvas.findByRole('button', { name: '修改搜索范围：旅行归档（含子目录）' })
    for (const width of [390, 1280]) {
      await page.viewport(width, 844)
      // 等待响应式布局提交后再记录多选前的位置。
      await nextTick()
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      await nextTick()
      const list = canvas.getByRole('list', { name: '文件列表' })
      const top = list.getBoundingClientRect().top
      list.focus()
      await userEvent.keyboard('{Control>}a{/Control}')
      await expect(canvas.getByRole('button', { name: '退出多选' })).toBeVisible()
      await expect(canvas.getByRole('combobox', { name: '搜索文件' })).toBeVisible()
      await expect(canvas.getByRole('button', { name: '修改搜索范围：旅行归档（含子目录）' })).toBeVisible()
      await expect(canvas.getByRole('button', { name: '编辑标签：旅行' })).toBeVisible()
      await expect(canvas.getByRole('button', { name: '编辑创建日期：2026-10' })).toBeVisible()
      await expect(canvas.getByText('已选 3 项', { exact: true })).toBeVisible()
      await expect(list.getBoundingClientRect().top).toBeCloseTo(top, 0)
      await userEvent.click(canvas.getByRole('button', { name: '退出多选' }))
      await expect(canvas.getByRole('combobox', { name: '搜索文件' })).toBeVisible()
      await expect(canvas.getByRole('button', { name: '更多操作' })).toBeVisible()
      await expect(list.getBoundingClientRect().top).toBeCloseTo(top, 0)
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Search.test('shows the actual ordering and changes search order while retaining conditions', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(await canvas.findByRole('button', { name: '更多操作' }))
  const dialog = await body.findByRole('dialog', { name: '更多操作' })
  await userEvent.click(within(dialog).getByRole('button', { name: '排序，当前名称 A–Z' }))
  await userEvent.click(await within(dialog).findByRole('radio', { name: '最大优先' }))
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('page=2'))
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('keyword=')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=2')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('tags=travel')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('date=2026-10')
  await waitFor(() => expect(within(dialog).getByRole('button', { name: '排序，当前最大优先' })).toBeVisible())
})

Search.test('adapts short touch landscapes without replacing the file list or hiding navigation', async ({ canvasElement }) => {
  const { page, cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  try {
    await page.viewport(844, 390)
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    await waitFor(() => expect(window.matchMedia('(pointer: coarse)').matches).toBe(true))
    const list = await canvas.findByRole('list', { name: '文件列表' })
    await waitFor(() => expect(canvas.getByRole('button', { name: '打开菜单' })).toBeVisible())
    await expect(list.getBoundingClientRect().left).toBeLessThan(32)
    const trigger = canvas.getByRole('button', { name: '打开菜单' })
    const pageSize = canvas.getByRole('combobox', { name: '每页数量' })
    await expect(trigger.getBoundingClientRect().bottom + 12).toBeLessThanOrEqual(pageSize.getBoundingClientRect().top)
    const upload = canvas.getByRole('button', { name: '打开上传任务' })
    const offline = canvas.getByRole('button', { name: '打开离线任务' })
    await expect(upload.getBoundingClientRect().bottom + 12).toBeLessThanOrEqual(trigger.getBoundingClientRect().top)
    await expect(offline.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
    await userEvent.click(trigger)
    const dialog = await body.findByRole('dialog', { name: '导航菜单' })
    await expect(within(dialog).getByRole('link', { name: '全部文件' })).toBeVisible()
    await page.viewport(844, 600)
    await waitFor(() => expect(dialog).not.toHaveAttribute('open'))
    await waitFor(() => expect(body.queryByRole('dialog', { name: '导航菜单' })).not.toBeInTheDocument())
    await waitFor(() => expect(trigger).not.toBeVisible())
    await expect(list.getBoundingClientRect().left).toBeGreaterThan(200)
    await page.viewport(844, 390)
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    await waitFor(() => expect(window.matchMedia('(pointer: fine)').matches).toBe(true))
    await expect(trigger).not.toBeVisible()
    await expect(list.getBoundingClientRect().left).toBeGreaterThan(200)
    await expect(canvas.getByRole('list', { name: '文件列表' })).toBe(list)
  }
  finally {
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    await page.viewport(viewport.width, viewport.height)
  }
})

Search.test('adds a result tag to the current search without losing its keyword, scope or filters', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click((await canvas.findAllByRole('button', { name: '筛选标签：海岸' }))[0]!)
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('coast'))
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/search/42?')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('keyword=')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('travel')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('type=2')
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('date=2026-10')
  await expect(canvas.getByLabelText('当前位置')).not.toHaveTextContent('page=2')
  const tags = await canvas.findByRole('button', { name: /^编辑标签：/ })
  await expect(tags).toHaveTextContent('旅行')
  await expect(tags).toHaveTextContent('海岸')
})

Search.test('shows a result location and opens its containing folder without losing search history', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const file = await canvas.findByRole('checkbox', { name: '选择 旅行照片-81.png' })
  const row = file.closest<HTMLElement>('[role="listitem"]')!
  await expect(await within(row).findByText(/旅行归档/)).toBeVisible()
  await userEvent.click(within(row).getByRole('button', { name: '打开所在文件夹：旅行照片-81.png' }))
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent(/\/drive\/(?:all\/)?42(?:\?|$)/))
  canvas.getByRole('button', { name: '后退一步' }).focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(canvas.getByRole('combobox', { name: '搜索文件' })).toBeVisible())
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('page=2')
  await expect(canvas.getByRole('checkbox', { name: '选择 旅行照片-81.png' })).toBeInTheDocument()
})

Search.test('keeps filename extensions visible on phones and opens file information from More in both layouts', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  const name = '旅行途中记录的山川湖海与城市街景-完整版-2026-10-2.png'
  try {
    await userEvent.click(await canvas.findByRole('button', { name: '1' }))
    await page.viewport(390, 844)
    for (const layout of ['列表', '卡片']) {
      const more = await canvas.findByRole('button', { name: `更多操作：${name}` })
      const row = more.closest<HTMLElement>('[role="listitem"]')!
      await expect(within(row).queryByRole('button', { name: /^查看完整名称/ })).not.toBeInTheDocument()
      const extension = within(row).getByText('.png', { exact: true })
      await expect(extension).toBeVisible()
      await expect(extension.getBoundingClientRect().right).toBeLessThanOrEqual(390)
      await page.elementLocator(row).hover()
      await page.elementLocator(more).click()
      await userEvent.click(await body.findByRole('menuitem', { name: '文件信息' }))
      const dialog = await body.findByRole('dialog', { name: '文件信息' })
      await waitFor(() => expect(within(dialog).getByText(name, { exact: true })).toBeVisible())
      await userEvent.click(within(dialog).getByRole('button', { name: /^关闭$/ }))
      await waitFor(() => expect(body.queryByRole('dialog', { name: '文件信息' })).not.toBeInTheDocument())
      if (layout === '列表') {
        await userEvent.click(canvas.getByRole('button', { name: '退出多选' }))
        await userEvent.click(canvas.getByRole('button', { name: '切换布局，当前列表' }))
      }
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

SearchEmpty.test('explains unmatched searches and reopens the current query for editing', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await waitFor(() => expect(canvas.getByText('没有找到匹配的文件')).toBeVisible())
  await expect(canvas.queryByText('暂无文件', { exact: true })).not.toBeInTheDocument()
  await expect(canvas.getByRole('status', { name: '搜索状态' })).toHaveTextContent('0 项结果')
  await userEvent.click(canvas.getByRole('button', { name: '修改搜索条件' }))
  await waitFor(() => expect(canvas.getByRole('region', { name: '搜索建议' })).toBeVisible())
  await expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument()
  await expect(canvas.getByRole('combobox', { name: '搜索文件' })).toHaveValue('未命中的文件')
})

SearchEmpty.test('keeps empty search recovery within a short landscape viewport', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(844, 390)
    const action = await within(canvasElement).findByRole('button', { name: '修改搜索条件' })
    await waitFor(() => expect(action).toBeVisible())
    await expect(action.getBoundingClientRect().bottom).toBeLessThanOrEqual(350)
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

SearchFilters.test('edits an incomplete filter draft instead of requesting an empty search', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await waitFor(() => expect(canvas.getByRole('button', { name: '移除标签：旅行' })).toBeVisible())
  await userEvent.click(canvas.getByRole('button', { name: '移除标签：旅行' }))
  const dialog = await canvas.findByRole('region', { name: '搜索建议' })
  await expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument()
  await expect(canvas.getByRole('combobox', { name: '搜索文件' })).toHaveValue('')
  await expect(within(dialog).queryByRole('button', { name: '移除标签：旅行' })).not.toBeInTheDocument()
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('tags=travel')
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 1 次')
})

SearchFilters.test('broadens the scope of an empty search while keeping the selected tags', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(await canvas.findByRole('button', { name: '搜索全部文件' }))
  await waitFor(() => expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/search/0?tags=travel'))
  await expect(canvas.getByRole('button', { name: '移除标签：旅行' })).toBeVisible()
  await expect(canvas.getByRole('button', { name: '修改搜索范围：全部文件' })).toBeVisible()
})

SearchError.test('offers retry and shows a result count only after recovery', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('button', { name: '重试搜索' })).toBeVisible())
  await expect(canvas.getByRole('status', { name: '搜索状态' })).toHaveTextContent('搜索未完成')
  await userEvent.click(canvas.getByRole('button', { name: '重试搜索' }))
  await waitFor(() => expect(canvas.getByRole('status', { name: '搜索状态' })).toHaveTextContent(/共\s*83\s*项/))
  await expect(canvas.getByRole('checkbox', { name: '选择 旅行照片-1.png' })).toBeInTheDocument()
})

SearchLoading.test('announces searching without showing a zero count or an empty state', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('status', { name: '搜索状态' })).toHaveTextContent('正在搜索'))
  await expect(canvas.queryByText('暂无文件', { exact: true })).not.toBeInTheDocument()
  await expect(canvas.queryByText('0 项结果', { exact: true })).not.toBeInTheDocument()
})

SearchIncomplete.test('explains incomplete search criteria without offering a futile retry or sending a request', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByText('请补充搜索关键词，或选择标签、创建日期后搜索')).toBeVisible())
  await expect(canvas.queryByRole('button', { name: '重试搜索' })).not.toBeInTheDocument()
  await expect(canvas.getByRole('button', { name: '修改搜索条件' })).toBeVisible()
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 0 次')
})

SearchLong.test('keeps long queries and filter actions inside narrow screens and preserves the full editable query', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  try {
    for (const width of [320, 390]) {
      await page.viewport(width, 844)
      const edit = await canvas.findByRole('combobox', { name: '搜索文件' })
      const conditions = canvas.getByLabelText('搜索条件')
      await waitFor(() => expect(edit).toBeVisible())
      await expect(edit.getBoundingClientRect().right).toBeLessThanOrEqual(width)
      await expect(conditions.scrollWidth).toBeLessThanOrEqual(conditions.clientWidth)
      await expect(canvas.getByRole('button', { name: '筛选，已应用 3 项' })).toBeVisible()
      await expect(canvas.getByRole('status', { name: '搜索状态' })).toBeVisible()
    }
    await userEvent.click(canvas.getByRole('combobox', { name: '搜索文件' }))
    const dialog = await canvas.findByRole('region', { name: '搜索建议' })
    await expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument()
    await expect(canvas.getByRole('combobox', { name: '搜索文件' })).toHaveValue('旅行途中记录的山川湖海与城市街景'.repeat(4))
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '移除创建日期：2026-10' })).toBeVisible())
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Navigation.test('opens file attributes from the context menu and action bar and hides the action for multiple selections', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
  const row = canvas.getByText('A-文件-1.png').closest<HTMLElement>('[role="listitem"]')!
  await userEvent.pointer({ target: row, keys: '[MouseRight]' })
  await userEvent.click(await screen.findByRole('menuitem', { name: '文件信息' }))
  const info = await screen.findByRole('dialog', { name: '文件信息' })
  await waitFor(() => expect(within(info).getByText('A-文件-1.png')).toBeVisible())
  await expect(within(info).getByText('a-0', { exact: true })).toBeVisible()
  await userEvent.click(within(info).getByRole('button', { name: /^关闭$/ }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '文件信息' })).not.toBeInTheDocument())
  await userEvent.click(canvas.getByRole('button', { name: '文件信息' }))
  const reopened = await screen.findByRole('dialog', { name: '文件信息' })
  await waitFor(() => expect(within(reopened).getByText('a-0', { exact: true })).toBeVisible())
  await userEvent.click(within(reopened).getByRole('button', { name: /^关闭$/ }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '文件信息' })).not.toBeInTheDocument())
  const second = canvas.getByText('A-文件-2.png').closest<HTMLElement>('[role="listitem"]')!
  await userEvent.click(within(second).getByRole('checkbox'))
  await expect(canvas.queryByRole('button', { name: '文件信息' })).not.toBeInTheDocument()
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 1 次')
})

Navigation.test('distinguishes filtered results from an empty folder and clears the desktop filter', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
  await userEvent.click(canvas.getByRole('button', { name: '筛选，当前全部类型' }))
  await userEvent.click(await screen.findByRole('radio', { name: '图片' }))
  await expect(await canvas.findByText('没有符合条件的文件')).toBeVisible()
  await expect(canvas.queryByText('暂无文件')).not.toBeInTheDocument()
  const clear = canvas.getByRole('button', { name: '清除筛选' })
  clear.focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(canvas.getByText('A-文件-1.png')).toBeVisible())
  await expect(canvas.getByLabelText('当前位置')).toHaveTextContent('/drive/a')
  await expect(canvas.getByRole('button', { name: '筛选，当前全部类型' })).toBeVisible()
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
    await userEvent.click(within(dialog).getByRole('button', { name: '筛选，当前全部类型' }))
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

Navigation.test('opens the file browser without a tooltip and preserves keyboard and hover help', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const opener = await canvas.findByRole('button', { name: '选择移动目录' })
  await userEvent.click(opener)
  const dialog = await screen.findByRole('dialog', { name: '移动到' })
  const browser = within(dialog)
  await waitFor(() => expect(dialog).toHaveAttribute('data-ui-modal-state', 'open'))
  await expect(browser.getByRole('heading', { name: '移动到' })).toHaveFocus()
  await expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

  const back = browser.getByRole('button', { name: '返回上级目录' })
  await userEvent.hover(back)
  await expect(await screen.findByRole('tooltip')).toHaveTextContent('返回上级目录')
  await userEvent.unhover(back)
  await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())

  await userEvent.tab()
  await expect(back).toHaveFocus()
  await expect(await screen.findByRole('tooltip')).toHaveTextContent('返回上级目录')
  await userEvent.keyboard('{Escape}')
  await expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  await expect(dialog).toBeVisible()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '移动到' })).not.toBeInTheDocument())
  await expect(opener).toHaveFocus()
})

Navigation.test('keeps file browser header and footer controls reachable on desktop and narrow screens', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  try {
    await canvas.findByText('A-文件-1.png')
    for (const width of [1280, 320]) {
      await page.viewport(width, 800)
      await userEvent.click(canvas.getByRole('button', { name: '选择移动目录' }))
      const dialog = await screen.findByRole('dialog', { name: '移动到' })
      await waitFor(() => expect(dialog).toHaveAttribute('data-ui-modal-state', 'open'))
      await waitFor(() => expect(within(dialog).getByText('A-目录-1')).toBeVisible())
      const path = dialog.querySelector<HTMLElement>('[data-file-browser-path]')!
      const pagination = dialog.querySelector<HTMLElement>('[data-file-browser-pagination]')!
      const toolbar = within(dialog.querySelector<HTMLElement>('[data-file-browser-toolbar]')!)
      await expect(toolbar.queryByRole('button', { name: /每页数量/ })).not.toBeInTheDocument()
      await expect(within(dialog).getByRole('combobox', { name: '每页数量' })).toBeVisible()
      const cancel = within(dialog).getByRole('button', { name: '取消' })
      const confirm = within(dialog).getByRole('button', { name: '移动到此目录' })
      await waitFor(async () => {
        for (const control of [path, pagination, cancel, confirm, toolbar.getByRole('button', { name: '搜索' })]) {
          await expect(control).toBeVisible()
          const box = control.getBoundingClientRect()
          await expect(box.left).toBeGreaterThanOrEqual(0)
          await expect(box.right).toBeLessThanOrEqual(width)
          await expect(box.top).toBeGreaterThanOrEqual(0)
          await expect(box.bottom).toBeLessThanOrEqual(800)
        }
        const start = cancel.getBoundingClientRect()
        const end = confirm.getBoundingClientRect()
        const pages = pagination.getBoundingClientRect()
        await expect(start.right).toBeLessThanOrEqual(end.left)
        if (width === 1280)
          await expect((start.left + end.right) / 2).toBeGreaterThan(width / 2)
        await expect(pages.right <= start.left || pages.bottom <= start.top).toBe(true)
      })
      await expect(path).toHaveTextContent('目录 A')
      await expect(confirm).toBeEnabled()
      if (width === 320) {
        const more = await toolbar.findByRole('button', { name: '更多操作' })
        await expect(more).toBeVisible()
        await expect(more.getBoundingClientRect().right).toBeLessThanOrEqual(width)
        await userEvent.click(more)
        const tools = await screen.findByRole('dialog', { name: '目录操作' })
        await waitFor(() => expect(within(tools).getByRole('button', { name: '关闭目录操作' })).toBeVisible())
        await expect(within(tools).queryByText('每页数量')).not.toBeInTheDocument()
        await userEvent.click(within(tools).getByRole('button', { name: '关闭目录操作' }))
        await waitFor(() => expect(screen.queryByRole('dialog', { name: '目录操作' })).not.toBeInTheDocument())
      }
      await userEvent.click(toolbar.getByRole('button', { name: '搜索' }))
      const search = toolbar.getByRole('textbox', { name: '搜索目录' })
      const collapse = toolbar.getByRole('button', { name: '取消' })
      await waitFor(async () => {
        await expect(search).toBeVisible()
        await expect(search).toHaveFocus()
        await expect(search.getBoundingClientRect().left).toBeGreaterThanOrEqual(0)
        await expect(collapse.getBoundingClientRect().right).toBeLessThanOrEqual(width)
      })
      await userEvent.click(collapse)
      await waitFor(() => expect(toolbar.queryByRole('textbox', { name: '搜索目录' })).not.toBeInTheDocument())
      await expect(toolbar.getByRole('button', { name: width === 320 ? '更多操作' : '新建文件夹' })).toBeVisible()
      await expect(path).toHaveTextContent('目录 A')
      await userEvent.click(within(dialog).getByRole('button', { name: '下一页' }))
      await waitFor(() => expect(within(dialog).getByText('A-目录-81')).toBeVisible())
      if (width === 320)
        await expect(within(pagination).getByRole('textbox', { name: '跳转到页码' })).toHaveAttribute('placeholder', '2/2')
      else
        await expect(within(pagination).getByRole('button', { current: 'page' })).toHaveTextContent('2')
      await userEvent.click(width === 320 ? confirm : cancel)
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '移动到' })).not.toBeInTheDocument())
    }
    await expect(canvas.getByLabelText('场景错误')).toHaveTextContent('无错误')
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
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
  const inspect = await screen.findByRole('menuitem', { name: '文件信息' })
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
  await waitFor(() => expect(within(dialog).getByText('A-目录-81')).toBeVisible())
  const first = dialog.querySelector<HTMLElement>('[data-app-file-browser-active="true"]')!
  const scroll = first.querySelector<HTMLElement>('[data-file-browser-scroll]')!
  scroll.scrollTop = scroll.scrollHeight
  scroll.dispatchEvent(new Event('scroll'))
  await waitFor(() => expect(within(first).getByText('A-目录-160')).toBeVisible())
  await expect(scroll.scrollTop).toBeGreaterThan(100)
  const position = scroll.scrollTop
  const folder = within(first).getByText('A-目录-160').closest('[role="listitem"]')
  await userEvent.click(within(first).getByText('A-目录-160'))
  await waitFor(() => expect(within(dialog).getByText('B-目录-1')).toBeVisible())
  const second = dialog.querySelector<HTMLElement>('[data-app-file-browser-active="true"]')!
  const child = within(second).getByText('B-目录-1').closest<HTMLElement>('[role="listitem"]')!
  await expect(second.querySelector('[data-file-browser-path]')).toHaveTextContent('目录 B')
  await expect(canvas.getByLabelText('列表请求次数')).toHaveTextContent('列表请求 4 次')
  await expect(first).toHaveAttribute('inert')
  // 保留节点供后退恢复，但浏览器应跳过失活页面的内容渲染。
  await expect(folder!.checkVisibility()).toBe(false)
  await expect(dialog.querySelector('[data-file-browser-pagination] [aria-current="page"]')).toHaveTextContent('1')

  await userEvent.click(within(second).getByRole('button', { name: '后退' }))
  await waitFor(() => expect(first).toHaveAttribute('data-app-file-browser-active', 'true'))
  await nextTick()
  for (let frame = 0; frame < 3; frame++) {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    await expect(dialog.querySelector('[data-app-file-browser-active="true"]')).toBe(first)
    await expect(scroll.scrollTop).toBe(position)
    await expect(within(first).getByText('A-目录-160').closest('[role="listitem"]')).toBe(folder)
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
  await expect(row!.checkVisibility()).toBe(false)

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

async function refreshAtWidths(canvasElement: HTMLElement) {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  try {
    for (const width of [390, 1280]) {
      await page.viewport(width, 800)
      const refresh = await canvas.findByRole('button', { name: /^刷新(?:回收站)?$/ })
      await waitFor(() => expect(refresh).toBeVisible())
      await waitFor(() => expect(refresh).toBeEnabled())
      const requests = canvas.getByLabelText('列表请求次数').textContent
      await userEvent.click(refresh)
      await waitFor(() => expect(canvas.getByLabelText('列表请求次数').textContent).not.toBe(requests))
      await waitFor(() => expect(refresh).toBeEnabled())
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
}

AllFiles.test('refresh is directly available on narrow and wide screens', async ({ canvasElement }) => refreshAtWidths(canvasElement))
Starred.test('refresh is directly available on narrow and wide screens', async ({ canvasElement }) => refreshAtWidths(canvasElement))
Trash.test('refresh is directly available on narrow and wide screens', async ({ canvasElement }) => refreshAtWidths(canvasElement))

Navigation.test('file browser refresh is directly available on a narrow screen', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  try {
    await page.viewport(390, 800)
    await userEvent.click(await canvas.findByRole('button', { name: '选择移动目录' }))
    const dialog = within(await within(document.body).findByRole('dialog', { name: '移动到' }))
    const refresh = await dialog.findByRole('button', { name: '刷新' })
    await waitFor(() => expect(refresh).toBeVisible())
    await waitFor(() => expect(refresh).toBeEnabled())
    const requests = canvas.getByLabelText('列表请求次数').textContent
    await userEvent.click(refresh)
    await waitFor(() => expect(canvas.getByLabelText('列表请求次数').textContent).not.toBe(requests))
    await userEvent.click(dialog.getByRole('button', { name: /^取消$/ }))
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Navigation.test('uses shared page size and infinite loading in the directory picker with retry', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await canvas.findByText('A-文件-1.png')
  function save(key: string, value: string) {
    localStorage.setItem(key, value)
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: value, storageArea: localStorage }))
  }
  save('115Master_file_page_size', '30')
  save('115Master_drive_list_load_mode', 'infinite')
  await nextTick()
  const original = drive115.file.getFilesWithFallback
  let fail = true
  drive115.file.getFilesWithFallback = async (params, signal) => {
    if (params.nf === '1' && params.offset === 30 && fail) {
      fail = false
      throw new Error('目录加载失败')
    }
    return original(params, signal)
  }
  try {
    await userEvent.click(canvas.getByRole('button', { name: '选择移动目录' }))
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '移动到' })
    const view = dialog.querySelector<HTMLElement>('[data-app-file-browser-active="true"]')!
    await waitFor(() => expect(within(view).getByText('A-目录-1')).toBeVisible())
    await expect(dialog.querySelector('[data-file-browser-pagination]')).toBeNull()
    await expect(within(view).queryByRole('button', { name: /每页数量/ })).not.toBeInTheDocument()
    const scroll = view.querySelector<HTMLElement>('[data-file-browser-scroll]')!
    scroll.scrollTop = scroll.scrollHeight
    scroll.dispatchEvent(new Event('scroll'))
    const retry = await within(view).findByRole('button', { name: '加载失败，点击重试' })
    await userEvent.click(retry)
    await waitFor(() => expect(Number(view.querySelector('[data-file-list-total]')?.getAttribute('data-file-list-total'))).toBeGreaterThanOrEqual(60))
    scroll.scrollTop = 0
    scroll.dispatchEvent(new Event('scroll'))
    await waitFor(() => expect(within(view).getByText('A-目录-1')).toBeVisible())
    save('115Master_file_page_size', '50')
    save('115Master_drive_list_load_mode', 'pagination')
    await waitFor(() => expect(dialog.querySelector('[data-file-browser-pagination]')).not.toBeNull())
    await waitFor(() => expect(view.querySelector('[data-file-list-sentinel]')).toBeNull())
    await expect(within(view).queryByRole('button', { name: /每页数量/ })).not.toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: '取消' }))
  }
  finally {
    drive115.file.getFilesWithFallback = original
  }
})
