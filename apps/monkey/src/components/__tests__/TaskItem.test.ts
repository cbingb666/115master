// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { createApp, Fragment, h } from 'vue'
import { TaskItem, TaskItemDestination, TaskItemProgress } from '../TaskItem'
import TaskStatusBadge from '../TaskStatusBadge'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.replaceChildren()
})

function mount(render: () => ReturnType<typeof h>) {
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({ render })
  app.mount(host)
  return host
}

it('preserves list zebra striping, groups destination under title, and merges progress with status and right-aligned size', () => {
  const open = vi.fn()
  const host = mount(() => h('div', [
    h(TaskItem, { stripe: 'odd', ariaLabel: '下载中', progressText: '64%', speedText: '12 MB/s', sizeText: '7.84 GB' }, {
      title: () => h('h3', '下载中'),
      status: () => h(TaskStatusBadge, { tone: 'primary' }, () => '进行中'),
      progress: () => h(TaskItemProgress, { value: 64, max: 100, ariaLabel: '下载进度' }),
      destination: () => h(TaskItemDestination, { title: '全部文件 / 超长目录名称示例', onClick: open }, () => '全部文件/超长目录名称示例'),
      time: () => h('time', '14:30'),
    }),
    h(TaskItem, { stripe: 'even', ariaLabel: '已完成', sizeText: '1.17 GB' }, {
      title: () => h('h3', '已完成'),
      status: () => h(TaskStatusBadge, { tone: 'success' }, () => '已完成'),
      destination: () => h(TaskItemDestination, { title: '资料', onClick: open }, () => '资料'),
      time: () => h('time', '2025-09-01 14:30'),
    }),
    h(TaskItem, { stripe: 'odd', ariaLabel: '无目录', sizeText: '4 KB' }, {
      title: () => h('h3', '无目录'),
      status: () => h(TaskStatusBadge, { tone: 'neutral' }, () => '已暂停'),
      destination: () => h(Fragment, [false, null]),
      time: () => h('time', '昨天 10:00'),
    }),
  ]))

  const rows = [...host.querySelectorAll('article')]
  expect(rows).toHaveLength(3)
  expect(rows.map(row => row.getAttribute('data-view-type'))).toEqual(['list', 'list', 'list'])
  expect(rows.map(row => row.getAttribute('data-stripe'))).toEqual(['odd', 'even', 'odd'])

  const activeDest = rows[0].querySelector('[data-task-item-destination]')!
  const activeState = rows[0].querySelector('[data-task-item-state]')!
  expect(activeDest.compareDocumentPosition(activeState) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(activeState.textContent).toContain('64%')
  expect(activeState.textContent).toContain('12 MB/s')
  expect(activeState.textContent).toContain('7.84 GB')
  expect(activeState.querySelector('time')).toBeNull()
  expect(activeDest.querySelector('time')?.textContent).toBe('14:30')

  const doneDest = rows[1].querySelector('[data-task-item-destination]')!
  const doneState = rows[1].querySelector('[data-task-item-state]')!
  expect(doneState.querySelector('time')?.textContent).toBe('2025-09-01 14:30')
  expect(doneState.textContent).toContain('1.17 GB')
  expect(doneDest.querySelector('time')).toBeNull()

  expect(rows[2].querySelector('[data-task-item-destination]')).toBeNull()

  rows[0].querySelector<HTMLButtonElement>('button[title="全部文件 / 超长目录名称示例"]')?.click()
  expect(open).toHaveBeenCalledOnce()
})

it('skips empty action wrappers and renders status badge text without polluting textContent from the decorative dot', () => {
  const host = mount(() => h(TaskItem, { stripe: 'odd', ariaLabel: '无操作行' }, {
    title: () => h('h3', '无操作行'),
    actions: () => h(Fragment, [false, null]),
    status: () => h(TaskStatusBadge, { tone: 'error' }, () => '失败'),
  }))

  const article = host.querySelector('article')!
  const header = article.firstElementChild!
  expect(header.children).toHaveLength(1)

  const badge = article.querySelector<HTMLElement>('[data-task-status-tone="error"]')!
  expect(badge.textContent?.trim()).toBe('失败')
  expect(badge.querySelector('span[aria-hidden="true"]')).not.toBeNull()
})

it('renders slim primary, neutral, and omitted progress tracks', () => {
  const host = mount(() => h('div', [
    h(TaskItemProgress, { value: 45, max: 100, ariaLabel: '上传中', tone: 'primary' }),
    h(TaskItemProgress, { value: 30, max: 100, ariaLabel: '已暂停', tone: 'neutral' }),
    h(TaskItemProgress, { value: null, ariaLabel: '等待进度' }),
  ]))

  const primaryBar = host.querySelector<HTMLProgressElement>('progress[aria-label="上传中"]')!
  expect(primaryBar.classList.contains('progress-primary')).toBe(true)
  expect(primaryBar.value).toBe(45)

  const neutralBar = host.querySelector<HTMLProgressElement>('progress[aria-label="已暂停"]')!
  expect(neutralBar.classList.contains('progress-primary')).toBe(false)
  expect(neutralBar.classList.contains('text-base-content/35')).toBe(true)

  expect(host.querySelector('progress[aria-label="等待进度"]')).toBeNull()
})
