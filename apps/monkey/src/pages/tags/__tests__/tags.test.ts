// @vitest-environment jsdom

import { createToastService, PopupHost, ToastHost } from '@115master/ui'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import Tags from '../tags'

const api = vi.hoisted(() => ({
  getLabels: vi.fn(),
}))

vi.mock('assjs', () => ({ default: vi.fn() }))

vi.mock('@/app/modal', () => ({
  useAppModal: () => ({
    open: vi.fn(),
    confirm: vi.fn(),
  }),
}))

vi.mock('@/hooks/useTagManagement', () => ({
  useTagManagement: () => ({
    open: vi.fn(),
    remove: vi.fn(),
  }),
}))

vi.mock('@/app/router', () => ({
  router: {
    push: vi.fn(),
  },
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    tag: {
      getLabels: api.getLabels,
    },
  },
}))

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const apps: ReturnType<typeof createApp>[] = []

async function mountTags() {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/tags', name: 'tags', component: { render: () => null } },
      { path: '/drive', name: 'drive', component: { render: () => null } },
    ],
  })
  await router.push('/tags')
  await router.isReady()

  const app = createApp({
    render: () => h(PopupHost, () => h(ToastHost, { service: createToastService() }, () => h(Tags))),
  })
  app.use(pinia)
  app.use(router)
  app.mount(root)
  apps.push(app)
  await nextTick()
  return root
}

beforeEach(() => {
  api.getLabels.mockReset()
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('tags 页面加载骨架屏', () => {
  it('加载期间渲染 6 行标签骨架屏且不显示进度条，加载完成后替换为标签列表', async () => {
    const deferred = createDeferred<{ state: boolean, data: { list: { id: string, name: string, color: string, sort: string }[] } }>()
    api.getLabels.mockReturnValue(deferred.promise)

    const root = await mountTags()

    expect(root.querySelector('[data-ui-progress]')).toBeNull()
    const status = root.querySelector('[role="status"]')
    expect(status?.textContent).toContain('正在加载标签…')
    expect(status?.querySelectorAll('[data-ui-skeleton][data-shape="circle"]')).toHaveLength(6)
    expect(status?.querySelectorAll('[data-ui-skeleton][data-shape="line"]')).toHaveLength(6)
    expect([...(status?.querySelectorAll('[data-ui-skeleton]') ?? [])].every(node => node.getAttribute('aria-hidden') === 'true')).toBe(true)
    expect(root.textContent).not.toContain('暂无标签')

    deferred.resolve({
      state: true,
      data: {
        list: [
          { id: 't1', name: '电影', color: '#FF4B30', sort: '1' },
          { id: 't2', name: '纪录片', color: '#3B82F6', sort: '2' },
        ],
      },
    })
    await vi.waitFor(() => expect(root.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0))

    expect(root.textContent).toContain('电影')
    expect(root.textContent).toContain('纪录片')
  })

  it('加载失败时移除骨架屏并显示错误反馈', async () => {
    const deferred = createDeferred<never>()
    api.getLabels.mockReturnValue(deferred.promise)

    const root = await mountTags()
    expect(root.querySelectorAll('[data-ui-skeleton]').length).toBeGreaterThan(0)

    deferred.reject(new Error('网络错误'))
    await vi.waitFor(() => expect(root.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0))
    expect(root.querySelector('[data-ui-progress]')).toBeNull()
    expect(root.textContent).toContain('重试')
  })
})
