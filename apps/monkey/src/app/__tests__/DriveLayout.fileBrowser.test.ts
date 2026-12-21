// @vitest-environment jsdom

import { expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { appModal } from '@/app/modal'
import { router } from '@/app/router'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import { uploads } from '@/uploads/runtime'
import {
  contextmenu,
  mount,
  setupDriveLayoutHooks,
  unmountLastDriveLayoutApp,
} from './driveLayoutHarness'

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

it.each(['list', 'card'])('文件浏览器 %s 从更多菜单重命名时保留当前目录，返回上级恢复目录位置', async (view) => {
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
    expect(row.querySelector('button[aria-label="重命名：弹窗子目录"]')).toBeNull()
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
    button.click()
    await vi.waitFor(() => expect(button.getAttribute('aria-expanded')).toBe('true'))
    document.querySelector<HTMLButtonElement>('[role="menu"] [data-ui-action-menu-item="rename"]')!.click()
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

it('文件浏览器切换目录时保留位置栏的滚动和展开状态', async () => {
  const targets = Array.from({ length: 12 }, (_, index) => ({ cid: String(200 + index), n: `历史目录 ${index + 1}` }))
  api.getMoveTargets.mockResolvedValue({ state: true, data: { list: targets } })
  api.getFilesWithFallback.mockImplementation(async ({ cid }) => ({
    state: true,
    data: cid === '0'
      ? [{ fc: 0, cid: '42', pid: '0', n: '旅行资料', s: 0, t: 0 }]
      : [],
    count: cid === '0' ? 1 : 0,
    path: [{ cid, name: cid === '0' ? '根目录' : '旅行资料' }],
  }))
  const Opener = defineComponent({
    setup() {
      const browser = useFileBrowserDialog()
      return () => h('button', { onClick: () => void browser.pick({ intent: 'move', initialCid: '0' }) }, '选择目录')
    },
  })
  const root = await mount('/drive/0', h(Opener))
  ;[...root.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '选择目录')!.click()
  const view = () => document.querySelector('[data-app-file-browser-active="true"]')
  await vi.waitFor(() => expect(view()?.querySelector('[role="listitem"]')?.textContent).toContain('旅行资料'))
  const dialog = view()!.closest('dialog')!
  const rail = () => [...dialog.querySelectorAll<HTMLElement>('[data-file-browser-locations="rail"]')]
    .find(element => !element.closest('[data-app-file-browser-active="false"]'))
  const shortcut = 'button[aria-label="快捷入口：旅行资料"]'
  const showMore = 'button[aria-label="显示其余 2 个最近移动目录"]'
  try {
    await vi.waitFor(() => expect(rail()?.querySelector(showMore)).toBeInstanceOf(HTMLButtonElement))
    rail()!.querySelector<HTMLButtonElement>(showMore)!.click()
    await nextTick()
    rail()!.scrollTop = 120
    const shortcutRequests = api.getShortcuts.mock.calls.length
    view()!.querySelector<HTMLButtonElement>('[role="listitem"] button')!.click()

    await vi.waitFor(() => expect(rail()?.querySelector(shortcut)?.getAttribute('aria-current')).toBe('location'))
    expect(rail()?.scrollTop).toBe(120)
    expect(rail()?.querySelector('button[aria-label="收起最近移动目录"]')).toBeInstanceOf(HTMLButtonElement)
    expect(api.getShortcuts).toHaveBeenCalledTimes(shortcutRequests)
    expect(api.getMoveTargets).toHaveBeenCalledTimes(1)
  }
  finally {
    ;[...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '取消')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBeUndefined())
    await vi.waitFor(() => expect(dialog.isConnected).toBe(false))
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
  expect(document.documentElement.hasAttribute('data-app-file-scroll-active')).toBe(false)
  ;[...root.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '选择网盘字幕')!.click()
  try {
    await vi.waitFor(() => expect(api.getFilesWithFallback).toHaveBeenCalled())
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(api.getFilesWithFallback).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(document.querySelector('[data-app-file-browser-active="true"] [role="listitem"]')?.textContent).toContain('字幕目录'))
    expect(document.documentElement.hasAttribute('data-app-file-scroll-active')).toBe(true)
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
  expect(document.documentElement.hasAttribute('data-app-file-scroll-active')).toBe(false)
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

  expect(document.documentElement.hasAttribute('data-app-file-scroll-active')).toBe(true)
  const driveVisit = root.querySelector<HTMLElement>('[data-app-drive-active="true"]')!
  const driveHeader = driveVisit.querySelector<HTMLElement>('[data-ui-header]')!
  const driveScroll = driveVisit.querySelector<HTMLElement>('[data-app-drive-scroll]')!
  expect(driveVisit.classList.contains('overflow-hidden')).toBe(true)
  expect(driveScroll.classList.contains('overscroll-y-contain')).toBe(true)
  expect(driveScroll.classList.contains('overscroll-y-none')).toBe(false)
  expect(driveScroll.hasAttribute('data-ui-scrollbar-scroll-only')).toBe(false)
  expect(driveScroll.contains(driveHeader)).toBe(false)
  expect(driveScroll.contains(driveVisit.querySelector('[role="listitem"]'))).toBe(true)

  const menu = await contextmenu(driveVisit.querySelector('[role="listitem"]')!, '文件操作')
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="move"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('[data-file-browser-scroll] [role="listitem"]')).not.toBeNull())

  const browserView = document.querySelector<HTMLElement>('[data-app-file-browser-active="true"]')!
  const browserHeader = browserView.querySelector<HTMLElement>('[data-ui-dialog-header]')!
  const browserScroll = browserView.querySelector<HTMLElement>('[data-file-browser-scroll]')!
  const dialog = browserView.closest('dialog')!
  const browserLocations = dialog.querySelector<HTMLElement>('[data-file-browser-locations="rail"]')!
  try {
    expect(document.documentElement.hasAttribute('data-app-file-scroll-active')).toBe(true)
    expect(browserScroll.classList.contains('overscroll-y-contain')).toBe(true)
    expect(browserScroll.classList.contains('overscroll-y-none')).toBe(false)
    expect(browserScroll.contains(browserHeader)).toBe(false)
    expect(browserScroll.contains(browserView.querySelector('[role="listitem"]'))).toBe(true)
    expect(browserScroll.hasAttribute('data-ui-scrollbar-scroll-only')).toBe(true)
    expect(browserLocations.hasAttribute('data-ui-scrollbar-scroll-only')).toBe(true)
    expect(browserLocations.classList.contains('overscroll-y-contain')).toBe(true)
    expect(browserLocations.classList.contains('overscroll-y-none')).toBe(false)
  }
  finally {
    ;[...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '取消')!.click()
    await vi.waitFor(() => expect(document.body.contains(browserView)).toBe(false))
  }
  expect(document.documentElement.hasAttribute('data-app-file-scroll-active')).toBe(true)
  await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/drive/0'))
  await router.push('/drive/trash')
  expect(document.documentElement.hasAttribute('data-app-file-scroll-active')).toBe(false)

  await router.push('/drive/0')
  expect(document.documentElement.hasAttribute('data-app-file-scroll-active')).toBe(true)
  unmountLastDriveLayoutApp()
  expect(document.documentElement.hasAttribute('data-app-file-scroll-active')).toBe(false)
})

it('上传目录选择器在无子文件夹目录显示「没有子文件夹，可上传到这里」且可确认，普通空目录与选文件模式保持「暂无文件」', async () => {
  api.getOfflineDownloadPath.mockResolvedValue({ state: true, data: [] })
  api.getFilesWithFallback.mockImplementation(params => Promise.resolve({
    state: true,
    data: params.cid === '50'
      ? (params.nf === '1'
          ? []
          : [{ fc: 1, fid: 'photo-1', cid: '50', n: '海边.jpg', ico: 'jpg', s: 1024, t: 0 }])
      : [],
    count: params.cid === '50' && params.nf !== '1' ? 1 : 0,
    path: params.cid === '50'
      ? [{ cid: '0', name: '根目录' }, { cid: '50', name: '图片' }]
      : [{ cid: '0', name: '根目录' }, { cid: '60', name: '空目录' }],
  }))
  api.searchFiles.mockResolvedValue({ state: true, data: [], count: 0 })

  let pickedUpload: unknown
  let pickedFile: unknown
  const Opener = defineComponent({
    setup() {
      const browser = useFileBrowserDialog()
      return () => h('div', [
        h('button', {
          onClick: () => {
            void browser.pick({ intent: 'upload', initialCid: '50' }).then(value => pickedUpload = value)
          },
        }, '打开上传选择器'),
        h('button', {
          onClick: () => {
            void browser.pick({ intent: 'file', initialCid: '60' }).then(value => pickedFile = value)
          },
        }, '打开文件选择器'),
      ])
    },
  })

  const root = await mount('/drive/60', h(Opener))
  await vi.waitFor(() => expect(root.querySelector('[data-file-list-empty]')?.textContent).toContain('暂无文件'))

  ;[...root.querySelectorAll('button')].find(button => button.textContent === '打开上传选择器')!.click()
  await vi.waitFor(() => expect(document.querySelector('[data-app-file-browser-active="true"] [data-file-list-empty]')).not.toBeNull())
  const uploadView = document.querySelector<HTMLElement>('[data-app-file-browser-active="true"]')!
  const uploadDialog = uploadView.closest('dialog')!
  expect(uploadView.querySelector('[data-file-list-empty]')?.textContent).toContain('没有子文件夹，可上传到这里')
  expect(uploadView.querySelector('[data-file-list-empty]')?.textContent).not.toContain('暂无文件')

  uploadView.querySelector<HTMLButtonElement>('button[aria-label="搜索"]')!.click()
  await nextTick()
  const searchInput = uploadView.querySelector<HTMLInputElement>('input[aria-label="搜索目录"]')!
  searchInput.value = '不存在'
  searchInput.dispatchEvent(new Event('input', { bubbles: true }))
  searchInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }))
  await vi.waitFor(() => expect(uploadView.querySelector('[data-file-list-empty]')?.textContent).toContain('没有找到匹配的文件夹'))
  expect(uploadView.querySelector('[data-file-list-empty]')?.textContent).not.toContain('可上传到这里')

  ;[...uploadView.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '取消')!.click()
  await vi.waitFor(() => expect(uploadView.querySelector('[data-file-list-empty]')?.textContent).toContain('没有子文件夹，可上传到这里'))

  const confirmButton = [...uploadDialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '上传到此目录')!
  expect(confirmButton.disabled).toBe(false)
  confirmButton.click()
  await vi.waitFor(() => expect(pickedUpload).toEqual({
    cid: '50',
    path: [{ cid: '0', name: '全部文件' }, { cid: '50', name: '图片' }],
  }))

  ;[...root.querySelectorAll('button')].find(button => button.textContent === '打开文件选择器')!.click()
  await vi.waitFor(() => expect(document.querySelector('[data-app-file-browser-active="true"] [data-file-list-empty]')).not.toBeNull())
  const fileView = document.querySelector<HTMLElement>('[data-app-file-browser-active="true"]')!
  const fileDialog = fileView.closest('dialog')!
  expect(fileView.querySelector('[data-file-list-empty]')?.textContent).toContain('暂无文件')
  ;[...fileDialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '取消')!.click()
  await vi.waitFor(() => expect(pickedFile).toBe(false))
})
