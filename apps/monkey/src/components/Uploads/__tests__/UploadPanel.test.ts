// @vitest-environment jsdom
import type { UploadFeedback } from '@/uploads/presentation'
import type { ClearableTaskStatus, UploadTask } from '@/uploads/queue'
import { createModalService, createToastService, ModalHost, PopupHost, ToastHost } from '@115master/ui'
import { fireEvent, getByRole } from '@testing-library/dom'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, shallowRef } from 'vue'
import UploadPanel from '../UploadPanel'
import UploadWindow from '../UploadWindow'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

function button(root: ParentNode, name: string) {
  const result = [...root.querySelectorAll('button')].find(item => item.textContent?.trim() === name)
  expect(result, `按钮：${name}`).toBeDefined()
  return result!
}

it('renders the drawer heading and emits close from the header button', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  const onClose = vi.fn()
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, () => h(UploadPanel, { tasks: [], onClose }))),
  })
  app.mount(host)

  expect(getByRole(host, 'heading', { name: '上传任务' }).closest('header[data-ui-drawer-header]')).not.toBeNull()
  fireEvent.click(getByRole(host, 'button', { name: '收起上传任务' }))
  expect(onClose).toHaveBeenCalledTimes(1)
})

it.each(([
  ['completed', '已完成'],
  ['failed', '已失败'],
  ['cancelled', '已取消'],
] as const).flatMap(([status, label]) => [true, false].map(desktop => ({ status, label, desktop }))))('confirms $status uploads inside the upload window (desktop=$desktop)', async ({ label, desktop }) => {
  vi.stubGlobal('matchMedia', () => ({ matches: desktop, addEventListener() {}, removeEventListener() {} }))
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false } },
  })
  const records = ref<UploadTask[]>([
    { id: 'completed', batch: 'completed', name: '完成.txt', path: '完成.txt', target: '0', size: 1, directory: false, status: 'completed', completed: 1, speed: 0 },
    { id: 'failed', batch: 'failed', name: '失败.txt', path: '失败.txt', target: '0', size: 1, directory: false, status: 'failed', completed: 0, speed: 0 },
    { id: 'cancelled', batch: 'cancelled', name: '取消.txt', path: '取消.txt', target: '0', size: 1, directory: false, status: 'cancelled', completed: 0, speed: 0 },
    { id: 'uploading', batch: 'uploading', name: '上传中.txt', path: '上传中.txt', target: '0', size: 1, directory: false, status: 'uploading', completed: 0, speed: 0 },
  ])
  const host = document.createElement('div')
  document.body.appendChild(host)
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(UploadWindow, { open: true }, { default: () => h(UploadPanel, {
        tasks: records.value,
        onClear: (value: ClearableTaskStatus) => records.value = records.value.filter(task => task.status !== value),
      }) }),
    })),
  })
  app.mount(host)
  await vi.waitFor(() => expect(document.querySelector('[role="tab"]')).not.toBeNull())
  button(host, `${label} 1`).click()
  await nextTick()
  const tab = button(host, `${label} 1`)
  const confirmation = () => [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].find(dialog => dialog.querySelector('h2')?.textContent === '清空上传任务记录') ?? null
  const open = async () => {
    button(host, '清空记录').click()
    await vi.waitFor(() => expect(confirmation()).not.toBeNull())
    return confirmation()!
  }
  const dialog = await open()
  let ancestor: HTMLElement | null = dialog
  while (ancestor) {
    expect(getComputedStyle(ancestor).display, '确认框及其祖先必须可见').not.toBe('none')
    ancestor = ancestor.parentElement
  }
  expect(dialog.textContent).toContain(`确定清空所有${label}的上传任务记录吗？`)
  expect(dialog.textContent).toContain('此操作不会删除网盘中的文件。')
  expect(tab.textContent?.trim()).toBe(`${label} 1`)
  button(dialog, '取消').click()
  await vi.waitFor(() => expect(confirmation()).toBeNull())
  expect(tab.textContent?.trim()).toBe(`${label} 1`)
  const dismissed = await open()
  dismissed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await vi.waitFor(() => expect(confirmation()).toBeNull())
  expect(tab.textContent?.trim()).toBe(`${label} 1`)
  button(await open(), '确认清空').click()
  await vi.waitFor(() => expect(tab.textContent?.trim()).toBe(`${label} 0`))
  expect(confirmation()).toBeNull()
  expect(host.querySelector('[role="tabpanel"]')?.textContent).toContain(`暂无${label}`)
  for (const other of ['已完成', '已失败', '已取消', '进行中'].filter(value => value !== label))
    expect(button(host, `${other} 1`)).toBeDefined()
})

it('does not widen a repeated cancel confirmation to all tasks', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const cancel = vi.fn()
  const tasks: UploadTask[] = [
    { id: 'folder', batch: 'trip', name: '旅行', path: '旅行', target: '0', root: 'trip-root', size: 0, directory: true, status: 'queued', completed: 0, speed: 0 },
    { id: 'other-folder', batch: 'other', name: '其他', path: '其他', target: '0', root: 'other-root', size: 0, directory: true, status: 'queued', completed: 0, speed: 0 },
  ]
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({ render: () => h(PopupHost, () => h(ModalHost, { service }, { default: () => h(UploadPanel, { tasks, onCancel: cancel }) })) })
  app.mount(host)
  await nextTick()

  host.querySelector<HTMLButtonElement>('[aria-label="取消 旅行 当前分类的任务"]')!.click()
  await nextTick()
  const confirm = button(host, '确认取消')
  confirm.click()
  await nextTick()
  confirm.click()

  expect(cancel).toHaveBeenCalledOnce()
  expect(cancel).toHaveBeenCalledWith(undefined, undefined, ['folder'])
})

it('shows the current name for the root in saved upload destinations', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const tasks: UploadTask[] = [
    { id: 'root', batch: 'root', name: '根.txt', path: '根.txt', target: '0', destination: '根目录', size: 1, directory: false, status: 'queued', completed: 0, speed: 0 },
    { id: 'child', batch: 'child', name: '子.txt', path: '子.txt', target: '42', destination: '根目录 / 资料', size: 1, directory: false, status: 'queued', completed: 0, speed: 0 },
  ]
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({ render: () => h(PopupHost, () => h(ModalHost, { service }, { default: () => h(UploadPanel, { tasks }) })) })
  app.mount(host)
  await nextTick()

  expect(button(host, '全部文件').title).toBe('全部文件')
  expect(button(host, '全部文件 / 资料').title).toBe('全部文件 / 资料')
})

it.each([
  ['2026-10-11T14:30:00', '14:30'],
  ['2026-10-10T14:30:00', '昨天 14:30'],
  ['2026-09-01T14:30:00', '09-01 14:30'],
  ['2025-09-01T14:30:00', '2025-09-01 14:30'],
])('shows batch creation time %s like the file list, without inventing times for old records', async (date, expected) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-11T16:00:00'))
  const host = document.createElement('div')
  document.body.appendChild(host)
  const createdAt = new Date(date).getTime()
  const tasks: UploadTask[] = ['first', 'second', 'legacy'].map(id => ({
    id,
    batch: id === 'legacy' ? id : 'batch',
    createdAt: id === 'legacy' ? undefined : createdAt,
    name: `${id}.txt`,
    path: `${id}.txt`,
    target: '42',
    size: 1,
    directory: false,
    status: 'completed',
    completed: 1,
    speed: 0,
  }))
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({ render: () => h(PopupHost, () => h(ModalHost, { service }, { default: () => h(UploadPanel, { tasks }) })) })
  app.mount(host)
  await nextTick()
  const times = host.querySelectorAll('time')
  expect(times).toHaveLength(1)
  expect(times[0].textContent?.trim()).toBe(expected)
  expect(times[0].getAttribute('datetime')).toBe(new Date(date).toISOString())
  expect(times[0].getAttribute('title')).toBe(`创建时间：${date.slice(0, 16).replace('T', ' ')}`)
})

it('opens failure details and keeps single-task retry and cancel separate', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const retry = vi.fn()
  const cancel = vi.fn()
  const task: UploadTask = { id: 'failed', batch: 'failed', name: '记录.txt', path: '记录.txt', target: '0', size: 32, directory: false, status: 'failed', completed: 0, speed: 0, error: '样本上传中断' }
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, () => h(UploadPanel, { tasks: [task], onRetry: retry, onCancel: cancel }))),
  })
  app.mount(host)
  await nextTick()

  expect(host.querySelector('[aria-label="重试失败任务"]')).toBeNull()
  const row = host.querySelector('article')!
  const failure = button(row, '失败')
  failure.click()
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"][aria-label="错误详情"]')?.textContent).toContain('样本上传中断'))
  expect(retry).not.toHaveBeenCalled()
  failure.click()
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"][aria-label="错误详情"]')).toBeNull())

  row.querySelector<HTMLButtonElement>('[aria-label="重试 记录.txt"]')!.click()
  expect(retry).toHaveBeenCalledExactlyOnceWith('failed')
  row.querySelector<HTMLButtonElement>('[aria-label="更多操作：记录.txt"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('[role="menuitem"]')?.textContent?.trim()).toBe('取消'))
  expect(cancel).not.toHaveBeenCalled()
  document.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click()
  expect(cancel).toHaveBeenCalledExactlyOnceWith('failed')
})

function makeCompletedBatch(index: number): UploadTask {
  return {
    id: `c-${index}`,
    batch: `batch-${index}`,
    name: `文件-${index}.txt`,
    path: `文件-${index}.txt`,
    target: '0',
    size: 1,
    directory: false,
    status: 'completed',
    completed: 1,
    speed: 0,
  }
}

it('paginates by 30 batches, resets on tab switch, clamps on shrinkage, and clears the full category', async () => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false } },
  })
  const initialRecords: UploadTask[] = [
    ...Array.from({ length: 35 }, (_, i) => makeCompletedBatch(i + 1)),
    { id: 'f-1', batch: 'failed-1', name: '失败-1.txt', path: '失败-1.txt', target: '0', size: 1, directory: false, status: 'failed', completed: 0, speed: 0, error: '网络错误' },
  ]
  const records = ref(initialRecords)
  const busy = ref(false)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(UploadPanel, {
        tasks: records.value,
        busy: busy.value,
        onClear: (status: ClearableTaskStatus) => records.value = records.value.filter(task => task.status !== status),
      }),
    })),
  })
  app.mount(host)
  await nextTick()

  expect(button(host, '已失败 1').getAttribute('aria-selected')).toBe('true')
  button(host, '已完成 35').click()
  await nextTick()

  const nav = () => host.querySelector('nav[aria-label="上传任务分页"]')
  const nextBtn = () => nav()!.querySelector<HTMLButtonElement>('button[aria-label="下一页"]')!
  expect(nav()).not.toBeNull()
  expect(nav()!.contains(button(host, '清空记录'))).toBe(false)
  expect(host.querySelectorAll('article')).toHaveLength(30)
  expect(host.querySelector('article')?.textContent).toContain('文件-35.txt')

  nextBtn().click()
  await nextTick()
  expect(host.querySelectorAll('article')).toHaveLength(5)
  expect(host.querySelector('article')?.textContent).toContain('文件-5.txt')

  busy.value = true
  await nextTick()
  expect(nav()!.querySelector<HTMLButtonElement>('button[aria-label="上一页"]')!.disabled).toBe(true)
  busy.value = false
  await nextTick()

  button(host, '已失败 1').click()
  await nextTick()
  expect(nav()).toBeNull()
  expect(host.querySelectorAll('article')).toHaveLength(1)

  button(host, '已完成 35').click()
  await nextTick()
  expect(host.querySelectorAll('article')).toHaveLength(30)
  expect(host.querySelector('article')?.textContent).toContain('文件-35.txt')

  nextBtn().click()
  await nextTick()
  expect(host.querySelectorAll('article')).toHaveLength(5)
  records.value = records.value.filter((task, idx) => task.status !== 'completed' || idx < 10)
  await nextTick()
  expect(nav()).toBeNull()
  expect(host.querySelectorAll('article')).toHaveLength(10)

  records.value = initialRecords
  await nextTick()
  nextBtn().click()
  await nextTick()
  expect(host.querySelectorAll('article')).toHaveLength(5)

  button(host, '清空记录').click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).not.toBeNull())
  button(document.querySelector('dialog[open]')!, '确认清空').click()
  await vi.waitFor(() => expect(button(host, '已完成 0')).toBeDefined())
  expect(nav()).toBeNull()
  expect(host.querySelector('[role="tabpanel"]')?.textContent).toContain('暂无已完成')
  expect(button(host, '已失败 1')).toBeDefined()
})

it('resets scroll and closes inline confirmation when changing page', async () => {
  const tasks: UploadTask[] = Array.from({ length: 32 }, (_, i) => ({
    id: `f-${i + 1}`,
    batch: `batch-${i + 1}`,
    name: `目录-${i + 1}`,
    path: `目录-${i + 1}`,
    target: '0',
    root: `root-${i + 1}`,
    size: 0,
    directory: true,
    status: 'queued',
    completed: 0,
    speed: 0,
  }))
  const host = document.createElement('div')
  document.body.appendChild(host)
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(UploadPanel, { tasks }),
    })),
  })
  app.mount(host)
  await nextTick()

  host.querySelector<HTMLButtonElement>('[aria-label="取消 目录-32 当前分类的任务"]')!.click()
  await nextTick()
  expect(host.querySelector('[role="group"][aria-label="取消确认"]')).not.toBeNull()

  const scrollTarget = host.querySelector<HTMLElement>('[data-app-upload-scroll-container]')!
  scrollTarget.scrollTop = 200
  host.querySelector<HTMLButtonElement>('nav[aria-label="上传任务分页"] button[aria-label="下一页"]')!.click()
  await nextTick()
  await vi.waitFor(() => expect(host.querySelectorAll('article')).toHaveLength(2))
  expect(host.querySelector('[role="group"][aria-label="取消确认"]')).toBeNull()
  expect(host.querySelector('[data-app-upload-panel]')?.getAttribute('data-app-upload-scroll')).toBe('panel')
  expect(scrollTarget.scrollTop).toBe(0)
})

it.each([
  { label: '进行中', status: 'queued' as const },
  { label: '已完成', status: 'completed' as const },
  { label: '已失败', status: 'failed' as const },
  { label: '已取消', status: 'cancelled' as const },
])('sorts $label batches newest-first, tie-breaks equal timestamps in reverse order, and places legacy records last', async ({ label, status }) => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const tasks: UploadTask[] = [
    { id: 'tie-1', batch: 'tie-1', createdAt: 2000, name: '同刻-1.txt', path: '同刻-1.txt', target: '0', size: 1, directory: false, status, completed: 0, speed: 0 },
    { id: 'legacy-1', batch: 'legacy-1', name: '旧记录-1.txt', path: '旧记录-1.txt', target: '0', size: 1, directory: false, status, completed: 0, speed: 0 },
    { id: 'newest', batch: 'newest', createdAt: 3000, name: '最新.txt', path: '最新.txt', target: '0', size: 1, directory: false, status, completed: 0, speed: 0 },
    { id: 'older', batch: 'older', createdAt: 1000, name: '较早.txt', path: '较早.txt', target: '0', size: 1, directory: false, status, completed: 0, speed: 0 },
    { id: 'legacy-2', batch: 'legacy-2', name: '旧记录-2.txt', path: '旧记录-2.txt', target: '0', size: 1, directory: false, status, completed: 0, speed: 0 },
    { id: 'tie-2', batch: 'tie-2', createdAt: 2000, name: '同刻-2.txt', path: '同刻-2.txt', target: '0', size: 1, directory: false, status, completed: 0, speed: 0 },
  ]
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, { tasks })),
    })),
  })
  app.mount(host)
  await nextTick()
  button(host, `${label} 6`).click()
  await nextTick()

  const order = [...host.querySelectorAll('article')].map(article => article.getAttribute('aria-label'))
  expect(order).toEqual([
    '上传批次 最新.txt',
    '上传批次 同刻-2.txt',
    '上传批次 同刻-1.txt',
    '上传批次 较早.txt',
    '上传批次 旧记录-2.txt',
    '上传批次 旧记录-1.txt',
  ])
})

it('shows success and error feedback in Toasts without inline text, and keeps 重新检查 clickable when checkable', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const feedback = shallowRef<UploadFeedback | null>(null)
  const checkable = ref(true)
  const check = vi.fn()
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, {
        tasks: [],
        busy: true,
        checkable: checkable.value,
        feedback: feedback.value,
        onCheck: check,
      })),
    })),
  })
  app.mount(host)
  await nextTick()

  feedback.value = { id: 1, type: 'error', message: '另一页面正在管理上传' }
  await nextTick()
  expect(host.querySelectorAll('[data-ui-toast][data-ui-toast-type="error"]')).toHaveLength(1)
  expect(host.querySelector('[data-ui-toast][data-ui-toast-type="error"]')?.textContent).toContain('另一页面正在管理上传')
  expect(host.querySelector('[data-app-upload-panel]')?.textContent).not.toContain('另一页面正在管理上传')
  expect(host.querySelector('[data-app-upload-panel] p[role="alert"]')).toBeNull()

  const recheck = button(host, '重新检查')
  expect(recheck.disabled).toBe(false)
  recheck.click()
  expect(check).toHaveBeenCalledOnce()

  checkable.value = false
  await nextTick()
  expect([...host.querySelectorAll('button')].find(item => item.textContent?.trim() === '重新检查')).toBeUndefined()

  feedback.value = { id: 2, type: 'success', message: '已创建新的上传任务，目标目录保持不变。' }
  await nextTick()
  expect(host.querySelectorAll('[data-ui-toast][data-ui-toast-type="success"]')).toHaveLength(1)
  expect(host.querySelector('[data-ui-toast][data-ui-toast-type="success"]')?.textContent).toContain('已创建新的上传任务，目标目录保持不变。')
  expect(host.querySelector('[data-app-upload-panel]')?.textContent).not.toContain('已创建新的上传任务，目标目录保持不变。')
  expect(host.querySelector('[data-app-upload-panel] p[role="status"]')).toBeNull()
})

it.each([
  { status: 'uploading', label: '上传中', tone: 'primary', tag: 'SPAN' },
  { status: 'completed', instant: true, label: '已完成', tone: 'success', tag: 'SPAN' },
  { status: 'completed', label: '已完成', tone: 'success', tag: 'SPAN' },
  { status: 'needs-permission', label: '等待授权', tone: 'warning', tag: 'SPAN' },
  { status: 'failed', label: '失败', tone: 'error', tag: 'BUTTON' },
  { status: 'paused', label: '已暂停', tone: 'neutral', tag: 'SPAN' },
  { status: 'cancelled', label: '已取消', tone: 'neutral', tag: 'SPAN' },
] as const)('renders $status (instant: $instant) as $label with a $tone status badge', async ({ status, instant, label, tone, tag }) => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const task: UploadTask = {
    id: status,
    batch: status,
    name: `${status}.txt`,
    path: `${status}.txt`,
    target: '0',
    size: 16,
    directory: false,
    status,
    instant,
    completed: status === 'completed' ? 16 : 0,
    speed: 0,
  }
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, { tasks: [task] })),
    })),
  })
  app.mount(host)
  await nextTick()

  const badge = host.querySelector<HTMLElement>('article [data-task-status-tone]')
  expect(badge?.textContent?.trim()).toBe(label)
  expect(badge?.dataset.taskStatusTone).toBe(tone)
  expect(badge?.tagName).toBe(tag)
})

it('preserves zebra striping and isolates long upload destinations from the status footer', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const tasks: UploadTask[] = [
    { id: 't1', batch: 'b1', createdAt: 3000, name: '一.txt', path: '一.txt', target: '42', destination: '根目录 / 2026年度超长项目归档文件夹 / 设计评审终版', size: 10, directory: false, status: 'completed', completed: 10, speed: 0 },
    { id: 't2', batch: 'b2', createdAt: 2000, name: '二.txt', path: '二.txt', target: '0', size: 20, directory: false, status: 'completed', completed: 20, speed: 0 },
    { id: 't3', batch: 'b3', name: '旧记录.txt', path: '旧记录.txt', target: '0', size: 30, directory: false, status: 'completed', completed: 30, speed: 0 },
  ]
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, { tasks })),
    })),
  })
  app.mount(host)
  await nextTick()

  const rows = [...host.querySelectorAll('article')]
  expect(rows.map(row => row.getAttribute('data-view-type'))).toEqual(['list', 'list', 'list'])
  expect(rows.map(row => row.getAttribute('data-stripe'))).toEqual(['odd', 'even', 'odd'])

  const dest = rows[0].querySelector('[data-task-item-destination]')
  const state = rows[0].querySelector('[data-task-item-state]')
  expect(dest).not.toBeNull()
  expect(state).not.toBeNull()
  expect(state?.contains(dest)).toBe(false)
  expect(dest?.textContent).toBe('全部文件 / … / 设计评审终版')
  expect(dest?.querySelector('button')?.getAttribute('title')).toBe('全部文件 / 2026年度超长项目归档文件夹 / 设计评审终版')
  expect(rows[2].querySelector('time')).toBeNull()
})

it('renders batch status badges, telemetry, and expanded sub-file rows consistently', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const tasks: UploadTask[] = [
    { id: 'u1', batch: 'album', createdAt: 2000, name: 'a.jpg', path: '相册/a.jpg', target: '0', size: 200, directory: false, status: 'uploading', completed: 100, speed: 1024 },
    { id: 'u2', batch: 'album', createdAt: 2000, name: 'b.jpg', path: '相册/b.jpg', target: '0', size: 200, directory: false, status: 'completed', completed: 200, speed: 0 },
  ]
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, { tasks })),
    })),
  })
  app.mount(host)
  await nextTick()

  const row = host.querySelector('article')!
  const badge = row.querySelector<HTMLElement>('[data-task-status-tone]')!
  expect(badge.textContent?.trim()).toBe('上传中')
  expect(badge.dataset.taskStatusTone).toBe('primary')

  const progress = row.querySelector<HTMLProgressElement>('progress[aria-label="相册 上传进度"]')!
  expect(progress.classList.contains('progress-primary')).toBe(true)
  expect(progress.value).toBe(75)
  expect(row.textContent).toContain('75%')
  expect(row.textContent).toContain('已完成 1/2 个文件')
  expect(row.textContent).toContain('1 KB/s')

  row.querySelector<HTMLButtonElement>('button[aria-label="展开 相册"]')!.click()
  await nextTick()
  const subItems = row.querySelectorAll('ul[aria-label="上传文件列表"] > li')
  expect(subItems).toHaveLength(1)
  expect(subItems[0].querySelector('[data-task-status-tone="primary"]')?.textContent?.trim()).toBe('上传中')
  expect(subItems[0].textContent).toContain('50%')
  expect(subItems[0].textContent).toContain('0.1 KB / 0.2 KB')
})

it('uses neutral progress tone for paused uploads and primary progress tone for active uploads', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const tasks: UploadTask[] = [
    { id: 'active-1', batch: 'active-1', createdAt: 2000, name: '进行中.bin', path: '进行中.bin', target: '0', size: 1000, directory: false, status: 'uploading', completed: 500, speed: 2048 },
    { id: 'paused-1', batch: 'paused-1', createdAt: 1000, name: '已暂停.bin', path: '已暂停.bin', target: '0', size: 1000, directory: false, status: 'paused', completed: 400, speed: 0 },
  ]
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, { tasks })),
    })),
  })
  app.mount(host)
  await nextTick()

  const activeBar = host.querySelector<HTMLProgressElement>('progress[aria-label="上传中 进行中.bin"]')!
  expect(activeBar.classList.contains('progress-primary')).toBe(true)
  expect(host.textContent).toContain('50%')
  expect(host.textContent).toContain('0.49 KB / 0.98 KB')
  expect(host.textContent).toContain('2 KB/s')

  const pausedBar = host.querySelector<HTMLProgressElement>('progress[aria-label="已暂停 已暂停.bin"]')!
  expect(pausedBar.classList.contains('progress-primary')).toBe(false)
  expect(pausedBar.classList.contains('text-base-content/35')).toBe(true)
  expect(host.textContent).toContain('40%')
  expect(host.textContent).toContain('0.39 KB / 0.98 KB')
})

it('shows a labeled upload action in the empty active tab while preserving history tabs', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const onUpload = vi.fn()
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, { tasks: [], onUpload })),
    })),
  })
  app.mount(host)
  await nextTick()

  const panel = host.querySelector('[role="tabpanel"]')!
  expect(panel.textContent).toContain('暂无进行中')
  const emptyUpload = getByRole(panel as HTMLElement, 'button', { name: '上传文件' })
  fireEvent.click(emptyUpload)
  expect(onUpload).toHaveBeenCalledTimes(1)

  for (const label of ['已完成', '已失败', '已取消']) {
    button(host, `${label} 0`).click()
    await nextTick()
    expect(panel.textContent).toContain(`暂无${label}`)
    expect([...panel.querySelectorAll('button')].some(item => item.textContent?.trim() === '上传文件')).toBe(false)
  }

  button(host, '进行中 0').click()
  await nextTick()
  expect(getByRole(panel as HTMLElement, 'button', { name: '上传文件' })).toBeDefined()
})

it('opens on failed tab with real mixed-batch status, scoped titles, targeted retry, live progress, and completed summary update', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const retry = vi.fn()
  const records = ref<UploadTask[]>([
    { id: 'ok-1', batch: 'mixed', createdAt: 2000, name: '夕阳.jpg', path: '夕阳.jpg', target: '0', size: 65536, directory: false, status: 'completed', completed: 65536, speed: 0 },
    { id: 'fail-1', batch: 'mixed', createdAt: 2000, name: '[fail]车票.jpg', path: '[fail]车票.jpg', target: '0', size: 65536, directory: false, status: 'failed', completed: 0, speed: 0, error: '模拟上传中断，可以点击重试继续' },
  ])
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, { tasks: records.value, onRetry: retry })),
    })),
  })
  app.mount(host)
  await nextTick()

  expect(button(host, '已失败 1').getAttribute('aria-selected')).toBe('true')
  let row = host.querySelector('article')!
  expect(row.getAttribute('aria-label')).toBe('上传批次 [fail]车票.jpg')
  expect(row.textContent).not.toContain('夕阳.jpg')
  let badge = row.querySelector<HTMLElement>('[data-task-status-tone]')!
  expect(badge.textContent?.trim()).toBe('部分失败')
  expect(badge.dataset.taskStatusTone).toBe('error')
  expect(row.textContent).toContain('成功 1 个文件，失败 1 个文件')

  badge.click()
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"][aria-label="错误详情"]')?.textContent).toContain('模拟上传中断'))
  badge.click()
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"][aria-label="错误详情"]')).toBeNull())

  button(host, '已完成 1').click()
  await nextTick()
  row = host.querySelector('article')!
  expect(row.getAttribute('aria-label')).toBe('上传批次 夕阳.jpg')
  expect(row.textContent).not.toContain('等 2 项')
  badge = row.querySelector<HTMLElement>('[data-task-status-tone]')!
  expect(badge.textContent?.trim()).toBe('部分失败')
  expect(badge.dataset.taskStatusTone).toBe('error')
  expect(row.textContent).toContain('成功 1 个文件，失败 1 个文件')

  button(host, '已失败 1').click()
  await nextTick()
  button(host.querySelector('article')!, '重试').click()
  expect(retry).toHaveBeenCalledExactlyOnceWith(undefined, 'mixed', ['fail-1'])

  records.value = [
    records.value[0],
    { ...records.value[1], status: 'uploading', completed: 32768, speed: 16384, error: undefined },
  ]
  await nextTick()
  expect(button(host, '进行中 1').getAttribute('aria-selected')).toBe('true')
  row = host.querySelector('article')!
  expect(row.getAttribute('aria-label')).toBe('上传批次 [fail]车票.jpg')
  expect(row.querySelector<HTMLElement>('[data-task-status-tone]')?.textContent?.trim()).toBe('上传中')
  expect(row.textContent).toContain('75%')
  expect(row.textContent).toContain('已完成 1/2 个文件')

  records.value = [
    records.value[0],
    { ...records.value[1], status: 'completed', completed: 65536, speed: 0, error: undefined },
  ]
  await nextTick()
  expect(button(host, '已完成 2').getAttribute('aria-selected')).toBe('true')
  expect(button(host, '已失败 0')).toBeDefined()
  row = host.querySelector('article')!
  expect(row.getAttribute('aria-label')).toBe('上传批次 夕阳.jpg 等 2 项')
  badge = row.querySelector<HTMLElement>('[data-task-status-tone]')!
  expect(badge.textContent?.trim()).toBe('已完成')
  expect(badge.dataset.taskStatusTone).toBe('success')
})

it('auto-expands multi-failure and folder-failure batches on reopen so failed filenames are immediately actionable', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const retry = vi.fn()
  const tasks: UploadTask[] = [
    { id: 'f1', batch: 'album', createdAt: 2000, name: '夕阳.jpg', path: '相册/夕阳.jpg', target: '0', size: 100, directory: false, status: 'completed', completed: 100, speed: 0 },
    { id: 'f2', batch: 'album', createdAt: 2000, name: '[fail]车票.jpg', path: '相册/[fail]车票.jpg', target: '0', size: 100, directory: false, status: 'failed', completed: 0, speed: 0, error: '中断' },
    { id: 'm1', batch: 'multi', createdAt: 1000, name: '[fail]甲.jpg', path: '[fail]甲.jpg', target: '0', size: 100, directory: false, status: 'failed', completed: 0, speed: 0, error: '中断' },
    { id: 'm2', batch: 'multi', createdAt: 1000, name: '[fail]乙.jpg', path: '[fail]乙.jpg', target: '0', size: 100, directory: false, status: 'failed', completed: 0, speed: 0, error: '中断' },
  ]
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, { tasks, onRetry: retry })),
    })),
  })
  app.mount(host)
  await nextTick()

  expect(button(host, '已失败 3').getAttribute('aria-selected')).toBe('true')
  const rows = [...host.querySelectorAll('article')]
  expect(rows).toHaveLength(2)

  expect(rows[0].textContent).toContain('部分失败')
  expect(rows[0].textContent).toContain('成功 1 个文件，失败 1 个文件')
  expect(rows[0].querySelectorAll('ul[aria-label="上传文件列表"] > li')).toHaveLength(1)
  expect(rows[0].textContent).toContain('[fail]车票.jpg')

  expect(rows[1].textContent).toContain('全部失败')
  expect(rows[1].textContent).toContain('失败 2 个文件')
  expect(rows[1].querySelectorAll('ul[aria-label="上传文件列表"] > li')).toHaveLength(2)
  expect(rows[1].textContent).toContain('[fail]甲.jpg')
  expect(rows[1].textContent).toContain('[fail]乙.jpg')

  rows[0].querySelector<HTMLButtonElement>('button[aria-label="收起 相册"]')!.click()
  await nextTick()
  expect(rows[0].querySelector('ul[aria-label="上传文件列表"]')).toBeNull()
})

it('shows distinct explicit statuses for all-cancelled and partially-cancelled batches without green completed tone', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const tasks: UploadTask[] = [
    { id: 'c1', batch: 'cancelled-all', createdAt: 2000, name: '取消1.jpg', path: '取消1.jpg', target: '0', size: 100, directory: false, status: 'cancelled', completed: 0, speed: 0 },
    { id: 'c2', batch: 'cancelled-all', createdAt: 2000, name: '取消2.jpg', path: '取消2.jpg', target: '0', size: 100, directory: false, status: 'cancelled', completed: 0, speed: 0 },
    { id: 'p1', batch: 'partial-cancel', createdAt: 1000, name: '已传.jpg', path: '已传.jpg', target: '0', size: 100, directory: false, status: 'completed', completed: 100, speed: 0 },
    { id: 'p2', batch: 'partial-cancel', createdAt: 1000, name: '未传.jpg', path: '未传.jpg', target: '0', size: 100, directory: false, status: 'cancelled', completed: 0, speed: 0 },
  ]
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, { tasks })),
    })),
  })
  app.mount(host)
  await nextTick()

  const completedRow = host.querySelector('article')!
  const completedBadge = completedRow.querySelector<HTMLElement>('[data-task-status-tone]')!
  expect(completedBadge.textContent?.trim()).toBe('部分完成')
  expect(completedBadge.dataset.taskStatusTone).toBe('neutral')
  expect(completedRow.textContent).toContain('成功 1 个文件，已取消 1 个文件')

  button(host, '已取消 3').click()
  await nextTick()
  const cancelledRows = [...host.querySelectorAll('article')]
  expect(cancelledRows[0].querySelector<HTMLElement>('[data-task-status-tone]')?.textContent?.trim()).toBe('已取消')
  expect(cancelledRows[1].querySelector<HTMLElement>('[data-task-status-tone]')?.textContent?.trim()).toBe('部分完成')
  expect(cancelledRows[1].textContent).toContain('成功 1 个文件，已取消 1 个文件')
})

it.each([
  { label: '已取消', status: 'cancelled' as const },
  { label: '已完成', status: 'completed' as const },
  { label: '已失败', status: 'failed' as const },
])('switches from $label to 进行中 when a new active task is added while keeping old records accessible', async ({ label, status }) => {
  const records = ref<UploadTask[]>([
    { id: 'old-1', batch: 'old-batch', createdAt: 1000, name: '海边.jpg', path: '海边.jpg', target: '101', destination: '全部文件 / 图片', size: 100, directory: false, status, completed: status === 'completed' ? 100 : 0, speed: 0 },
  ])
  const host = document.createElement('div')
  document.body.appendChild(host)
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, { tasks: records.value })),
    })),
  })
  app.mount(host)
  await nextTick()

  expect(button(host, `${label} 1`).getAttribute('aria-selected')).toBe('true')

  records.value = [
    ...records.value,
    { id: 'new-1', batch: 'new-batch', createdAt: 2000, name: '海边.jpg', path: '海边.jpg', target: '101', destination: '全部文件 / 图片', size: 100, directory: false, status: 'uploading', completed: 40, speed: 50 },
  ]
  await nextTick()

  expect(button(host, '进行中 1').getAttribute('aria-selected')).toBe('true')
  expect(button(host, `${label} 1`).getAttribute('aria-selected')).toBe('false')
  expect(host.querySelector('[role="tabpanel"]')?.textContent).toContain('上传中')
  expect(host.querySelector('[role="tabpanel"]')?.textContent).toContain('海边.jpg')

  button(host, `${label} 1`).click()
  await nextTick()
  expect(button(host, `${label} 1`).getAttribute('aria-selected')).toBe('true')
  expect(host.querySelector('[role="tabpanel"]')?.textContent).toContain('海边.jpg')
})

it('switches directly to 已完成 when a newly added task arrives already completed, and keeps the user tab when existing tasks update', async () => {
  const records = ref<UploadTask[]>([
    { id: 'cancelled-1', batch: 'b-cancelled', createdAt: 1000, name: '旧文件.jpg', path: '旧文件.jpg', target: '101', size: 100, directory: false, status: 'cancelled', completed: 0, speed: 0 },
    { id: 'existing-active', batch: 'b-active', createdAt: 1500, name: '后台文件.jpg', path: '后台文件.jpg', target: '101', size: 100, directory: false, status: 'uploading', completed: 50, speed: 10 },
  ])
  const host = document.createElement('div')
  document.body.appendChild(host)
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, { tasks: records.value })),
    })),
  })
  app.mount(host)
  await nextTick()

  button(host, '已取消 1').click()
  await nextTick()
  expect(button(host, '已取消 1').getAttribute('aria-selected')).toBe('true')

  records.value = [
    records.value[0],
    { ...records.value[1], status: 'completed', completed: 100, speed: 0 },
  ]
  await nextTick()
  expect(button(host, '已取消 1').getAttribute('aria-selected')).toBe('true')

  records.value = [
    ...records.value,
    { id: 'instant-1', batch: 'b-instant', createdAt: 2000, name: '秒传.jpg', path: '秒传.jpg', target: '101', size: 100, directory: false, status: 'completed', completed: 100, speed: 0, instant: true },
  ]
  await nextTick()
  expect(button(host, '已完成 2').getAttribute('aria-selected')).toBe('true')
  expect(host.querySelector('[role="tabpanel"]')?.textContent).toContain('秒传.jpg')
})

it('keeps nested folder upload counts consistent across header tabs and progress rows while preserving expandable hierarchy', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const tasks = ref<UploadTask[]>([
    { id: 'd1', batch: 'trip', createdAt: 2000, name: '出游', path: '出游', target: '0', root: 'r1', size: 0, directory: true, status: 'completed', completed: 0, speed: 0 },
    { id: 'd2', batch: 'trip', createdAt: 2000, name: '第二天', path: '出游/第二天', target: '0', root: 'r1', size: 0, directory: true, status: 'completed', completed: 0, speed: 0 },
    { id: 'f1', batch: 'trip', createdAt: 2000, name: '海边.jpg', path: '出游/海边.jpg', target: '0', root: 'r1', size: 1024, directory: false, status: 'uploading', completed: 512, speed: 1024 },
    { id: 'f2', batch: 'trip', createdAt: 2000, name: '夕阳.jpg', path: '出游/第二天/夕阳.jpg', target: '0', root: 'r1', size: 1024, directory: false, status: 'queued', completed: 0, speed: 0 },
  ])
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, { tasks: tasks.value })),
    })),
  })
  app.mount(host)
  await nextTick()

  expect(button(host, '进行中 2')).toBeDefined()
  expect(button(host, '已完成 0')).toBeDefined()
  const activeRow = host.querySelector('article')!
  expect(activeRow.textContent).toContain('已完成 0/2 个文件')
  expect(activeRow.textContent).toContain('25%')

  button(host, '已完成 0').click()
  await nextTick()
  expect(host.querySelector('[role="tabpanel"]')?.textContent).toContain('暂无已完成')
  expect([...host.querySelectorAll('button')].some(item => item.textContent?.trim() === '清空记录')).toBe(false)

  button(host, '进行中 2').click()
  await nextTick()
  tasks.value = [
    tasks.value[0]!,
    tasks.value[1]!,
    { ...tasks.value[2]!, status: 'completed', completed: 1024, speed: 0 },
    { ...tasks.value[3]!, status: 'uploading', completed: 512, speed: 1024 },
  ]
  await nextTick()
  expect(button(host, '进行中 1')).toBeDefined()
  expect(button(host, '已完成 1')).toBeDefined()
  expect(host.querySelector('article')?.textContent).toContain('已完成 1/2 个文件')
  expect(host.querySelector('article')?.textContent).toContain('75%')

  tasks.value = tasks.value.map(task => ({ ...task, status: 'completed', completed: task.size, speed: 0 }))
  await nextTick()
  expect(button(host, '进行中 0')).toBeDefined()
  expect(button(host, '已完成 2')).toBeDefined()

  button(host, '已完成 2').click()
  await nextTick()
  const doneRow = host.querySelector('article')!
  expect(doneRow.textContent).toContain('2 个文件，2 个文件夹')
  expect(doneRow.textContent).toContain('2 KB')

  doneRow.querySelector<HTMLButtonElement>('button[aria-label="展开 出游"]')!.click()
  await nextTick()
  const expandedItems = [...doneRow.querySelectorAll('ul[aria-label="上传文件列表"] > li')]
  expect(expandedItems).toHaveLength(4)
  const text = expandedItems.map(item => item.textContent ?? '')
  expect(text.some(line => line.includes('出游') && line.includes('文件夹'))).toBe(true)
  expect(text.some(line => line.includes('第二天') && line.includes('原路径：出游/第二天') && line.includes('文件夹'))).toBe(true)
  expect(text.some(line => line.includes('海边.jpg') && line.includes('原路径：出游/海边.jpg'))).toBe(true)
  expect(text.some(line => line.includes('夕阳.jpg') && line.includes('原路径：出游/第二天/夕阳.jpg'))).toBe(true)
})

it('shows clear folder progress and completion summary for pure empty folder uploads without 0/0 or 0 KB', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const tasks = ref<UploadTask[]>([
    { id: 'e1', batch: 'empty', createdAt: 2000, name: '空相册', path: '空相册', target: '0', root: 'r1', size: 0, directory: true, status: 'preparing', completed: 0, speed: 0 },
    { id: 'e2', batch: 'empty', createdAt: 2000, name: '子目录', path: '空相册/子目录', target: '0', root: 'r1', size: 0, directory: true, status: 'queued', completed: 0, speed: 0 },
  ])
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, { tasks: tasks.value })),
    })),
  })
  app.mount(host)
  await nextTick()

  expect(button(host, '进行中 2')).toBeDefined()
  expect(button(host, '已完成 0')).toBeDefined()
  const activeRow = host.querySelector('article')!
  expect(activeRow.querySelector('[data-task-status-tone]')?.textContent?.trim()).toBe('创建中')
  expect(activeRow.textContent).toContain('已完成 0/2 个文件夹')
  expect(activeRow.textContent).not.toContain('0/0')
  expect(activeRow.textContent).not.toContain('0 KB')

  tasks.value = tasks.value.map(task => ({ ...task, status: 'completed' }))
  await nextTick()
  expect(button(host, '已完成 2')).toBeDefined()
  button(host, '已完成 2').click()
  await nextTick()
  const doneRow = host.querySelector('article')!
  expect(doneRow.textContent).toContain('2 个文件夹')
  expect(doneRow.textContent).not.toContain('0 KB')
})

it('lands on failed tab when files fail after directories succeed and shows directory failures in failed tab', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const tasks: UploadTask[] = [
    { id: 'd1', batch: 'trip', createdAt: 2000, name: '出游', path: '出游', target: '0', root: 'r1', size: 0, directory: true, status: 'completed', completed: 0, speed: 0 },
    { id: 'f1', batch: 'trip', createdAt: 2000, name: '海边.jpg', path: '出游/海边.jpg', target: '0', root: 'r1', size: 1024, directory: false, status: 'failed', completed: 0, speed: 0, error: '网络中断' },
    { id: 'd2', batch: 'dir-fail', createdAt: 3000, name: '归档', path: '归档', target: '0', root: 'r2', size: 0, directory: true, status: 'failed', completed: 0, speed: 0, error: '建目录失败' },
  ]
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, { tasks })),
    })),
  })
  app.mount(host)
  await nextTick()

  expect(button(host, '已完成 0')).toBeDefined()
  expect(button(host, '已失败 2')).toBeDefined()
  expect(button(host, '已失败 2').getAttribute('aria-selected')).toBe('true')
  const rows = [...host.querySelectorAll('article')]
  expect(rows).toHaveLength(2)
  expect(rows[0]!.textContent).toContain('1 个文件夹')
  expect(rows[1]!.textContent).toContain('1 个文件')
})

it('shows partial failure with consistent file counts for nested folder uploads and never renders green completed', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const tasks: UploadTask[] = [
    { id: 'd1', batch: 'trip', createdAt: 2000, name: '出游', path: '出游', target: '0', root: 'r1', size: 0, directory: true, status: 'completed', completed: 0, speed: 0 },
    { id: 'd2', batch: 'trip', createdAt: 2000, name: '第二天', path: '出游/第二天', target: '0', root: 'r1', size: 0, directory: true, status: 'completed', completed: 0, speed: 0 },
    { id: 'f1', batch: 'trip', createdAt: 2000, name: '海边.jpg', path: '出游/海边.jpg', target: '0', root: 'r1', size: 1024, directory: false, status: 'completed', completed: 1024, speed: 0 },
    { id: 'f2', batch: 'trip', createdAt: 2000, name: '[fail]车票.jpg', path: '出游/第二天/[fail]车票.jpg', target: '0', root: 'r1', size: 1024, directory: false, status: 'failed', completed: 0, speed: 0, error: '中断' },
  ]
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, {
      default: () => h(ToastHost, { service: createToastService() }, () => h(UploadPanel, { tasks })),
    })),
  })
  app.mount(host)
  await nextTick()

  expect(button(host, '已失败 1').getAttribute('aria-selected')).toBe('true')
  expect(button(host, '已完成 1')).toBeDefined()
  let row = host.querySelector('article')!
  let badge = row.querySelector<HTMLElement>('[data-task-status-tone]')!
  expect(badge.textContent?.trim()).toBe('部分失败')
  expect(badge.dataset.taskStatusTone).toBe('error')
  expect(row.textContent).toContain('成功 1 个文件，失败 1 个文件')
  expect(row.querySelectorAll('ul[aria-label="上传文件列表"] > li')).toHaveLength(1)
  expect(row.textContent).toContain('[fail]车票.jpg')

  button(host, '已完成 1').click()
  await nextTick()
  row = host.querySelector('article')!
  badge = row.querySelector<HTMLElement>('[data-task-status-tone]')!
  expect(badge.textContent?.trim()).toBe('部分失败')
  expect(badge.dataset.taskStatusTone).toBe('error')
  expect(row.textContent).toContain('成功 1 个文件，失败 1 个文件')
})

function mountBatch(tasks: UploadTask[]) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const onOpen = vi.fn()
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({ render: () => h(PopupHost, () => h(ModalHost, { service }, () => h(UploadPanel, { tasks, onOpen }))) })
  app.mount(host)
  return { host, onOpen }
}

function batchFile(name: string, target: string, destination: string, status: UploadTask['status'] = 'completed'): UploadTask {
  return { name, id: name, batch: 'one', path: name, target, destination, size: 1, directory: false, status, completed: Number(status === 'completed'), speed: 0 }
}

it('各页签只展示和打开筛选出的上传目标', async () => {
  const { host, onOpen } = mountBatch([
    { ...batchFile('a.txt', '711', '收件箱', 'failed'), remedy: 'reselect' },
    batchFile('b.txt', '715', '待整理'),
    batchFile('c.txt', '0', '根目录', 'queued'),
    batchFile('d.txt', '101', '图片', 'cancelled'),
  ])
  for (const [tab, label, id] of [['已完成', '待整理', '715'], ['进行中', '全部文件', '0'], ['已取消', '图片', '101'], ['已失败', '收件箱', '711']] as const) {
    button(host, `${tab} 1`).click()
    await nextTick()
    button(host, label).click()
    expect(onOpen).toHaveBeenLastCalledWith(id)
  }
})

it('同批改存后按原顺序逐项打开各自的实际位置', async () => {
  const { host, onOpen } = mountBatch([batchFile('a.txt', '101', '图片'), batchFile('b.txt', '715', '待整理')])
  button(host, '已完成 2').click()
  await nextTick()
  const items = host.querySelectorAll('ul[aria-label="上传文件列表"] > li')
  expect(items).toHaveLength(2)
  expect(items[0]!.textContent).toContain('a.txt')
  expect(items[1]!.textContent).toContain('b.txt')
  button(items[0]!, '图片').click()
  button(items[1]!, '待整理').click()
  expect(onOpen.mock.calls).toEqual([['101'], ['715']])
})

it('同一上传位置保留紧凑展示，展开后可以打开重名避让后的实际父目录', async () => {
  const { host, onOpen } = mountBatch([
    { ...batchFile('旅行 (1)', '0', '根目录'), path: '旅行', directory: true, remoteId: '900' },
    { ...batchFile('a.txt', '0', '根目录'), path: '旅行/a.txt', cid: '900' },
    { ...batchFile('b.txt', '0', '根目录'), path: '旅行/b.txt', cid: '900' },
  ])
  button(host, '已完成 2').click()
  await nextTick()
  expect(host.querySelector('ul[aria-label="上传文件列表"]')).toBeNull()
  button(host, '全部文件').click()
  expect(onOpen).toHaveBeenLastCalledWith('0')
  host.querySelector<HTMLButtonElement>('button[aria-label^="展开 "]')!.click()
  await nextTick()
  const items = host.querySelectorAll('ul[aria-label="上传文件列表"] > li')
  expect(items).toHaveLength(3)
  for (const item of [...items].slice(1))
    button(item, '全部文件 / 旅行 (1)').click()
  expect(onOpen.mock.calls).toEqual([['0'], ['900'], ['900']])
})
