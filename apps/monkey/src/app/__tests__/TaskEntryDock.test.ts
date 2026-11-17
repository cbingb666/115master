// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, ref } from 'vue'
import { offlineTasksOpen } from '@/components/OfflineTasks/runtime'

const uploadOpen = ref(false)
vi.mock('@/uploads/runtime', () => ({ uploads: { open: uploadOpen, tasks: ref([]), scanning: ref(null) } }))
vi.mock('@/components/Uploads/UploadButton', async () => {
  const { defineComponent, h } = await import('vue')
  return { default: defineComponent({ emits: ['open'], setup: (_, { emit }) => () => h('button', { 'aria-label': '打开上传任务', 'onClick': () => emit('open') }) }) }
})
vi.mock('@/components/OfflineTasks/OfflineTaskButton', async () => {
  const { defineComponent, h } = await import('vue')
  return { default: defineComponent({ emits: ['open'], setup: (_, { emit }) => () => h('button', { 'aria-label': '打开离线任务', 'onClick': () => emit('open') }) }) }
})
const { default: TaskEntryDock } = await import('../TaskEntryDock')
let app: ReturnType<typeof createApp>
let root: HTMLDivElement

beforeEach(() => {
  uploadOpen.value = false
  offlineTasksOpen.value = false
  root = document.createElement('div')
  app = createApp(TaskEntryDock)
  app.mount(root)
})
afterEach(() => {
  app.unmount()
  offlineTasksOpen.value = false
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
