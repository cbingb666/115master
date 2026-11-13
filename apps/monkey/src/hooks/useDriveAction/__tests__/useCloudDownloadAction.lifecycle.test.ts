// @vitest-environment jsdom
import { createModalService, ModalHost, PopupHost } from '@115master/ui'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, ref } from 'vue'
import { useCloudDownloadAction } from '../useCloudDownloadAction'

const api = vi.hoisted(() => ({ path: vi.fn(), quota: vi.fn(), post: vi.fn() }))
vi.mock('@/utils/drive115Instance', () => ({
  drive115: { offline: { getOfflineDownloadPath: api.path, getOfflineGetQuotaPackageInfo: api.quota, postOfflineAddUrls: api.post } },
}))
vi.mock('@/components', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    CloudDownload: defineComponent({ setup: () => () => h('div', '下载表单') }),
    useFileBrowserDialog: () => ({ pick: vi.fn() }),
    useToast: () => ({ success: vi.fn(), error: vi.fn() }),
  }
})
let app: ReturnType<typeof createApp> | undefined

beforeEach(() => {
  api.path.mockResolvedValue({ state: true, data: [] })
  api.quota.mockResolvedValue({ state: true, surplus: 10, count: 20 })
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})

afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
  vi.clearAllMocks()
})

function mount(signal: AbortSignal) {
  const result = ref('等待操作')
  const child = defineComponent({
    setup() {
      const action = useCloudDownloadAction()
      return () => h('button', { onClick: async () => {
        result.value = String(await action.cloudDownload('', [], '', signal))
      } }, '新建下载')
    },
  })
  const service = createModalService({ messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' }, onError: (failure) => {
    throw failure
  } })
  const root = document.createElement('div')
  document.body.append(root)
  app = createApp({ render: () => h(PopupHost, null, { default: () => h(ModalHost, { service }, { default: () => h(child) }) }) })
  app.use(createPinia())
  app.mount(root)
  root.querySelector('button')?.click()
  return result
}

it('does not open a creation dialog after its account or window scope expires during destination lookup', async () => {
  let complete: (value: unknown) => void = () => {
    throw new Error('Destination lookup is not pending')
  }
  api.path.mockReturnValueOnce(new Promise((resolve) => {
    complete = resolve
  }))
  const controller = new AbortController()
  const result = mount(controller.signal)
  await vi.waitFor(() => expect(api.path).toHaveBeenCalledOnce())
  controller.abort()
  complete({ state: true, data: [{ file_id: '42', file_name: '示例目录' }] })
  await vi.waitFor(() => expect(result.value).toBe('false'))
  expect(document.querySelector('dialog[open]')).toBeNull()
  expect(api.post).not.toHaveBeenCalled()
})

it('closes an already opened creation dialog when its account or window scope expires', async () => {
  const controller = new AbortController()
  const result = mount(controller.signal)
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).not.toBeNull())
  controller.abort()
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())
  await vi.waitFor(() => expect(result.value).toBe('false'))
  expect(api.post).not.toHaveBeenCalled()
})
