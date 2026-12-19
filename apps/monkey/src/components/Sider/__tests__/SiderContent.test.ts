// @vitest-environment jsdom

import { DndRoot, PopupHost } from '@115master/ui'
import { getByRole } from '@testing-library/dom'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useTagStore } from '@/store/tagList'
import { siderDrawerCloseKey } from '../drawerClose'
import SiderContent from '../SiderContent'

const api = vi.hoisted(() => ({
  getFilesIndexInfo: vi.fn(),
  getShortcuts: vi.fn(),
  getLabels: vi.fn(),
}))

vi.mock('@/app/modal', () => ({
  useAppModal: () => ({
    open: vi.fn(),
    confirm: vi.fn(),
  }),
}))

vi.mock('@/hooks/useDriveAction', () => ({
  useDriveAction: () => ({
    setShortcut: vi.fn(),
  }),
}))

vi.mock('@/hooks/useTagManagement', () => ({
  useTagManagement: () => ({
    open: vi.fn(),
    remove: vi.fn(),
  }),
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    file: {
      getFilesIndexInfo: api.getFilesIndexInfo,
      getShortcuts: api.getShortcuts,
    },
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

function spaceResponse(used = 2 * 1024 ** 3, total = 10 * 1024 ** 3) {
  return {
    state: true,
    data: {
      space_info: {
        all_use: { size: used },
        all_total: { size: total },
      },
    },
  }
}

function tagResponse(list = [
  { id: '1', name: '待看', color: '#ff4d4f', sort: 1 },
  { id: '2', name: '收藏', color: '#1677ff', sort: 2 },
]) {
  return {
    state: true,
    data: { list },
  }
}

const apps: ReturnType<typeof createApp>[] = []
const spaceButtonSelector = 'button[aria-label="查看账号存储空间"]'

async function mountSider(props: InstanceType<typeof SiderContent>['$props'] = {}, closeDrawer?: () => Promise<void>) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', redirect: '/drive' },
      { name: 'trash', path: '/drive/trash', component: { render: () => null } },
      { name: 'drive', path: '/drive/:area?/:cid?', component: { render: () => null } },
    ],
  })
  await router.push('/drive')
  await router.isReady()

  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    setup: () => () => h(DndRoot, null, {
      default: () => h(PopupHost, null, {
        default: () => h(SiderContent, props),
      }),
    }),
  })
  if (closeDrawer)
    app.provide(siderDrawerCloseKey, closeDrawer)
  app.use(pinia)
  app.use(router)
  app.mount(root)
  apps.push(app)
  return { root, pinia, router }
}

function findStatus(root: ParentNode, text: string) {
  return [...root.querySelectorAll<HTMLElement>('[role="status"]')]
    .find(node => node.textContent?.includes(text))
}

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  api.getFilesIndexInfo.mockResolvedValue(spaceResponse())
  api.getShortcuts.mockResolvedValue({ state: true, data: { list: [] } })
  api.getLabels.mockResolvedValue(tagResponse([]))
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

it.each(['上传', '离线下载'])('侧栏%s使用全局默认，切换目录不改变目标，传递菜单关闭信号', async (name) => {
  const onUpload = vi.fn()
  const onOffline = vi.fn()
  const closed = createDeferred<void>()
  const { root, router } = await mountSider({
    globalDestination: { cid: '9', label: '全部文件 / 收件箱' },
    onUpload,
    onOffline,
  }, () => closed.promise)
  const group = getByRole(root, 'group', { name: '侧栏' })
  expect(group.textContent).toContain('全局默认收件箱')
  expect([...group.querySelectorAll('button')].map(button => button.textContent?.trim())).toEqual(['上传', '离线下载'])
  await router.push('/drive/all/42')
  getByRole(group, 'button', { name, description: '全局默认，全部文件 / 收件箱' }).click()
  expect(onUpload.mock.calls).toEqual(name === '上传' ? [['global', closed.promise]] : [])
  expect(onOffline.mock.calls).toEqual(name === '离线下载' ? [['global', closed.promise]] : [])
  closed.resolve()
})

it('侧栏没有固定目录时提示未设置，不显示浏览目录', async () => {
  const { root } = await mountSider()
  const group = getByRole(root, 'group', { name: '侧栏' })
  expect(group.textContent).toContain('默认目录未设置')
  expect(getByRole(group, 'button', { name: '设置全局默认目录' })).toBeDefined()
})

it('默认目录失效时两项操作都说明原因，隐藏旧目录', async () => {
  const { root } = await mountSider({
    globalDestination: { cid: '9', label: '全部文件 / 收件箱' },
    unavailableReason: '默认目录已失效',
  })
  const group = getByRole(root, 'group', { name: '侧栏' })
  expect(group.textContent).not.toContain('收件箱')
  for (const name of ['上传', '离线下载'])
    expect(getByRole(group, 'button', { name, description: '默认目录已失效' })).toBeDefined()
})

describe('侧边栏加载骨架', () => {
  it('存储空间加载中显示匹配骨架，加载完成后切换为真实用量卡片', async () => {
    const space = createDeferred<ReturnType<typeof spaceResponse>>()
    api.getFilesIndexInfo.mockReturnValueOnce(space.promise)

    const { root } = await mountSider()

    const status = findStatus(root, '正在加载存储空间')
    expect(status).toBeDefined()
    expect(status?.querySelector('.sr-only')?.textContent).toBe('正在加载存储空间…')
    const skeletons = status?.querySelectorAll('[data-ui-skeleton][data-shape="line"]') ?? []
    expect(skeletons).toHaveLength(3)
    expect([...skeletons].every(node => node.getAttribute('aria-hidden') === 'true')).toBe(true)
    expect(status?.querySelector('[data-ui-skeleton].h-1.w-full')).not.toBeNull()
    expect(root.querySelector(spaceButtonSelector)).toBeNull()

    space.resolve(spaceResponse(2 * 1024 ** 3, 10 * 1024 ** 3))
    await vi.waitFor(() => expect(root.querySelector(spaceButtonSelector)).not.toBeNull())

    expect(findStatus(root, '正在加载存储空间')).toBeUndefined()
    const card = root.querySelector(spaceButtonSelector)
    expect(card?.getAttribute('type')).toBe('button')
    expect(card?.getAttribute('aria-haspopup')).toBe('dialog')
    const description = document.getElementById(card?.getAttribute('aria-describedby') ?? '')
    expect(description?.textContent).toContain('已用 2 GB')
    expect(description?.textContent).toContain('共 10 GB')
    const progress = card?.querySelector<HTMLProgressElement>('progress[aria-hidden="true"]')
    expect(progress?.value).toBe(20)
  })

  it('存储空间加载失败且不在加载中时保持隐藏，不显示骨架或空卡片', async () => {
    const space = createDeferred<{ state: boolean }>()
    api.getFilesIndexInfo.mockReturnValueOnce(space.promise)

    const { root } = await mountSider()
    expect(findStatus(root, '正在加载存储空间')).toBeDefined()

    space.resolve({ state: false })
    await vi.waitFor(() => expect(findStatus(root, '正在加载存储空间')).toBeUndefined())
    expect(root.querySelector(spaceButtonSelector)).toBeNull()
  })

  it('标签初次加载时显示 4 行骨架占位，加载完成后替换为真实标签列表', async () => {
    const labels = createDeferred<ReturnType<typeof tagResponse>>()
    const shortcuts = createDeferred<{ state: boolean, data: { list: never[] } }>()
    api.getLabels.mockReturnValueOnce(labels.promise)
    api.getShortcuts.mockReturnValueOnce(shortcuts.promise)

    const { root } = await mountSider()

    const tagsNav = root.querySelector('nav[aria-label="标签"]')!
    const status = findStatus(tagsNav, '正在加载标签')
    expect(status).toBeDefined()
    expect(status?.querySelector('.sr-only')?.textContent).toBe('正在加载标签…')
    const rows = status?.querySelectorAll(':scope > div[aria-hidden="true"]') ?? []
    expect(rows).toHaveLength(4)
    expect(status?.querySelectorAll('[data-ui-skeleton][data-shape="circle"]')).toHaveLength(4)
    expect(status?.querySelectorAll('[data-ui-skeleton][data-shape="line"]')).toHaveLength(4)
    expect([...(status?.querySelectorAll('[data-ui-skeleton]') ?? [])].every(node => node.getAttribute('aria-hidden') === 'true')).toBe(true)
    expect(tagsNav.querySelector('ul')).toBeNull()
    expect(root.querySelector('nav[aria-label="快捷入口"]')).toBeNull()

    labels.resolve(tagResponse())
    shortcuts.resolve({ state: true, data: { list: [] } })
    await vi.waitFor(() => expect(tagsNav.querySelectorAll('ul li')).toHaveLength(2))

    expect(findStatus(tagsNav, '正在加载标签')).toBeUndefined()
    expect(tagsNav.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
    expect([...tagsNav.querySelectorAll('ul a')].map(link => link.textContent?.trim())).toEqual(['待看', '收藏'])
  })

  it('已有标签列表刷新期间保留现有标签，不回退为骨架占位', async () => {
    api.getLabels.mockResolvedValueOnce(tagResponse())

    const { root } = await mountSider()
    const tagsNav = root.querySelector('nav[aria-label="标签"]')!
    await vi.waitFor(() => expect(tagsNav.querySelectorAll('ul li')).toHaveLength(2))

    const refresh = createDeferred<ReturnType<typeof tagResponse>>()
    api.getLabels.mockReturnValueOnce(refresh.promise)

    const tagStore = useTagStore()
    const pending = tagStore.load()
    await nextTick()

    expect(tagStore.loading).toBe(true)
    expect(findStatus(tagsNav, '正在加载标签')).toBeUndefined()
    expect(tagsNav.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
    expect([...tagsNav.querySelectorAll('ul a')].map(link => link.textContent?.trim())).toEqual(['待看', '收藏'])

    refresh.resolve(tagResponse([
      { id: '1', name: '待看', color: '#ff4d4f', sort: 1 },
      { id: '2', name: '收藏', color: '#1677ff', sort: 2 },
      { id: '3', name: '归档', color: '#52c41a', sort: 3 },
    ]))
    await pending
    await nextTick()

    expect(tagStore.loading).toBe(false)
    expect([...tagsNav.querySelectorAll('ul a')].map(link => link.textContent?.trim())).toEqual(['待看', '收藏', '归档'])
  })
})
