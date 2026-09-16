// @vitest-environment jsdom

import { DndRoot, ModalHost, PopupHost } from '@115master/ui'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { RouterView } from 'vue-router'
import { appModal } from '@/app/modal'
import { router } from '@/app/router'

const api = vi.hoisted(() => ({
  getShortcuts: vi.fn(),
  getLabels: vi.fn(),
  getRbList: vi.fn(),
  getFilesIndexInfo: vi.fn(),
  getFilesWithFallback: vi.fn(),
  addFolder: vi.fn(),
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: { file: api, tag: { getLabels: api.getLabels } },
}))

vi.mock('@/utils/actressFaceDB', () => ({
  actressFaceDB: { init: vi.fn(), findActress: vi.fn() },
}))

vi.mock('$', async original => ({
  ...await original<typeof import('$')>(),
  GM_getValue: vi.fn(),
  GM_setValue: vi.fn(),
}))

const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.stubGlobal('scrollTo', vi.fn())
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

async function mount(path = '/drive/trash') {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(DndRoot, null, {
        default: () => h(ModalHost, { service: appModal }, { default: () => h(RouterView) }),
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
    expect(root.querySelector('nav[aria-label="标签"]')?.textContent ?? '').toContain('待整理')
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

it('空白菜单在当前目录新建文件夹并刷新列表', async () => {
  const root = await mount('/drive/42')
  await vi.waitFor(() => expect(root.querySelector('[data-file-list-empty]')).not.toBeNull())
  const menu = await contextmenu(root.querySelector('[aria-label="文件内容"]')!)
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="new-folder"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('input[placeholder="请输入文件夹名称"]')).not.toBeNull())
  const input = document.querySelector<HTMLInputElement>('input[placeholder="请输入文件夹名称"]')!
  input.value = '新建目录'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  api.addFolder.mockResolvedValue({ state: true })
  api.getFilesWithFallback.mockResolvedValue({
    state: true,
    data: [{ fc: 0, cid: '11', pid: '42', n: '新建目录', s: 0, t: 0 }],
    count: 1,
    path: [],
  })
  const dialog = input.closest('dialog')!
  ;[...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '确认')!.click()

  await vi.waitFor(() => expect(root.querySelector('[role="listitem"]')?.textContent).toContain('新建目录'))
  expect(api.addFolder).toHaveBeenCalledWith({ pid: '42', cname: '新建目录' })
  expect(api.getFilesWithFallback).toHaveBeenCalledTimes(2)
})

it.each(['快捷入口', '标签'])('%s 的右键目标保持高亮，关闭菜单后恢复且不改变导航', async (section) => {
  const root = await mount()
  const link = root.querySelector<HTMLAnchorElement>(`nav[aria-label="${section}"] a`)!
  const current = root.querySelector('a[aria-current="page"]')!
  const path = router.currentRoute.value.fullPath

  link.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).not.toBeNull())
  link.dispatchEvent(new MouseEvent('mouseleave'))
  await nextTick()
  expect(link.classList.contains('ring-1')).toBe(true)
  expect(link.classList.contains('bg-primary/10')).toBe(true)
  expect(router.currentRoute.value.fullPath).toBe(path)
  expect(current.getAttribute('aria-current')).toBe('page')

  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull())
  expect(link.classList.contains('ring-1')).toBe(false)
  expect(link.classList.contains('bg-primary/10')).toBe(false)
  expect(current.getAttribute('aria-current')).toBe('page')
})

it('右键从快捷入口切换到标签时只高亮当前菜单目标', async () => {
  const root = await mount()
  const shortcut = root.querySelector<HTMLAnchorElement>('nav[aria-label="快捷入口"] a')!
  const tag = root.querySelector<HTMLAnchorElement>('nav[aria-label="标签"] a')!
  shortcut.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(shortcut.classList.contains('ring-1')).toBe(true))
  tag.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  await vi.waitFor(() => {
    expect(tag.classList.contains('ring-1')).toBe(true)
    expect(shortcut.classList.contains('ring-1')).toBe(false)
    expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1)
  })
})
