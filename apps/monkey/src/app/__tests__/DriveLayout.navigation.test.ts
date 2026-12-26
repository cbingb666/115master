// @vitest-environment jsdom

import { getByRole } from '@testing-library/dom'
import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { MAX_ACTIVE_DRIVE_ENTRIES, MAX_BACKGROUND_DRIVE_ENTRIES } from '@/app/driveHistory'
import { appModal } from '@/app/modal'
import { router } from '@/app/router'
import { rememberRecentFolder } from '@/pages/recent/folder'
import { historyAccount } from '@/pages/video/data/historyAccount'
import {
  contextmenu,
  mount,
  setupDriveLayoutHooks,
  unmountLastDriveLayoutApp,
} from './driveLayoutHarness'

const api = vi.hoisted(() => ({
  getFileInfo: vi.fn(),
  getShortcuts: vi.fn(),
  getLabels: vi.fn(),
  addLabels: vi.fn(),
  getRbList: vi.fn(),
  getFilesIndexInfo: vi.fn(),
  topFiles: vi.fn(),
  starFiles: vi.fn(),
  scoreFiles: vi.fn(),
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

vi.mock('@/adapters/movieSource/actress', () => ({
  actressFaceDB: { init: vi.fn(), findActress: vi.fn() },
}))

vi.mock('$', async original => ({
  ...await original<typeof import('$')>(),
  GM_getValue: vi.fn(),
  GM_setValue: vi.fn(),
}))

vi.mock('assjs', () => ({ default: vi.fn() }))

setupDriveLayoutHooks(api, databases)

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

it('所在目录仅高亮目标文件 ID，不按同名副本或文件夹匹配', async () => {
  const file = { fc: 1, cid: '42', n: '同名.mp4', s: 24, t: 0 }
  api.getFilesWithFallback.mockResolvedValueOnce({
    state: true,
    data: [{ ...file, fid: '17' }, { ...file, fid: '18' }, { fc: 0, cid: '18', pid: '42', n: '同名', s: 0, t: 0 }],
    count: 3,
    path: [],
  })
  const root = await mount('/drive/42?locate=18')
  await vi.waitFor(() => expect(root.querySelectorAll('[data-located]')).toHaveLength(1))
  expect(root.querySelector('[data-located]')?.getAttribute('aria-posinset')).toBe('2')
})

it.each(['为空', '已删除'])('最近播放原目录%s时替换为文件新位置，并高亮目标', async (reason) => {
  const account = { uid: '7', signal: new AbortController().signal }
  historyAccount.value = account
  const remove = router.beforeEach((to) => {
    if (to.path === '/drive/42')
      rememberRecentFolder(to, { eventId: '9', fid: '18', pickCode: 'mock18' }, account)
  })
  try {
    api.getFilesWithFallback.mockResolvedValueOnce(reason === '为空' ? { state: true, data: [], count: 0, path: [] } : { state: false, message: '目录已删除' })
      .mockResolvedValueOnce({ state: true, data: [{ fc: 1, cid: '64', fid: '18', n: '测试.mp4', s: 24, t: 0 }], count: 1, path: [] })
    api.getFileInfo.mockResolvedValueOnce({ state: true, data: { file_category: 1, file_id: '18', parent_id: '64', pick_code: 'mock18' } })
    const root = await mount('/drive/42?locate=18')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/drive/64?locate=18'))
    await vi.waitFor(() => expect(root.querySelectorAll('[data-located]')).toHaveLength(1))
    expect(api.getFileInfo).toHaveBeenCalledTimes(1)
  }
  finally {
    remove()
    historyAccount.value = undefined
  }
})

it('切换文件夹时保留侧栏节点和滚动位置', async () => {
  const root = await mount('/drive/0')
  const sider = root.querySelector<HTMLElement>('[role="region"][aria-label="快捷入口和标签"]')!
  sider.scrollTop = 120
  await router.push('/drive/42')
  expect(root.querySelector('[role="region"][aria-label="快捷入口和标签"]')).toBe(sider)
  expect(sider.scrollTop).toBe(120)
})

it('逐级返回父目录时保留每层滚动位置，浏览器仍可前进到子目录', async () => {
  const path = [{ cid: '0', name: '根目录' }, { cid: '42', name: '父目录' }, { cid: '55', name: '子目录' }]
  api.getFilesWithFallback.mockImplementation(({ cid }) => Promise.resolve({
    state: true,
    data: [],
    count: 0,
    path: path.slice(0, path.findIndex(item => item.cid === cid) + 1),
  }))
  const root = await mount('/drive/0')
  const scroll = () => root.querySelector<HTMLElement>('[data-app-drive-active="true"] [data-app-drive-scroll]')!
  const up = async () => {
    const button = await vi.waitFor(() => getByRole(root, 'button', { name: '返回上一级' }))
    button.click()
  }
  scroll().scrollTop = 320
  await router.push('/drive/42')
  await vi.waitFor(() => expect(scroll().scrollTop).toBe(0))
  scroll().scrollTop = 180
  await router.push('/drive/55')
  await up()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/42'))
  expect(scroll().scrollTop).toBe(180)
  await up()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/0'))
  expect(scroll().scrollTop).toBe(320)
  router.forward()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/42'))
})

it('从收藏打开子目录时，返回上一级应打开真实父目录', async () => {
  api.getFilesWithFallback.mockResolvedValue({
    state: true,
    data: [],
    count: 0,
    path: [{ cid: '0', name: '根目录' }, { cid: '42', name: '父目录' }, { cid: '55', name: '子目录' }],
  })
  const root = await mount('/drive/star')
  await router.push('/drive/55')
  const button = await vi.waitFor(() => getByRole(root, 'button', { name: '返回上一级' }))
  button.click()
  await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/drive/42'))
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
  unmountLastDriveLayoutApp()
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

it.each([false, true])('更新目录评分后返回原列表会重新读取评分，首次读取尚未完成=%s', async (delayInitialRead) => {
  let score = 2
  const home = { cid: '0', name: '根目录' }
  const folder = { fc: 0, cid: '42', pid: '0', n: '子目录', s: 0, t: 0 }
  const list = (cid: string, value: number) => ({
    state: true,
    data: cid === '0' ? [{ ...folder, score: value }] : [],
    count: cid === '0' ? 1 : 0,
    path: cid === '0' ? [home] : [home, { cid: folder.cid, name: folder.n }],
  })
  let finishInitialRead: (data: ReturnType<typeof list>) => void = () => {}
  const firstRead = new Promise<ReturnType<typeof list>>((resolve) => {
    finishInitialRead = resolve
  })
  let initialReadStarted = false
  api.getFilesWithFallback.mockImplementation(async ({ cid }) => {
    if (delayInitialRead && cid === '0' && !initialReadStarted) {
      initialReadStarted = true
      return firstRead
    }
    return list(cid, score)
  })
  api.scoreFiles.mockImplementation(async (params) => {
    score = params.score
    return { state: true }
  })

  const root = await mount('/drive/0')
  const original = '[data-app-drive-active="true"] [aria-label="评分 2 星，满分 5 星"]'
  if (delayInitialRead)
    await vi.waitFor(() => expect(initialReadStarted).toBe(true))
  else
    await vi.waitFor(() => expect(root.querySelector(original)).not.toBeNull())
  await router.push('/drive/42')
  const target = await vi.waitFor(() => getByRole(root, 'button', { name: '查看路径，当前：子目录' }))
  const menu = await contextmenu(target, '文件操作')
  const action = await vi.waitFor(() => getByRole(menu, 'menuitem', { name: '评分' }))
  action.click()
  const dialog = await vi.waitFor(() => getByRole(document.body, 'dialog', { name: '评分' }))
  expect(getByRole<HTMLInputElement>(dialog, 'radio', { name: '2 星' }).checked).toBe(true)
  getByRole(dialog, 'radio', { name: '5 星' }).click()
  getByRole(dialog, 'button', { name: '保存' }).click()
  await vi.waitFor(() => expect(api.scoreFiles).toHaveBeenCalledExactlyOnceWith({ file_id: '42', score: 5 }))
  if (delayInitialRead)
    finishInitialRead(list('0', 2))
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="false"] [aria-label="评分 2 星，满分 5 星"]')).not.toBeNull())
  router.back()
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"] [aria-label="评分 5 星，满分 5 星"]')).not.toBeNull())
})

it('切换目录时关闭文件操作菜单，返回后保留原入口并可重命名', async () => {
  api.getFilesWithFallback.mockImplementation(params => Promise.resolve({
    state: true,
    data: [{ fc: 0, cid: params.cid === '0' ? '42' : '99', pid: params.cid, n: params.cid === '0' ? '原目录' : '子目录', s: 0, t: 0 }],
    count: 1,
    path: [],
  }))
  const root = await mount('/drive/0')
  await vi.waitFor(() => expect(root.querySelector('[role="listitem"]')?.textContent).toContain('原目录'))
  const scroll = root.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
  const item = scroll.querySelector<HTMLElement>('[role="listitem"]')!
  const more = getByRole(item, 'button', { name: '更多操作：原目录' })
  more.click()
  await vi.waitFor(() => expect(more.getAttribute('aria-expanded')).toBe('true'))

  await router.push('/drive/42')
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"]')?.textContent).toContain('子目录'))
  expect(scroll.getAttribute('data-app-drive-active')).toBe('false')
  expect(scroll.hasAttribute('inert')).toBe(true)
  expect(more.getAttribute('aria-expanded')).toBe('false')
  expect(document.querySelector('[role="menu"][aria-label="文件操作"]')).toBeNull()

  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/0'))
  await nextTick()
  expect(scroll.getAttribute('data-app-drive-active')).toBe('true')
  expect(scroll.querySelector('[role="listitem"]')).toBe(item)
  expect(getByRole(item, 'button', { name: '更多操作：原目录' })).toBe(more)

  more.click()
  const rename = await vi.waitFor(() => getByRole(document.body, 'menuitem', { name: '重命名' }))
  rename.click()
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

it.each(['list', 'card'])('网盘 %s 视图通过文件操作菜单重命名并保存', async (view) => {
  localStorage.setItem('115Master_drive_view_type', view)
  api.getFilesWithFallback.mockResolvedValue({
    state: true,
    data: [{ fc: 1, fid: 'file', cid: '42', n: '旧文件.txt', ico: 'txt', s: 1, t: 0 }],
    count: 1,
    path: [{ cid: '0', name: '根目录' }, { cid: '42', name: '父目录' }],
  })
  api.batchRenameFiles.mockResolvedValue({ state: true })
  const root = await mount('/drive/42')
  const list = await vi.waitFor(() => getByRole(root, 'list', { name: '文件列表' }))
  const item = getByRole(list, 'listitem')
  expect(item.getAttribute('data-view-type')).toBe(view)
  expect(item.querySelector('button[aria-label="重命名：旧文件.txt"]')).toBeNull()
  const menu = await contextmenu(item, '文件操作')
  getByRole(menu, 'menuitem', { name: '重命名' }).click()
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

it('滚动容器内的框选宿主随内容撑开且不收缩', async () => {
  const root = await mount('/drive/0')
  const body = root.querySelector<HTMLElement>('[data-app-drive-active="true"] [data-app-drive-scroll] > .drive-page__body')
  expect(body).not.toBeNull()
  expect([...body!.classList]).toEqual(expect.arrayContaining(['flex-col', 'grow', 'shrink-0']))
  expect(body!.classList.contains('min-h-full')).toBe(false)
})

it('连续浏览超出常驻上限时卸载旧目录子树，后退重建并恢复滚动位置', async () => {
  api.getFilesWithFallback.mockImplementation(params => Promise.resolve({
    state: true,
    data: [{ fc: 0, cid: `child-${params.cid}`, pid: params.cid, n: `目录-${params.cid}`, s: 0, t: 0 }],
    count: 1,
    path: [],
  }))
  const root = await mount('/drive/0')
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"] [role="listitem"]')?.textContent).toContain('目录-0'))
  const firstEntryId = root.querySelector<HTMLElement>('[data-app-drive-active="true"]')!.dataset.appDriveEntry
  const firstScroll = root.querySelector<HTMLElement>('[data-app-drive-active="true"] [data-app-drive-scroll]')!
  firstScroll.scrollTop = 260

  for (let i = 1; i <= MAX_ACTIVE_DRIVE_ENTRIES + 2; i++) {
    await router.push(`/drive/${i}`)
    await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"] [role="listitem"]')?.textContent).toContain(`目录-${i}`))
    expect(root.querySelectorAll('[data-app-drive-entry]').length).toBeLessThanOrEqual(MAX_ACTIVE_DRIVE_ENTRIES)
  }
  expect(root.querySelectorAll('[data-app-drive-entry]')).toHaveLength(MAX_ACTIVE_DRIVE_ENTRIES)
  expect(root.querySelector(`[data-app-drive-entry="${firstEntryId}"]`)).toBeNull()

  const beforeNearBack = api.getFilesWithFallback.mock.calls.length
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe(`/drive/${MAX_ACTIVE_DRIVE_ENTRIES + 1}`))
  await nextTick()
  expect(api.getFilesWithFallback).toHaveBeenCalledTimes(beforeNearBack)

  router.go(-(MAX_ACTIVE_DRIVE_ENTRIES + 1))
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/0'))
  await vi.waitFor(() => {
    const active = root.querySelector<HTMLElement>('[data-app-drive-active="true"]')
    expect(active?.dataset.appDriveEntry).not.toBe(firstEntryId)
    expect(active?.textContent).toContain('目录-0')
  })
  await vi.waitFor(() => {
    const restoredScroll = root.querySelector<HTMLElement>('[data-app-drive-active="true"] [data-app-drive-scroll]')
    expect(restoredScroll?.scrollTop).toBe(260)
  })
})

it('离开 Space 进入非 Space 路由时裁剪隐藏目录子树，返回时直接恢复最近页', async () => {
  api.getFilesWithFallback.mockImplementation(params => Promise.resolve({
    state: true,
    data: [{ fc: 0, cid: `child-${params.cid}`, pid: params.cid, n: `目录-${params.cid}`, s: 0, t: 0 }],
    count: 1,
    path: [],
  }))
  const root = await mount('/drive/0')
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"] [role="listitem"]')?.textContent).toContain('目录-0'))
  for (let i = 1; i < MAX_ACTIVE_DRIVE_ENTRIES; i++) {
    await router.push(`/drive/${i}`)
    await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"] [role="listitem"]')?.textContent).toContain(`目录-${i}`))
  }
  expect(root.querySelectorAll('[data-app-drive-entry]')).toHaveLength(MAX_ACTIVE_DRIVE_ENTRIES)
  const lastView = root.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
  const lastScroll = lastView.querySelector<HTMLElement>('[data-app-drive-scroll]')!
  lastScroll.scrollTop = 180

  await router.push('/mcp')
  await vi.waitFor(() => expect(root.querySelectorAll('[data-app-drive-entry]')).toHaveLength(MAX_BACKGROUND_DRIVE_ENTRIES))

  const beforeReturn = api.getFilesWithFallback.mock.calls.length
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe(`/drive/${MAX_ACTIVE_DRIVE_ENTRIES - 1}`))
  await nextTick()
  expect(root.querySelector('[data-app-drive-active="true"]')).toBe(lastView)
  expect(lastScroll.scrollTop).toBe(180)
  expect(api.getFilesWithFallback).toHaveBeenCalledTimes(beforeReturn)
})

it('超限淘汰旧页后跨页评分仅同步活实例，后退回已淘汰页重新拉取最新评分', async () => {
  let score = 2
  const home = { cid: '0', name: '根目录' }
  const folder = { fc: 0, cid: '42', pid: '0', n: '子目录', s: 0, t: 0 }
  api.getFilesWithFallback.mockImplementation(async ({ cid }) => ({
    state: true,
    data: cid === '0' ? [{ ...folder, score }] : [{ fc: 0, cid: `sub-${cid}`, pid: cid, n: `目录-${cid}`, s: 0, t: 0 }],
    count: 1,
    path: cid === '0' ? [home] : [home, { cid, name: cid === '42' ? folder.n : `目录-${cid}` }],
  }))
  api.scoreFiles.mockImplementation(async (params) => {
    score = params.score
    return { state: true }
  })

  const root = await mount('/drive/0')
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"] [aria-label="评分 2 星，满分 5 星"]')).not.toBeNull())
  const firstEntryId = root.querySelector<HTMLElement>('[data-app-drive-active="true"]')!.dataset.appDriveEntry
  for (let i = 1; i <= MAX_ACTIVE_DRIVE_ENTRIES; i++) {
    await router.push(`/drive/${i}`)
    await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"]')?.textContent).toContain(`目录-${i}`))
  }
  await router.push('/drive/42')
  await vi.waitFor(() => expect(root.querySelector(`[data-app-drive-entry="${firstEntryId}"]`)).toBeNull())

  const target = await vi.waitFor(() => getByRole(root, 'button', { name: '查看路径，当前：子目录' }))
  const menu = await contextmenu(target, '文件操作')
  const action = await vi.waitFor(() => getByRole(menu, 'menuitem', { name: '评分' }))
  action.click()
  const dialog = await vi.waitFor(() => getByRole(document.body, 'dialog', { name: '评分' }))
  getByRole(dialog, 'radio', { name: '5 星' }).click()
  getByRole(dialog, 'button', { name: '保存' }).click()
  await vi.waitFor(() => expect(api.scoreFiles).toHaveBeenCalledExactlyOnceWith({ file_id: '42', score: 5 }))

  router.go(-(MAX_ACTIVE_DRIVE_ENTRIES + 1))
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/0'))
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"] [aria-label="评分 5 星，满分 5 星"]')).not.toBeNull())
})
