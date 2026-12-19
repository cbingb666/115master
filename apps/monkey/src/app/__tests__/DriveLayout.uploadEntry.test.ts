// @vitest-environment jsdom

import { fireEvent, getByRole, queryByRole } from '@testing-library/dom'
import { afterEach, expect, it, vi } from 'vitest'
import { router } from '@/app/router'
import { uploads } from '@/uploads/runtime'
import { mount, setupDriveLayoutHooks } from './driveLayoutHarness'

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

vi.mock('@/utils/actressFaceDB', () => ({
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
  uploads.open.value = false
  uploads.dialogOpen.value = false
  uploads.location.current.value = null
})

it('桌面根目录显示两项传输入口，保留新建文件夹，收藏与标签视图隐藏传输入口', async () => {
  compact.value = false
  const root = await mount('/drive/0')
  const activeHeader = () => root.querySelector<HTMLElement>('[data-app-drive-active="true"] [data-ui-header]')!
  await vi.waitFor(() => expect(activeHeader()).not.toBeNull())

  const searchButton = getByRole(activeHeader(), 'button', { name: '搜索' })
  const uploadButton = getByRole(activeHeader(), 'button', { name: '上传', description: '当前目录，全部文件' })
  const newFolderButton = getByRole(activeHeader(), 'button', { name: '新建文件夹' })
  const offlineButton = getByRole(activeHeader(), 'button', { name: '离线下载', description: '当前目录，全部文件' })
  expect(uploadButton.textContent?.trim()).toBe('上传')
  expect(offlineButton.textContent?.trim()).toBe('离线下载')
  expect(searchButton.compareDocumentPosition(uploadButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(uploadButton.compareDocumentPosition(offlineButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(offlineButton.compareDocumentPosition(newFolderButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

  fireEvent.click(uploadButton)
  await vi.waitFor(() => expect(uploads.dialogOpen.value).toBe(true))
  expect(uploads.open.value).toBe(false)

  uploads.dialogOpen.value = false
  await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"] [data-file-list-empty]')).not.toBeNull())
  const emptyArea = root.querySelector<HTMLElement>('[data-app-drive-active="true"] [data-file-list-empty]')!
  fireEvent.click(getByRole(emptyArea, 'button', { name: '上传文件' }))
  await vi.waitFor(() => expect(uploads.dialogOpen.value).toBe(true))
  expect(getByRole(emptyArea, 'button', { name: '新建文件夹' })).toBeDefined()

  await router.push('/drive/star')
  await vi.waitFor(() => expect(queryByRole(activeHeader(), 'button', { name: '上传' })).toBeNull())
  expect(queryByRole(activeHeader(), 'button', { name: '离线下载' })).toBeNull()
  expect(getByRole(activeHeader(), 'button', { name: '新建文件夹' })).toBeDefined()

  await router.push({ path: '/drive/0', query: { tags: '7' } })
  await vi.waitFor(() => expect(queryByRole(activeHeader(), 'button', { name: '上传' })).toBeNull())
  expect(queryByRole(activeHeader(), 'button', { name: '离线下载' })).toBeNull()
  expect(getByRole(activeHeader(), 'button', { name: '新建文件夹' })).toBeDefined()
})

it('窄屏直接显示两项传输操作和末级目录，更多操作可新建文件夹', async () => {
  compact.value = true
  api.getFilesWithFallback.mockResolvedValue({
    state: true,
    data: [],
    count: 0,
    path: [{ cid: '0', name: '全部文件' }, { cid: '42', name: '旅行' }, { cid: '43', name: '京都' }],
  })
  const root = await mount('/drive/43')
  const activeHeader = () => root.querySelector<HTMLElement>('[data-app-drive-active="true"] [data-ui-header]')!
  const group = () => getByRole(activeHeader(), 'group', { name: '列表头部' })
  await vi.waitFor(() => expect(group().textContent).toContain('当前目录京都'))
  for (const name of ['上传', '离线下载']) {
    const button = getByRole(group(), 'button', { name, description: '当前目录，全部文件 / 旅行 / 京都' })
    expect(button.textContent?.trim()).toBe(name)
  }

  fireEvent.click(getByRole(group(), 'button', { name: '上传' }))
  await vi.waitFor(() => expect(uploads.dialogOpen.value).toBe(true))
  expect(uploads.open.value).toBe(false)
  uploads.dialogOpen.value = false

  fireEvent.click(getByRole(activeHeader(), 'button', { name: '更多操作' }))
  const more = await vi.waitFor(() => getByRole(document.body, 'dialog', { name: '更多操作' }))
  fireEvent.click(getByRole(more, 'button', { name: '新建文件夹' }))
  await vi.waitFor(() => expect(document.querySelector('dialog[open] h2')?.textContent?.trim()).toBe('新建文件夹'))
  const newFolderDialog = document.querySelector<HTMLElement>('dialog[open]')!
  fireEvent.click(getByRole(newFolderDialog, 'button', { name: '取消' }))
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())

  await router.push('/drive/star')
  await vi.waitFor(() => expect(queryByRole(activeHeader(), 'group', { name: '列表头部' })).toBeNull())
  expect(getByRole(activeHeader(), 'button', { name: '新建文件夹' })).toBeDefined()
})
