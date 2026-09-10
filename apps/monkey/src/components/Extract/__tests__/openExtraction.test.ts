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
  const pick = vi.fn(async () => ({ cid: '20' }))
  const outcome = openExtraction({
    modal,
    api: api as unknown as Drive115['extract'],
    file: { fc: 1, ico: 'zip', n: '资料.zip', pc: 'pick', ...directory } as Share.Entity.FilesItem,
    pick,
  })
  await vi.waitFor(() => expect(document.querySelector('a[aria-label="选择文件 说明.txt"]')).not.toBeNull())
  const footer = document.querySelector('[role="group"][aria-label="解压操作"]')!
  expect(footer).not.toBeNull()
  expect(Array.from(footer.querySelectorAll('button')).map(button => button.textContent?.trim())).toEqual(['关闭', '全部解压'])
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
