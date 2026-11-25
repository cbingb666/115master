// @vitest-environment jsdom
import { createModalService, ModalHost, PopupHost } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import UploadPanel from '../UploadPanel'
import UploadWindow from '../UploadWindow'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

it('shows a visible upload title in the mobile dialog', async () => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false } },
  })
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }))
  const host = document.createElement('div')
  document.body.appendChild(host)
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(UploadWindow, { open: true }, { default: () => h(UploadPanel, { tasks: [] }) }),
    })),
  })
  app.mount(host)
  await nextTick()
  await vi.waitFor(() => {
    expect(document.querySelector('dialog h2')?.textContent).toBe('上传任务')
  })
})
