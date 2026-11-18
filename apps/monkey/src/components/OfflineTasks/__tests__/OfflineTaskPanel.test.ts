// @vitest-environment jsdom

import type { OfflineTask } from '../useOfflineTasks'
import { createModalService, ModalHost, PopupHost } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import OfflineTaskPanel from '../OfflineTaskPanel'

vi.mock('@/utils/drive115Instance', () => ({ drive115: {} }))

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
})

it.each([
  { statusText: null, message: '下载失败' },
  { statusText: '下载失败', message: '下载失败' },
  { statusText: '已失败', message: '已失败' },
  { statusText: '资源已失效', message: '下载失败：资源已失效' },
  { statusText: '下载失败：资源已失效', message: '下载失败：资源已失效' },
])('shows one failure summary when the server returns $statusText', ({ statusText, message }) => {
  const task: OfflineTask = {
    hash: 'sample-task',
    name: '演示文件.txt',
    directoryId: null,
    size: 0,
    percent: null,
    rate: null,
    status: -1,
    move: null,
    displayStatus: null,
    statusText,
    displayPercent: null,
    sourceUrl: null,
    addTime: null,
    updateTime: null,
    peers: null,
    leftTime: null,
  }
  const host = document.createElement('div')
  document.body.append(host)
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    render: () => h(PopupHost, () => h(ModalHost, { service }, () => h(OfflineTaskPanel, {
      category: 'failed',
      read: { kind: 'ready', page: { category: 'failed', page: 1, pageCount: 1, count: 1, tasks: [task] } },
      mutation: { kind: 'idle' },
      onRefresh: async () => {},
      onPage: async () => {},
      onCategory: async () => {},
      onRemove: async () => true,
      onRetry: async () => true,
    }))),
  })
  app.mount(host)

  const row = host.querySelector('article[aria-label="演示文件.txt"]')
  expect(row?.textContent).toContain(message)
  expect(row?.textContent?.match(/已失败|下载失败/g)).toHaveLength(1)
})
