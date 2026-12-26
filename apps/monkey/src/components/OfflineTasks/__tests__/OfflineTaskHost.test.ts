// @vitest-environment jsdom

import type { OfflineCategory, OfflineMutation, OfflineRead } from '../useOfflineTasks'
import type { useCloudDownloadAction } from '@/hooks/useDriveAction/useCloudDownloadAction'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, reactive, ref, shallowRef } from 'vue'
import { notifyOfflineTasksChanged, offlineActiveCount, offlineTasksOpen } from '../runtime'

const user = reactive<{ state: { data: { uid: string } } | null }>({ state: null })
const route = reactive({ name: 'drive' })
const desktop = ref(true)
const category = ref<OfflineCategory>('active')
const activeCount = ref(0)
const read = shallowRef<OfflineRead>({ kind: 'idle' })
const mediaLibrary = vi.hoisted(() => ({
  isEnabled: false,
  triggerIncrementalSync: vi.fn(async (_options?: { reason?: string }) => {}),
  notifyOfflineCompleted: vi.fn(async () => 0),
}))
const mutation = shallowRef<OfflineMutation>({ kind: 'idle' })
const refresh = vi.fn(async () => {})
const refreshActiveCount = vi.fn(async () => {})
const createDownload = vi.fn<ReturnType<typeof useCloudDownloadAction>['cloudDownload']>()
const loginOpenStates: boolean[] = []
const login = vi.fn(async () => {
  loginOpenStates.push(offlineTasksOpen.value)
  route.name = 'login'
})

vi.mock('@/app/login', () => ({ showLogin: () => login() }))
vi.mock('@/store/userAq', () => ({ useUserAqStore: () => user }))
vi.mock('@/mediaLibrary', () => ({ useMediaLibraryStore: () => mediaLibrary }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { offline: {} } }))
vi.mock('@/hooks/useDriveAction/useCloudDownloadAction', () => ({
  useCloudDownloadAction: () => ({ cloudDownload: createDownload }),
}))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useRoute: () => route,
}))
vi.mock('@vueuse/core', () => ({ useMediaQuery: () => desktop }))
vi.mock('../useOfflineTasks', () => ({
  useOfflineTasks: () => ({
    category,
    activeCount,
    read,
    mutation,
    busy: ref(false),
    refresh,
    refreshActiveCount,
    goToPage: vi.fn(async () => {}),
    setCategory: vi.fn(async () => {}),
    remove: vi.fn(async () => true),
    retry: vi.fn(async () => true),
  }),
}))
vi.mock('@115master/ui', async () => {
  const { defineComponent, h } = await import('vue')
  const Window = defineComponent({
    props: { open: Boolean, label: String },
    setup: (props, { slots }) => () => props.open
      ? h('section', { 'role': 'dialog', 'aria-label': props.label }, slots.default?.())
      : null,
  })
  return { Dialog: Window, Drawer: Window }
})
vi.mock('../OfflineTaskPanel', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      inheritAttrs: false,
      emits: ['login', 'create', 'close'],
      setup: (_, { emit }) => () => h('div', [
        h('button', { type: 'button', onClick: () => emit('login') }, '登录'),
        h('button', { type: 'button', onClick: () => emit('create') }, '新建下载'),
        h('button', { type: 'button', onClick: () => emit('close') }, '收起'),
      ]),
    }),
  }
})

const { default: OfflineTaskHost } = await import('../OfflineTaskHost')
let app: ReturnType<typeof createApp> | undefined

beforeEach(() => {
  route.name = 'drive'
  user.state = { data: { uid: 'sample-account' } }
  offlineTasksOpen.value = false
  offlineActiveCount.value = 0
  desktop.value = true
  category.value = 'active'
  activeCount.value = 0
  read.value = { kind: 'idle' }
  mutation.value = { kind: 'idle' }
  refresh.mockClear()
  refreshActiveCount.mockClear()
  login.mockClear()
  loginOpenStates.length = 0
  createDownload.mockReset().mockResolvedValue(false)
  mediaLibrary.isEnabled = false
  mediaLibrary.triggerIncrementalSync.mockClear()
  mediaLibrary.notifyOfflineCompleted.mockClear()
})

afterEach(() => {
  app?.unmount()
  app = undefined
  offlineTasksOpen.value = false
  offlineActiveCount.value = 0
  document.body.replaceChildren()
})

async function mount() {
  const container = document.createElement('div')
  document.body.append(container)
  app = createApp(OfflineTaskHost)
  app.mount(container)
  offlineTasksOpen.value = true
  await nextTick()
  return container
}

function button(name: string) {
  const result = [...document.querySelectorAll('button')].find(element => element.textContent === name)
  if (!result)
    throw new Error(`Missing button ${name}`)
  return result
}

function delayedCreation() {
  let accept: (value: boolean) => void = () => {
    throw new Error('Deferred promise is not ready')
  }
  const promise = new Promise<boolean>((resolve) => {
    accept = resolve
  })
  return { promise, resolve: accept }
}

it.each([true, false])('dismisses the task window before explicit login (desktop=%s)', async (isDesktop) => {
  desktop.value = isDesktop
  user.state = null
  await mount()
  expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  button('登录').click()
  await nextTick()
  expect(login).toHaveBeenCalledOnce()
  expect(loginOpenStates).toEqual([false])
  expect(offlineTasksOpen.value).toBe(false)
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

it('dismisses an open task window when session expiry navigates to login', async () => {
  await mount()
  route.name = 'login'
  await nextTick()
  expect(offlineTasksOpen.value).toBe(false)
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

it('keeps the requested window open when initial account loading finishes', async () => {
  user.state = null
  await mount()
  user.state = { data: { uid: 'sample-account' } }
  await nextTick()
  expect(offlineTasksOpen.value).toBe(true)
  expect(document.querySelector('[role="dialog"]')).not.toBeNull()
})

it('treats offline task completion as a background sync so auto-match controls it', async () => {
  setActivePinia(createPinia())
  mediaLibrary.isEnabled = true
  activeCount.value = 2
  await mount()
  activeCount.value = 1
  await nextTick()
  await vi.waitFor(() => expect(mediaLibrary.triggerIncrementalSync).toHaveBeenCalledWith({ reason: 'background' }))
})

it.each(['another-account', ''])('closes the previous account window when the account changes to %s', async (uid) => {
  await mount()
  user.state = uid ? { data: { uid } } : null
  await nextTick()
  expect(offlineTasksOpen.value).toBe(false)
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

it('refreshes the current visible list after creating a task', async () => {
  createDownload.mockResolvedValueOnce(true)
  await mount()
  button('新建下载').click()
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce())
})

it('allows another creation while the list refresh after creation is pending', async () => {
  const reading = delayedCreation()
  refresh.mockImplementationOnce(async () => {
    await reading.promise
  })
  createDownload.mockResolvedValueOnce(true)
  await mount()
  try {
    button('新建下载').click()
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    button('新建下载').click()
    await nextTick()
    expect(createDownload).toHaveBeenCalledTimes(2)
  }
  finally {
    reading.resolve(true)
    await reading.promise
    await nextTick()
  }
})

it('prevents repeated creation while the creation dialog is pending', async () => {
  const creation = delayedCreation()
  createDownload.mockReturnValueOnce(creation.promise)
  await mount()
  try {
    button('新建下载').click()
    button('新建下载').click()
    expect(createDownload).toHaveBeenCalledOnce()
  }
  finally {
    creation.resolve(false)
    await creation.promise
    await nextTick()
  }
})

it.each(['close', 'reopen', 'account'])('does not refresh a different task window after late creation (%s)', async (change) => {
  const creation = delayedCreation()
  createDownload.mockReturnValueOnce(creation.promise)
  await mount()
  button('新建下载').click()
  expect(createDownload).toHaveBeenCalledOnce()
  if (change === 'account') {
    user.state = { data: { uid: 'another-account' } }
  }
  else {
    offlineTasksOpen.value = false
  }
  if (change === 'reopen')
    offlineTasksOpen.value = true
  await nextTick()
  expect(createDownload.mock.calls[0]?.[3]?.aborted).toBe(true)
  creation.resolve(true)
  await creation.promise
  await nextTick()
  expect(refresh).not.toHaveBeenCalled()
})

it('syncs activeCount to runtime state, refreshes on external changes, and resets on unmount', async () => {
  activeCount.value = 3
  await mount()
  expect(offlineActiveCount.value).toBe(3)

  activeCount.value = 5
  await nextTick()
  expect(offlineActiveCount.value).toBe(5)

  // Open on active tab: skips duplicate background count refresh.
  notifyOfflineTasksChanged()
  await nextTick()
  expect(refreshActiveCount).not.toHaveBeenCalled()

  // Open on non-active tab: refreshes active count.
  category.value = 'completed'
  notifyOfflineTasksChanged()
  await nextTick()
  expect(refreshActiveCount).toHaveBeenCalledTimes(1)

  // Closed drawer: refreshes active count.
  offlineTasksOpen.value = false
  category.value = 'active'
  await nextTick()
  notifyOfflineTasksChanged()
  await nextTick()
  expect(refreshActiveCount).toHaveBeenCalledTimes(2)

  app?.unmount()
  app = undefined
  expect(offlineActiveCount.value).toBe(0)
})
