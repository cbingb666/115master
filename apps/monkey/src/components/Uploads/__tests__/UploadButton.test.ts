// @vitest-environment jsdom

import type { TaskStatus, UploadTask } from '@/uploads/queue'
import { PopupHost } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import UploadButton from '../UploadButton'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.replaceChildren()
})

function makeTask(id: string, status: TaskStatus): UploadTask {
  return {
    id,
    batch: 'batch-1',
    name: `${id}.bin`,
    path: `${id}.bin`,
    target: '0',
    size: 100,
    directory: false,
    status,
    completed: status === 'completed' ? 100 : 25,
    speed: status === 'uploading' ? 10 : 0,
  }
}

function mountButton(initialTasks: UploadTask[] = [], initialScanning: { files: number, folders: number } | null = null, player = false) {
  const tasks = ref<UploadTask[]>(initialTasks)
  const scanning = ref<{ files: number, folders: number } | null>(initialScanning)
  const onOpen = vi.fn()
  const root = document.createElement('div')
  document.body.append(root)
  app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(UploadButton, { tasks: tasks.value, scanning: scanning.value, player, onOpen }),
    }),
  })
  app.mount(root)
  return { root, tasks, scanning, onOpen }
}

it('shows an in-progress badge for active upload tasks or scanning and stays clean for non-failed idle tasks', async () => {
  const { root, tasks, scanning, onOpen } = mountButton([
    makeTask('paused', 'paused'),
    makeTask('needs-file', 'needs-file'),
    makeTask('completed', 'completed'),
    makeTask('cancelled', 'cancelled'),
  ])
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="打开上传任务"]')!
  expect(button.querySelector('[data-task-badge]')).toBeNull()

  scanning.value = { files: 3, folders: 1 }
  await nextTick()
  expect(button.querySelector('[data-task-badge]')?.textContent).toBe('…')

  scanning.value = null
  tasks.value = [
    ...tasks.value,
    makeTask('queued', 'queued'),
    makeTask('uploading', 'uploading'),
  ]
  await nextTick()
  const badge = button.querySelector<HTMLElement>('[data-task-badge]')
  expect(badge?.textContent).toBe('2')
  expect(badge?.classList.contains('badge-primary')).toBe(true)
  expect(badge?.classList.contains('badge-warning')).toBe(false)

  tasks.value = Array.from({ length: 105 }, (_, i) => makeTask(`t-${i}`, 'queued'))
  await nextTick()
  expect(button.querySelector('[data-task-badge]')?.textContent).toBe('99+')

  button.click()
  expect(onOpen).toHaveBeenCalledOnce()
})

it('shows an explicit failure label when failed uploads exist and clears it once all succeed', async () => {
  const { root, tasks } = mountButton([
    makeTask('done', 'completed'),
    makeTask('bad', 'failed'),
  ])

  const button = root.querySelector<HTMLButtonElement>('button[aria-label="打开上传任务（1 项失败）"]')!
  expect(button).not.toBeNull()
  const badge = button.querySelector<HTMLElement>('[data-task-badge]')!
  expect(badge.textContent).toBe('上传失败 1')
  expect(badge.dataset.taskBadgeTone).toBe('error')
  expect(badge.classList.contains('badge-error')).toBe(true)

  tasks.value = [
    makeTask('done', 'completed'),
    makeTask('bad', 'failed'),
    makeTask('retrying', 'uploading'),
  ]
  await nextTick()
  expect(button.getAttribute('aria-label')).toBe('打开上传任务（1 项进行中，1 项失败）')
  expect(button.querySelector('[data-task-badge]')?.textContent).toBe('1')
  expect(button.querySelector('[data-task-failure-label]')?.textContent).toBe('上传失败 1')

  tasks.value = [
    makeTask('done', 'completed'),
    makeTask('bad', 'completed'),
  ]
  await nextTick()
  expect(button.getAttribute('aria-label')).toBe('打开上传任务')
  expect(button.querySelector('[data-task-badge]')).toBeNull()
  expect(button.querySelector('[data-task-failure-label]')).toBeNull()
})

it('uses compact error and progress badges in player mode', async () => {
  const { root, tasks } = mountButton([makeTask('uploading', 'uploading')], null, true)
  let badge = root.querySelector<HTMLElement>('[data-task-badge]')
  expect(badge?.textContent).toBe('1')
  expect(badge?.classList.contains('badge-xs')).toBe(true)
  expect(badge?.classList.contains('badge-primary')).toBe(false)

  tasks.value = [makeTask('bad', 'failed')]
  await nextTick()
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="打开上传任务（1 项失败）"]')!
  expect(button).not.toBeNull()
  badge = button.querySelector<HTMLElement>('[data-task-badge]')
  expect(badge?.textContent).toBe('!1')
  expect(badge?.dataset.taskBadgeTone).toBe('error')
  expect(badge?.classList.contains('badge-error')).toBe(true)
})

it('counts files rather than directory tasks in folder uploads while keeping badge active for empty folders', async () => {
  const { root, tasks } = mountButton([
    { ...makeTask('d1', 'preparing'), name: '出游', path: '出游', size: 0, directory: true, completed: 0, speed: 0 },
    { ...makeTask('d2', 'queued'), name: '第二天', path: '出游/第二天', size: 0, directory: true, completed: 0, speed: 0 },
    makeTask('f1', 'queued'),
    makeTask('f2', 'queued'),
  ])
  expect(root.querySelector('[data-task-badge]')?.textContent).toBe('2')

  tasks.value = [
    { ...makeTask('e1', 'preparing'), batch: 'empty', name: '空目录', path: '空目录', size: 0, directory: true, completed: 0, speed: 0 },
  ]
  await nextTick()
  expect(root.querySelector('[data-task-badge]')?.textContent).toBe('1')
})
