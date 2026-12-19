// @vitest-environment jsdom

import type { UploadTask } from '@/uploads/queue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, ref } from 'vue'
import { setDrivePreviewPresence } from '@/app/drivePreview'
import { backgroundTasks } from '@/backgroundTasks'
import { offlineActiveCount, offlineTasksOpen } from '@/components/OfflineTasks/runtime'

const uploadOpen = ref(false)
const uploadTasks = ref<UploadTask[]>([])
const uploadScanning = ref<{ files: number, folders: number } | null>(null)
vi.mock('@/uploads/runtime', () => ({ uploads: { open: uploadOpen, tasks: uploadTasks, scanning: uploadScanning } }))
vi.mock('@/components/Uploads/UploadButton', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      props: { tasks: Array, scanning: Object },
      emits: ['open'],
      setup: (props, { emit }) => () => h('button', {
        'aria-label': '打开上传任务',
        'data-upload-count': String(props.tasks?.length ?? 0),
        'data-upload-scanning': props.scanning ? '1' : '0',
        'onClick': () => emit('open'),
      }),
    }),
  }
})
vi.mock('@/components/OfflineTasks/OfflineTaskButton', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      props: { activeCount: Number },
      emits: ['open'],
      setup: (props, { emit }) => () => h('button', {
        'aria-label': '打开离线任务',
        'data-offline-active': String(props.activeCount ?? 0),
        'onClick': () => emit('open'),
      }),
    }),
  }
})
const { default: TaskEntryDock } = await import('../TaskEntryDock')
let app: ReturnType<typeof createApp>
let root: HTMLDivElement

beforeEach(() => {
  uploadOpen.value = false
  uploadTasks.value = []
  uploadScanning.value = null
  offlineTasksOpen.value = false
  offlineActiveCount.value = 0
  backgroundTasks.clearAll()
  root = document.createElement('div')
  app = createApp(TaskEntryDock)
  app.mount(root)
})
afterEach(() => {
  app.unmount()
  offlineTasksOpen.value = false
  offlineActiveCount.value = 0
  backgroundTasks.clearAll()
})

it.each(['打开离线任务', '打开上传任务'])('点击%s打开对应窗口，收起后恢复两个入口', async (name) => {
  const button = root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)
  expect(root.querySelectorAll('button')).toHaveLength(2)
  button?.click()
  expect(offlineTasksOpen.value).toBe(name === '打开离线任务')
  expect(uploadOpen.value).toBe(name === '打开上传任务')
  await nextTick()
  expect(root.firstElementChild).toHaveProperty('style.display', 'none')
  uploadOpen.value = false
  offlineTasksOpen.value = false
  await nextTick()
  expect(root.firstElementChild).toHaveProperty('style.display', '')
  expect(root.querySelector(`button[aria-label="${name}"]`)).toBe(button)
  expect(root.querySelectorAll('button')).toHaveLength(2)
})

it('同步离线与上传进行中状态到两个悬浮入口按钮', async () => {
  offlineActiveCount.value = 3
  uploadTasks.value = [{
    id: 'u-1',
    batch: 'b-1',
    name: 'video.mp4',
    path: 'video.mp4',
    target: '0',
    size: 100,
    directory: false,
    status: 'uploading',
    completed: 20,
    speed: 10,
  }]
  uploadScanning.value = { files: 2, folders: 1 }
  await nextTick()

  expect(root.querySelector('button[aria-label="打开离线任务"]')?.getAttribute('data-offline-active')).toBe('3')
  expect(root.querySelector('button[aria-label="打开上传任务"]')?.getAttribute('data-upload-count')).toBe('1')
  expect(root.querySelector('button[aria-label="打开上传任务"]')?.getAttribute('data-upload-scanning')).toBe('1')
})

it('桌面端后台任务面板展开时自动避让，收起后恢复显示', async () => {
  backgroundTasks.create({ kind: 'move', title: '移动任务' })
  await nextTick()
  expect(root.firstElementChild).toHaveProperty('style.display', '')

  backgroundTasks.expanded.value = true
  await nextTick()
  expect(root.firstElementChild).toHaveProperty('style.display', 'none')

  backgroundTasks.expanded.value = false
  await nextTick()
  expect(root.firstElementChild).toHaveProperty('style.display', '')
})

it('目录预览抽屉打开时同步标注 data-app-drive-preview 供避让定位，多实例关闭后恢复', async () => {
  const tokenA = Symbol('preview-a')
  const tokenB = Symbol('preview-b')
  expect(root.firstElementChild?.hasAttribute('data-app-drive-preview')).toBe(false)

  setDrivePreviewPresence(tokenA, true)
  await nextTick()
  expect(root.firstElementChild?.hasAttribute('data-app-drive-preview')).toBe(true)

  setDrivePreviewPresence(tokenB, true)
  setDrivePreviewPresence(tokenA, false)
  await nextTick()
  expect(root.firstElementChild?.hasAttribute('data-app-drive-preview')).toBe(true)

  setDrivePreviewPresence(tokenB, false)
  await nextTick()
  expect(root.firstElementChild?.hasAttribute('data-app-drive-preview')).toBe(false)
})
