// @vitest-environment jsdom

import type { OfflineCategory, OfflineMutation, OfflinePage, OfflineRead, OfflineTask } from '../useOfflineTasks'
import { createModalService, createToastService, ModalHost, PopupHost, ToastHost } from '@115master/ui'
import { findByRole, fireEvent, getByRole, queryByRole, within } from '@testing-library/dom'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowReactive } from 'vue'
import OfflineTaskPanel from '../OfflineTaskPanel'

vi.mock('@/utils/drive115Instance', () => ({ drive115: {} }))

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  vi.useRealTimers()
  app?.unmount()
  document.body.replaceChildren()
})

const sampleTask: OfflineTask = {
  hash: 'sample-task',
  name: '演示文件.txt',
  directoryId: null,
  addedAt: null,
  size: 0,
  percent: null,
  rate: null,
  status: -1,
  move: null,
  moveCount: null,
  displayStatus: null,
  statusText: null,
  displayPercent: null,
}

function mountTask(task: OfflineTask, category: OfflineCategory, props: Partial<InstanceType<typeof OfflineTaskPanel>['$props']> = {}) {
  const host = document.createElement('div')
  document.body.append(host)
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  const toastService = createToastService()
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, () => h(ToastHost, { service: toastService }, () => h(OfflineTaskPanel, {
      category,
      read: { kind: 'ready', page: { category, page: 1, pageCount: 1, count: 1, tasks: [task] } },
      mutation: { kind: 'idle' },
      onRefresh: async () => {},
      onPage: async () => {},
      onCategory: async () => {},
      onRemove: async () => true,
      onRetry: async () => true,
      ...props,
    })))),
  })
  app.mount(host)
  return host.querySelector('article')
}

async function openFailure() {
  getByRole(document.body, 'button', { name: '失败' }).click()
  await nextTick()
  return getByRole(document.body, 'alert')
}

async function openActionMenu(taskName = sampleTask.name) {
  document.elementFromPoint ??= () => null
  fireEvent.click(getByRole(document.body, 'button', { name: `更多操作：${taskName}` }))
  await nextTick()
}

it('renders the drawer heading and emits close from the header button', () => {
  const onClose = vi.fn()
  mountTask(sampleTask, 'all', { onClose })

  expect(getByRole(document.body, 'heading', { name: '离线任务' }).closest('header[data-ui-drawer-header]')).not.toBeNull()
  fireEvent.click(getByRole(document.body, 'button', { name: '收起离线任务' }))
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('shows a rejected retry in a Toast and keeps the original task failure reason', async () => {
  const props = shallowReactive<{ mutation?: OfflineMutation }>({})
  mountTask({ ...sampleTask, statusText: '资源已失效' }, 'failed', props)
  await openFailure()
  props.mutation = { kind: 'error', uncertain: false, message: '此任务无法重试' }
  await nextTick()
  expect([...document.querySelectorAll('[data-ui-toast][data-ui-toast-type="error"]')].map(toast => toast.textContent?.trim())).toEqual(['此任务无法重试', '资源已失效'])
})

it('shows a toast after the failed task is submitted for retry', async () => {
  mountTask(sampleTask, 'failed')
  expect(queryByRole(document.body, 'button', { name: '重试' })).toBeNull()
  await openActionMenu()
  fireEvent.click(getByRole(document.body, 'menuitem', { name: '重试' }))
  await vi.waitFor(() => expect(document.querySelector('[data-ui-toast][data-ui-toast-type="success"]')?.textContent?.trim()).toBe('已提交重试'))
  expect(getByRole(document.body, 'region', { name: '离线任务列表' }).textContent).not.toContain('已提交重试')
})

it('shows a list failure in a Toast and allows reloading the failed page', async () => {
  const onPage = vi.fn(async () => {})
  mountTask(sampleTask, 'failed', {
    read: { kind: 'error', requestedPage: 2, previous: null, message: '未能加载离线任务', stale: false },
    onPage,
  })
  await nextTick()
  expect(document.querySelector('[data-ui-toast][data-ui-toast-type="error"]')?.textContent?.trim()).toBe('未能加载离线任务')
  expect(getByRole(document.body, 'region', { name: '离线任务列表' }).textContent).not.toContain('未能加载离线任务')
  fireEvent.click(getByRole(document.body, 'button', { name: '重新加载' }))
  expect(onPage).toHaveBeenCalledExactlyOnceWith(2)
})

it('offers to refresh when a retry result is unknown', async () => {
  mountTask(sampleTask, 'failed', {
    mutation: { kind: 'error', uncertain: true, message: '无法确认重试结果' },
  })

  expect(queryByRole(document.body, 'alert')).toBeNull()
  expect(document.body.textContent).not.toContain('无法确认重试结果')
  expect(getByRole(document.body, 'button', { name: '刷新任务列表' })).toBeTruthy()
  expect(queryByRole(document.body, 'button', { name: '重试' })).toBeNull()
  await openActionMenu()
  expect(getByRole(document.body, 'menuitem', { name: '重试' }).hasAttribute('disabled')).toBe(true)
})

it.each([
  { statusText: null, message: '未提供失败原因' },
  { statusText: '下载失败', message: '未提供失败原因' },
  { statusText: '已失败', message: '未提供失败原因' },
  { statusText: '资源已失效', message: '资源已失效' },
  { statusText: '下载失败：资源已失效', message: '资源已失效' },
])('shows one failure summary when the server returns $statusText', async ({ statusText, message }) => {
  const row = mountTask({ ...sampleTask, statusText }, 'failed')
  expect((await openFailure()).textContent).toBe(message)
  expect(queryByRole(document.body, 'dialog', { name: '错误详情' })).toBeNull()
  expect(row?.textContent?.match(/失败/g)).toHaveLength(1)
})

it.each([
  {
    scenario: 'rounded display progress',
    displayStatus: 'downloading',
    percent: 34.65,
    displayPercent: 35,
    rate: 0,
    value: 35,
    speed: '0 KB/s',
  },
  {
    scenario: 'zero display progress',
    displayStatus: 'downloading',
    percent: 0.25,
    displayPercent: 0,
    rate: 1024,
    value: 0,
    speed: '1 KB/s',
  },
  {
    scenario: 'legacy raw progress',
    displayStatus: null,
    percent: 99.5,
    displayPercent: null,
    rate: null,
    value: 99.5,
    speed: '速度暂不可用',
  },
  {
    scenario: 'missing progress',
    displayStatus: 'downloading',
    percent: null,
    displayPercent: null,
    rate: null,
    value: null,
    speed: '速度暂不可用',
  },
])('shows download feedback for $scenario', ({ displayStatus, percent, displayPercent, rate, value, speed }) => {
  const row = mountTask({
    ...sampleTask,
    status: 1,
    move: 0,
    displayStatus,
    percent,
    displayPercent,
    rate,
  }, 'active')

  expect(row?.textContent).toContain('进行中')
  expect(row?.querySelector('progress')?.value ?? null).toBe(value)
  expect(row?.textContent).toContain(value === null ? '进度暂不可用' : `${value}%`)
  expect(row?.textContent).toContain(speed)
})

it.each([
  { status: 0, displayStatus: 'waiting' },
  { status: 4, displayStatus: null },
  { status: 4, displayStatus: 'searching' },
])('shows active status without a progress bar for status $status with display status $displayStatus', ({ status, displayStatus }) => {
  const row = mountTask({ ...sampleTask, status, move: 0, displayStatus }, 'active')
  const badge = row?.querySelector<HTMLElement>('[data-task-status-tone]')

  expect(badge?.textContent?.trim()).toBe('进行中')
  expect(badge?.dataset.taskStatusTone).toBe('primary')
  expect(row?.querySelector('progress')).toBeNull()
})

it.each([
  { status: 1, displayStatus: 'failed', message: '失败', tone: 'error', retry: true },
  { status: 1, displayStatus: 'forbidden', message: '失败', tone: 'error', retry: true },
  { status: -1, displayStatus: 'illegal', message: '失败', tone: 'error', retry: true },
  { status: 2, displayStatus: 'downloading', message: '进行中', tone: 'primary', retry: false },
  { status: 2, displayStatus: 'partial', message: '已完成', tone: 'success', retry: false },
])('shows $message for status $status with display status $displayStatus', async ({ status, displayStatus, message, tone, retry }) => {
  const row = mountTask({ ...sampleTask, status, displayStatus, displayPercent: 35, move: 1 }, 'all')
  const badge = row?.querySelector<HTMLElement>('[data-task-status-tone]')

  expect(badge?.textContent?.trim()).toBe(message)
  expect(badge?.dataset.taskStatusTone).toBe(tone)
  expect(row?.querySelector('progress')).toBeNull()
  expect(queryByRole(document.body, 'button', { name: '重试' })).toBeNull()
  await openActionMenu()
  expect(!!queryByRole(document.body, 'menuitem', { name: '重试' })).toBe(retry)
})

it.each([
  { tab: 'active', message: '进行中', tone: 'primary' },
  { tab: 'completed', message: '已完成', tone: 'success' },
  { tab: 'failed', message: '失败', tone: 'error' },
] as const)('falls back to the $tab tab status when a task has unknown status values', ({ tab, message, tone }) => {
  const row = mountTask({ ...sampleTask, status: 9, move: 0, displayStatus: 'other' }, tab)
  const badge = row?.querySelector<HTMLElement>('[data-task-status-tone]')

  expect(badge?.textContent?.trim()).toBe(message)
  expect(badge?.dataset.taskStatusTone).toBe(tone)
})

it.each([
  { move: 1, message: '已完成', retry: false },
  { move: 0, message: '进行中', retry: false },
  { move: 2, message: '已完成', retry: false },
  { move: null, message: '进行中', retry: false },
  { move: 9, message: '进行中', retry: false },
  { move: -1, message: '网盘空间不足', retry: true },
])('handles the save result $move after the download stage ends', async ({ move, message, retry }) => {
  const row = mountTask({ ...sampleTask, status: 2, move, displayStatus: 'finished', displayPercent: 100 }, 'completed')

  expect((move === -1 ? await openFailure() : row)?.textContent).toContain(message)
  expect(row?.textContent?.includes('已完成')).toBe(move === 1 || move === 2)
  expect(queryByRole(document.body, 'button', { name: '重试' })).toBeNull()
  await openActionMenu()
  expect(!!queryByRole(document.body, 'menuitem', { name: '重试' })).toBe(retry)
  expect(row?.querySelector('progress')).toBeNull()
  expect(row?.textContent?.includes('部分转存')).toBe(move === 2)
})

it.each([
  { status: 1, move: 0, displayStatus: 'downloading', message: '进行中', tone: 'primary', tag: 'SPAN' },
  { status: 2, move: 1, displayStatus: 'finished', message: '已完成', tone: 'success', tag: 'SPAN' },
  { status: 2, move: 2, displayStatus: 'finished', message: '已完成', tone: 'success', tag: 'SPAN' },
  { status: -1, move: 0, displayStatus: 'failed', message: '失败', tone: 'error', tag: 'BUTTON' },
])('shows $message with a unified $tone status badge and a separate action menu', ({ status, move, displayStatus, message, tone, tag }) => {
  const row = mountTask({ ...sampleTask, status, move, displayStatus }, 'all')
  const badge = row?.querySelector<HTMLElement>('[data-task-status-tone]')

  expect(row?.textContent).toContain('演示文件.txt')
  expect(badge?.textContent?.trim()).toBe(message)
  expect(badge?.dataset.taskStatusTone).toBe(tone)
  expect(badge?.tagName).toBe(tag)
  expect(row?.querySelector('button[aria-label="演示文件.txt"]')).toBeNull()
  expect(row?.querySelector('button[aria-label="更多操作：演示文件.txt"]')).not.toBeNull()
})

it('keeps the partial save result visible on a failed task without an inline retry button', async () => {
  const row = mountTask({ ...sampleTask, status: -1, move: 2, moveCount: 3, displayStatus: 'failed' }, 'failed')

  expect(row?.textContent).toContain('失败')
  expect(row?.textContent).toContain('部分转存（3 个文件）')
  expect(queryByRole(document.body, 'button', { name: '重试' })).toBeNull()
  await openActionMenu()
  expect(getByRole(document.body, 'menuitem', { name: '重试' })).toBeTruthy()
})

const multiPage: OfflinePage = {
  category: 'all',
  page: 2,
  pageCount: 4,
  count: null,
  tasks: [sampleTask],
}

function paginator() {
  return within(getByRole(document.body, 'navigation', { name: '离线任务分页' }))
}

it('navigates known pages by arrow and Enter using the reported page count', () => {
  const onPage = vi.fn(async () => {})
  mountTask(sampleTask, 'all', { read: { kind: 'ready', page: multiPage }, onPage })
  const nav = paginator()

  fireEvent.click(nav.getByRole('button', { name: '上一页' }))
  fireEvent.click(nav.getByRole('button', { name: '下一页' }))
  const jump = nav.getByRole('textbox', { name: '跳转到页码' })
  expect(jump.getAttribute('placeholder')).toBe('2 / 4')
  expect(nav.queryByRole('combobox')).toBeNull()
  fireEvent.input(jump, { target: { value: '4' } })
  fireEvent.keyDown(jump, { key: 'Enter' })
  expect(onPage.mock.calls).toEqual([[1], [3], [4]])
})

it('shows the current page and allows returning when the total page count is unknown', () => {
  const onPage = vi.fn(async () => {})
  mountTask(sampleTask, 'all', {
    read: { kind: 'ready', page: { ...multiPage, pageCount: null } },
    onPage,
  })
  const nav = paginator()
  expect(nav.getByText('2')).toBeTruthy()
  expect(nav.getByText('总页数暂不可用，暂不能跳转下一页。')).toBeTruthy()
  expect(nav.queryByRole('textbox')).toBeNull()
  const next = nav.getByRole('button', { name: '下一页' })
  expect(next.hasAttribute('disabled')).toBe(true)
  fireEvent.click(next)
  fireEvent.click(nav.getByRole('button', { name: '上一页' }))
  expect(onPage.mock.calls).toEqual([[1]])
})

it.each([
  { state: 'host busy', options: { busy: true } },
  { state: 'loading', options: { read: { kind: 'loading', requestedPage: 3, previous: multiPage } } },
  { state: 'pending mutation', options: { mutation: { kind: 'pending', hashes: [sampleTask.hash] } } },
] as const)('disables the page controls while $state', ({ options }) => {
  const onPage = vi.fn(async () => {})
  mountTask(sampleTask, 'all', { read: { kind: 'ready', page: multiPage }, onPage, ...options })
  const nav = paginator()
  const previous = nav.getByRole('button', { name: '上一页' })
  const next = nav.getByRole('button', { name: '下一页' })
  const jump = nav.getByRole('textbox', { name: '跳转到页码' })
  for (const control of [previous, next, jump])
    expect(control.hasAttribute('disabled')).toBe(true)
  fireEvent.click(previous)
  fireEvent.click(next)
  fireEvent.input(jump, { target: { value: '4' } })
  fireEvent.keyDown(jump, { key: 'Enter' })
  expect(onPage).not.toHaveBeenCalled()
})

it.each([
  { category: 'completed', task: { ...sampleTask, status: 2, move: 1 }, warnsAboutUnsavedFiles: false },
  { category: 'failed', task: sampleTask, warnsAboutUnsavedFiles: true },
] as const)('keeps single-task removal on a one-page $category result', async ({ category, task, warnsAboutUnsavedFiles }) => {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false
  }
  const onRemove = vi.fn(async () => true)
  mountTask(task, category, { onRemove })
  expect(queryByRole(document.body, 'navigation', { name: '离线任务分页' })).toBeNull()
  expect(queryByRole(document.body, 'button', { name: /移除本页/ })).toBeNull()
  expect(document.body.textContent).not.toContain('共 1 条记录')

  await openActionMenu(task.name)
  fireEvent.click(getByRole(document.body, 'menuitem', { name: '移除任务' }))
  const dialog = await findByRole(document.body, 'dialog', { name: '移除离线任务' })
  const copy = dialog.textContent ?? ''
  expect(onRemove).not.toHaveBeenCalled()
  fireEvent.click(getByRole(dialog, 'button', { name: '确认移除' }))
  await vi.waitFor(() => expect(onRemove.mock.calls).toEqual([[expect.objectContaining({ category, page: 1 }), [task.hash]]]))
  expect(document.querySelector('[data-ui-toast][data-ui-toast-type="success"]')?.textContent?.trim()).toBe('任务已移除')
  expect(copy).toContain(task.name)
  expect(copy).toContain('只移除这条任务记录，已保存到网盘的文件会保留。')
  expect(copy.includes('尚未转存的文件可能无法保存到网盘。')).toBe(warnsAboutUnsavedFiles)
})

it.each([
  ['2026-10-11T14:30:00', '14:30'],
  ['2026-10-10T14:30:00', '昨天 14:30'],
  ['2026-09-01T14:30:00', '09-01 14:30'],
  ['2025-09-01T14:30:00', '2025-09-01 14:30'],
])('shows task added time %s using the file list time format', (date, expected) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-11T16:00:00'))
  const addedAt = new Date(date).getTime()
  const row = mountTask({ ...sampleTask, addedAt }, 'all')
  const time = row?.querySelector('time')
  const full = date.slice(0, 16).replace('T', ' ')

  expect(time).not.toBeNull()
  expect(time?.textContent?.trim()).toBe(expected)
  expect(time?.getAttribute('datetime')).toBe(new Date(date).toISOString())
  expect(time?.getAttribute('title')).toBe(`添加时间：${full}`)
  expect(time?.getAttribute('aria-label')).toBe(`添加时间：${full}`)
})

it('omits added time when the task has no valid timestamp', () => {
  const row = mountTask({ ...sampleTask, addedAt: null }, 'all')
  expect(row?.querySelector('time')).toBeNull()
})

it('preserves zebra striping across rows and isolates destination folders from the status footer', () => {
  const now = new Date('2026-10-11T14:30:00').getTime()
  const tasks: OfflineTask[] = [
    { ...sampleTask, hash: 'both', name: '有目录有时间.txt', directoryId: '10', addedAt: now, status: 2, move: 1 },
    { ...sampleTask, hash: 'dir-only', name: '仅目录.txt', directoryId: '10', addedAt: null, status: 2, move: 1 },
    { ...sampleTask, hash: 'time-only', name: '仅时间.txt', directoryId: null, addedAt: now, status: 2, move: 1 },
  ]
  mountTask(tasks[0], 'all', {
    read: { kind: 'ready', page: { category: 'all', page: 1, pageCount: 1, count: tasks.length, tasks } },
  })

  const rows = [...document.querySelectorAll('article')]
  expect(rows.map(row => row.getAttribute('data-view-type'))).toEqual(['list', 'list', 'list'])
  expect(rows.map(row => row.getAttribute('data-stripe'))).toEqual(['odd', 'even', 'odd'])

  expect(rows[0].querySelector('[data-task-item-destination]')).not.toBeNull()
  expect(rows[0].querySelector('[data-task-item-state]')?.contains(rows[0].querySelector('[data-task-item-destination]'))).toBe(false)
  expect(rows[1].querySelector('[data-task-item-destination]')).not.toBeNull()
  expect(rows[2].querySelector('[data-task-item-destination]')).toBeNull()
})

it('shows decorative row skeletons while announcing initial loading and replaces them with tasks once ready', async () => {
  const state = shallowReactive<{ read: OfflineRead }>({
    read: { kind: 'loading', requestedPage: 1, previous: null },
  })
  mountTask(sampleTask, 'all', state)

  const panel = getByRole(document.body, 'region', { name: '离线任务列表' })
  expect(panel.getAttribute('aria-busy')).toBe('true')
  expect(document.querySelector('[data-ui-progress]')).toBeNull()
  expect(getByRole(document.body, 'status').textContent).toContain('正在加载第 1 页…')
  const skeletons = panel.querySelectorAll('[data-ui-skeleton]')
  expect(skeletons.length).toBeGreaterThan(0)
  expect([...skeletons].every(node => node.getAttribute('aria-hidden') === 'true')).toBe(true)
  expect(panel.querySelector('article')).toBeNull()
  expect(panel.textContent).not.toContain('暂无离线任务')

  state.read = { kind: 'ready', page: { category: 'all', page: 1, pageCount: 1, count: 1, tasks: [sampleTask] } }
  await nextTick()

  expect(panel.getAttribute('aria-busy')).toBe('false')
  expect(panel.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
  expect(panel.textContent).toContain(sampleTask.name)
})
