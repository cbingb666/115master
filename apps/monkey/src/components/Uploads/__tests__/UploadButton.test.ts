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

it('shows an in-progress badge only for active upload tasks or scanning', async () => {
  const { root, tasks, scanning, onOpen } = mountButton([
    makeTask('failed', 'failed'),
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

it('uses player badge sizing and styling in player mode', () => {
  const { root } = mountButton([makeTask('uploading', 'uploading')], null, true)
  const badge = root.querySelector<HTMLElement>('[data-task-badge]')
  expect(badge?.textContent).toBe('1')
  expect(badge?.classList.contains('badge-xs')).toBe(true)
  expect(badge?.classList.contains('badge-primary')).toBe(false)
})
