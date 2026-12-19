// @vitest-environment jsdom
import type { FileBrowserPathSelection } from '@/components/FileBroswer/useFileBrowserDialog'
import type { UploadEntry, UploadTask } from '@/uploads/queue'
import { createModalService, createToastService, ModalHost, PopupHost, ToastHost } from '@115master/ui'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { uploads } from '@/uploads/runtime'
import { openUploadDialog } from '../openUploadDialog'
import UploadHost from '../UploadHost'

const mocks = vi.hoisted(() => ({
  picked: vi.fn<() => Promise<UploadEntry[] | null>>(),
  dropped: vi.fn<() => Promise<UploadEntry[]>>(),
  pick: vi.fn<() => Promise<FileBrowserPathSelection | false>>(),
  enqueue: vi.fn<() => Promise<void>>(),
  connect: vi.fn<() => Promise<void>>(),
  pause: vi.fn<() => Promise<void>>(),
  resume: vi.fn<() => Promise<void>>(),
  retry: vi.fn<() => Promise<void>>(),
  cancel: vi.fn<() => Promise<void>>(),
  restart: vi.fn<() => Promise<boolean>>(),
  forget: vi.fn<() => Promise<void>>(),
  clear: vi.fn<() => Promise<void>>(),
  authorize: vi.fn<() => Promise<void>>(),
}))

vi.mock('@/uploads/entries', async () => {
  const actual = await vi.importActual<typeof import('@/uploads/entries')>('@/uploads/entries')
  return { ...actual, picked: mocks.picked, dropped: mocks.dropped }
})
const destinationIssue = vi.hoisted(() => vi.fn())
vi.mock('@/transfers/destination', () => ({ destinationIssue }))
vi.mock('@/components/FileBroswer/useFileBrowserDialog', () => ({ useFileBrowserDialog: () => ({ pick: mocks.pick }) }))
vi.mock('@/store/userAq', () => ({ useUserAqStore: () => ({ state: { data: { uid: 'fixture-user' } } }) }))
vi.mock('@/app/login', () => ({ showLogin: vi.fn() }))
vi.mock('@/uploads/runtime', async () => {
  const { computed, ref, shallowRef } = await import('vue')
  const location = { current: ref<{ cid: string, label: string } | null>(null) }
  const scanning = ref<{ files: number, folders: number } | null>(null)
  return {
    uploads: {
      tasks: shallowRef<readonly UploadTask[]>([]),
      open: ref(true),
      dialogOpen: ref(false),
      ready: ref(true),
      error: ref(''),
      location,
      target: computed(() => location.current.value?.cid ?? '0'),
      label: computed(() => location.current.value?.label ?? '请选择上传目录'),
      scanning,
      async scan(read: (progress: (value: { files: number, folders: number }) => void) => Promise<UploadEntry[] | null>) {
        scanning.value = { files: 0, folders: 0 }
        try {
          return await read(value => scanning.value = value)
        }
        finally { scanning.value = null }
      },
      enqueue: mocks.enqueue,
      connect: mocks.connect,
      pause: mocks.pause,
      resume: mocks.resume,
      retry: mocks.retry,
      cancel: mocks.cancel,
      restart: mocks.restart,
      forget: mocks.forget,
      clear: mocks.clear,
      authorize: mocks.authorize,
    },
  }
})

let app: ReturnType<typeof createApp> | undefined
let toastService = createToastService()

beforeEach(() => {
  vi.resetAllMocks()
  mocks.picked.mockResolvedValue([])
  mocks.dropped.mockResolvedValue([])
  mocks.pick.mockResolvedValue(false)
  mocks.enqueue.mockResolvedValue(undefined)
  mocks.connect.mockResolvedValue(undefined)
  mocks.pause.mockResolvedValue(undefined)
  mocks.resume.mockResolvedValue(undefined)
  mocks.retry.mockResolvedValue(undefined)
  mocks.cancel.mockResolvedValue(undefined)
  mocks.restart.mockResolvedValue(true)
  mocks.forget.mockResolvedValue(undefined)
  mocks.clear.mockResolvedValue(undefined)
  mocks.authorize.mockResolvedValue(undefined)
  uploads.open.value = true
  uploads.dialogOpen.value = false
  uploads.ready.value = true
  uploads.error.value = ''
  uploads.tasks.value = []
  uploads.scanning.value = null
  uploads.location.current.value = { cid: '42', label: '全部文件 / 工作' }
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false } },
  })
})

afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

function button(root: ParentNode, name: string) {
  const result = [...root.querySelectorAll('button')].find(item => item.textContent?.trim() === name)
  if (!result)
    throw new Error(`未找到按钮：${name}`)
  return result
}

function dialog() {
  const result = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].find(item => item.querySelector('h2')?.textContent?.trim() === '上传')
  if (!result)
    throw new Error('未找到上传弹窗')
  return result
}

function entries(name: string): UploadEntry[] {
  return [{ path: name, file: new File(['fixture'], name) }]
}

function pending<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => resolve = done)
  return { promise, resolve }
}

async function mount() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/drive/:cid', component: { render: () => null } }],
  })
  await router.push('/drive/42')
  await router.isReady()
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  toastService = createToastService()
  const host = document.createElement('div')
  document.body.appendChild(host)
  app = createApp({ render: () => h(PopupHost, () => h(ToastHost, { service: toastService }, { default: () => h(ModalHost, { service }, { default: () => h(UploadHost) }) })) })
  app.use(router)
  app.mount(host)
  await vi.waitFor(() => expect(taskUploadButton()).not.toBeNull())
  return host
}

function taskUploadButton() {
  return document.querySelector<HTMLButtonElement>('dialog[aria-label="上传任务中心"] button[aria-label="上传"]')
}

async function open() {
  taskUploadButton()!.click()
  await vi.waitFor(() => expect(dialog()).toBeDefined())
  return dialog()
}

async function select(name: string) {
  const selected = entries(name)
  mocks.picked.mockResolvedValueOnce(selected)
  button(dialog(), '选择文件').click()
  await vi.waitFor(() => expect(dialog().textContent).toContain(name))
  return selected
}

it('opens a standard upload dialog from the task header and leaves file selection outside the task panel', async () => {
  const host = await mount()
  expect(host.textContent).not.toContain('拖入文件或文件夹')
  expect(host.textContent).not.toContain('上传到')
  expect([...host.querySelectorAll('h3')].some(item => item.textContent === '任务列表')).toBe(false)

  const upload = await open()
  expect(upload.textContent).toContain('拖入文件或文件夹')
  expect(upload.textContent).toContain('上传到')
  expect(button(upload, '取消')).toBeDefined()
  expect(button(upload, '上传').disabled).toBe(true)
})

it('waits for confirmation and uploads the selected files to the latest chosen directory', async () => {
  const host = await mount()
  await open()
  const selected = await select('报告.txt')
  expect(mocks.enqueue).not.toHaveBeenCalled()

  mocks.pick.mockResolvedValueOnce({ cid: '43', path: [
    { cid: '0', name: '全部文件', aid: '1', pid: '0', p_cid: '0', isp: '0', iss: '0', fv: '0', fvs: '0' },
    { cid: '43', name: '归档', aid: '1', pid: '0', p_cid: '0', isp: '0', iss: '0', fv: '0', fvs: '0' },
  ] })
  const target = dialog().querySelector<HTMLButtonElement>('[aria-label="选择上传目录，当前：工作"]')
  expect(target).not.toBeNull()
  target!.click()
  await vi.waitFor(() => expect(dialog().querySelector('[aria-label="选择上传目录，当前：归档"]')).not.toBeNull())
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledOnce())
  expect(mocks.enqueue).toHaveBeenCalledWith(selected, '43', '全部文件 / 归档')
  await vi.waitFor(() => expect(document.querySelector('dialog[open] h2')?.textContent).toBe('上传任务'))
  await vi.waitFor(() => {
    const panel = host.querySelector('[aria-label="上传任务"]')
    expect(panel).not.toBeNull()
    expect(panel?.textContent).not.toContain('已添加')
    expect(panel?.textContent).not.toContain('保持页面打开')
  })
})

it('discards the cancelled draft when starting another upload', async () => {
  await mount()
  await open()
  await select('取消的文件.txt')
  expect(dialog().textContent).toContain('上传期间请保持当前页面打开。')
  button(dialog(), '取消').click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open] h2')?.textContent).not.toBe('上传'))
  const reopened = await open()
  expect(reopened.textContent).not.toContain('取消的文件.txt')
  expect(button(reopened, '上传').disabled).toBe(true)
  expect(mocks.enqueue).not.toHaveBeenCalled()
})

it('waits for confirmation when selecting files through the native input fallback', async () => {
  const host = await mount()
  await open()
  const input = host.querySelector<HTMLInputElement>('input[aria-label="选择上传文件"]')!
  const click = vi.spyOn(input, 'click')
  mocks.picked.mockResolvedValueOnce(null)
  button(dialog(), '选择文件').click()
  await vi.waitFor(() => expect(click).toHaveBeenCalledOnce())
  const file = new File(['fixture'], '普通选择器.txt')
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await vi.waitFor(() => expect(dialog().textContent).toContain('普通选择器.txt'))
  expect(mocks.enqueue).not.toHaveBeenCalled()
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledOnce())
  expect(mocks.enqueue).toHaveBeenCalledWith([{ path: file.name, file }], '42', '全部文件 / 工作')
})

it('ignores an old native input selection after cancelling and reopening the dialog', async () => {
  const host = await mount()
  await open()
  const input = host.querySelector<HTMLInputElement>('input[aria-label="选择上传文件"]')!
  const click = vi.spyOn(input, 'click')
  mocks.picked.mockResolvedValueOnce(null)
  button(dialog(), '选择文件').click()
  await vi.waitFor(() => expect(click).toHaveBeenCalledOnce())
  button(dialog(), '取消').click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open] h2')?.textContent).not.toBe('上传'))
  await open()
  const selected = await select('新的草稿.txt')
  Object.defineProperty(input, 'files', { configurable: true, value: [new File(['fixture'], '旧选择器结果.txt')] })
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await nextTick()
  expect(dialog().textContent).toContain('新的草稿.txt')
  expect(dialog().textContent).not.toContain('旧选择器结果.txt')
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledOnce())
  expect(mocks.enqueue).toHaveBeenCalledWith(selected, '42', '全部文件 / 工作')
})

it.each(['picker', 'drop'] as const)('ignores a late %s result after cancelling and reopening the upload dialog', async (source) => {
  await mount()
  await open()
  const delayed = pending<UploadEntry[]>()
  if (source === 'picker') {
    mocks.picked.mockReturnValueOnce(delayed.promise)
    button(dialog(), '选择文件').click()
  }
  else {
    mocks.dropped.mockReturnValueOnce(delayed.promise)
    const event = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'] } })
    dialog().querySelector('[aria-label="文件上传拖放区域"]')!.dispatchEvent(event)
    await nextTick()
  }
  button(dialog(), '取消').click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open] h2')?.textContent).not.toBe('上传'))
  await open()
  const selected = source === 'picker' ? await select('当前文件.txt') : undefined
  delayed.resolve(entries('迟到的文件.txt'))
  await delayed.promise
  await nextTick()
  expect(dialog().textContent).not.toContain('迟到的文件.txt')
  const current = selected ?? await select('当前文件.txt')
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledOnce())
  expect(mocks.enqueue).toHaveBeenCalledWith(current, '42', '全部文件 / 工作')
})

function taskWindow() {
  const result = document.querySelector<HTMLDialogElement>('dialog[aria-label="上传任务中心"]')
  if (!result)
    throw new Error('未找到上传任务窗口')
  return result
}

it('keeps the draft after an enqueue failure, shows it in a Toast without duplicating into the task window, and coalesces repeated identical errors', async () => {
  await mount()
  await open()
  const selected = await select('保留的文件.txt')
  mocks.enqueue.mockRejectedValueOnce(new Error('暂时无法创建上传任务'))
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(document.querySelectorAll('[data-ui-toast][data-ui-toast-type="error"]')).toHaveLength(1))
  expect(document.querySelector('[data-ui-toast][data-ui-toast-type="error"]')?.textContent).toContain('暂时无法创建上传任务')
  expect(dialog().querySelector('p[role="alert"]')).toBeNull()
  expect(dialog().textContent).toContain('保留的文件.txt')
  expect(button(dialog(), '上传（1）').disabled).toBe(false)

  mocks.enqueue.mockRejectedValueOnce(new Error('暂时无法创建上传任务'))
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(document.querySelector('[data-ui-toast][data-ui-toast-type="error"]')?.getAttribute('data-ui-toast-count')).toBe('2'))

  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledTimes(3))
  expect(mocks.enqueue).toHaveBeenLastCalledWith(selected, '42', '全部文件 / 工作')
})

it('shows restart success and panel action failures in Toasts and coalesces repeated identical messages', async () => {
  uploads.tasks.value = [
    { id: 'failed-restart', batch: 'b1', name: '失效.txt', path: '失效.txt', target: '0', size: 10, directory: false, status: 'failed', remedy: 'restart', restartable: true, completed: 0, speed: 0 },
    { id: 'failed-retry', batch: 'b2', name: '重试.txt', path: '重试.txt', target: '0', size: 10, directory: false, status: 'failed', completed: 0, speed: 0 },
  ]
  await mount()

  button(taskWindow(), '重新上传').click()
  await vi.waitFor(() => expect(document.querySelectorAll('[data-ui-toast][data-ui-toast-type="success"]')).toHaveLength(1))
  expect(document.querySelector('[data-ui-toast][data-ui-toast-type="success"]')?.textContent).toContain('已创建新的上传任务，目标目录保持不变。')
  expect(taskWindow().querySelector('[data-app-upload-panel] p[role="status"]')).toBeNull()
  expect(taskWindow().querySelector('[data-app-upload-panel]')?.textContent).not.toContain('已创建新的上传任务，目标目录保持不变。')

  button(taskWindow(), '重新上传').click()
  await vi.waitFor(() => expect(document.querySelector('[data-ui-toast][data-ui-toast-type="success"]')?.getAttribute('data-ui-toast-count')).toBe('2'))

  mocks.retry.mockRejectedValueOnce(new Error('网络暂时不可用'))
  taskWindow().querySelector<HTMLButtonElement>('[aria-label="重试 重试.txt"]')!.click()
  await vi.waitFor(() => expect(document.querySelectorAll('[data-ui-toast][data-ui-toast-type="error"]')).toHaveLength(1))
  expect(document.querySelector('[data-ui-toast][data-ui-toast-type="error"]')?.textContent).toContain('网络暂时不可用')
  expect(taskWindow().querySelector('[data-app-upload-panel] p[role="alert"]')).toBeNull()

  mocks.retry.mockRejectedValueOnce(new Error('网络暂时不可用'))
  taskWindow().querySelector<HTMLButtonElement>('[aria-label="重试 重试.txt"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('[data-ui-toast][data-ui-toast-type="error"]')?.getAttribute('data-ui-toast-count')).toBe('2'))
})

it('does not replay stale transient toasts when closing and reopening the upload window or dialog', async () => {
  uploads.tasks.value = [
    { id: 'failed-restart', batch: 'b1', name: '失效.txt', path: '失效.txt', target: '0', size: 10, directory: false, status: 'failed', remedy: 'restart', restartable: true, completed: 0, speed: 0 },
  ]
  await mount()

  button(taskWindow(), '重新上传').click()
  await vi.waitFor(() => expect(document.querySelectorAll('[data-ui-toast][data-ui-toast-type="success"]')).toHaveLength(1))
  toastService.clear()

  uploads.open.value = false
  await nextTick()
  uploads.open.value = true
  await vi.waitFor(() => expect(taskUploadButton()).not.toBeNull())
  await nextTick()
  expect(document.querySelectorAll('[data-ui-toast][data-ui-toast-type="success"]')).toHaveLength(0)
  expect(document.querySelectorAll('[data-ui-toast][data-ui-toast-type="error"]')).toHaveLength(0)

  await open()
  await select('失败文件.txt')
  mocks.enqueue.mockRejectedValueOnce(new Error('上传失败'))
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(document.querySelectorAll('[data-ui-toast][data-ui-toast-type="error"]')).toHaveLength(1))
  toastService.clear()

  button(dialog(), '取消').click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open] h2')?.textContent).not.toBe('上传'))
  await open()
  await nextTick()
  expect(document.querySelectorAll('[data-ui-toast][data-ui-toast-type="error"]')).toHaveLength(0)
})

it('shows readiness failures in Toasts and keeps 重新检查 clickable in both the panel and dialog', async () => {
  uploads.ready.value = false
  uploads.error.value = '另一页面正在管理上传。'
  await mount()

  await vi.waitFor(() => expect(document.querySelectorAll('[data-ui-toast][data-ui-toast-type="error"]')).toHaveLength(1))
  expect(document.querySelector('[data-ui-toast][data-ui-toast-type="error"]')?.textContent).toContain('另一页面正在管理上传。')
  expect(taskWindow().querySelector('[data-app-upload-panel] p[role="alert"]')).toBeNull()

  const panelCheck = button(taskWindow(), '重新检查')
  expect(panelCheck.disabled).toBe(false)
  const callsBefore = mocks.connect.mock.calls.length
  mocks.connect.mockImplementationOnce(async () => {
    uploads.error.value = '另一页面正在管理上传。'
  })
  panelCheck.click()
  await vi.waitFor(() => expect(mocks.connect).toHaveBeenCalledTimes(callsBefore + 1))
  await vi.waitFor(() => expect(document.querySelector('[data-ui-toast][data-ui-toast-type="error"]')?.getAttribute('data-ui-toast-count')).toBe('2'))

  toastService.clear()
  const upload = await open()
  await vi.waitFor(() => expect(document.querySelectorAll('[data-ui-toast][data-ui-toast-type="error"]')).toHaveLength(1))
  expect(document.querySelector('[data-ui-toast][data-ui-toast-type="error"]')?.textContent).toContain('另一页面正在管理上传。')
  expect(upload.querySelector('p[role="alert"]')).toBeNull()

  const dialogCheck = button(upload, '重新检查')
  expect(dialogCheck.disabled).toBe(false)
  dialogCheck.click()
  await vi.waitFor(() => expect(mocks.connect).toHaveBeenCalledTimes(callsBefore + 2))
})

it('resets a manual upload destination after cancel, close, or submit so the next upload follows the current directory', async () => {
  await mount()

  // 1. Pick a different folder, verify reset button label, then cancel
  await open()
  mocks.pick.mockResolvedValueOnce({
    cid: '43',
    path: [
      { cid: '0', name: '全部文件', aid: '1', pid: '0', p_cid: '0', isp: '0', iss: '0', fv: '0', fvs: '0' },
      { cid: '43', name: '归档', aid: '1', pid: '0', p_cid: '0', isp: '0', iss: '0', fv: '0', fvs: '0' },
    ],
  })
  dialog().querySelector<HTMLButtonElement>('[aria-label="选择上传目录，当前：工作"]')!.click()
  await vi.waitFor(() => expect(dialog().querySelector('[aria-label="选择上传目录，当前：归档"]')).not.toBeNull())
  expect(button(dialog(), '恢复当前目录')).toBeDefined()

  button(dialog(), '取消').click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open] h2')?.textContent).not.toBe('上传'))

  // Switch to another normal folder and reopen: must default to the new folder
  uploads.location.current.value = { cid: '105', label: '全部文件 / 文档与其他' }
  await open()
  expect(dialog().querySelector('[aria-label="选择上传目录，当前：文档与其他"]')).not.toBeNull()
  expect(dialog().textContent).not.toContain('恢复当前目录')

  // 2. Pick the current directory itself: must not show reset button
  mocks.pick.mockResolvedValueOnce({
    cid: '105',
    path: [
      { cid: '0', name: '全部文件', aid: '1', pid: '0', p_cid: '0', isp: '0', iss: '0', fv: '0', fvs: '0' },
      { cid: '105', name: '文档与其他', aid: '1', pid: '0', p_cid: '0', isp: '0', iss: '0', fv: '0', fvs: '0' },
    ],
  })
  dialog().querySelector<HTMLButtonElement>('[aria-label="选择上传目录，当前：文档与其他"]')!.click()
  await vi.waitFor(() => expect(mocks.pick).toHaveBeenCalledTimes(2))
  await nextTick()
  expect(dialog().textContent).not.toContain('恢复当前目录')

  // 3. Pick a custom folder and submit, then switch folders and reopen: must reset again
  mocks.pick.mockResolvedValueOnce({
    cid: '43',
    path: [
      { cid: '0', name: '全部文件', aid: '1', pid: '0', p_cid: '0', isp: '0', iss: '0', fv: '0', fvs: '0' },
      { cid: '43', name: '归档', aid: '1', pid: '0', p_cid: '0', isp: '0', iss: '0', fv: '0', fvs: '0' },
    ],
  })
  dialog().querySelector<HTMLButtonElement>('[aria-label="选择上传目录，当前：文档与其他"]')!.click()
  await vi.waitFor(() => expect(dialog().querySelector('[aria-label="选择上传目录，当前：归档"]')).not.toBeNull())

  const selected = await select('合同.pdf')
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledWith(selected, '43', '全部文件 / 归档'))
  await vi.waitFor(() => expect(document.querySelector('dialog[open] h2')?.textContent).not.toBe('上传'))

  uploads.location.current.value = { cid: '101', label: '全部文件 / 图片' }
  await open()
  expect(dialog().querySelector('[aria-label="选择上传目录，当前：图片"]')).not.toBeNull()
  expect(dialog().textContent).not.toContain('恢复当前目录')
})

it('requires explicit destination selection in views without a current directory and never reuses a previous choice', async () => {
  uploads.location.current.value = null
  await mount()
  await open()
  expect(dialog().querySelector('[aria-label="选择上传目录，尚未选择"]')).not.toBeNull()
  expect(dialog().textContent).toContain('请选择上传目录')

  const selected = await select('收藏文件.txt')
  expect(button(dialog(), '上传（1）').disabled).toBe(true)
  dialog().querySelector<HTMLButtonElement>('[aria-label="选择上传目录，尚未选择"]')!.click()
  await vi.waitFor(() => expect(mocks.pick).toHaveBeenCalledWith({ intent: 'upload', initialCid: '0', signal: expect.any(AbortSignal) }))
  await vi.waitFor(() => expect(button(dialog(), '选择文件').disabled).toBe(false))
  expect(mocks.enqueue).not.toHaveBeenCalled()
  expect(button(dialog(), '上传（1）').disabled).toBe(true)

  mocks.pick.mockResolvedValueOnce({
    cid: '105',
    path: [
      { cid: '0', name: '全部文件', aid: '1', pid: '0', p_cid: '0', isp: '0', iss: '0', fv: '0', fvs: '0' },
      { cid: '105', name: '文档与其他', aid: '1', pid: '0', p_cid: '0', isp: '0', iss: '0', fv: '0', fvs: '0' },
    ],
  })
  dialog().querySelector<HTMLButtonElement>('[aria-label="选择上传目录，尚未选择"]')!.click()
  await vi.waitFor(() => expect(button(dialog(), '上传（1）').disabled).toBe(false))
  expect(mocks.enqueue).not.toHaveBeenCalled()
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledWith(selected, '105', '全部文件 / 文档与其他'))
  await vi.waitFor(() => expect(document.querySelector('dialog[open] h2')?.textContent).not.toBe('上传'))

  await open()
  expect(dialog().querySelector('[aria-label="选择上传目录，尚未选择"]')).not.toBeNull()
  expect(dialog().textContent).toContain('请选择上传目录')
  expect(dialog().textContent).not.toContain('文档与其他')
})

function dropEntries(batch: UploadEntry[]) {
  mocks.dropped.mockResolvedValueOnce(batch)
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'] } })
  dialog().querySelector('[aria-label="文件上传拖放区域"]')!.dispatchEvent(event)
}

function pendingListItems() {
  return [...dialog().querySelectorAll('ul[aria-label="待上传内容"] > li')]
}

it('appends across repeated drops, file picks, and native input selections without clearing on cancelled or empty batches', async () => {
  const host = await mount()
  await open()

  const first = entries('海边.jpg')
  dropEntries(first)
  await vi.waitFor(() => expect(pendingListItems()).toHaveLength(1))
  expect(button(dialog(), '上传（1）').disabled).toBe(false)

  const second = entries('夕阳.jpg')
  dropEntries(second)
  await vi.waitFor(() => expect(pendingListItems()).toHaveLength(2))
  expect(dialog().textContent).toContain('共 2 项')
  expect(button(dialog(), '上传（2）')).toBeDefined()

  const third = await select('晚风.jpg')
  expect(pendingListItems()).toHaveLength(3)
  expect(button(dialog(), '上传（3）')).toBeDefined()

  const input = host.querySelector<HTMLInputElement>('input[aria-label="选择上传文件"]')!
  mocks.picked.mockResolvedValueOnce(null)
  button(dialog(), '选择文件').click()
  await vi.waitFor(() => expect(mocks.picked).toHaveBeenCalledTimes(2))
  const fourthFile = new File(['fixture'], '星光.jpg')
  Object.defineProperty(input, 'files', { configurable: true, value: [fourthFile] })
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await vi.waitFor(() => expect(pendingListItems()).toHaveLength(4))
  expect(button(dialog(), '上传（4）')).toBeDefined()

  // Cancelling a subsequent picker or dropping empty content keeps existing items.
  mocks.picked.mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
  button(dialog(), '选择文件').click()
  await nextTick()
  dropEntries([])
  await nextTick()
  Object.defineProperty(input, 'files', { configurable: true, value: [] })
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await nextTick()
  expect(pendingListItems()).toHaveLength(4)

  button(dialog(), '上传（4）').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledOnce())
  expect(mocks.enqueue).toHaveBeenCalledWith(
    [...first, ...second, ...third, { path: '星光.jpg', file: fourthFile }],
    '42',
    '全部文件 / 工作',
  )
})

it('removes individual items without affecting remaining files, folders, or the chosen destination', async () => {
  await mount()
  await open()

  const beach = entries('海边.jpg')
  const sunset = entries('夕阳.jpg')
  const folder: UploadEntry[] = [
    { path: '旅行', root: 'trip-root' },
    { path: '旅行/相册', root: 'trip-root' },
    { path: '旅行/相册/合影.jpg', file: new File(['photo'], '合影.jpg'), root: 'trip-root' },
  ]
  dropEntries([...beach, ...sunset, ...folder])
  await vi.waitFor(() => expect(pendingListItems()).toHaveLength(3))
  expect(button(dialog(), '上传（3）')).toBeDefined()

  mocks.pick.mockResolvedValueOnce({ cid: '43', path: [
    { cid: '0', name: '全部文件', aid: '1', pid: '0', p_cid: '0', isp: '0', iss: '0', fv: '0', fvs: '0' },
    { cid: '43', name: '归档', aid: '1', pid: '0', p_cid: '0', isp: '0', iss: '0', fv: '0', fvs: '0' },
  ] })
  dialog().querySelector<HTMLButtonElement>('[aria-label="选择上传目录，当前：工作"]')!.click()
  await vi.waitFor(() => expect(dialog().querySelector('[aria-label="选择上传目录，当前：归档"]')).not.toBeNull())

  dialog().querySelector<HTMLButtonElement>('[aria-label="移除 夕阳.jpg"]')!.click()
  await vi.waitFor(() => expect(pendingListItems()).toHaveLength(2))
  expect(dialog().textContent).not.toContain('夕阳.jpg')
  expect(dialog().textContent).toContain('海边.jpg')
  expect(dialog().textContent).toContain('旅行')
  expect(dialog().querySelector('[aria-label="选择上传目录，当前：归档"]')).not.toBeNull()
  expect(button(dialog(), '上传（2）')).toBeDefined()

  button(dialog(), '上传（2）').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledOnce())
  expect(mocks.enqueue).toHaveBeenCalledWith([...beach, ...folder], '43', '全部文件 / 归档')
})

it('keeps same-name files and same-name folders as independent removable items and disables submit when emptied', async () => {
  await mount()
  await open()

  const first = entries('海边.jpg')
  const second = entries('海边.jpg')
  const folderA: UploadEntry[] = [
    { path: '旅行', root: 'trip-a' },
    { path: '旅行/a.jpg', file: new File(['a'], 'a.jpg'), root: 'trip-a' },
  ]
  const folderB: UploadEntry[] = [
    { path: '旅行', root: 'trip-b' },
    { path: '旅行/b.jpg', file: new File(['b'], 'b.jpg'), root: 'trip-b' },
  ]

  mocks.picked.mockResolvedValueOnce(first)
  button(dialog(), '选择文件').click()
  await vi.waitFor(() => expect(pendingListItems()).toHaveLength(1))

  mocks.picked.mockResolvedValueOnce(second)
  button(dialog(), '选择文件').click()
  await vi.waitFor(() => expect(pendingListItems()).toHaveLength(2))

  dropEntries([...folderA, ...folderB])
  await vi.waitFor(() => expect(pendingListItems()).toHaveLength(4))
  expect(button(dialog(), '上传（4）')).toBeDefined()

  // Remove only the first same-name file and first same-name folder.
  dialog().querySelectorAll<HTMLButtonElement>('[aria-label="移除 海边.jpg"]')[0]!.click()
  await vi.waitFor(() => expect(pendingListItems()).toHaveLength(3))
  dialog().querySelectorAll<HTMLButtonElement>('[aria-label="移除 旅行"]')[0]!.click()
  await vi.waitFor(() => expect(pendingListItems()).toHaveLength(2))
  expect(button(dialog(), '上传（2）')).toBeDefined()

  button(dialog(), '上传（2）').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledOnce())
  expect(mocks.enqueue).toHaveBeenCalledWith([...second, ...folderB], '42', '全部文件 / 工作')
  await vi.waitFor(() => expect(document.querySelector('dialog[open] h2')?.textContent).toBe('上传任务'))

  // Removing every remaining item hides the list and disables submit.
  await open()
  await select('仅此一项.txt')
  dialog().querySelector<HTMLButtonElement>('[aria-label="移除 仅此一项.txt"]')!.click()
  await vi.waitFor(() => expect(pendingListItems()).toHaveLength(0))
  expect(dialog().querySelector('ul[aria-label="待上传内容"]')).toBeNull()
  expect(button(dialog(), '上传').disabled).toBe(true)
})

it('opens the upload dialog directly without opening the task panel first, connects when idle, and opens the task panel only after submitting', async () => {
  uploads.open.value = false
  uploads.ready.value = false
  mocks.connect.mockImplementation(async () => {
    if (uploads.dialogOpen.value || uploads.open.value)
      uploads.ready.value = true
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/drive/:cid', component: { render: () => null } }],
  })
  await router.push('/drive/42')
  await router.isReady()
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  const host = document.createElement('div')
  document.body.appendChild(host)
  app = createApp({ render: () => h(PopupHost, () => h(ModalHost, { service }, { default: () => h(UploadHost) })) })
  app.use(router)
  app.mount(host)
  await nextTick()

  expect(uploads.open.value).toBe(false)
  expect(uploads.ready.value).toBe(false)

  uploads.dialogOpen.value = true
  await vi.waitFor(() => expect(dialog()).toBeDefined())
  await vi.waitFor(() => expect(button(dialog(), '选择文件').disabled).toBe(false))
  expect(uploads.open.value).toBe(false)

  button(dialog(), '取消').click()
  await vi.waitFor(() => expect(uploads.dialogOpen.value).toBe(false))
  expect(uploads.open.value).toBe(false)

  uploads.dialogOpen.value = true
  await vi.waitFor(() => expect(dialog()).toBeDefined())
  const selected = await select('直达上传.txt')
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledWith(selected, '42', '全部文件 / 工作'))
  await vi.waitFor(() => expect(uploads.dialogOpen.value).toBe(false))
  await vi.waitFor(() => expect(uploads.open.value).toBe(true))

  // Reopening the upload dialog from the task panel immediately after direct submit must work cleanly.
  await vi.waitFor(() => expect(taskUploadButton()).not.toBeNull())
  taskUploadButton()!.click()
  await vi.waitFor(() => expect(uploads.dialogOpen.value).toBe(true))
  await vi.waitFor(() => expect(dialog()).toBeDefined())
})

it('switches the task panel from 已取消 to 进行中 immediately after submitting a new upload from the dialog', async () => {
  uploads.tasks.value = [
    { id: 'cancelled-1', batch: 'b-old', createdAt: 1000, name: '海边.jpg', path: '海边.jpg', target: '42', destination: '全部文件 / 工作', size: 10, directory: false, status: 'cancelled', completed: 0, speed: 0 },
  ]
  mocks.enqueue.mockImplementationOnce(async () => {
    uploads.tasks.value = [
      ...uploads.tasks.value,
      { id: 'queued-2', batch: 'b-new', createdAt: 2000, name: '海边.jpg', path: '海边.jpg', target: '42', destination: '全部文件 / 工作', size: 10, directory: false, status: 'uploading', completed: 4, speed: 10 },
    ]
  })
  await mount()

  expect(button(taskWindow(), '已取消 1').getAttribute('aria-selected')).toBe('true')

  await open()
  await select('海边.jpg')
  button(dialog(), '上传（1）').click()

  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(button(taskWindow(), '进行中 1').getAttribute('aria-selected')).toBe('true'))
  expect(taskWindow().querySelector('[role="tabpanel"]')?.textContent).toContain('上传中')
  expect(taskWindow().querySelector('[role="tabpanel"]')?.textContent).toContain('海边.jpg')
})

it('全局目录与浏览位置隔离，临时改存失败后按原草稿和路径重试', async () => {
  const host = await mount()
  const target = { source: 'global' as const, cid: '8', path: [{ cid: '0', name: '根' }, { cid: '8', name: '收件箱' }] }
  openUploadDialog(target)
  await vi.waitFor(() => expect(dialog().textContent).toContain('全局默认'))
  uploads.location.current.value = { cid: '333', label: '全部文件 / 旅行' }
  const folder = host.querySelector<HTMLInputElement>('input[webkitdirectory]')!
  const file = new File(['fixture'], '视频.mp4')
  Object.defineProperty(file, 'webkitRelativePath', { value: '照片/视频.mp4' })
  button(dialog(), '选择文件夹').click()
  Object.defineProperty(folder, 'files', { value: [file] })
  folder.dispatchEvent(new Event('change'))
  await nextTick()
  expect(dialog().textContent).toContain('照片')
  const choose = async () => {
    mocks.pick.mockResolvedValueOnce({ cid: '6', path: [
      { cid: '0', name: '全部文件', aid: '1', pid: '0', p_cid: '0', isp: '', iss: '', fv: '', fvs: '' },
      { cid: '6', name: '待整理', aid: '1', pid: '0', p_cid: '0', isp: '', iss: '', fv: '', fvs: '' },
    ] })
    dialog().querySelector<HTMLButtonElement>('[aria-label="选择上传目录，当前：收件箱"]')!.click()
    await vi.waitFor(() => expect(dialog().textContent).toContain('仅本次'))
  }
  await choose()
  button(dialog(), '恢复全局默认').click()
  await nextTick()
  await choose()
  mocks.enqueue.mockRejectedValueOnce(new Error('网络异常'))
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(dialog().textContent).toContain('已保留内容和目录'))
  expect(dialog().textContent).toContain('待整理')
  expect(dialog().textContent).toContain('照片')
  button(dialog(), '重试').click()
  await vi.waitFor(() => expect(uploads.dialogOpen.value).toBe(false))
  expect(mocks.enqueue).toHaveBeenCalledTimes(2)
  for (const call of mocks.enqueue.mock.calls)
    expect(call).toEqual([[expect.objectContaining({ path: '照片/视频.mp4', file })], '6', '全部文件 / 待整理'])
  expect(uploads.location.current.value?.cid).toBe('333')
  openUploadDialog(target)
  await vi.waitFor(() => expect(dialog().textContent).toContain('收件箱'))
  expect(dialog().textContent).not.toContain('待整理')
})

it('无权写入时保留草稿并阻止提交，重新打开列表上传时使用点击时的根目录', async () => {
  await mount()
  openUploadDialog({ source: 'global', cid: '8', path: [], error: '无权写入默认目录「收件箱」' })
  await vi.waitFor(() => expect(dialog().textContent).toContain('无权写入'))
  await select('照片.jpg')
  expect(button(dialog(), '上传（1）').disabled).toBe(true)
  button(dialog(), '取消').click()
  await vi.waitFor(() => expect(uploads.dialogOpen.value).toBe(false))
  openUploadDialog({ source: 'current', cid: '0', path: [] })
  uploads.location.current.value = { cid: '333', label: '全部文件 / 旅行' }
  await vi.waitFor(() => expect(dialog().textContent).toContain('当前目录'))
  expect(dialog().textContent).not.toContain('照片.jpg')
  const items = await select('新照片.jpg')
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledExactlyOnceWith(items, '0', '全部文件'))
})

it('上传前目录失效时保留文件并禁止入队', async () => {
  await mount()
  openUploadDialog({ source: 'current', cid: '42', path: [{ cid: '42', name: '工作' }] })
  await vi.waitFor(() => expect(dialog().textContent).toContain('当前目录'))
  await select('照片.jpg')
  destinationIssue.mockResolvedValueOnce({ kind: 'invalid', message: '目标目录已失效' })
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(dialog().textContent).toContain('目标目录已失效'))
  expect(button(dialog(), '上传（1）').disabled).toBe(true)
  expect(dialog().textContent).toContain('照片.jpg')
  expect(mocks.enqueue).not.toHaveBeenCalled()
})

it('取消上传后迟到的目录选择不能覆盖下一次打开时的目录', async () => {
  await mount()
  const delayed = pending<FileBrowserPathSelection | false>()
  mocks.pick.mockReturnValueOnce(delayed.promise)
  openUploadDialog({ source: 'global', cid: '8', path: [{ cid: '8', name: '收件箱' }] })
  await vi.waitFor(() => expect(dialog().textContent).toContain('收件箱'))
  dialog().querySelector<HTMLButtonElement>('[aria-label="选择上传目录，当前：收件箱"]')!.click()
  await vi.waitFor(() => expect(mocks.pick).toHaveBeenCalledOnce())
  button(dialog(), '取消').click()
  await vi.waitFor(() => expect(uploads.dialogOpen.value).toBe(false))
  const path = [{ cid: '0', name: '全部文件' }, { cid: '101', name: '图片' }]
  openUploadDialog({ source: 'current', cid: '101', path })
  path[1]!.name = '别处'
  delayed.resolve({ cid: '0', path: [{ cid: '0', name: '全部文件', aid: '1', pid: '0', p_cid: '0', isp: '', iss: '', fv: '', fvs: '' }] })
  await vi.waitFor(() => expect(button(dialog(), '选择文件').disabled).toBe(false))
  const items = await select('相片.jpg')
  expect(dialog().textContent).toContain('图片')
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledExactlyOnceWith(items, '101', '全部文件 / 图片'))
})

it('中止上传时同步取消已打开的目录选择器', async () => {
  await mount()
  const controller = new AbortController()
  openUploadDialog({ source: 'current', cid: '0', path: [] }, controller.signal)
  await vi.waitFor(() => expect(dialog().textContent).toContain('当前目录'))
  const delayed = pending<false>()
  mocks.pick.mockReturnValueOnce(delayed.promise)
  dialog().querySelector<HTMLButtonElement>('[aria-label="选择上传目录，当前：全部文件"]')!.click()
  await vi.waitFor(() => expect(mocks.pick).toHaveBeenCalledOnce())
  controller.abort()
  delayed.resolve(false)
  expect(uploads.dialogOpen.value).toBe(false)
  expect(mocks.pick).toHaveBeenCalledWith(expect.objectContaining({ signal: expect.objectContaining({ aborted: true }) }))
})

it('确认上传同 ID 新路径后，预检断网可保留文件和目录重试', async () => {
  await mount()
  openUploadDialog({ source: 'current', cid: '42', path: [{ cid: '42', name: '原名' }] })
  await vi.waitFor(() => expect(dialog().textContent).toContain('当前目录'))
  const items = await select('资料.txt')
  mocks.pick.mockResolvedValueOnce({ cid: '42', path: [
    { cid: '42', name: '新名', aid: '1', pid: '0', p_cid: '0', isp: '', iss: '', fv: '', fvs: '' },
  ] })
  dialog().querySelector<HTMLButtonElement>('[aria-label="选择上传目录，当前：原名"]')!.click()
  await vi.waitFor(() => expect(dialog().textContent).toContain('新名'))
  destinationIssue.mockResolvedValueOnce({ kind: 'retry', message: '暂时无法访问' })
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(dialog().textContent).toContain('暂时无法访问'))
  expect(mocks.enqueue).not.toHaveBeenCalled()
  expect(dialog().textContent).toContain('新名')
  expect(dialog().textContent).toContain('资料.txt')
  button(dialog(), '重试').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledExactlyOnceWith(items, '42', '新名'))
})

it('旧账号预检完成时不提交旧文件，也不会关闭新打开的草稿', async () => {
  await mount()
  const controller = new AbortController()
  openUploadDialog({ source: 'current', cid: '0', path: [] }, controller.signal)
  await vi.waitFor(() => expect(dialog().textContent).toContain('当前目录'))
  await select('旧文件.txt')
  const delayed = pending<undefined>()
  destinationIssue.mockReturnValueOnce(delayed.promise)
  button(dialog(), '上传（1）').click()
  await vi.waitFor(() => expect(destinationIssue).toHaveBeenCalled())
  controller.abort()
  openUploadDialog({ source: 'global', cid: '6', path: [{ cid: '6', name: '归档' }] })
  delayed.resolve(undefined)
  await vi.waitFor(() => expect(dialog().textContent).toContain('归档'))
  expect(dialog().textContent).not.toContain('旧文件')
  expect(mocks.enqueue).not.toHaveBeenCalled()
})
