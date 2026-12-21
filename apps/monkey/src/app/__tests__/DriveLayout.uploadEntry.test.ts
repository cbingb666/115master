// @vitest-environment jsdom

import { fireEvent, getByRole, queryByRole } from '@testing-library/dom'
import { afterEach, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'
import { router } from '@/app/router'
import UploadHost from '@/components/Uploads/UploadHost'
import { uploads } from '@/uploads/runtime'
import { contextmenu, mount, setupDriveLayoutHooks } from './driveLayoutHarness'

const api = vi.hoisted(() => ({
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
  GM_openInTab: vi.fn(),
  GM_setValue: vi.fn(),
}))

vi.mock('assjs', () => ({ default: vi.fn() }))

const compact = vi.hoisted(() => ({ value: false }))
vi.mock('@/hooks/useAppCompact', async () => {
  const { ref } = await import('vue')
  const state = ref(false)
  Object.defineProperty(compact, 'value', {
    get: () => state.value,
    set: (next: boolean) => { state.value = next },
  })
  return { useAppCompact: () => state }
})

setupDriveLayoutHooks(api, databases)

afterEach(() => {
  compact.value = false
  uploads.ready.value = false
  uploads.open.value = false
  uploads.dialog.value = null
  uploads.location.current.value = null
})

it('桌面普通目录直接展示上传与新建文件夹入口，点击上传直接打开上传弹窗，收藏与标签视图不展示直达上传', async () => {
  compact.value = false
  const root = await mount('/drive/0')
  const activeHeader = () => root.querySelector<HTMLElement>('[data-app-drive-active="true"] [data-ui-header]')!
  await vi.waitFor(() => expect(activeHeader()).not.toBeNull())

  const searchButton = getByRole(activeHeader(), 'button', { name: '搜索' })
  const uploadButton = getByRole(activeHeader(), 'button', { name: '上传' })
  const newFolderButton = getByRole(activeHeader(), 'button', { name: '新建文件夹' })
  expect(uploadButton.getAttribute('aria-label')).toBe('上传')
  expect(uploadButton.textContent?.trim()).toBe('')
  expect(uploadButton.className).toBe(newFolderButton.className)
  expect(searchButton.compareDocumentPosition(uploadButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(uploadButton.compareDocumentPosition(newFolderButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

  fireEvent.click(uploadButton)
  expect(uploads.dialog.value).toBe('current')
  expect(uploads.open.value).toBe(false)

  uploads.dialog.value = null
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"] [data-file-list-empty]')).not.toBeNull())
  const emptyArea = root.querySelector<HTMLElement>('[data-app-drive-active="true"] [data-file-list-empty]')!
  fireEvent.click(getByRole(emptyArea, 'button', { name: '上传文件' }))
  expect(uploads.dialog.value).toBe('current')
  expect(getByRole(emptyArea, 'button', { name: '新建文件夹' })).toBeDefined()

  await router.push('/drive/star')
  await vi.waitFor(() => expect(queryByRole(activeHeader(), 'button', { name: '上传' })).toBeNull())
  expect(getByRole(activeHeader(), 'button', { name: '新建文件夹' })).toBeDefined()

  await router.push({ path: '/drive/0', query: { tags: '7' } })
  await vi.waitFor(() => expect(queryByRole(activeHeader(), 'button', { name: '上传' })).toBeNull())
  expect(getByRole(activeHeader(), 'button', { name: '新建文件夹' })).toBeDefined()
})

it('窄屏普通目录将顶部加号改为通用添加菜单，可分别触发上传文件与新建文件夹；无上传目录视图保持新建文件夹入口', async () => {
  compact.value = true
  const root = await mount('/drive/0')
  const activeHeader = () => root.querySelector<HTMLElement>('[data-app-drive-active="true"] [data-ui-header]')!
  await vi.waitFor(() => expect(activeHeader()).not.toBeNull())

  expect(queryByRole(activeHeader(), 'button', { name: '上传' })).toBeNull()
  expect(queryByRole(activeHeader(), 'button', { name: '新建文件夹' })).toBeNull()

  const searchButton = getByRole(activeHeader(), 'button', { name: '搜索' })
  const addButton = getByRole(activeHeader(), 'button', { name: '添加' })
  const moreButton = getByRole(activeHeader(), 'button', { name: '更多操作' })
  expect(searchButton.compareDocumentPosition(addButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(addButton.compareDocumentPosition(moreButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(addButton.getAttribute('aria-haspopup')).toBe('menu')
  expect(addButton.getAttribute('aria-expanded')).toBe('false')

  fireEvent.click(addButton)
  await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="添加操作"]')).not.toBeNull())
  expect(addButton.getAttribute('aria-expanded')).toBe('true')

  const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="添加操作"]')!
  expect([...menu.querySelectorAll('[role="menuitem"]')].map(item => item.textContent?.trim())).toEqual(['上传文件', '新建文件夹'])

  fireEvent.click(getByRole(menu, 'menuitem', { name: '上传文件' }))
  expect(uploads.dialog.value).toBe('current')
  expect(uploads.open.value).toBe(false)
  await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="添加操作"]')).toBeNull())

  fireEvent.click(addButton)
  await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="添加操作"]')).not.toBeNull())
  const reopenedMenu = document.querySelector<HTMLElement>('[role="menu"][aria-label="添加操作"]')!
  fireEvent.click(getByRole(reopenedMenu, 'menuitem', { name: '新建文件夹' }))
  await vi.waitFor(() => expect(document.querySelector('dialog[open] h2')?.textContent?.trim()).toBe('新建文件夹'))
  const newFolderDialog = document.querySelector<HTMLElement>('dialog[open]')!
  fireEvent.click(getByRole(newFolderDialog, 'button', { name: '取消' }))
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())
  await nextTick()
  expect(document.querySelector('[role="menu"][aria-label="添加操作"]')).toBeNull()

  await router.push('/drive/star')
  await vi.waitFor(() => expect(queryByRole(activeHeader(), 'button', { name: '添加' })).toBeNull())
  expect(getByRole(activeHeader(), 'button', { name: '新建文件夹' })).toBeDefined()
})

it('浏览工作目录时取消快捷上传，普通上传跟随当前目录，再选另一入口按新目标入队', async () => {
  api.getShortcuts.mockResolvedValue({ state: true, data: { list: [
    { file_id: '42', file_name: '旅行资料', sort: '2' },
    { file_id: '43', file_name: '照片', sort: '1' },
  ] } })
  api.getFilesWithFallback.mockResolvedValue({ state: true, data: [], count: 0, path: [{ cid: '15', name: '工作' }] })
  vi.spyOn(uploads, 'connect').mockResolvedValue(undefined)
  const enqueue = vi.spyOn(uploads, 'enqueue').mockResolvedValue('batch')
  uploads.ready.value = true
  const root = await mount('/drive/15', h(UploadHost))
  const menu = await contextmenu(root.querySelector('[data-app-shortcut-id="42"]')!, '快捷入口操作')
  getByRole(menu, 'menuitem', { name: '上传到此' }).click()
  const destination = (name: string) => vi.waitFor(() => getByRole(document.body, 'button', { name: `选择上传目录，当前：${name}` }))
  await destination('旅行资料')
  getByRole(document.body, 'button', { name: '取消' }).click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())
  getByRole(root, 'button', { name: '上传' }).click()
  await destination('工作')
  getByRole(document.body, 'button', { name: '取消' }).click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())
  getByRole(root, 'button', { name: '更多操作：照片' }).click()
  const upload = await vi.waitFor(() => getByRole(document.body, 'menuitem', { name: '上传到此' }))
  upload.click()
  await destination('照片')
  const input = root.querySelector<HTMLInputElement>('input[aria-label="选择上传文件"]')!
  const click = vi.spyOn(input, 'click')
  getByRole(document.body, 'button', { name: '选择文件' }).click()
  await vi.waitFor(() => expect(click).toHaveBeenCalledOnce())
  const file = new File(['fixture'], '风景.jpg')
  fireEvent.change(input, { target: { files: [file] } })
  const submit = await vi.waitFor(() => getByRole(document.body, 'button', { name: '上传（1）' }))
  submit.click()
  await vi.waitFor(() => expect(enqueue).toHaveBeenCalledWith([{ path: file.name, file }], '43', '照片'))
  expect(enqueue).toHaveBeenCalledOnce()
  expect(router.currentRoute.value.path).toBe('/drive/15')
})
