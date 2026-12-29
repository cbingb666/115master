// @vitest-environment jsdom

import { Buffer } from 'node:buffer'
import { fireEvent, getAllByRole, getByRole } from '@testing-library/dom'
import { expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { appModal } from '@/app/modal'
import { router } from '@/app/router'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import {
  contextmenu,
  mount,
  setupDriveLayoutHooks,
} from './driveLayoutHarness'

const api = vi.hoisted(() => ({
  getUserAq: vi.fn(),
  getShortcuts: vi.fn(),
  setShortcuts: vi.fn(),
  postOfflineAddUrls: vi.fn(),
  getOfflineGetQuotaPackageInfo: vi.fn(),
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
  drive115: { user: api, file: api, tag: { getLabels: api.getLabels, addLabels: api.addLabels }, upload: { account: api.account }, offline: api },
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

const openInTab = vi.hoisted(() => vi.fn())
vi.mock('$', async original => ({
  ...await original<typeof import('$')>(),
  GM_getValue: vi.fn(),
  GM_openInTab: openInTab,
  GM_setValue: vi.fn(),
}))

vi.mock('assjs', () => ({ default: vi.fn() }))

setupDriveLayoutHooks(api, databases)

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

async function openFolderAction(entry: '条目' | '空白', route = '/drive/20') {
  const root = { cid: '0', name: '全部文件', aid: '1', pid: '0' }
  const parent = { ...root, cid: '10', name: '项目' }
  const folder = { ...root, cid: '20', name: '校对稿', pid: '10' }
  const next = { fc: 0, cid: '21', pid: '10', n: '终稿', s: 0, t: 0 }
  const file = { fc: 1, fid: '30', cid: '20', n: '说明.txt', ico: 'txt', s: 1, t: 0 }
  api.getUserAq.mockResolvedValue({ state: true, data: { uid: 7 } })
  api.getFilesWithFallback.mockImplementation(async ({ cid }) => cid === '20'
    ? { state: true, path: [root, parent, folder], data: [file], count: 1 }
    : { state: true, path: [root, parent], data: [next], count: 1 })
  api.getFiles.mockResolvedValue({
    state: true,
    path: [root, parent],
    offset: 0,
    count: 2,
    data: [{ fc: 0, cid: '20', pid: '10', n: '校对稿' }, next],
  })
  api.deleteFiles.mockResolvedValue({ state: true })
  const host = await mount(route)
  const list = await vi.waitFor(() => getByRole(host, 'region', { name: '文件内容' }))
  const menu = entry === '空白'
    ? await contextmenu(list)
    : await contextmenu(getByRole(list, 'listitem'), '文件操作')
  return { menu, host }
}

it.each(['条目', '空白'] as const)('%s右键删除上级目录，确认的目标始终为当前目录，成功后聚焦同级文件夹', async (entry) => {
  const { menu, host } = await openFolderAction(entry)
  expect(getAllByRole(menu, 'menuitem').slice(-2).map(item => item.textContent))
    .toEqual(entry === '条目' ? ['删除上级目录', '删除'] : ['全选', '删除上级目录'])
  getByRole(menu, 'menuitem', { name: '删除上级目录' }).click()
  const dialog = await vi.waitFor(() => getByRole(document.body, 'dialog', { name: '删除上级目录' }))
  expect(dialog.textContent).toContain('当前文件夹「校对稿」及其全部内容')
  expect(dialog.textContent).toContain('全部文件 / 项目 / 校对稿')
  expect(api.getFiles).not.toHaveBeenCalled()
  vi.useFakeTimers()
  try {
    const confirm = getByRole(dialog, 'button', { name: '删除整个文件夹' })
    confirm.click()
    confirm.click()
    await vi.advanceTimersByTimeAsync(999)
    expect(api.getFiles).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(api.getFiles).toHaveBeenCalledTimes(1)
    expect(api.deleteFiles).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1200)
    expect(api.deleteFiles).toHaveBeenCalledExactlyOnceWith({ 'pid': '10', 'fid[0]': '20' })
    expect(router.currentRoute.value.path).toBe('/drive/10')
    expect(host.querySelector('[data-keyboard-current]')?.textContent).toContain('终稿')
    expect(document.activeElement).toBe(getByRole(host, 'region', { name: '文件内容' }))
  }
  finally {
    vi.useRealTimers()
  }
})

it.each(['取消', '切换目录', '无权读取', '删除失败', '账号变化'] as const)('删除上级目录时%s不错误提交或跳转', async (reason) => {
  const { menu } = await openFolderAction('空白')
  getByRole(menu, 'menuitem', { name: '删除上级目录' }).click()
  const dialog = await vi.waitFor(() => getByRole(document.body, 'dialog', { name: '删除上级目录' }))
  if (reason === '无权读取')
    api.getFiles.mockResolvedValue({ state: false })
  if (reason === '删除失败')
    api.deleteFiles.mockResolvedValue({ state: false, message: '无权删除' })
  if (reason === '账号变化')
    api.getUserAq.mockResolvedValue({ state: true, data: { uid: 8 } })
  vi.useFakeTimers()
  try {
    getByRole(dialog, 'button', { name: reason === '取消' ? '取消' : '删除整个文件夹' }).click()
    await vi.advanceTimersByTimeAsync(1100)
    if (reason === '切换目录')
      await router.push('/drive/55')
    await vi.advanceTimersByTimeAsync(2500)
    expect(api.deleteFiles).toHaveBeenCalledTimes(reason === '删除失败' ? 1 : 0)
    expect(router.currentRoute.value.path).toBe(reason === '切换目录' ? '/drive/55' : '/drive/20')
  }
  finally {
    vi.useRealTimers()
  }
})

it.each(['/drive/20?type=4', '/drive/20?star=1', '/drive/star/20'])('筛选或虚拟视图 %s 不提供目录删除', async (route) => {
  const { menu } = await openFolderAction('空白', route)
  expect(menu.textContent).not.toContain('删除上级目录')
})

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
  links[0]!.addEventListener('click', event => event.preventDefault(), { capture: true, once: true })
  links[0]!.click()
  expect(openInTab).toHaveBeenCalledExactlyOnceWith(url.href, { active: true })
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
  await vi.waitFor(() => {
    expect(document.body.contains(dialog)).toBe(false)
    expect(document.querySelector('dialog[open]')).toBeNull()
    expect(router.currentRoute.value.query._modal).toBeUndefined()
    expect(router.currentRoute.value.query.fb_cid).toBeUndefined()
  })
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
  await vi.waitFor(() => expect(document.body.textContent).toContain('删除所选的 1 项？'))
  const dialog = [...document.querySelectorAll('dialog')].find(item => item.textContent?.includes('删除所选的 1 项？'))!
  ;[...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '删除')!.click()

  await vi.waitFor(() => expect(api.deleteFiles).toHaveBeenCalledWith({ 'pid': '42', 'fid[0]': 'image-new' }))
  expect(api.deleteFiles).not.toHaveBeenCalledWith(expect.objectContaining({ 'fid[0]': 'video-old' }))
  await vi.waitFor(() => expect(document.body.textContent).not.toContain('删除所选的 1 项？'))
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

it('混选文件和文件夹后可右键统一评分，保存后两个条目直接更新', async () => {
  api.getFilesWithFallback.mockResolvedValue({
    state: true,
    data: [
      { fc: 0, cid: '11', pid: '0', n: '目录', s: 0, t: 0, score: 2 },
      { fc: 1, fid: '12', cid: '0', n: '笔记.txt', ico: 'txt', iv: 0, pc: 'note', s: 1, t: 0, score: 4 },
    ],
    count: 2,
    path: [],
  })
  api.scoreFiles.mockResolvedValue({ state: true })
  const root = await mount('/drive/0')
  const content = await vi.waitFor(() => {
    const content = getByRole(root, 'region', { name: '文件内容' })
    expect(getAllByRole(content, 'listitem')).toHaveLength(2)
    return content
  })
  const blankMenu = await contextmenu(content)
  getByRole(blankMenu, 'menuitem', { name: '全选' }).click()
  await vi.waitFor(() => expect(content.querySelectorAll('[data-checked="true"][role="listitem"]')).toHaveLength(2))

  const menu = await contextmenu(getAllByRole(content, 'listitem')[0], '文件操作')
  getByRole(menu, 'menuitem', { name: '评分' }).click()
  const dialog = await vi.waitFor(() => getByRole(document.body, 'dialog', { name: '评分' }))
  expect(dialog.textContent).toContain('已选 2 项')
  expect(dialog.textContent).toContain('所选文件评分不同')
  const reads = api.getFilesWithFallback.mock.calls.length
  getByRole(dialog, 'radio', { name: '5 星' }).click()
  getByRole(dialog, 'button', { name: '保存' }).click()

  await vi.waitFor(() => expect(getAllByRole(content, 'img', { name: '评分 5 星，满分 5 星' })).toHaveLength(2))
  expect(api.scoreFiles).toHaveBeenCalledExactlyOnceWith({ file_id: ['11', '12'], score: 5 })
  expect(api.getFilesWithFallback).toHaveBeenCalledTimes(reads)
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
  { section: '快捷入口', name: '旅行资料', actions: ['上传到此', '离线下载到此', '移除快捷入口'] },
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

it.each(['上传到此', '离线下载到此'])('无效快捷入口执行%s时提示错误，不回退到默认目录', async (label) => {
  api.getShortcuts.mockResolvedValue({ state: true, data: { list: [{ file_id: '0', file_name: '旅行资料', sort: '1' }] } })
  const root = await mount('/drive/15')
  const menu = await contextmenu(root.querySelector('[data-app-shortcut-id="0"]')!, '快捷入口操作')
  getByRole(menu, 'menuitem', { name: label }).click()
  const dialog = await vi.waitFor(() => getByRole(document.body, 'dialog', { name: '快捷入口无效' }))
  getByRole(dialog, 'button', { name: '确认' }).click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())
  expect(api.getOfflineDownloadPath).not.toHaveBeenCalled()
  expect(router.currentRoute.value.path).toBe('/drive/15')
})

it('快捷入口离线下载取消后可换目标，普通入口仍使用浏览目录', async () => {
  api.getShortcuts.mockResolvedValue({ state: true, data: { list: [
    { file_id: '42', file_name: '旅行资料', sort: '2' },
    { file_id: '43', file_name: '照片', sort: '1' },
  ] } })
  api.getFilesWithFallback.mockResolvedValue({ state: true, data: [], count: 0, path: [{ cid: '15', name: '工作' }] })
  api.postOfflineAddUrls.mockResolvedValue({ state: true, result: [{ state: true }] })
  const root = await mount('/drive/15')
  const menu = await contextmenu(root.querySelector('[data-app-shortcut-id="42"]')!, '快捷入口操作')
  expect([...menu.querySelectorAll('[role=menuitem], [role=separator]')].map(item => item.textContent || item.role)).toEqual(['上传到此', '离线下载到此', 'separator', '移除快捷入口'])
  getByRole(menu, 'menuitem', { name: '离线下载到此' }).click()
  const destination = (name: string) => vi.waitFor(() => getByRole(document.body, 'button', { name: `选择保存目录，当前：${name}` }))
  await destination('旅行资料')
  getByRole(document.body, 'button', { name: '取消' }).click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())
  getByRole(root, 'button', { name: '离线下载' }).click()
  await destination('工作')
  getByRole(document.body, 'button', { name: '取消' }).click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())
  getByRole(root, 'button', { name: '更多操作：照片' }).click()
  const download = await vi.waitFor(() => getByRole(document.body, 'menuitem', { name: '离线下载到此' }))
  download.click()
  await destination('照片')
  fireEvent.input(document.querySelector('dialog textarea')!, { target: { value: 'https://example.com/photo.jpg' } })
  getByRole(document.body, 'button', { name: '开始下载' }).click()
  await vi.waitFor(() => expect(api.postOfflineAddUrls).toHaveBeenCalledWith(expect.objectContaining({ wp_path_id: '43' })))
  expect(api.getOfflineDownloadPath).not.toHaveBeenCalled()
  expect(router.currentRoute.value.path).toBe('/drive/15')
})

it('移除快捷入口先确认，只取消快捷入口，不删除文件夹', async () => {
  api.setShortcuts.mockResolvedValue({ state: true })
  const root = await mount()
  const menu = await contextmenu(root.querySelector('[data-app-shortcut-id="42"]')!, '快捷入口操作')
  getByRole(menu, 'menuitem', { name: '移除快捷入口' }).click()
  const dialog = await vi.waitFor(() => getByRole(document.body, 'dialog', { name: '移除快捷入口' }))
  expect(dialog.textContent).toContain('确定移除快捷入口“旅行资料”吗？文件夹本身不会被删除。')
  expect(api.setShortcuts).not.toHaveBeenCalled()
  getByRole(dialog, 'button', { name: '移除' }).click()
  await vi.waitFor(() => expect(api.setShortcuts).toHaveBeenCalledWith({ file_id: '42', op: 'delete' }))
  expect(api.deleteFiles).not.toHaveBeenCalled()
})

it.each(['/drive/42', '/drive/star/0'])('%s 的页头刷新按钮显示最新文件且加载期间不可重复点击', async (path) => {
  const favorite = path.includes('/star/')
  const read = favorite ? api.getFiles : api.getFilesWithFallback
  if (favorite)
    read.mockResolvedValueOnce({ state: true, data: [], count: 0, order: 'star_time', is_asc: 0, path: [] })
  const root = await mount(path)
  await vi.waitFor(() => expect(root.querySelector('[data-file-list-empty]')).not.toBeNull())
  const refresh = root.querySelector<HTMLButtonElement>('button[aria-label="刷新"]')
  expect(refresh).not.toBeNull()

  vi.useFakeTimers()
  try {
    let finish!: (value: unknown) => void
    read.mockImplementationOnce(() => new Promise(resolve => finish = resolve))
    refresh!.click()
    await nextTick()
    expect(refresh!.disabled).toBe(true)
    refresh!.click()
    await vi.advanceTimersByTimeAsync(1000)
    finish({
      state: true,
      data: [{ fc: 0, cid: '11', pid: '42', n: '刷新后的目录', s: 0, t: 0, star_time: 1 }],
      count: 1,
      order: favorite ? 'star_time' : undefined,
      is_asc: 0,
      path: [],
    })
    await vi.waitFor(() => expect(root.querySelector('[role="listitem"]')?.textContent).toContain('刷新后的目录'))
    expect(refresh!.disabled).toBe(false)
    expect(read).toHaveBeenCalledTimes(2)
  }
  finally {
    vi.useRealTimers()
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

it.each(['当前位置', '上级路径'])('从%s右键读取真实状态，置顶和收藏操作后重开菜单更新状态', async (entry) => {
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
      expect(menu.querySelector('[data-ui-action-menu-item="star"]')?.textContent).toBe(enabled ? '取消收藏' : '收藏')
    })
    menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="top"]')!.click()
    await vi.waitFor(() => expect(api.topFiles).toHaveBeenLastCalledWith({ file_id: folder.cid, top: enabled ? 0 : 1 }))
    menu = await openMenu()
    await vi.waitFor(() => expect(menu.querySelector('[data-ui-action-menu-item="top"]')?.textContent).toBe(enabled ? '置顶' : '取消置顶'))
    menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="star"]')!.click()
    await vi.waitFor(() => expect(api.starFiles).toHaveBeenLastCalledWith({ file_id: [folder.cid], star: enabled ? '0' : '1' }))
    menu = await openMenu()
    await vi.waitFor(() => expect(menu.querySelector('[data-ui-action-menu-item="star"]')?.textContent).toBe(enabled ? '收藏' : '取消收藏'))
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
