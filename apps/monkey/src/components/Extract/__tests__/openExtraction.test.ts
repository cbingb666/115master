// @vitest-environment jsdom
import type { Drive115, Share } from '@115master/drive115'
import { createModalService, ModalHost, PopupHost } from '@115master/ui'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { useFileSelection } from '@/components/FileList/useFileSelection'
import { useDriveSelection } from '@/hooks/useDriveSelection'
import { openExtraction } from '../openExtraction'

import { viewport } from './viewport'

let restore: () => void
beforeEach(() => {
  restore = viewport()
})

let app: ReturnType<typeof createApp> | undefined
const methods = ['showModal', 'close'] as const
const descriptors = methods.map(name => Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name))

afterEach(() => {
  app?.unmount()
  document.body.innerHTML = ''
  restore()
  vi.restoreAllMocks()
  methods.forEach((name, index) => {
    const descriptor = descriptors[index]
    if (descriptor) {
      Object.defineProperty(HTMLDialogElement.prototype, name, descriptor)
      return
    }
    Reflect.deleteProperty(HTMLDialogElement.prototype, name)
  })
})

it.each([
  { directory: { cid: '10' }, expected: '10' },
  { directory: { pid: '10' }, expected: '10' },
  { directory: { cid: '0' }, expected: '0' },
])('从文件目录 $directory 打开保存选择器并完成保存', async ({ directory, expected }) => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  const modal = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (cause) => { throw cause },
  })
  const host = document.createElement('div')
  document.body.append(host)
  const Background = defineComponent({
    setup() {
      const element = ref<HTMLElement>()
      const selection = useDriveSelection()
      useFileSelection({
        items: [{ fc: 0, cid: 'drive-folder' } as Share.Entity.FilesItem],
        get selected() { return selection.checked.value },
        set: selection.toggle,
        clear: selection.clear,
        container: () => element.value,
        onActivate: () => {},
      })
      return () => h('div', { ref: element }, [h('output', { 'aria-label': 'Drive 已选' }, String(selection.count.value))])
    },
  })
  app = createApp({ render: () => h(PopupHost, () => h(ModalHost, { service: modal }, () => h(Background))) })
  app.mount(host)
  await nextTick()
  const api = {
    getExtractStatus: vi.fn().mockResolvedValue({ state: true, data: { extract_status: { unzip_status: 4, progress: 100 } } }),
    getExtractInfo: vi.fn().mockResolvedValue({ state: true, data: { list: [{ file_category: 1, file_name: '说明.txt', size: 10, time: '' }], has_file: 'false', next_marker: '' } }),
    addExtractFile: vi.fn().mockResolvedValue({ state: true, data: { extract_id: 'task' } }),
    getAddExtractProgress: vi.fn().mockResolvedValue({ state: true, data: { percent: 100 } }),
  }
  const pick = vi.fn(async (): Promise<{ cid: string } | false> => ({ cid: '20' }))
  const outcome = openExtraction({
    modal,
    api: api as unknown as Drive115['extract'],
    file: { fc: 1, ico: 'zip', n: '资料.zip', pc: 'pick', ...directory } as Share.Entity.FilesItem,
    pick,
    folders: { addFolder: vi.fn(), getFilesWithFallback: vi.fn() },
  })
  await vi.waitFor(() => expect(document.querySelector('a[aria-label="选择文件 说明.txt"]')).not.toBeNull())
  const footer = document.querySelector('[role="group"][aria-label="解压操作"]')!
  expect(footer).not.toBeNull()
  expect(Array.from(footer.querySelectorAll('button')).map(button => button.textContent?.trim())).toEqual(['关闭', '解压到当前目录', '全部解压'])
  expect(footer.querySelector('[role="status"]')?.textContent).toContain('共 1 项')
  expect(document.querySelector('[aria-label="压缩包内容"]')?.querySelector('button[aria-label="解压到…"]')).toBeNull()
  expect(document.querySelector<HTMLButtonElement>('button[aria-label="全部解压"]')!.disabled).toBe(false)
  document.querySelector<HTMLButtonElement>('button[aria-label="全选已加载项"]')!.click()
  await nextTick()
  const close = Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === '关闭')!
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  close.dispatchEvent(escape)
  await nextTick()
  expect(escape.defaultPrevented).toBe(true)
  expect(document.querySelector('button[aria-label="退出多选"]')).toBeNull()
  expect(document.querySelector('dialog[open]')).not.toBeNull()
  // 焦点回到 body 时，Windows/macOS 全选仍由最上层解压弹窗处理。
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
    document.querySelector<HTMLButtonElement>('button[aria-label="退出多选"]')?.click()
    await nextTick()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ...modifier, bubbles: true, cancelable: true }))
    await nextTick()
    expect(document.querySelector('[aria-label="Drive 已选"]')?.textContent).toBe('0')
    expect(document.querySelector<HTMLInputElement>('input[aria-label="选择 说明.txt"]')?.checked).toBe(true)
  }
  await nextTick()
  document.querySelector<HTMLButtonElement>('button[aria-label="退出多选"]')!.click()
  await nextTick()
  document.querySelector<HTMLButtonElement>('button[aria-label="全部解压"]')!.click()
  await expect(outcome).resolves.toBe(true)
  expect(pick).toHaveBeenCalledWith(expected)
  expect(document.querySelector('dialog[open]')).toBeNull()
  expect(api.addExtractFile).toHaveBeenCalledWith(expect.objectContaining({ to_pid: '20', extract_file: ['说明.txt'] }))
})

async function quick(file = { cid: '10', n: '资料.zip' }) {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  const modal = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (cause) => { throw cause },
  })
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({ render: () => h(PopupHost, () => h(ModalHost, { service: modal })) })
  app.mount(host)
  const api = {
    getExtractStatus: vi.fn().mockResolvedValue({ state: true, data: { extract_status: { unzip_status: 4, progress: 100 } } }),
    getExtractInfo: vi.fn().mockResolvedValue({ state: true, data: { list: [
      { file_category: 1, file_name: '说明.txt', size: 10, time: '' },
      { file_category: 0, file_name: '文档', size: 0, time: '' },
    ], has_file: 'false', next_marker: '' } }),
    addExtractFile: vi.fn().mockResolvedValue({ state: true, data: { extract_id: 'task' } }),
    getAddExtractProgress: vi.fn().mockResolvedValue({ state: true, data: { percent: 100 } }),
  }
  const folders = {
    addFolder: vi.fn().mockResolvedValue({ state: true, cid: '30' }),
    getFilesWithFallback: vi.fn().mockResolvedValue({ state: true, count: 0, data: [] }),
  }
  const pick = vi.fn(async (): Promise<{ cid: string } | false> => ({ cid: '20' }))
  const outcome = openExtraction({ modal, api: api as unknown as Drive115['extract'], folders, file: { fc: 1, pc: 'pick', ...file } as Share.Entity.FilesItem, pick })
  await vi.waitFor(() => expect(document.querySelector('a[aria-label="选择文件 说明.txt"]')).not.toBeNull())
  return { api, folders, pick, outcome, modal }
}

it('一键在压缩包所在目录创建同名文件夹并保存整个压缩包', async () => {
  const task = await quick()
  document.querySelector<HTMLButtonElement>('button[aria-label="全选已加载项"]')!.click()
  await nextTick()
  document.querySelector<HTMLInputElement>('input[aria-label="选择 文档"]')!.click()
  await nextTick()
  const button = Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === '解压到当前目录')
  expect(button).toBeDefined()
  button!.click()
  await expect(task.outcome).resolves.toBe(true)
  expect(task.pick).not.toHaveBeenCalled()
  expect(task.folders.addFolder).toHaveBeenCalledWith({ pid: '10', cname: '资料' })
  expect(task.api.addExtractFile).toHaveBeenCalledWith(expect.objectContaining({ paths: '文件', to_pid: '30', extract_file: ['说明.txt'], extract_dir: ['文档'] }))
})

it('创建目录失败后可重新点击，保存被拒绝后重用已创建的文件夹', async () => {
  const task = await quick({ cid: '0', n: '项目.tar.gz' })
  task.folders.addFolder.mockResolvedValueOnce({ state: false, message: '目录创建失败' })
  const button = () => Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === '解压到当前目录')!
  button().click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('目录创建失败'))
  expect(task.api.addExtractFile).not.toHaveBeenCalled()
  task.api.addExtractFile.mockResolvedValueOnce({ state: false, message: '保存被拒绝' })
  button().click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('保存被拒绝'))
  button().click()
  await expect(task.outcome).resolves.toBe(true)
  expect(task.folders.addFolder).toHaveBeenCalledTimes(2)
  expect(task.folders.addFolder).toHaveBeenLastCalledWith({ pid: '0', cname: '项目' })
  expect(task.api.addExtractFile).toHaveBeenLastCalledWith(expect.objectContaining({ to_pid: '30' }))
})

it('浏览子目录后快捷解压仍保存根目录全部分页内容', async () => {
  const task = await quick()
  document.querySelector<HTMLButtonElement>('button[aria-label="进入文件夹 文档"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('button[aria-label="查看路径，当前：文档"]')).not.toBeNull())
  task.api.getExtractInfo
    .mockResolvedValueOnce({ state: true, data: { list: [{ file_category: 0, file_name: '资料' }], has_file: 'true', next_marker: 'next' } })
    .mockResolvedValueOnce({ state: true, data: { list: [{ file_category: 1, file_name: '末页.txt' }], has_file: 'false', next_marker: '' } })
  Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === '解压到当前目录')!.click()
  await expect(task.outcome).resolves.toBe(true)
  expect(task.api.addExtractFile).toHaveBeenCalledWith(expect.objectContaining({ paths: '文件', to_pid: '30', extract_file: ['末页.txt'], extract_dir: ['资料'] }))
})

it('目录创建期间重复点击不会重复创建，关闭窗口后不提交解压', async () => {
  const task = await quick()
  let resolve!: (value: { state: boolean, cid: string }) => void
  task.folders.addFolder.mockReturnValueOnce(new Promise((done) => {
    resolve = done
  }))
  const button = Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === '解压到当前目录')!
  button.click()
  button.click()
  await vi.waitFor(() => expect(task.folders.addFolder).toHaveBeenCalledTimes(1))
  Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === '关闭')!.click()
  await expect(task.outcome).resolves.toBe(false)
  resolve({ state: true, cid: '30' })
  await new Promise(done => setTimeout(done, 0))
  expect(task.api.addExtractFile).not.toHaveBeenCalled()
})

it('根目录仅含与压缩包同名的文件夹时不重复嵌套', async () => {
  const task = await quick()
  task.api.getExtractInfo
    .mockResolvedValueOnce({ state: true, data: { list: [{ file_category: 0, file_name: '资料' }], has_file: 'false', next_marker: '' } })
    .mockResolvedValueOnce({ state: true, data: { list: [{ file_category: 1, file_name: '正文.txt' }], has_file: 'false', next_marker: '' } })
  Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === '解压到当前目录')!.click()
  await expect(task.outcome).resolves.toBe(true)
  expect(task.folders.addFolder).toHaveBeenCalledWith({ pid: '10', cname: '资料' })
  expect(task.api.addExtractFile).toHaveBeenCalledWith(expect.objectContaining({ paths: '文件/资料', to_pid: '30', extract_file: ['正文.txt'], extract_dir: [] }))
})

it('当前目录已有同名文件夹时跨分页递增序号', async () => {
  const task = await quick()
  task.folders.getFilesWithFallback
    .mockResolvedValueOnce({ state: true, count: 2, data: [{ fc: 0, n: '资料' }] })
    .mockResolvedValueOnce({ state: true, count: 2, data: [{ fc: 0, n: '资料 (1)' }] })
  Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === '解压到当前目录')!.click()
  await expect(task.outcome).resolves.toBe(true)
  expect(task.folders.addFolder).toHaveBeenCalledExactlyOnceWith({ pid: '10', cname: '资料 (2)' })
  expect(task.folders.getFilesWithFallback).toHaveBeenLastCalledWith(expect.objectContaining({ cid: '10', offset: 1 }))
  expect(task.api.addExtractFile).toHaveBeenCalledWith(expect.objectContaining({ to_pid: '30' }))
})

it('创建时发生重名冲突会重新读取目录并递增序号', async () => {
  const task = await quick()
  task.folders.getFilesWithFallback
    .mockResolvedValueOnce({ state: true, count: 0, data: [] })
    .mockResolvedValueOnce({ state: true, count: 1, data: [{ fc: 0, n: '资料' }] })
  task.folders.addFolder.mockResolvedValueOnce({ state: false, message: '文件夹已存在' })
  Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === '解压到当前目录')!.click()
  await vi.waitFor(() => expect(task.folders.addFolder).toHaveBeenLastCalledWith({ pid: '10', cname: '资料 (1)' }))
  await expect(task.outcome).resolves.toBe(true)
  expect(task.folders.addFolder).toHaveBeenCalledTimes(2)
})

it('同名空文件夹创建失败后仍可重试且不会生成嵌套目录', async () => {
  const task = await quick()
  task.api.getExtractInfo.mockImplementation(async ({ file_name }: { file_name: string }) => ({
    state: true,
    data: { list: file_name ? [] : [{ file_category: 0, file_name: '资料' }], has_file: 'false', next_marker: '' },
  }))
  task.folders.addFolder.mockResolvedValueOnce({ state: false, message: '目录创建失败' })
  const button = () => Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === '解压到当前目录')!
  button().click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('目录创建失败'))
  expect(button().disabled).toBe(false)
  button().click()
  await expect(task.outcome).resolves.toBe(true)
  expect(task.folders.addFolder).toHaveBeenLastCalledWith({ pid: '10', cname: '资料' })
  expect(task.api.addExtractFile).not.toHaveBeenCalled()
})

it('取消目录选择后立即快捷解压不会重新打开保存到弹窗', async () => {
  const task = await quick()
  const opened: (string | null)[] = []
  const show = HTMLDialogElement.prototype.showModal
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) {
    opened.push(this.getAttribute('aria-label'))
    show.call(this)
  })
  task.pick.mockImplementation(async () => {
    const picker = task.modal.open({ label: '保存到', content: '目录列表' })
    await picker.closed
    return false
  })
  document.querySelector<HTMLButtonElement>('button[aria-label="全部解压"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open][aria-label="保存到"]')).not.toBeNull())
  const picker = document.querySelector('dialog[aria-label="保存到"]')!
  Array.from(picker.querySelectorAll('button')).find(button => button.textContent?.trim() === '取消')!.click()
  const shortcut = () => Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === '解压到当前目录')!
  await vi.waitFor(() => expect(shortcut().disabled).toBe(false))
  shortcut().click()
  await expect(task.outcome).resolves.toBe(true)
  expect(task.pick).toHaveBeenCalledTimes(1)
  expect(opened.filter(label => label === '保存到')).toEqual(['保存到'])
  expect(document.querySelector('dialog[open]')).toBeNull()
})

it('快捷解压准备期间保持当前列表，不闪过同名子目录且仅快捷按钮显示加载', async () => {
  const task = await quick()
  task.api.getExtractInfo
    .mockResolvedValueOnce({ state: true, data: { list: [{ file_category: 0, file_name: '资料' }], has_file: 'false', next_marker: '' } })
    .mockResolvedValueOnce({ state: true, data: { list: [{ file_category: 1, file_name: '内部.txt' }], has_file: 'false', next_marker: '' } })
  let resolve!: (value: { state: boolean, cid: string }) => void
  task.folders.addFolder.mockReturnValueOnce(new Promise((done) => {
    resolve = done
  }))
  const button = Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === '解压到当前目录')!
  button.click()
  await vi.waitFor(() => expect(task.folders.addFolder).toHaveBeenCalledTimes(1))
  expect(document.querySelector('[aria-label="当前位置：资料.zip"]')).not.toBeNull()
  expect(document.querySelector('a[aria-label="选择文件 说明.txt"]')).not.toBeNull()
  expect(document.body.textContent).not.toContain('内部.txt')
  expect(button.getAttribute('aria-busy')).toBe('true')
  expect(document.querySelector('button[aria-label="全部解压"]')?.getAttribute('aria-busy')).not.toBe('true')
  resolve({ state: true, cid: '30' })
  await expect(task.outcome).resolves.toBe(true)
  expect(task.api.addExtractFile).toHaveBeenCalledWith(expect.objectContaining({ paths: '文件/资料', extract_file: ['内部.txt'], to_pid: '30' }))
})

it('包内右键菜单可直接解压到当前目录，无需选择保存目录', async () => {
  const task = await quick()
  const descriptor = Object.getOwnPropertyDescriptor(document, 'elementFromPoint')
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => document.querySelector('a[aria-label="选择文件 说明.txt"]') })
  try {
    document.querySelector('a[aria-label="选择文件 说明.txt"]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await nextTick()
    const menu = document.querySelector('[role="menu"][aria-label="解压文件操作"]')!
    const item = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(item => item.textContent?.trim() === '解压到当前目录')
    expect(item).toBeDefined()
    item!.click()
    await expect(task.outcome).resolves.toBe(true)
    expect(task.pick).not.toHaveBeenCalled()
    expect(task.folders.addFolder).toHaveBeenCalledWith({ pid: '10', cname: '资料' })
    expect(task.api.addExtractFile).toHaveBeenCalledWith(expect.objectContaining({ to_pid: '30', extract_file: ['说明.txt'], extract_dir: ['文档'] }))
  }
  finally {
    if (descriptor)
      Object.defineProperty(document, 'elementFromPoint', descriptor)
    else
      Reflect.deleteProperty(document, 'elementFromPoint')
  }
})
