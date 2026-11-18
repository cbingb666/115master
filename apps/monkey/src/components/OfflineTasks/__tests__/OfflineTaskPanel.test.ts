// @vitest-environment jsdom

import type { OfflineCategory, OfflineMutation, OfflineTask } from '../useOfflineTasks'
import { createModalService, ModalHost, PopupHost } from '@115master/ui'
import { getByRole, queryByRole } from '@testing-library/dom'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import OfflineTaskPanel from '../OfflineTaskPanel'

vi.mock('@/utils/drive115Instance', () => ({ drive115: {} }))

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
})

const sampleTask: OfflineTask = {
  hash: 'sample-task',
  name: '演示文件.txt',
  directoryId: null,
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

function mountTask(task: OfflineTask, category: OfflineCategory, mutation: OfflineMutation = { kind: 'idle' }) {
  const host = document.createElement('div')
  document.body.append(host)
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, () => h(OfflineTaskPanel, {
      category,
      read: { kind: 'ready', page: { category, page: 1, pageCount: 1, count: 1, tasks: [task] } },
      mutation,
      onRefresh: async () => {},
      onPage: async () => {},
      onCategory: async () => {},
      onRemove: async () => true,
      onRetry: async () => true,
    }))),
  })
  app.mount(host)
  return host.querySelector('article')
}

async function openFailure() {
  getByRole(document.body, 'button', { name: '失败' }).click()
  await nextTick()
  return getByRole(document.body, 'dialog', { name: '错误详情' })
}

it('opens the failure and rejected retry in a popup from the status', async () => {
  const row = mountTask({ ...sampleTask, statusText: '资源已失效' }, 'failed', {
    kind: 'retry-rejected',
    hash: sampleTask.hash,
    message: '此任务无法重试',
  })
  expect(row?.textContent).not.toContain('此任务无法重试')
  const popup = await openFailure()
  expect(popup.textContent).toContain('资源已失效')
  expect(popup.textContent).toContain('此任务无法重试')
  getByRole(document.body, 'button', { name: '失败' }).click()
  await nextTick()
  expect(queryByRole(document.body, 'dialog', { name: '错误详情' })).toBeNull()
})

it('offers to refresh when a retry result is unknown', () => {
  mountTask(sampleTask, 'failed', { kind: 'error', uncertain: true, message: '无法确认重试结果' })

  expect(getByRole(document.body, 'alert').textContent).toContain('无法确认重试结果')
  expect(getByRole(document.body, 'button', { name: '刷新任务列表' })).toBeTruthy()
  expect(getByRole(document.body, 'button', { name: '重试' }).getAttribute('aria-disabled')).toBe('true')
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
    speed: '0 B/s',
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

  expect(row?.textContent).toContain('下载中')
  expect(row?.querySelector('progress')?.value ?? null).toBe(value)
  expect(row?.textContent).toContain(value === null ? '进度暂不可用' : `${value}%`)
  expect(row?.textContent).toContain(speed)
})

it.each([
  { status: 1, displayStatus: 'failed', message: '失败', retry: true },
  { status: 1, displayStatus: 'forbidden', message: '失败', retry: true },
  { status: 2, displayStatus: 'downloading', message: '待确认', retry: false },
])('shows $message for status $status with display status $displayStatus', ({ status, displayStatus, message, retry }) => {
  const row = mountTask({ ...sampleTask, status, displayStatus, displayPercent: 35, move: 1 }, 'all')

  expect(row?.textContent).toContain(message)
  expect(row?.querySelector('progress')).toBeNull()
  expect(!!queryByRole(document.body, 'button', { name: '重试' })).toBe(retry)
})

it.each([
  { move: 1, message: '完成', removableAsCompleted: true, retry: false },
  { move: 0, message: '转存待确认', removableAsCompleted: false, retry: false },
  { move: 2, message: '部分转存', removableAsCompleted: false, retry: false },
  { move: null, message: '转存待确认', removableAsCompleted: false, retry: false },
  { move: 9, message: '转存待确认', removableAsCompleted: false, retry: false },
  { move: -1, message: '网盘空间不足', removableAsCompleted: false, retry: true },
])('handles the save result $move after the download stage ends', async ({ move, message, removableAsCompleted, retry }) => {
  const row = mountTask({ ...sampleTask, status: 2, move, displayStatus: 'finished', displayPercent: 100 }, 'completed')

  expect((move === -1 ? await openFailure() : row)?.textContent).toContain(message)
  expect(row?.textContent?.includes('完成')).toBe(removableAsCompleted)
  expect(document.body.textContent?.includes('移除本页成功任务')).toBe(removableAsCompleted)
  expect(!!queryByRole(document.body, 'button', { name: '重试' })).toBe(retry)
  expect(row?.querySelector('progress')).toBeNull()
  expect(row?.textContent?.includes('部分转存')).toBe(move === 2)
})

it.each([
  { status: 1, move: 0, displayStatus: 'downloading', message: '下载中' },
  { status: 2, move: 1, displayStatus: 'finished', message: '完成' },
  { status: 2, move: 2, displayStatus: 'finished', message: '部分转存' },
  { status: -1, move: 0, displayStatus: 'failed', message: '失败' },
])('shows $message with a non-interactive task name and a separate action menu', ({ status, move, displayStatus, message }) => {
  const row = mountTask({ ...sampleTask, status, move, displayStatus }, 'all')

  expect(row?.textContent).toContain('演示文件.txt')
  expect(row?.textContent).toContain(message)
  expect(row?.querySelector('button[aria-label="演示文件.txt"]')).toBeNull()
  expect(row?.querySelector('button[aria-label="更多操作：演示文件.txt"]')).not.toBeNull()
})

it('keeps the partial save result visible on a failed task', () => {
  const row = mountTask({ ...sampleTask, status: -1, move: 2, moveCount: 3, displayStatus: 'failed' }, 'failed')

  expect(row?.textContent).toContain('失败')
  expect(row?.textContent).toContain('部分转存（3 个文件）')
  const retry = getByRole(document.body, 'button', { name: '重试' })
  expect(retry.textContent?.trim()).toBe('')
  expect(retry.querySelector('svg')).not.toBeNull()
})
