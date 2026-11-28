// @vitest-environment jsdom

import type { VNodeChild } from 'vue'
import { Buffer } from 'node:buffer'
import { DndRoot, ModalHost, PopupHost } from '@115master/ui'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick } from 'vue'
import DriveHistoryHost from '@/app/DriveHistoryHost'
import { appModal } from '@/app/modal'
import { router } from '@/app/router'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import { uploads } from '@/uploads/runtime'

const api = vi.hoisted(() => ({
  getShortcuts: vi.fn(),
  getLabels: vi.fn(),
  addLabels: vi.fn(),
  getRbList: vi.fn(),
  getFilesIndexInfo: vi.fn(),
  topFiles: vi.fn(),
  starFiles: vi.fn(),
  getFilesWithFallback: vi.fn(),
  getFiles: vi.fn(),
  account: vi.fn(),
  addFolder: vi.fn(),
  batchRenameFiles: vi.fn(),
  moveFiles: vi.fn(),
  getFilesMoveProgress: vi.fn(),
  getMoveTargets: vi.fn(),
  deleteFiles: vi.fn(),
  searchFiles: vi.fn(),
  getOfflineDownloadPath: vi.fn(),
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: { file: api, tag: { getLabels: api.getLabels, addLabels: api.addLabels }, upload: { account: api.account }, offline: { getOfflineDownloadPath: api.getOfflineDownloadPath } },
}))

const databases = vi.hoisted(() => new Map<string, Map<string, unknown>>())
vi.mock('localforage', async (original) => {
  const source = await original<{ default: typeof import('localforage') }>()
  return {
    default: {
      ...source.default,
      createInstance(options: Parameters<typeof source.default.createInstance>[0]) {
        if (options.name !== '115master-uploads' && options.name !== '115master-upload-sources')
          return source.default.createInstance(options)
        const values = new Map<string, unknown>()
        databases.set(options.name, values)
        return {
          getItem: async (key: string) => structuredClone(values.get(key) ?? null),
          setItem: async (key: string, value: unknown) => {
            values.set(key, structuredClone(value))
            return value
          },
          removeItem: async (key: string) => {
            values.delete(key)
          },
        }
      },
    },
  }
})

vi.mock('@/utils/actressFaceDB', () => ({
  actressFaceDB: { init: vi.fn(), findActress: vi.fn() },
}))

vi.mock('$', async original => ({
  ...await original<typeof import('$')>(),
  GM_getValue: vi.fn(),
  GM_setValue: vi.fn(),
}))

vi.mock('assjs', () => ({ default: vi.fn() }))

const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
  vi.resetAllMocks()
  databases.forEach(values => values.clear())
  localStorage.clear()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.stubGlobal('scrollTo', vi.fn())
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
    configurable: true,
    value(this: HTMLElement, options: ScrollToOptions) {
      this.scrollTop = options.top ?? 0
    },
  })
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => document.documentElement })
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(100)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, top: 0, left: 0, right: 1024, bottom: 100, width: 1024, height: 100, toJSON: () => ({}) })
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width') || query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  api.getShortcuts.mockResolvedValue({
    state: true,
    data: { list: [{ file_id: '42', file_name: '旅行资料', sort: '1' }] },
  })
  api.getLabels.mockResolvedValue({
    state: true,
    data: { list: [{ id: '7', name: '待整理', color: '#FF0000', sort: '1' }] },
  })
  api.getRbList.mockResolvedValue({ state: true, data: [], count: '0', rb_pass: 1 })
  api.getFilesIndexInfo.mockResolvedValue({ state: true, data: {} })
  api.getFilesWithFallback.mockResolvedValue({ state: true, data: [], count: 0, path: [] })
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open')
  }
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mount(path = '/drive/trash', content?: VNodeChild, expectedTagContent: string | null = '待整理') {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(DndRoot, null, {
        default: () => h(ModalHost, { service: appModal }, { default: () => [h(DriveHistoryHost), content] }),
      }),
    }),
  })
  app.use(createPinia())
  app.use(router)
  apps.push(app)
  await router.push(path)
  await router.isReady()
  app.mount(root)

  await vi.waitFor(() => {
    expect(root.querySelector('nav[aria-label="快捷入口"]')?.textContent ?? '').toContain('旅行资料')
    if (expectedTagContent !== null)
      expect(root.querySelector('nav[aria-label="标签"]')?.textContent ?? '').toContain(expectedTagContent)
  })
  return root
}

it.each(['/drive/trash', '/tags', '/drive/0'])('直接打开 %s 时，侧栏加载并显示快捷入口和标签', async (path) => {
  const root = await mount(path)

  root.querySelector<HTMLButtonElement>('button[aria-label="打开菜单"]')!.click()
  await vi.waitFor(() => {
    const menu = document.querySelector('[data-ui-mobile-sider]')
    expect(menu?.querySelector('nav[aria-label="快捷入口"]')?.textContent ?? '').toContain('旅行资料')
    expect(menu?.querySelector('nav[aria-label="标签"]')?.textContent ?? '').toContain('待整理')
  })
  expect(api.getShortcuts).toHaveBeenCalledTimes(1)
  expect(api.getLabels).toHaveBeenCalledTimes(1)
})

it('切换文件夹时保留侧栏节点和滚动位置', async () => {
  const root = await mount('/drive/0')
  const sider = root.querySelector<HTMLElement>('[role="region"][aria-label="快捷入口和标签"]')!
  sider.scrollTop = 120
  await router.push('/drive/42')
  expect(root.querySelector('[role="region"][aria-label="快捷入口和标签"]')).toBe(sider)
  expect(sider.scrollTop).toBe(120)
})

it('翻页请求期间保持分页器可见，返回后更新页码', async () => {
  localStorage.setItem('115Master_file_page_size', '1')
  const result = { state: true, data: [], count: 3, path: [] }
  let resolvePage!: (value: typeof result) => void
  api.getFilesWithFallback.mockResolvedValueOnce(result).mockImplementationOnce(() => new Promise((resolve) => {
    resolvePage = resolve
  }))
  const root = await mount('/drive/0')
  const dock = () => root.querySelector<HTMLElement>('[data-app-drive-active="true"] [data-app-drive-bottom]')
  await vi.waitFor(() => expect(dock()?.dataset.appDriveBottom).toBe('pagination'))
  const pagination = dock()!.querySelector('[data-ui-pagination]')
  dock()!.querySelector<HTMLButtonElement>('button[aria-label="下一页"]')!.click()
  await vi.waitFor(() => expect(api.getFilesWithFallback).toHaveBeenCalledTimes(2))
  expect(dock()?.dataset.appDriveBottom).toBe('pagination')
  expect(dock()?.querySelector('[data-ui-pagination]')).toBe(pagination)
  resolvePage(result)
  await vi.waitFor(() => expect(root.querySelector('[aria-label="文件内容"]')?.getAttribute('aria-busy')).toBe('false'))
  await vi.waitFor(() => expect(dock()?.querySelector('[aria-current="page"]')?.textContent).toBe('2'))
})

it('文件列表切换每页数量回到首页并保存偏好，单页仍可改回', async () => {
  api.getFilesWithFallback.mockResolvedValue({ state: true, data: [], count: 45, path: [] })
  const root = await mount('/drive/0?page=2')
  const select = () => root.querySelector<HTMLSelectElement>('[data-app-drive-active="true"] select[aria-label="每页数量"]')
  await vi.waitFor(() => expect(select()?.value).toBe('30'))
  expect(api.getFilesWithFallback).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 30, limit: 30 }), expect.anything())
  select()!.value = '50'
  select()!.dispatchEvent(new Event('change', { bubbles: true }))
  await vi.waitFor(() => expect(api.getFilesWithFallback).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0, limit: 50 }), expect.anything()))
  await vi.waitFor(() => expect(localStorage.getItem('115Master_file_page_size')).toBe('50'))
  await vi.waitFor(() => expect(router.currentRoute.value.query.page).toBeUndefined())
  await vi.waitFor(() => expect(select()?.value).toBe('50'))
  select()!.value = '30'
  select()!.dispatchEvent(new Event('change', { bubbles: true }))
  await vi.waitFor(() => expect(api.getFilesWithFallback).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0, limit: 30 }), expect.anything()))
  await vi.waitFor(() => expect(localStorage.getItem('115Master_file_page_size')).toBe('30'))
})

it('搜索结果翻页期间保持分页器可见', async () => {
  localStorage.setItem('115Master_file_page_size', '1')
  const result = { state: true, data: [], count: 3, path: [] }
  let resolvePage!: (value: typeof result) => void
  api.searchFiles.mockResolvedValueOnce(result).mockImplementationOnce(() => new Promise((resolve) => {
    resolvePage = resolve
  }))
  const root = await mount('/drive/search/0?keyword=旅行')
  const dock = () => root.querySelector<HTMLElement>('[data-app-drive-active="true"] [data-app-drive-bottom]')
  await vi.waitFor(() => expect(dock()?.dataset.appDriveBottom).toBe('pagination'))
  const pagination = dock()!.querySelector('[data-ui-pagination]')
  dock()!.querySelector<HTMLButtonElement>('button[aria-label="下一页"]')!.click()
  await vi.waitFor(() => expect(resolvePage).toBeDefined())
  expect(dock()?.dataset.appDriveBottom).toBe('pagination')
  expect(dock()?.querySelector('[data-ui-pagination]')).toBe(pagination)
  resolvePage(result)
  await vi.waitFor(() => expect(root.querySelector('[aria-label="文件内容"]')?.getAttribute('aria-busy')).toBe('false'))
  expect(dock()?.querySelector('[aria-current="page"]')?.textContent).toBe('2')
})

it('侧栏分组可独立折叠，切换路由和重新挂载后保留选择', async () => {
  const root = await mount('/drive/0')
  const region = root.querySelector<HTMLElement>('[role="region"][aria-label="快捷入口和标签"]')!
  const shortcuts = region.querySelector<HTMLButtonElement>('button[aria-label="快捷入口"]')
  const tags = region.querySelector<HTMLButtonElement>('button[aria-label="标签"]')
  expect(shortcuts).not.toBeNull()
  expect(tags).not.toBeNull()
  expect(shortcuts!.getAttribute('aria-expanded')).toBe('true')
  expect(tags!.getAttribute('aria-expanded')).toBe('true')
  expect(shortcuts!.textContent).not.toMatch(/\d/)
  expect(tags!.textContent).toBe('标签')
  shortcuts!.click()
  await nextTick()
  expect(shortcuts!.getAttribute('aria-expanded')).toBe('false')
  expect(document.getElementById(shortcuts!.getAttribute('aria-controls')!)!.hidden).toBe(true)
  expect(tags!.getAttribute('aria-expanded')).toBe('true')
  expect(shortcuts!.textContent).toBe('快捷入口')

  await router.push('/drive/star')
  expect(shortcuts!.getAttribute('aria-expanded')).toBe('false')
  apps.pop()!.unmount()
  root.remove()
  const remounted = await mount('/drive/0')
  await vi.waitFor(() => {
    const group = remounted.querySelector<HTMLButtonElement>('button[aria-label="快捷入口"]')
    expect(group?.getAttribute('aria-expanded')).toBe('false')
    expect(group?.textContent).toBe('快捷入口')
  })
})

it('侧栏折叠状态在桌面和移动抽屉之间同步', async () => {
  const root = await mount('/drive/0')
  root.querySelector<HTMLButtonElement>('button[aria-label="标签"]')!.click()
  root.querySelector<HTMLButtonElement>('button[aria-label="打开菜单"]')!.click()
  await vi.waitFor(() => {
    const group = document.querySelector('[data-ui-mobile-sider] button[aria-label="标签"]')
    expect(group?.getAttribute('aria-expanded')).toBe('false')
  })
})

it('空标签分组仍可展开，并从列表底部创建第一个标签', async () => {
  api.getLabels.mockResolvedValue({ state: true, data: { list: [] } })
  api.addLabels.mockResolvedValue({
    state: true,
    data: [{ id: '8', name: '第一个标签', color: '#000000', sort: '1' }],
  })
  const root = await mount('/drive/0', undefined, null)
  const tags = root.querySelector<HTMLElement>('nav[aria-label="标签"]')
  expect(tags).not.toBeNull()
  const toggle = tags!.querySelector<HTMLButtonElement>('button[aria-label="标签"]')!
  const create = tags!.querySelector<HTMLButtonElement>('button[aria-label="新建标签"]')!
  const panel = document.getElementById(toggle.getAttribute('aria-controls')!)!
  expect(panel.contains(create)).toBe(true)
  toggle.click()
  await nextTick()
  expect(panel.hidden).toBe(true)
  toggle.click()
  await nextTick()
  expect(panel.hidden).toBe(false)
  create.click()

  await vi.waitFor(() => expect(document.querySelector('dialog[open] input')).not.toBeNull())
  const input = document.querySelector<HTMLInputElement>('dialog[open] input')!
  const dialog = input.closest('dialog')!
  input.value = '第一个标签'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  ;[...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '创建')!.click()
  await vi.waitFor(() => {
    expect(tags!.querySelector('a')?.textContent).toContain('第一个标签')
  })
})

it.each([
  ['/drive/42', '旅行资料'],
  ['/drive?tags=7', '待整理'],
])('打开 %s 时侧栏只有一个当前位置', async (path, name) => {
  api.getFiles.mockResolvedValue({ state: true, data: [], count: 0, path: [] })
  api.searchFiles.mockResolvedValue({ state: true, data: [], count: 0, path: [] })
  const root = await mount(path)
  const region = root.querySelector('[role="region"][aria-label="快捷入口和标签"]')!
  const sidebar = region.parentElement!
  await vi.waitFor(() => {
    const current = sidebar.querySelectorAll('a[aria-current="page"]')
    expect(current).toHaveLength(1)
    expect(current[0]!.textContent).toContain(name)
  })
})

it('从子目录后退时直接显示原列表节点和滚动位置，不重新请求', async () => {
  api.getFilesWithFallback.mockImplementation(params => Promise.resolve({
    state: true,
    data: [{ fc: 0, cid: params.cid === '0' ? '42' : '99', pid: params.cid, n: params.cid === '0' ? '原目录' : '子目录', s: 0, t: 0 }],
    count: 1,
    path: [],
  }))
  const root = await mount('/drive/0')
  await vi.waitFor(() => expect(root.querySelector('[role="listitem"]')?.textContent).toContain('原目录'))
  const item = root.querySelector('[role="listitem"]')!
  const view = root.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
  const scroll = view.querySelector<HTMLElement>('[data-app-drive-scroll]')!
  scroll.scrollTop = 120
  await router.push('/drive/42')
  await vi.waitFor(() => expect(root.textContent).toContain('子目录'))
  const requested = api.getFilesWithFallback.mock.calls.length
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/0'))
  await nextTick()
  expect(root.querySelector('[role="listitem"]')).toBe(item)
  expect(root.querySelector('[data-app-drive-active="true"]')).toBe(view)
  expect(view.querySelector('[data-app-drive-scroll]')).toBe(scroll)
  expect(scroll.scrollTop).toBe(120)
  expect(api.getFilesWithFallback).toHaveBeenCalledTimes(requested)
})

it('目录失活与恢复时保留重命名按钮节点，失活期间阻止触发重命名', async () => {
  api.getFilesWithFallback.mockImplementation(params => Promise.resolve({
    state: true,
    data: [{ fc: 0, cid: params.cid === '0' ? '42' : '99', pid: params.cid, n: params.cid === '0' ? '原目录' : '子目录', s: 0, t: 0 }],
    count: 1,
    path: [],
  }))
  const root = await mount('/drive/0')
  await vi.waitFor(() => expect(root.querySelector('[role="listitem"]')?.textContent).toContain('原目录'))
  const scroll = root.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
  const item = scroll.querySelector('[role="listitem"]')!
  const renameButton = item.querySelector<HTMLButtonElement>('button[aria-label="重命名：原目录"]')!
  expect(renameButton).not.toBeNull()

  await router.push('/drive/42')
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"]')?.textContent).toContain('子目录'))
  expect(scroll.getAttribute('data-app-drive-active')).toBe('false')
  expect(item.querySelector('button[aria-label="重命名：原目录"]')).toBe(renameButton)

  renameButton.click()
  await nextTick()
  expect(document.querySelector('dialog[aria-label^="重命名"][open]')).toBeNull()

  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/0'))
  await nextTick()
  expect(scroll.getAttribute('data-app-drive-active')).toBe('true')
  expect(item.querySelector('button[aria-label="重命名：原目录"]')).toBe(renameButton)

  renameButton.click()
  await vi.waitFor(() => expect(document.querySelector('dialog[aria-label="重命名文件夹"][open]')).not.toBeNull())
  appModal.closeAll()
  await nextTick()
})

it('子目录文件提到上级后，后退直接显示已更新的父目录并保留节点和滚动位置', async () => {
  api.getFilesWithFallback.mockImplementation(params => Promise.resolve({
    state: true,
    data: params.cid === '0'
      ? [{ fc: 0, cid: '42', pid: '0', n: '子目录', s: 0, t: 0 }]
      : [{ fc: 1, fid: '99', cid: '42', n: '待移动.txt', ico: 'txt', s: 1, t: 0 }],
    count: 1,
    path: params.cid === '0' ? [{ cid: '0', name: '根目录' }] : [{ cid: '0', name: '根目录' }, { cid: '42', name: '子目录' }],
  }))
  api.moveFiles.mockResolvedValue({ state: true })
  api.getFilesMoveProgress.mockResolvedValue({ progress: 100 })
  const root = await mount('/drive/0')
  await vi.waitFor(() => expect(root.querySelector('[role="listitem"]')?.textContent).toContain('子目录'))
  const parent = root.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
  const scroll = parent.querySelector<HTMLElement>('[data-app-drive-scroll]')!
  const item = parent.querySelector('[role="listitem"]')!
  scroll.scrollTop = 120
  await router.push('/drive/42')
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"] [role="listitem"]')?.textContent).toContain('待移动.txt'))
  const menu = await contextmenu(root.querySelector('[data-app-drive-active="true"] [role="listitem"]')!, '文件操作')
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="improve"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('dialog input[type="checkbox"]')).not.toBeNull())
  const checkbox = document.querySelector<HTMLInputElement>('dialog input[type="checkbox"]')!
  checkbox.click()
  await nextTick()
  ;[...checkbox.closest('dialog')!.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '确认')!.click()
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"] [data-file-list-empty]')).not.toBeNull())
  expect(api.moveFiles).toHaveBeenCalledWith(expect.objectContaining({ 'pid': '0', 'fid[0]': '99' }))
  const requested = api.getFilesWithFallback.mock.calls.length
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/0'))
  await nextTick()
  expect(root.querySelector('[data-app-drive-active="true"]')).toBe(parent)
  expect(parent.querySelector('[role="listitem"]')).toBe(item)
  expect(scroll.scrollTop).toBe(120)
  expect(api.getFilesWithFallback).toHaveBeenCalledTimes(requested)
  expect(parent.textContent).toContain('待移动.txt')
})

it('移动成功但父目录分页校正失败时仍移除源文件，后退保留父目录原页面', async () => {
  let moved = false
  api.getFilesWithFallback.mockImplementation((params) => {
    if (params.cid === '0' && moved)
      return Promise.resolve({ state: false, message: '目标目录暂时不可读' })
    return Promise.resolve({
      state: true,
      data: params.cid === '0'
        ? [{ fc: 0, cid: '42', pid: '0', n: '子目录', s: 0, t: 0 }]
        : [{ fc: 1, fid: '99', cid: '42', n: '待移动.txt', ico: 'txt', s: 1, t: 0 }],
      count: params.cid === '0' ? 2 : 1,
      path: params.cid === '0' ? [{ cid: '0', name: '根目录' }] : [{ cid: '0', name: '根目录' }, { cid: '42', name: '子目录' }],
    })
  })
  api.moveFiles.mockImplementation(async () => {
    moved = true
    return { state: true }
  })
  api.getFilesMoveProgress.mockResolvedValue({ progress: 100 })
  const root = await mount('/drive/0')
  await vi.waitFor(() => expect(root.querySelector('[role="listitem"]')?.textContent).toContain('子目录'))
  const parent = root.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
  const scroll = parent.querySelector<HTMLElement>('[data-app-drive-scroll]')!
  const item = parent.querySelector('[role="listitem"]')!
  scroll.scrollTop = 120
  await router.push('/drive/42')
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"] [role="listitem"]')?.textContent).toContain('待移动.txt'))
  const menu = await contextmenu(root.querySelector('[data-app-drive-active="true"] [role="listitem"]')!, '文件操作')
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="improve"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('dialog input[type="checkbox"]')).not.toBeNull())
  const checkbox = document.querySelector<HTMLInputElement>('dialog input[type="checkbox"]')!
  checkbox.click()
  await nextTick()
  ;[...checkbox.closest('dialog')!.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '确认')!.click()
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"] [data-file-list-empty]')).not.toBeNull())
  expect(api.moveFiles).toHaveBeenCalledWith(expect.objectContaining({ 'pid': '0', 'fid[0]': '99' }))
  expect(api.getFilesWithFallback.mock.calls.filter(([params]) => params.cid === '0')).toHaveLength(2)
  expect(document.body.textContent).not.toContain('移动超时')
  const requested = api.getFilesWithFallback.mock.calls.length
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/0'))
  await nextTick()
  expect(root.querySelector('[data-app-drive-active="true"]')).toBe(parent)
  expect(parent.querySelector('[role="listitem"]')).toBe(item)
  expect(scroll.scrollTop).toBe(120)
  expect(api.getFilesWithFallback).toHaveBeenCalledTimes(requested)
})

it('文件列表点击重命名按钮后保存新文件名', async () => {
  api.getFilesWithFallback.mockResolvedValue({
    state: true,
    data: [{ fc: 1, fid: 'file', cid: '42', n: '旧文件.txt', ico: 'txt', s: 1, t: 0 }],
    count: 1,
    path: [{ cid: '0', name: '根目录' }, { cid: '42', name: '父目录' }],
  })
  api.batchRenameFiles.mockResolvedValue({ state: true })
  const root = await mount('/drive/42')
  await vi.waitFor(() => expect(root.querySelector('[title="旧文件.txt"]')).not.toBeNull())
  root.querySelector<HTMLButtonElement>('button[aria-label="重命名：旧文件.txt"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('dialog[aria-label="重命名"][open] textarea')).not.toBeNull())
  const dialog = document.querySelector('dialog[aria-label="重命名"][open]')!
  const editor = dialog.querySelector('textarea')!
  editor.value = '新文件'
  editor.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  ;[...dialog.querySelectorAll('button')].find(button => button.textContent === '保存')!.click()
  await vi.waitFor(() => expect(root.querySelector('[title="新文件.txt"]')).not.toBeNull())
  expect(api.batchRenameFiles).toHaveBeenCalledExactlyOnceWith({ 'files_new_name[file]': '新文件.txt' })
})

it.each(['list', 'card'])('文件浏览器 %s 更多菜单与重命名按钮不导航，返回上级恢复目录位置', async (view) => {
  localStorage.setItem('115Master_file_browser_view_type', view)
  api.getMoveTargets.mockResolvedValue({ state: true, data: { list: [] } })
  api.getFilesWithFallback.mockImplementation(params => Promise.resolve({
    state: true,
    data: params.nf === '1'
      ? [{ fc: 0, cid: params.cid === '42' ? '99' : '100', pid: params.cid, n: params.cid === '42' ? '弹窗子目录' : '深层目录', s: 0, t: 0 }]
      : [{ fc: 1, fid: 'file', cid: '42', n: '待移动.txt', ico: 'txt', s: 1, t: 0 }],
    count: 1,
    path: [{ cid: '0', name: '根目录' }, { cid: '42', name: '父目录' }, ...(params.cid === '42' ? [] : [{ cid: params.cid, name: '当前位置' }])],
  }))
  const root = await mount('/drive/42')
  await vi.waitFor(() => expect(root.querySelector('[role="listitem"]')?.textContent).toContain('待移动.txt'))
  const menu = await contextmenu(root.querySelector('[role="listitem"]')!, '文件操作')
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="move"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('[data-file-browser-scroll] [role="listitem"]')?.textContent).toContain('弹窗子目录'))
  const scroll = document.querySelector<HTMLElement>('[data-file-browser-scroll]')!
  const dialog = scroll.closest('dialog')!
  try {
    const row = scroll.querySelector('[role="listitem"]')!
    const button = row.querySelector<HTMLButtonElement>('button[aria-label="更多操作：弹窗子目录"]')!
    const path = router.currentRoute.value.fullPath
    button.click()
    await vi.waitFor(() => expect(button.getAttribute('aria-expanded')).toBe('true'))
    expect(router.currentRoute.value.fullPath).toBe(path)
    expect(document.querySelector('[role="menu"] [data-ui-action-menu-item="rename"]')).not.toBeNull()
    expect(document.querySelector('[role="menu"] [data-ui-action-menu-item="delete"]')).not.toBeNull()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await vi.waitFor(() => expect(button.getAttribute('aria-expanded')).toBe('false'))
    expect(document.activeElement).toBe(button)
    row.querySelector<HTMLButtonElement>('button[aria-label="重命名：弹窗子目录"]')!.click()
    await vi.waitFor(() => expect(document.querySelector('dialog[aria-label="重命名文件夹"][open] textarea')).not.toBeNull())
    expect(router.currentRoute.value.fullPath).toBe(path)
    const rename = document.querySelector('dialog[aria-label="重命名文件夹"][open]')!
    ;[...rename.querySelectorAll('button')].reverse().find(button => button.textContent === '取消')!.click()
    await vi.waitFor(() => expect(dialog.open).toBe(true))
    scroll.scrollTop = 120
    row.querySelector<HTMLButtonElement>('button')!.click()
    await vi.waitFor(() => {
      expect(router.currentRoute.value.query.fb_cid).toBe('99')
      expect(dialog.textContent).toContain('深层目录')
    })
    const requested = api.getFilesWithFallback.mock.calls.length
    expect(dialog.querySelector('button[aria-label="前进"]')).toBeNull()
    expect(dialog.querySelector('button[aria-label="后退"]')).toBeNull()
    dialog.querySelector<HTMLButtonElement>('[data-app-file-browser-active="true"] button[aria-label="返回上级目录"]')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBe('42'))
    await nextTick()
    expect(dialog.querySelector('[data-file-browser-scroll]')).toBe(scroll)
    expect(scroll.querySelector('[role="listitem"]')).toBe(row)
    expect(scroll.scrollTop).toBe(120)
    expect(api.getFilesWithFallback).toHaveBeenCalledTimes(requested)
  }
  finally {
    ;[...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '取消')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBeUndefined())
    await vi.waitFor(() => expect(document.body.contains(scroll)).toBe(false))
  }
})

it('文件浏览器从搜索结果进入目录后，后退恢复原搜索输入、结果和滚动', async () => {
  api.getMoveTargets.mockResolvedValue({ state: true, data: { list: [] } })
  api.getFilesWithFallback.mockImplementation(params => Promise.resolve({
    state: true,
    data: params.nf === '1'
      ? [{ fc: 0, cid: '100', pid: params.cid, n: '普通目录', s: 0, t: 0 }]
      : [{ fc: 1, fid: 'file', cid: '42', n: '待移动.txt', ico: 'txt', s: 1, t: 0 }],
    count: 1,
    path: [{ cid: '0', name: '根目录' }, { cid: params.cid, name: '当前位置' }],
  }))
  api.searchFiles.mockResolvedValue({ state: true, data: [{ fc: 0, cid: '99', pid: '42', n: '搜索命中', s: 0, t: 0 }], count: 1 })
  const root = await mount('/drive/42')
  await vi.waitFor(() => expect(root.querySelector('[role="listitem"]')?.textContent).toContain('待移动.txt'))
  const menu = await contextmenu(root.querySelector('[role="listitem"]')!, '文件操作')
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="move"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('[data-app-file-browser-active="true"] [role="listitem"]')).not.toBeNull())
  const first = document.querySelector<HTMLElement>('[data-app-file-browser-active="true"]')!
  const dialog = first.closest('dialog')!
  try {
    first.querySelector<HTMLButtonElement>('button[aria-label="搜索"]')!.click()
    await nextTick()
    const input = first.querySelector<HTMLInputElement>('input[placeholder="搜索目录"]')!
    input.value = '资料'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }))
    await vi.waitFor(() => expect(first.querySelector('[role="listitem"]')?.textContent).toContain('搜索命中'))
    const row = first.querySelector('[role="listitem"]')!
    const scroll = first.querySelector<HTMLElement>('[data-file-browser-scroll]')!
    scroll.scrollTop = 120
    row.querySelector<HTMLButtonElement>('button')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBe('99'))
    await vi.waitFor(() => expect(document.querySelector('[data-app-file-browser-active="true"] [role="listitem"]')?.textContent).toContain('普通目录'))
    localStorage.setItem('115Master_file_page_size', '50')
    window.dispatchEvent(new StorageEvent('storage', { key: '115Master_file_page_size', newValue: '50', storageArea: localStorage }))
    localStorage.setItem('115Master_drive_list_load_mode', 'infinite')
    window.dispatchEvent(new StorageEvent('storage', { key: '115Master_drive_list_load_mode', newValue: 'infinite', storageArea: localStorage }))
    await vi.waitFor(() => expect(document.querySelector('[data-app-file-browser-active="true"] [data-file-list-sentinel]')).not.toBeNull())
    const requested = api.getFilesWithFallback.mock.calls.length
    const searched = api.searchFiles.mock.calls.length
    router.back()
    await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBe('42'))
    await nextTick()
    expect(document.querySelector('[data-app-file-browser-active="true"]')).toBe(first)
    expect(first.querySelector('input[placeholder="搜索目录"]')).toBe(input)
    expect(input.value).toBe('资料')
    expect(first.querySelector('[role="listitem"]')).toBe(row)
    expect(scroll.scrollTop).toBe(120)
    expect(first.querySelector('[data-file-list-sentinel]')).toBeNull()
    expect(localStorage.getItem('115Master_file_page_size')).toBe('50')
    expect(localStorage.getItem('115Master_drive_list_load_mode')).toBe('infinite')
    expect(api.searchFiles).toHaveBeenCalledTimes(searched)
    expect(api.getFilesWithFallback).toHaveBeenCalledTimes(requested)
    row.querySelector<HTMLButtonElement>('button')!.click()
    await vi.waitFor(() => expect(document.querySelector('[data-app-file-browser-active="true"] [data-file-list-sentinel]')).not.toBeNull())
    expect(api.getFilesWithFallback).toHaveBeenLastCalledWith(expect.objectContaining({ nf: '1', limit: 50 }), expect.anything())
  }
  finally {
    ;[...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '取消' && !button.closest('[data-app-file-browser-entry]'))!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBeUndefined())
    await vi.waitFor(() => expect(document.body.contains(first)).toBe(false))
  }
})

it('打开网盘字幕选择器后，同一目录只加载一次，并可进入目录选择字幕', async () => {
  api.getOfflineDownloadPath.mockResolvedValue({ state: true, data: [] })
  api.getFilesWithFallback.mockImplementation((params) => {
    // 防止错误地循环请求时测试持续执行。
    if (api.getFilesWithFallback.mock.calls.length > 5)
      return new Promise(() => {})
    const child = params.cid === '99'
    return Promise.resolve({
      state: true,
      data: child
        ? [{ fc: 1, fid: 'subtitle', cid: '99', n: '中文字幕.srt', ico: 'srt', pc: 'subtitle', s: 1, t: 0 }]
        : [{ fc: 0, cid: '99', pid: '42', n: '字幕目录', s: 0, t: 0 }],
      count: 1,
      path: child
        ? [{ cid: '0', name: '根目录' }, { cid: '42', name: '电影' }, { cid: '99', name: '字幕目录' }]
        : [{ cid: '0', name: '根目录' }, { cid: '42', name: '电影' }],
    })
  })
  let selected: unknown
  const Opener = defineComponent({
    setup() {
      const browser = useFileBrowserDialog()
      return () => h('button', { onClick: () => void browser.pick({ intent: 'file', initialCid: '42', extensions: ['srt'] }).then(value => selected = value, () => {}) }, '选择网盘字幕')
    },
  })
  const root = await mount('/drive/trash', h(Opener))
  ;[...root.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '选择网盘字幕')!.click()
  try {
    await vi.waitFor(() => expect(api.getFilesWithFallback).toHaveBeenCalled())
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(api.getFilesWithFallback).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(document.querySelector('[data-app-file-browser-active="true"] [role="listitem"]')?.textContent).toContain('字幕目录'))
    const first = document.querySelector<HTMLElement>('[data-app-file-browser-active="true"]')!
    first.querySelector<HTMLButtonElement>('[role="listitem"] button')!.click()
    await vi.waitFor(() => expect(document.querySelector('[data-app-file-browser-active="true"] [role="listitem"]')?.textContent).toContain('中文字幕.srt'))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(api.getFilesWithFallback).toHaveBeenCalledTimes(2)
    document.querySelector<HTMLButtonElement>('[data-app-file-browser-active="true"] [role="listitem"] button')!.click()
    await vi.waitFor(() => expect(selected).toMatchObject({ fid: 'subtitle' }))
  }
  finally {
    appModal.closeAll()
    await nextTick()
  }
})

it.each(['upload', 'save'] as const)('%s 位置弹窗后退后确认使用恢复目录的路径，关闭后清理弹窗历史', async (intent) => {
  api.getOfflineDownloadPath.mockResolvedValue({ state: true, data: [] })
  api.getFilesWithFallback.mockImplementation(params => Promise.resolve({
    state: true,
    data: [{ fc: 0, cid: params.cid === '42' ? '99' : '100', pid: params.cid, n: params.cid === '42' ? '上传子目录' : '深层目录', s: 0, t: 0 }],
    count: 1,
    path: [{ cid: '0', name: '根目录' }, { cid: params.cid, name: params.cid === '42' ? '父目录' : '子目录' }],
  }))
  let result: Awaited<ReturnType<ReturnType<typeof useFileBrowserDialog>['pick']>>
  const Opener = defineComponent({
    setup() {
      const dialog = useFileBrowserDialog()
      return () => h('button', { onClick: async () => result = await dialog.pick({ intent, initialCid: '42' }) }, '选择上传位置')
    },
  })
  const root = await mount('/drive/42', h(Opener))
  ;[...root.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '选择上传位置')!.click()
  await vi.waitFor(() => expect(document.querySelector('[data-app-file-browser-active="true"] [role="listitem"]')?.textContent).toContain('上传子目录'))
  const first = document.querySelector<HTMLElement>('[data-app-file-browser-active="true"]')!
  const dialog = first.closest('dialog')!
  try {
    first.querySelector<HTMLButtonElement>('[role="listitem"] button')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBe('99'))
    await vi.waitFor(() => expect(document.querySelector('[data-app-file-browser-active="true"] [role="listitem"]')?.textContent).toContain('深层目录'))
    const requested = api.getFilesWithFallback.mock.calls.length
    router.back()
    await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBe('42'))
    await nextTick()
    expect(document.querySelector('[data-app-file-browser-active="true"]')).toBe(first)
    ;[...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === (intent === 'upload' ? '上传到此目录' : '保存到此目录'))!.click()
    await vi.waitFor(() => expect(result).toEqual({ cid: '42', path: [{ cid: '0', name: '全部文件' }, { cid: '42', name: '父目录' }] }))
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/drive/42'))
    expect(api.getFilesWithFallback).toHaveBeenCalledTimes(requested)
  }
  finally {
    if (document.body.contains(first))
      [...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '取消')?.click()
    await vi.waitFor(() => expect(document.body.contains(first)).toBe(false))
    await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBeUndefined())
  }
})

it('通过移动对话框选择父目录后，后退直接显示移动结果并保留原页面', async () => {
  api.getFilesWithFallback.mockImplementation((params) => {
    const data = params.cid === '0'
      ? [{ fc: 0, cid: '42', pid: '0', n: '子目录', s: 0, t: 0 }]
      : params.nf === '1' ? [] : [{ fc: 1, fid: '99', cid: '42', n: '待移动.txt', ico: 'txt', s: 1, t: 0 }]
    return Promise.resolve({
      state: true,
      data,
      count: data.length,
      path: params.cid === '0' ? [{ cid: '0', name: '根目录' }] : [{ cid: '0', name: '根目录' }, { cid: '42', name: '子目录' }],
    })
  })
  api.getMoveTargets.mockResolvedValue({ state: true, data: { list: [] } })
  api.moveFiles.mockResolvedValue({ state: true })
  api.getFilesMoveProgress.mockResolvedValue({ progress: 100 })
  const root = await mount('/drive/0')
  await vi.waitFor(() => expect(root.querySelector('[role="listitem"]')?.textContent).toContain('子目录'))
  const parent = root.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
  const scroll = parent.querySelector<HTMLElement>('[data-app-drive-scroll]')!
  const item = parent.querySelector('[role="listitem"]')!
  scroll.scrollTop = 120
  await router.push('/drive/42')
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"] [role="listitem"]')?.textContent).toContain('待移动.txt'))
  const menu = await contextmenu(root.querySelector('[data-app-drive-active="true"] [role="listitem"]')!, '文件操作')
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="move"]')!.click()
  await vi.waitFor(() => {
    expect(router.currentRoute.value.query.fb_cid).toBe('42')
    expect(document.querySelector('button[aria-label="位置：全部文件"]')).not.toBeNull()
  })
  const location = document.querySelector<HTMLButtonElement>('button[aria-label="位置：全部文件"]')!
  const dialog = location.closest('dialog')!
  location.click()
  await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBe('0'))
  await nextTick()
  ;[...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '移动到此目录')!.click()
  await vi.waitFor(() => {
    expect(root.querySelector('[data-app-drive-active="true"] [data-file-list-empty]')).not.toBeNull()
    expect(router.currentRoute.value.path).toBe('/drive/42')
    expect(router.currentRoute.value.query.fb_cid).toBeUndefined()
    expect(document.body.contains(dialog)).toBe(false)
  })
  expect(api.moveFiles).toHaveBeenCalledWith(expect.objectContaining({ 'pid': '0', 'fid[0]': '99' }))
  const requested = api.getFilesWithFallback.mock.calls.length
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/0'))
  await nextTick()
  expect(root.querySelector('[data-app-drive-active="true"]')).toBe(parent)
  expect(parent.querySelector('[role="listitem"]')).toBe(item)
  expect(scroll.scrollTop).toBe(120)
  expect(parent.textContent).toContain('待移动.txt')
  expect(api.getFilesWithFallback).toHaveBeenCalledTimes(requested)
})

it('提到上级并删除原目录后，原父目录历史移除已删除目录且保留无关节点', async () => {
  let moved = false
  let removed = false
  const file = { fc: 1, fid: '99', cid: '42', n: '待移动.txt', ico: 'txt', s: 1, t: 0 }
  const sibling = { fc: 0, cid: '43', pid: '0', n: '兄弟目录', s: 0, t: 0 }
  api.getFilesWithFallback.mockImplementation((params) => {
    const data = params.cid === '0'
      ? [
          ...(removed ? [] : [{ fc: 0, cid: '42', pid: '0', n: '原子目录', s: 0, t: 0 }]),
          sibling,
          ...(moved ? [{ ...file, cid: '0', pid: '0' }] : []),
        ]
      : moved ? [] : [file]
    return Promise.resolve({
      state: true,
      data,
      count: data.length,
      path: params.cid === '0' ? [{ cid: '0', name: '根目录' }] : [{ cid: '0', name: '根目录' }, { cid: '42', name: '原子目录' }],
    })
  })
  api.moveFiles.mockImplementation(async () => {
    moved = true
    return { state: true }
  })
  api.getFilesMoveProgress.mockResolvedValue({ progress: 100 })
  api.deleteFiles.mockImplementation(async () => {
    removed = true
    return { state: true }
  })
  const root = await mount('/drive/0')
  await vi.waitFor(() => expect(root.querySelectorAll('[role="listitem"]')).toHaveLength(2))
  const parent = root.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
  const scroll = parent.querySelector<HTMLElement>('[data-app-drive-scroll]')!
  const item = [...parent.querySelectorAll('[role="listitem"]')].find(item => item.textContent?.includes('兄弟目录'))!
  scroll.scrollTop = 120
  await router.push('/drive/42')
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"] [role="listitem"]')?.textContent).toContain('待移动.txt'))
  const menu = await contextmenu(root.querySelector('[data-app-drive-active="true"] [role="listitem"]')!, '文件操作')
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="improve"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('dialog input[type="checkbox"]')).not.toBeNull())
  const checkbox = document.querySelector<HTMLInputElement>('dialog input[type="checkbox"]')!
  expect(checkbox.checked).toBe(true)
  ;[...checkbox.closest('dialog')!.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '确认')!.click()
  await vi.waitFor(() => {
    expect(api.deleteFiles).toHaveBeenCalledWith({ 'pid': '0', 'fid[0]': '42' })
    expect(router.currentRoute.value.path).toBe('/drive')
    expect(root.querySelector('[data-app-drive-active="true"]')?.textContent).toContain('待移动.txt')
  })
  const requested = api.getFilesWithFallback.mock.calls.length
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/42'))
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/0'))
  await nextTick()
  expect(root.querySelector('[data-app-drive-active="true"]')).toBe(parent)
  expect(parent.querySelector('[role="listitem"]')).toBe(item)
  expect(scroll.scrollTop).toBe(120)
  expect(parent.textContent).toContain('待移动.txt')
  expect(parent.textContent).not.toContain('原子目录')
  expect(api.getFilesWithFallback).toHaveBeenCalledTimes(requested)
})

it('返回后旧上传完成不刷新，当前访问中新建的全局上传完成只刷新一次', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'locks')
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (name: string, _options: unknown, run: (lock: { name: string, mode: string }) => Promise<void>) => run({ name, mode: 'exclusive' }),
    },
  })
  let complete: ((value: { state: boolean, cid: string }) => void) | undefined
  let completed = 0
  const unsubscribe = uploads.onCompleted(() => completed++)
  api.getFiles.mockResolvedValue({ state: true, data: [], count: 0 })
  api.account.mockResolvedValue(undefined)
  api.addFolder.mockImplementationOnce(() => new Promise(resolve => complete = resolve))
  try {
    const root = await mount('/drive/42')
    await vi.waitFor(() => expect(root.querySelector('[data-file-list-empty]')).not.toBeNull())
    const view = root.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
    uploads.open.value = true
    await uploads.connect('1')
    await uploads.enqueue([{ path: '旧上传目录' }], '42')
    await vi.waitFor(() => expect(api.addFolder).toHaveBeenCalledWith({ pid: '42', cname: '旧上传目录' }))

    await router.push('/drive/99')
    await vi.waitFor(() => expect(api.getFilesWithFallback).toHaveBeenCalledTimes(2))
    router.back()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/42'))
    expect(root.querySelector('[data-app-drive-active="true"]')).toBe(view)
    const requested = api.getFilesWithFallback.mock.calls.length

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    complete!({ state: true, cid: '101' })
    await vi.waitFor(() => {
      expect(uploads.tasks.value.find(task => task.path === '旧上传目录')?.status).toBe('completed')
      expect(completed).toBe(1)
    })
    await vi.advanceTimersByTimeAsync(400)
    expect(api.getFilesWithFallback).toHaveBeenCalledTimes(requested)

    api.addFolder.mockResolvedValue({ state: true, cid: '102' })
    api.getFilesWithFallback.mockResolvedValue({
      state: true,
      data: [{ fc: 0, cid: '102', pid: '42', n: '新上传目录', s: 0, t: 0 }],
      count: 1,
      path: [],
    })
    await uploads.enqueue([{ path: '新上传目录' }], '42')
    await vi.waitFor(() => {
      expect(uploads.tasks.value.find(task => task.path === '新上传目录')?.status).toBe('completed')
      expect(completed).toBe(2)
    })
    await vi.advanceTimersByTimeAsync(400)
    await vi.waitFor(() => expect(view.querySelector('[role="listitem"]')?.textContent).toContain('新上传目录'))
    expect(api.getFilesWithFallback).toHaveBeenCalledTimes(requested + 1)
  }
  finally {
    complete?.({ state: true, cid: '101' })
    try {
      await uploads.connect('')
    }
    finally {
      unsubscribe()
      vi.useRealTimers()
      uploads.open.value = false
      if (descriptor)
        Object.defineProperty(navigator, 'locks', descriptor)
      else
        Reflect.deleteProperty(navigator, 'locks')
    }
  }
})

it('切换网盘、回收站和标签页时保留侧栏节点和滚动位置', async () => {
  const root = await mount()
  const sider = root.querySelector<HTMLElement>('[role="region"][aria-label="快捷入口和标签"]')!
  sider.scrollTop = 120
  await router.push('/tags')
  expect(root.querySelector('[role="region"][aria-label="快捷入口和标签"]')).toBe(sider)
  expect(sider.scrollTop).toBe(120)
  await router.push('/drive/0')
  expect(root.querySelector('[role="region"][aria-label="快捷入口和标签"]')).toBe(sider)
  expect(sider.scrollTop).toBe(120)
})

it('空目录右键按新建、刷新、选择分组，并禁用选择操作', async () => {
  const root = await mount('/drive/0')
  await vi.waitFor(() => expect(root.querySelector('[data-file-list-empty]')).not.toBeNull())
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 180 })
  root.querySelector('[data-file-list-empty]')!.dispatchEvent(event)

  await vi.waitFor(() => {
    const menu = document.querySelector('[role="menu"][aria-label="目录操作"]')
    expect(menu).not.toBeNull()
    expect([...menu!.querySelectorAll('[role="group"]')].map(group => [...group.querySelectorAll('[role="menuitem"]')].map(item => item.textContent))).toEqual([
      ['新建文件夹'],
      ['刷新'],
      ['全选'],
    ])
    expect(menu!.querySelectorAll('[role="separator"]')).toHaveLength(2)
    expect(menu!.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="select-all"]')!.disabled).toBe(true)
  })
  expect(event.defaultPrevented).toBe(true)
})

async function contextmenu(target: Element, label = '目录操作') {
  target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 180 }))
  await vi.waitFor(() => expect(document.querySelector(`[role="menu"][aria-label="${label}"]`)).not.toBeNull())
  return document.querySelector<HTMLElement>(`[role="menu"][aria-label="${label}"]`)!
}

it.each(['文件', '文件夹', '目录路径'])('%s 右键反馈先选择类型，再提供当前名称与代码的 GitHub 链接', async (entry) => {
  const file = { fc: 1, fid: 'file', cid: '42', n: '示例 ipx00853hhb.mp4', ico: 'mp4', s: 1, t: 0 }
  const folder = { fc: 0, cid: '99', pid: '42', n: '示例 ABC-123', s: 0, t: 0 }
  const current = { fc: 0, cid: '42', pid: '0', n: '当前目录 SIV-028', s: 0, t: 0 }
  api.getFilesWithFallback.mockImplementation(async params => ({
    state: true,
    data: params.cid === '0' ? [current] : [file, folder],
    count: params.cid === '0' ? 1 : 2,
    path: [{ cid: '0', name: '根目录' }, { cid: '42', name: current.n }],
  }))
  const root = await mount('/drive/42')
  await vi.waitFor(() => expect(root.textContent).toContain(file.n))
  const target = entry === '目录路径'
    ? root.querySelector(`[aria-label="查看路径，当前：${current.n}"]`)!
    : [...root.querySelectorAll('[role="listitem"]')].find(row => row.textContent?.includes(entry === '文件' ? file.n : folder.n))!
  const menu = await contextmenu(target, '文件操作')
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="feedback"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')?.textContent).toContain('影片代码提取错误'))
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!
  const links = dialog.querySelectorAll<HTMLAnchorElement>('a')
  expect(links).toHaveLength(1)
  expect(links[0]!.textContent).toContain('影片代码提取错误')
  const url = new URL(links[0]!.href)
  const expected = entry === '文件' ? [file.n, 'IPX-853'] : entry === '文件夹' ? [folder.n, 'ABC-123'] : [current.n, 'SIV-028']
  expect(url.searchParams.get('filename-base64')).toBe(Buffer.from(expected[0]!, 'utf8').toString('base64'))
  expect(url.searchParams.get('movie-code-base64')).toBe(Buffer.from(expected[1]!, 'utf8').toString('base64'))
  expect(links[0]!.target).toBe('_blank')
  links[0]!.addEventListener('click', event => event.preventDefault(), { once: true })
  links[0]!.click()
  await vi.waitFor(() => expect(document.body.contains(dialog)).toBe(false))
})

it('文件浏览器右键反馈在菜单关闭后保留所点文件夹的名称', async () => {
  api.getFilesWithFallback.mockResolvedValue({
    state: true,
    data: [{ fc: 0, cid: '99', pid: '42', n: '示例 IPX-853', s: 0, t: 0 }],
    count: 1,
    path: [{ cid: '0', name: '根目录' }, { cid: '42', name: '当前位置' }],
  })
  const Opener = defineComponent({
    setup() {
      const browser = useFileBrowserDialog()
      return () => h('button', { onClick: () => browser.pick({ intent: 'save', initialCid: '42' }) }, '选择位置')
    },
  })
  const root = await mount('/drive/42', h(Opener))
  ;[...root.querySelectorAll('button')].find(button => button.textContent === '选择位置')!.click()
  await vi.waitFor(() => expect(document.querySelector('[data-app-file-browser-active="true"] [role="listitem"]')).not.toBeNull())
  const row = document.querySelector('[data-app-file-browser-active="true"] [role="listitem"]')!
  const menu = await contextmenu(row, '文件操作')
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="feedback"]')!.click()
  await vi.waitFor(() => expect([...document.querySelectorAll('dialog[open]')].some(dialog => dialog.textContent?.includes('影片代码提取错误'))).toBe(true))
  const dialog = [...document.querySelectorAll('dialog[open]')].find(dialog => dialog.textContent?.includes('影片代码提取错误'))!
  const link = dialog.querySelector<HTMLAnchorElement>('a')!
  const url = new URL(link.href)
  expect(url.searchParams.get('filename-base64')).toBe(Buffer.from('示例 IPX-853', 'utf8').toString('base64'))
  expect(url.searchParams.get('movie-code-base64')).toBe('SVBYLTg1Mw==')
  appModal.closeAll()
  await vi.waitFor(() => expect(document.body.contains(dialog)).toBe(false))
})

it('手机端清除文件类型筛选后，删除只作用于重新选择的当前文件', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width') || query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  localStorage.setItem('115Master_file_page_size', '1')
  api.getFilesWithFallback.mockResolvedValueOnce({
    state: true,
    data: [{ fc: 1, fid: 'video-old', cid: '42', pid: '42', n: '旧视频.mp4', ico: 'mp4', s: 1, t: 0 }],
    count: 1,
    path: [{ cid: '0', name: '根目录' }, { cid: '42', name: '目录' }],
  }).mockResolvedValue({
    state: true,
    data: [{ fc: 1, fid: 'image-new', cid: '42', pid: '42', n: '新图片.jpg', ico: 'jpg', s: 1, t: 0 }],
    count: 2,
    path: [{ cid: '0', name: '根目录' }, { cid: '42', name: '目录' }],
  })
  api.deleteFiles.mockResolvedValue({ state: true })
  const root = await mount('/drive/42?type=4')
  const current = () => root.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
  await vi.waitFor(() => expect(current().querySelector('[role="listitem"]')?.textContent).toContain('旧视频.mp4'))
  await contextmenu(current().querySelector('[role="listitem"]')!, '文件操作')
  await vi.waitFor(() => expect(current().querySelector('[data-ui-selection-header]')?.textContent).toContain('1'))

  // 第一次点菜单外关闭文件菜单，第二次操作仍可见的手机筛选标签。
  current().querySelector<HTMLButtonElement>('button[aria-label="清除文件类型筛选"]')!.click()
  await nextTick()
  current().querySelector<HTMLButtonElement>('button[aria-label="清除文件类型筛选"]')!.click()
  await vi.waitFor(() => expect(current().querySelector('[role="listitem"]')?.textContent).toContain('新图片.jpg'))
  expect(current().querySelector('[data-ui-selection-header]')).toBeNull()
  expect(current().querySelector('button[aria-label="删除"]')).toBeNull()

  const menu = await contextmenu(current().querySelector('[role="listitem"]')!, '文件操作')
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="delete"]')!.click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('确定删除所选的 1 项吗？'))
  const dialog = [...document.querySelectorAll('dialog')].find(item => item.textContent?.includes('确定删除所选的 1 项吗？'))!
  ;[...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '删除')!.click()

  await vi.waitFor(() => expect(api.deleteFiles).toHaveBeenCalledWith({ 'pid': '42', 'fid[0]': 'image-new' }))
  expect(api.deleteFiles).not.toHaveBeenCalledWith(expect.objectContaining({ 'fid[0]': 'video-old' }))
  await vi.waitFor(() => expect(document.body.textContent).not.toContain('确定删除所选的 1 项吗？'))
})

it.each(['card', 'list'])('%s 更多按钮打开文件菜单，保持路由与多选，关闭后仍能右键打开', async (view) => {
  localStorage.setItem('115Master_drive_view_type', view)
  api.getFilesWithFallback.mockResolvedValue({
    state: true,
    data: [
      { fc: 0, cid: '11', pid: '0', n: '目录一', s: 0, t: 0 },
      { fc: 0, cid: '12', pid: '0', n: '目录二', s: 0, t: 0 },
    ],
    count: 2,
    path: [],
  })
  const root = await mount('/drive/0')
  await vi.waitFor(() => expect(root.querySelectorAll('[role="listitem"]')).toHaveLength(2))
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="更多操作：目录一"]')
  expect(button).not.toBeNull()
  expect(button!.closest('a')).toBeNull()
  button!.click()
  await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="文件操作"]')).not.toBeNull())
  expect(router.currentRoute.value.fullPath).toBe('/drive/0')
  expect(button!.getAttribute('aria-expanded')).toBe('true')
  expect(document.querySelector('[data-ui-action-menu-item="rename"]')).not.toBeNull()
  expect(document.querySelector('[data-ui-action-menu-item="delete"]')).not.toBeNull()
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await vi.waitFor(() => expect(button!.getAttribute('aria-expanded')).toBe('false'))
  expect(document.activeElement).toBe(button)

  const menu = await contextmenu(root.querySelector('[aria-label="文件内容"]')!)
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="select-all"]')!.click()
  await nextTick()
  button!.click()
  await vi.waitFor(() => expect(button!.getAttribute('aria-expanded')).toBe('true'))
  expect(root.querySelectorAll('[role="listitem"][data-checked="true"]')).toHaveLength(2)
  expect(root.querySelector('button[aria-label="更多操作：目录二"]')!.getAttribute('aria-expanded')).toBe('false')
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await vi.waitFor(() => expect(button!.getAttribute('aria-expanded')).toBe('false'))
  await contextmenu(root.querySelector('[role="listitem"]')!, '文件操作')
  expect(root.querySelectorAll('[role="listitem"][data-checked="true"]')).toHaveLength(2)
  await router.push('/drive/42')
  await nextTick()
  expect(document.querySelector('[role="menu"][aria-label="文件操作"]')).toBeNull()
})

it.each(['card', 'list'])('%s 空白菜单全选当前文件，且与文件菜单互不覆盖', async (view) => {
  localStorage.setItem('115Master_drive_view_type', view)
  api.getFilesWithFallback.mockResolvedValue({
    state: true,
    data: [
      { fc: 0, cid: '11', pid: '0', n: '目录一', s: 0, t: 0 },
      { fc: 0, cid: '12', pid: '0', n: '目录二', s: 0, t: 0 },
    ],
    count: 2,
    path: [],
  })
  const root = await mount('/drive/0')
  await vi.waitFor(() => expect(root.querySelectorAll('[role="listitem"]')).toHaveLength(2))
  const content = root.querySelector('[aria-label="文件内容"]')!
  const menu = await contextmenu(content)
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="select-all"]')!.click()
  await vi.waitFor(() => expect(root.querySelectorAll('[role="listitem"][data-checked="true"]')).toHaveLength(2))

  await contextmenu(root.querySelector('[role="listitem"]')!, '文件操作')
  expect(document.querySelector('[role="menu"][aria-label="目录操作"]')).toBeNull()
  await contextmenu(content)
  expect(document.querySelector('[role="menu"][aria-label="文件操作"]')).toBeNull()
  expect(root.querySelectorAll('[role="listitem"][data-checked="true"]')).toHaveLength(2)

  await router.push('/drive/42')
  await nextTick()
  expect(document.querySelector('[role="menu"][aria-label="目录操作"]')).toBeNull()
})

it('空白菜单刷新后显示当前目录的最新内容', async () => {
  const root = await mount('/drive/42')
  await vi.waitFor(() => expect(root.querySelector('[data-file-list-empty]')).not.toBeNull())
  api.getFilesWithFallback.mockResolvedValue({
    state: true,
    data: [{ fc: 0, cid: '11', pid: '42', n: '新增目录', s: 0, t: 0 }],
    count: 1,
    path: [],
  })

  const menu = await contextmenu(root.querySelector('[aria-label="文件内容"]')!)
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="refresh"]')!.click()

  await vi.waitFor(() => expect(root.querySelector('[role="listitem"]')?.textContent).toContain('新增目录'))
  expect(api.getFilesWithFallback).toHaveBeenCalledTimes(2)
  expect(document.querySelector('[role="menu"][aria-label="目录操作"]')).toBeNull()
})

it.each([
  ['首次成功', false],
  ['重试成功', true],
])('空白菜单在当前目录新建文件夹并刷新列表（%s）', async (_scenario, retry) => {
  const root = await mount('/drive/42')
  await vi.waitFor(() => expect(root.querySelector('[data-file-list-empty]')).not.toBeNull())
  const menu = await contextmenu(root.querySelector('[aria-label="文件内容"]')!)
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="new-folder"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('input[placeholder="请输入文件夹名称"]')).not.toBeNull())
  const submitName = async (name: string) => {
    const input = document.querySelector<HTMLInputElement>('dialog[open] input[placeholder="请输入文件夹名称"]')!
    input.value = name
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    ;[...input.closest('dialog')!.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '确认')!.click()
  }
  if (retry) {
    api.addFolder.mockResolvedValueOnce({ state: false, message: '名称已存在' })
    await submitName('已有目录')
    const alert = await vi.waitFor(() => {
      const dialog = [...document.querySelectorAll('dialog[open]')].find(dialog => dialog.textContent?.includes('名称已存在'))
      expect(dialog).toBeDefined()
      return dialog!
    })
    ;[...alert.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '确认')!.click()
    await vi.waitFor(() => expect(document.querySelector<HTMLInputElement>('dialog[open] input[placeholder="请输入文件夹名称"]')?.value).toBe('已有目录'))
  }
  api.addFolder.mockResolvedValue({ state: true })
  api.getFilesWithFallback.mockResolvedValue({
    state: true,
    data: [{ fc: 0, cid: '11', pid: '42', n: '新建目录', s: 0, t: 0 }],
    count: 1,
    path: [],
  })
  await submitName('新建目录')

  await vi.waitFor(() => expect(root.querySelector('[role="listitem"]')?.textContent).toContain('新建目录'))
  expect(api.addFolder).toHaveBeenCalledWith({ pid: '42', cname: '新建目录' })
  expect(api.getFilesWithFallback).toHaveBeenCalledTimes(2)
})

it.each([
  { section: '标签', name: '待整理', actions: ['编辑', '删除'] },
  { section: '快捷入口', name: '旅行资料', actions: ['删除'] },
])('点击 $section 更多打开原有菜单，不改变导航，关闭后恢复按钮状态和焦点', async ({ section, name, actions }) => {
  const root = await mount()
  const nav = root.querySelector(`nav[aria-label="${section}"]`)!
  const button = nav.querySelector<HTMLButtonElement>(`button[aria-label="更多操作：${name}"]`)
  expect(button).not.toBeNull()
  const path = router.currentRoute.value.fullPath
  nav.querySelector<HTMLAnchorElement>('a')!.focus()
  button!.click()

  await vi.waitFor(() => {
    const menu = document.querySelector(`[role="menu"][aria-label="${section}操作"]`)
    expect(menu).not.toBeNull()
    expect([...menu!.querySelectorAll('[role="menuitem"]')].map(item => item.textContent)).toEqual(actions)
  })
  expect(button!.getAttribute('aria-expanded')).toBe('true')
  expect(button!.getAttribute('aria-haspopup')).toBe('menu')
  expect(router.currentRoute.value.fullPath).toBe(path)

  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await vi.waitFor(() => {
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(button!.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(button)
  })
  expect(router.currentRoute.value.fullPath).toBe(path)
})

it.each(['/drive/42', '/drive/star/0'])('%s 的页头刷新按钮显示最新文件且加载期间不可重复点击', async (path) => {
  const root = await mount(path)
  await vi.waitFor(() => expect(root.querySelector('[data-file-list-empty]')).not.toBeNull())
  const refresh = root.querySelector<HTMLButtonElement>('button[aria-label="刷新"]')
  expect(refresh).not.toBeNull()
  let finish!: (value: unknown) => void
  api.getFilesWithFallback.mockImplementationOnce(() => new Promise(resolve => finish = resolve))
  refresh!.click()
  await nextTick()
  expect(refresh!.disabled).toBe(true)
  refresh!.click()
  finish({ state: true, data: [{ fc: 0, cid: '11', pid: '42', n: '刷新后的目录', s: 0, t: 0 }], count: 1, path: [] })
  await vi.waitFor(() => expect(root.querySelector('[role="listitem"]')?.textContent).toContain('刷新后的目录'))
  expect(refresh!.disabled).toBe(false)
  expect(api.getFilesWithFallback).toHaveBeenCalledTimes(2)
})

it('文件浏览器翻页加载期间保持分页器可见', async () => {
  localStorage.setItem('115Master_file_page_size', '1')
  const result = { state: true, data: [], count: 3, path: [{ cid: '42', name: '目录' }] }
  let resolvePage!: (value: typeof result) => void
  api.getFilesWithFallback.mockImplementation(params => params.nf === '1' && params.offset === 1
    ? new Promise(resolve => resolvePage = resolve)
    : Promise.resolve(result))
  const Opener = defineComponent({
    setup() {
      const browser = useFileBrowserDialog()
      return () => h('button', { onClick: () => void browser.pick({ intent: 'move', initialCid: '42' }) }, '选择目录')
    },
  })
  const root = await mount('/drive/42', h(Opener))
  ;[...root.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '选择目录')!.click()
  await vi.waitFor(() => expect(document.querySelector('[data-file-browser-pagination]')).not.toBeNull())
  const pagination = document.querySelector('[data-file-browser-pagination]')!
  pagination.querySelector<HTMLButtonElement>('button[aria-label="下一页"]')!.click()
  await vi.waitFor(() => expect(resolvePage).toBeDefined())
  expect(document.querySelector('[data-file-browser-pagination]')).toBe(pagination)
  resolvePage({ ...result, count: 2 })
  await vi.waitFor(() => expect(pagination.querySelector('input[aria-label="跳转到页码"]')?.getAttribute('placeholder')).toBe('2/2'))
  expect(pagination.querySelector('[aria-current="page"]')?.textContent).toBe('2')
  ;[...pagination.closest('dialog')!.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '取消' && !button.closest('[data-app-file-browser-entry]'))!.click()
  await vi.waitFor(() => expect(document.body.contains(pagination)).toBe(false))
})

it('文件浏览器切换每页数量回到首页并保存偏好，单页仍可改回', async () => {
  api.getFilesWithFallback.mockResolvedValue({ state: true, data: [], count: 45, path: [{ cid: '42', name: '目录' }] })
  const Opener = defineComponent({
    setup() {
      const browser = useFileBrowserDialog()
      return () => h('button', { onClick: () => void browser.pick({ intent: 'move', initialCid: '42' }) }, '选择目录')
    },
  })
  const root = await mount('/drive/42', h(Opener))
  ;[...root.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '选择目录')!.click()
  await vi.waitFor(() => expect(document.querySelector('[data-file-browser-pagination]')).not.toBeNull())
  const pagination = document.querySelector('[data-file-browser-pagination]')!
  const dialog = pagination.closest('dialog')!
  const select = () => dialog.querySelector<HTMLSelectElement>('select[aria-label="每页数量"]')
  try {
    pagination.querySelector<HTMLButtonElement>('button[aria-label="下一页"]')!.click()
    await vi.waitFor(() => expect(api.getFilesWithFallback.mock.calls.filter(([params]) => params.nf === '1').slice(-1)[0]?.[0]).toMatchObject({ offset: 30, limit: 30 }))
    select()!.value = '50'
    select()!.dispatchEvent(new Event('change', { bubbles: true }))
    await vi.waitFor(() => expect(api.getFilesWithFallback.mock.calls.filter(([params]) => params.nf === '1').slice(-1)[0]?.[0]).toMatchObject({ offset: 0, limit: 50 }))
    await vi.waitFor(() => expect(localStorage.getItem('115Master_file_page_size')).toBe('50'))
    await vi.waitFor(() => expect(select()?.value).toBe('50'))
    select()!.value = '30'
    select()!.dispatchEvent(new Event('change', { bubbles: true }))
    await vi.waitFor(() => expect(api.getFilesWithFallback.mock.calls.filter(([params]) => params.nf === '1').slice(-1)[0]?.[0]).toMatchObject({ offset: 0, limit: 30 }))
    await vi.waitFor(() => expect(localStorage.getItem('115Master_file_page_size')).toBe('30'))
  }
  finally {
    ;[...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '取消' && !button.closest('[data-app-file-browser-entry]'))!.click()
    await vi.waitFor(() => expect(document.body.contains(pagination)).toBe(false))
  }
})

it('文件浏览器页头刷新当前目录', async () => {
  const Opener = defineComponent({
    setup() {
      const browser = useFileBrowserDialog()
      return () => h('button', { onClick: () => void browser.pick({ intent: 'move', initialCid: '42' }) }, '选择目录')
    },
  })
  const root = await mount('/drive/42', h(Opener))
  ;[...root.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '选择目录')!.click()
  await vi.waitFor(() => expect(document.querySelector('[data-app-file-browser-active="true"] [data-file-list-empty]')).not.toBeNull())
  const view = document.querySelector('[data-app-file-browser-active="true"]')!
  const refresh = view.querySelector<HTMLButtonElement>('button[aria-label="刷新"]')
  expect(refresh).not.toBeNull()
  api.getFilesWithFallback.mockResolvedValue({ state: true, data: [{ fc: 0, cid: '11', pid: '42', n: '新的可选目录', s: 0, t: 0 }], count: 1, path: [] })
  refresh!.click()
  await vi.waitFor(() => expect(view.querySelector('[role="listitem"]')?.textContent).toContain('新的可选目录'))
  expect(api.getFilesWithFallback).toHaveBeenLastCalledWith(expect.objectContaining({ cid: '42', nf: '1' }), expect.any(AbortSignal))
  ;[...view.closest('dialog')!.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '取消')!.click()
  await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBeUndefined())
})

it.each(['upload', 'save'] as const)('%s 目录选择使用共享的每批条数和加载方式', async (intent) => {
  localStorage.setItem('115Master_file_page_size', '50')
  localStorage.setItem('115Master_drive_list_load_mode', 'infinite')
  api.getMoveTargets.mockResolvedValue({ state: true, data: { list: [] } })
  api.getOfflineDownloadPath.mockResolvedValue({ state: true, data: [] })
  api.getFilesWithFallback.mockResolvedValue({
    state: true,
    data: [{ fc: 0, cid: '99', pid: '42', n: '可选目录', s: 0, t: 0 }],
    count: 100,
    path: [{ cid: '0', name: '根目录' }, { cid: '42', name: '当前位置' }],
  })
  const Opener = defineComponent({
    setup() {
      const browser = useFileBrowserDialog()
      return () => h('button', { onClick: () => browser.pick({ intent, initialCid: '42' }) }, '选择位置')
    },
  })
  const root = await mount('/drive/42', h(Opener))
  ;[...root.querySelectorAll('button')].find(button => button.textContent === '选择位置')!.click()
  await vi.waitFor(() => expect(document.querySelector('[data-app-file-browser-active="true"] [role="listitem"]')?.textContent).toContain('可选目录'))
  const view = document.querySelector<HTMLElement>('[data-app-file-browser-active="true"]')!
  const dialog = view.closest('dialog')!
  try {
    expect(api.getFilesWithFallback).toHaveBeenCalledWith(expect.objectContaining({ nf: '1', limit: 50 }), expect.anything())
    expect(view.querySelector('[data-file-list-sentinel]')).not.toBeNull()
    expect(dialog.querySelector('[data-file-browser-pagination]')).toBeNull()
    localStorage.setItem('115Master_file_page_size', '30')
    window.dispatchEvent(new StorageEvent('storage', { key: '115Master_file_page_size', newValue: '30', storageArea: localStorage }))
    localStorage.setItem('115Master_drive_list_load_mode', 'pagination')
    window.dispatchEvent(new StorageEvent('storage', { key: '115Master_drive_list_load_mode', newValue: 'pagination', storageArea: localStorage }))
    await vi.waitFor(() => expect(view.querySelector('[data-file-list-sentinel]')).toBeNull())
    await vi.waitFor(() => expect(dialog.querySelector('[data-file-browser-pagination]')).not.toBeNull())
    expect(api.getFilesWithFallback).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0, limit: 30 }), expect.anything())
  }
  finally {
    ;[...dialog.querySelectorAll('button')].find(button => button.textContent === '取消' && !button.closest('[data-app-file-browser-entry]'))!.click()
    await vi.waitFor(() => expect(document.body.contains(view)).toBe(false))
  }
})

it.each(['文件列表', '目录路径'])('从%s移动时默认打开当前目录', async (entry) => {
  api.getMoveTargets.mockResolvedValue({ state: true, data: { list: [] } })
  api.getFilesWithFallback.mockImplementation(async params => ({
    state: true,
    data: params.nf === '1'
      ? params.cid === '0' ? [{ fc: 0, cid: '42', pid: '0', n: '当前目录', m: 0, is_top: 0 }] : []
      : [{ fc: 1, fid: 'file', cid: '42', n: '待移动.txt', ico: 'txt', s: 1, t: 0 }],
    count: params.nf === '1' && params.cid !== '0' ? 0 : 1,
    path: params.cid === '0' ? [{ cid: '0', name: '根目录' }] : [{ cid: '0', name: '根目录' }, { cid: '42', name: '当前目录' }],
  }))
  const root = await mount('/drive/42')
  await vi.waitFor(() => expect(root.querySelector('[aria-label="查看路径，当前：当前目录"]')).not.toBeNull())
  const target = entry === '文件列表'
    ? root.querySelector('[role="listitem"]')!
    : root.querySelector('[aria-label="查看路径，当前：当前目录"]')!
  const menu = await contextmenu(target, '文件操作')
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="move"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).not.toBeNull())
  const dialog = document.querySelector('dialog[open]')!
  try {
    await vi.waitFor(() => expect(dialog.querySelector('[aria-label="查看路径，当前：当前目录"]')).not.toBeNull())
    expect(router.currentRoute.value.query.fb_cid).toBe('42')
    expect(api.getFilesWithFallback).toHaveBeenLastCalledWith(expect.objectContaining({ cid: '42', nf: '1' }), expect.any(AbortSignal))
    expect(api.moveFiles).not.toHaveBeenCalled()
    if (entry === '目录路径') {
      expect(dialog.textContent).toContain('不能移动到自身或其子目录')
      expect([...dialog.querySelectorAll('button')].find(button => button.textContent === '移动到此目录')?.disabled).toBe(true)
    }
  }
  finally {
    ;[...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '取消')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBeUndefined())
    await vi.waitFor(() => expect(document.body.contains(dialog)).toBe(false))
  }
})

it.each(['当前位置', '上级路径'])('从%s右键读取真实状态，置顶和星标操作后重开菜单更新状态', async (entry) => {
  const folder = { fc: 0, cid: entry === '当前位置' ? '84' : '42', pid: entry === '当前位置' ? '42' : '0', n: entry === '当前位置' ? '当前目录' : '上级目录', m: 1, is_top: 1, s: 0, t: 0, fl: [{ id: '7', name: '待整理', color: '#FF0000', sort: '1', create_time: 0, update_time: 0 }] }
  api.getFilesWithFallback.mockImplementation(async params => ({
    state: true,
    data: params.cid === '84' ? [] : [{ ...folder }],
    count: params.cid === '84' ? 0 : 1,
    path: [{ cid: '0', name: '根目录' }, { cid: '42', name: '上级目录' }, { cid: '84', name: '当前目录' }],
  }))
  api.topFiles.mockImplementation(async ({ top }) => {
    folder.is_top = top
    return { state: true }
  })
  api.starFiles.mockImplementation(async ({ star }) => {
    folder.m = Number(star)
    return { state: true }
  })
  const root = await mount('/drive/84')
  await vi.waitFor(() => expect(root.querySelector('[aria-label="查看路径，当前：当前目录"]')).not.toBeNull())
  async function openMenu() {
    const trigger = root.querySelector<HTMLButtonElement>('[aria-label="查看路径，当前：当前目录"]')!
    if (entry === '当前位置')
      return contextmenu(trigger, '文件操作')
    trigger.click()
    await vi.waitFor(() => expect(document.querySelector('nav[aria-label="目录层级"]')).not.toBeNull())
    const target = [...document.querySelectorAll('nav[aria-label="目录层级"] li')].find(item => item.textContent === '上级目录')!
    return contextmenu(target, '文件操作')
  }
  for (const enabled of [true, false]) {
    let menu = await openMenu()
    await vi.waitFor(() => {
      expect(menu.querySelector('[data-ui-action-menu-item="top"]')?.textContent).toBe(enabled ? '取消置顶' : '置顶')
      expect(menu.querySelector('[data-ui-action-menu-item="star"]')?.textContent).toBe(enabled ? '取消星标' : '星标')
    })
    menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="top"]')!.click()
    await vi.waitFor(() => expect(api.topFiles).toHaveBeenLastCalledWith({ file_id: folder.cid, top: enabled ? 0 : 1 }))
    menu = await openMenu()
    await vi.waitFor(() => expect(menu.querySelector('[data-ui-action-menu-item="top"]')?.textContent).toBe(enabled ? '置顶' : '取消置顶'))
    menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="star"]')!.click()
    await vi.waitFor(() => expect(api.starFiles).toHaveBeenLastCalledWith({ file_id: [folder.cid], star: enabled ? '0' : '1' }))
    menu = await openMenu()
    await vi.waitFor(() => expect(menu.querySelector('[data-ui-action-menu-item="star"]')?.textContent).toBe(enabled ? '星标' : '取消星标'))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="文件操作"]')).toBeNull())
  }
  const menu = await openMenu()
  await vi.waitFor(() => expect(menu.querySelector('[data-ui-action-menu-item="tag"]')).not.toBeNull())
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="tag"]')!.click()
  await vi.waitFor(() => {
    const checkbox = document.querySelector<HTMLInputElement>('dialog input[type="checkbox"]')
    expect(checkbox?.checked).toBe(true)
    expect(checkbox?.closest('label')?.textContent).toContain('待整理')
  })
})

it('文件列表与文件浏览器恢复纵向弹性滚动且页头位于滚动容器之外', async () => {
  api.getMoveTargets.mockResolvedValue({ state: true, data: { list: [] } })
  api.getFilesWithFallback.mockResolvedValue({
    state: true,
    data: [{ fc: 0, cid: '42', pid: '0', n: '示例目录', s: 0, t: 0 }],
    count: 1,
    path: [{ cid: '0', name: '根目录' }],
  })
  const root = await mount('/drive/0')
  await vi.waitFor(() => expect(root.querySelector('[role="listitem"]')?.textContent).toContain('示例目录'))

  const driveVisit = root.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
  const driveHeader = driveVisit.querySelector<HTMLElement>('[data-ui-header]')!
  const driveScroll = driveVisit.querySelector<HTMLElement>('[data-app-drive-scroll]')!
  expect(driveVisit.classList.contains('overflow-hidden')).toBe(true)
  expect(driveScroll.classList.contains('overscroll-y-contain')).toBe(true)
  expect(driveScroll.classList.contains('overscroll-y-none')).toBe(false)
  expect(driveScroll.contains(driveHeader)).toBe(false)
  expect(driveScroll.contains(driveVisit.querySelector('[role="listitem"]'))).toBe(true)

  const menu = await contextmenu(driveVisit.querySelector('[role="listitem"]')!, '文件操作')
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="move"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('[data-file-browser-scroll] [role="listitem"]')).not.toBeNull())

  const browserView = document.querySelector<HTMLElement>('[data-app-file-browser-active="true"]')!
  const browserHeader = browserView.querySelector<HTMLElement>('[data-ui-dialog-header]')!
  const browserScroll = browserView.querySelector<HTMLElement>('[data-file-browser-scroll]')!
  const browserLocations = browserView.querySelector<HTMLElement>('aside [class*="overflow-y-auto"]')!
  const dialog = browserView.closest('dialog')!
  try {
    expect(browserScroll.classList.contains('overscroll-y-contain')).toBe(true)
    expect(browserScroll.classList.contains('overscroll-y-none')).toBe(false)
    expect(browserScroll.contains(browserHeader)).toBe(false)
    expect(browserScroll.contains(browserView.querySelector('[role="listitem"]'))).toBe(true)
    expect(browserLocations.classList.contains('overscroll-y-contain')).toBe(true)
    expect(browserLocations.classList.contains('overscroll-y-none')).toBe(false)
  }
  finally {
    ;[...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '取消')!.click()
    await vi.waitFor(() => expect(document.body.contains(browserView)).toBe(false))
  }
})
