// @vitest-environment jsdom

import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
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
  drive115: {
    file: api,
    tag: { getLabels: api.getLabels, addLabels: api.addLabels },
    upload: { account: api.account },
    offline: { getOfflineDownloadPath: api.getOfflineDownloadPath },
  },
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

function activeDropzone(root: HTMLElement) {
  return root.querySelector<HTMLElement>('[data-app-drive-active="true"] [aria-label="文件上传拖放区域"]')!
}

function dragEvent(type: 'dragenter' | 'dragover' | 'drop', name = '车票.jpg') {
  const file = new File(['ticket'], name, { type: 'image/jpeg' })
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      types: ['Files'],
      dropEffect: 'none',
      items: [{
        kind: 'file',
        getAsFile: () => file,
        webkitGetAsEntry: () => ({
          name,
          isFile: true,
          file: (resolve: (value: File) => void) => resolve(file),
        }),
      }],
    },
  })
  return { event, file }
}

it('普通目录拖放前显示目标目录名与路径，松手后直接入队到当前目录', async () => {
  api.getFilesWithFallback.mockResolvedValue({
    state: true,
    data: [],
    count: 0,
    path: [
      { cid: '0', name: '全部文件' },
      { cid: '105', name: '文档与其他' },
    ],
  })
  const enqueue = vi.spyOn(uploads, 'enqueue').mockResolvedValue('batch-1')
  try {
    const root = await mount('/drive/105')
    await vi.waitFor(() => expect(uploads.location.current.value).toEqual({ cid: '105', label: '全部文件 / 文档与其他' }))

    const zone = activeDropzone(root)
    zone.dispatchEvent(dragEvent('dragenter').event)
    await nextTick()
    const status = zone.querySelector('[role="status"]')
    expect(status?.textContent).toContain('松开上传到「文档与其他」')
    expect(status?.textContent).toContain('全部文件 / 文档与其他')

    const { event, file } = dragEvent('drop')
    zone.dispatchEvent(event)
    await vi.waitFor(() => expect(enqueue).toHaveBeenCalledOnce())
    expect(enqueue).toHaveBeenCalledWith(
      [{ path: '车票.jpg', file, root: expect.any(String) }],
      '105',
      '全部文件 / 文档与其他',
    )
    expect(document.querySelector('dialog[open] [data-file-browser-title]')).toBeNull()
  }
  finally {
    enqueue.mockRestore()
    uploads.open.value = false
  }
})

it('无明确目标目录的视图拖放前提示先选目录，松手需先确认且不影响后续普通目录拖放', async () => {
  api.getFilesWithFallback.mockImplementation(params => Promise.resolve({
    state: true,
    data: [],
    count: 0,
    path: params.cid === '105'
      ? [{ cid: '0', name: '全部文件' }, { cid: '105', name: '文档与其他' }]
      : [{ cid: '0', name: '全部文件' }],
  }))
  const enqueue = vi.spyOn(uploads, 'enqueue').mockResolvedValue('batch-1')
  try {
    const root = await mount('/drive/star')
    await vi.waitFor(() => expect(root.querySelector('[data-app-drive-active="true"]')).not.toBeNull())
    expect(uploads.location.current.value).toBeNull()

    const starZone = activeDropzone(root)
    starZone.dispatchEvent(dragEvent('dragenter', '方案.txt').event)
    await nextTick()
    const status = starZone.querySelector('[role="status"]')
    expect(status?.textContent).toContain('松开后选择上传目录')
    expect(status?.textContent).toContain('当前视图没有固定目录')

    starZone.dispatchEvent(dragEvent('drop', '方案.txt').event)
    await vi.waitFor(() => expect(document.querySelector('dialog[open] [data-file-browser-title]')?.textContent).toContain('上传到'))
    expect(uploads.open.value).toBe(false)
    expect(enqueue).not.toHaveBeenCalled()

    const pickerDialog = document.querySelector<HTMLDialogElement>('dialog[open]')!
    ;[...pickerDialog.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.trim() === '取消')!.click()
    await vi.waitFor(() => expect(document.querySelector('dialog[open] [data-file-browser-title]')).toBeNull())
    expect(uploads.open.value).toBe(false)
    expect(enqueue).not.toHaveBeenCalled()

    const { event: secondDrop, file: secondFile } = dragEvent('drop', '确认文件.txt')
    starZone.dispatchEvent(secondDrop)
    await vi.waitFor(() => expect(document.querySelector('dialog[open] [data-file-browser-title]')?.textContent).toContain('上传到'))
    const secondPicker = document.querySelector<HTMLDialogElement>('dialog[open]')!
    ;[...secondPicker.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.trim() === '上传到此目录')!.click()
    await vi.waitFor(() => expect(enqueue).toHaveBeenCalledOnce())
    expect(enqueue).toHaveBeenLastCalledWith(
      [{ path: '确认文件.txt', file: secondFile, root: expect.any(String) }],
      '0',
      '全部文件',
    )

    uploads.open.value = false
    await router.push('/drive/105')
    await vi.waitFor(() => expect(uploads.location.current.value).toEqual({ cid: '105', label: '全部文件 / 文档与其他' }))

    const docsZone = activeDropzone(root)
    const { event: docsDrop, file: docsFile } = dragEvent('drop', '车票.jpg')
    docsZone.dispatchEvent(docsDrop)
    await vi.waitFor(() => expect(enqueue).toHaveBeenCalledTimes(2))
    expect(enqueue).toHaveBeenLastCalledWith(
      [{ path: '车票.jpg', file: docsFile, root: expect.any(String) }],
      '105',
      '全部文件 / 文档与其他',
    )
  }
  finally {
    enqueue.mockRestore()
    uploads.open.value = false
  }
})
