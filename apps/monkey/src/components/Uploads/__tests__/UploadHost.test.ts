// @vitest-environment jsdom
import type { FileBrowserPathSelection } from '@/components/FileBroswer/useFileBrowserDialog'
import type { UploadEntry, UploadTask } from '@/uploads/queue'
import { createModalService, ModalHost, PopupHost } from '@115master/ui'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { uploads } from '@/uploads/runtime'
import UploadHost from '../UploadHost'

const mocks = vi.hoisted(() => ({
  picked: vi.fn<() => Promise<UploadEntry[] | null>>(),
  dropped: vi.fn<() => Promise<UploadEntry[]>>(),
  pick: vi.fn<() => Promise<FileBrowserPathSelection | false>>(),
  enqueue: vi.fn<() => Promise<void>>(),
  connect: vi.fn<() => Promise<void>>(),
}))

vi.mock('@/uploads/entries', () => ({ picked: mocks.picked, dropped: mocks.dropped }))
vi.mock('@/components/FileBroswer/useFileBrowserDialog', () => ({ useFileBrowserDialog: () => ({ pick: mocks.pick }) }))
vi.mock('@/store/userAq', () => ({ useUserAqStore: () => ({ state: { data: { uid: 'fixture-user' } } }) }))
vi.mock('@/app/login', () => ({ showLogin: vi.fn() }))
vi.mock('@/uploads/runtime', async () => {
  const { computed, ref, shallowRef } = await import('vue')
  const { createDestination } = await import('@/uploads/destination')
  const location = createDestination()
  const scanning = ref<{ files: number, folders: number } | null>(null)
  return {
    uploads: {
      tasks: shallowRef<readonly UploadTask[]>([]),
      open: ref(true),
      ready: ref(true),
      error: ref(''),
      location,
      target: computed(() => location.value.value?.cid ?? '0'),
      label: computed(() => location.value.value?.label ?? '请选择上传目录'),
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
    },
  }
})

let app: ReturnType<typeof createApp> | undefined

beforeEach(() => {
  vi.resetAllMocks()
  mocks.picked.mockResolvedValue([])
  mocks.dropped.mockResolvedValue([])
  mocks.pick.mockResolvedValue(false)
  mocks.enqueue.mockResolvedValue(undefined)
  mocks.connect.mockResolvedValue(undefined)
  uploads.open.value = true
  uploads.ready.value = true
  uploads.error.value = ''
  uploads.tasks.value = []
  uploads.scanning.value = null
  uploads.location.current.value = { cid: '42', label: '全部文件 / 工作' }
  uploads.location.selected.value = null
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
  const host = document.createElement('div')
  document.body.appendChild(host)
  app = createApp({ render: () => h(PopupHost, () => h(ModalHost, { service }, { default: () => h(UploadHost) })) })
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
  button(dialog(), '上传').click()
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
  button(dialog(), '上传').click()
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
  button(dialog(), '上传').click()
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
  button(dialog(), '上传').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledOnce())
  expect(mocks.enqueue).toHaveBeenCalledWith(current, '42', '全部文件 / 工作')
})

it('keeps the draft after an enqueue failure and allows retrying it', async () => {
  await mount()
  await open()
  const selected = await select('保留的文件.txt')
  mocks.enqueue.mockRejectedValueOnce(new Error('暂时无法创建上传任务'))
  button(dialog(), '上传').click()
  await vi.waitFor(() => expect(dialog().textContent).toContain('暂时无法创建上传任务'))
  expect(dialog().textContent).toContain('保留的文件.txt')
  expect(button(dialog(), '上传').disabled).toBe(false)
  button(dialog(), '上传').click()
  await vi.waitFor(() => expect(mocks.enqueue).toHaveBeenCalledTimes(2))
  expect(mocks.enqueue).toHaveBeenLastCalledWith(selected, '42', '全部文件 / 工作')
})
