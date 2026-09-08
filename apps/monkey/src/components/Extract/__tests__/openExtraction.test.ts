// @vitest-environment jsdom
import type { Drive115, Share } from '@115master/drive115'
import { createModalService, ModalHost } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { openExtraction } from '../openExtraction'

let app: ReturnType<typeof createApp> | undefined
const methods = ['showModal', 'close'] as const
const descriptors = methods.map(name => Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name))

afterEach(() => {
  app?.unmount()
  document.body.innerHTML = ''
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

it('选定保存目录并完成保存后关闭窗口，向调用方返回成功', async () => {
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
  app = createApp({ render: () => h(ModalHost, { service: modal }) })
  app.mount(host)
  await nextTick()
  const api = {
    getExtractStatus: vi.fn().mockResolvedValue({ state: true, data: { extract_status: { unzip_status: 4, progress: 100 } } }),
    getExtractInfo: vi.fn().mockResolvedValue({ state: true, data: { list: [{ file_category: 1, file_name: '说明.txt', size: 10, time: '' }], has_file: 'false', next_marker: '' } }),
    addExtractFile: vi.fn().mockResolvedValue({ state: true, data: { extract_id: 'task' } }),
    getAddExtractProgress: vi.fn().mockResolvedValue({ state: true, data: { percent: 100 } }),
  }
  const outcome = openExtraction({
    modal,
    api: api as unknown as Drive115['extract'],
    file: { fc: 1, ico: 'zip', n: '资料.zip', pc: 'pick', pid: '10' } as Share.Entity.FilesItem,
    pick: async () => ({ cid: '20' }),
  })
  await vi.waitFor(() => expect(document.querySelector('input[aria-label="选择 说明.txt"]')).not.toBeNull())
  document.querySelector<HTMLInputElement>('input[aria-label="选择 说明.txt"]')!.click()
  await nextTick()
  document.querySelector<HTMLButtonElement>('[data-app-extract-save]')!.click()
  await expect(outcome).resolves.toBe(true)
  expect(document.querySelector('dialog[open]')).toBeNull()
  expect(api.addExtractFile).toHaveBeenCalledWith(expect.objectContaining({ to_pid: '20', extract_file: ['说明.txt'] }))
})
