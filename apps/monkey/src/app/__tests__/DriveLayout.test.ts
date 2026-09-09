// @vitest-environment jsdom

import { DndRoot, ModalHost, PopupHost } from '@115master/ui'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import { RouterView } from 'vue-router'
import { appModal } from '@/app/modal'
import { router } from '@/app/router'

const api = vi.hoisted(() => ({
  getShortcuts: vi.fn(),
  getLabels: vi.fn(),
  getRbList: vi.fn(),
  getFilesIndexInfo: vi.fn(),
  getFilesWithFallback: vi.fn(),
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: { file: api, tag: { getLabels: api.getLabels } },
}))

vi.mock('@/utils/actressFaceDB', () => ({
  actressFaceDB: { init: vi.fn(), findActress: vi.fn() },
}))

vi.mock('$', async original => ({
  ...await original<typeof import('$')>(),
  GM_getValue: vi.fn(),
  GM_setValue: vi.fn(),
}))

const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.stubGlobal('scrollTo', vi.fn())
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width') || query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  api.getShortcuts.mockResolvedValue({
    state: true,
    data: { list: [{ file_id: '42', file_name: '旅行资料', sort: '1' }] },
  })
  api.getLabels.mockResolvedValue({
    state: true,
    data: { list: [{ id: '7', name: '待整理', color: '#FF0000', sort: '1' }] },
  })
  api.getRbList.mockResolvedValue({ state: true, data: [], count: '0', rb_pass: 1 })
  api.getFilesIndexInfo.mockResolvedValue({ state: true, data: {} })
  api.getFilesWithFallback.mockResolvedValue({ state: true, data: [], count: 0, path: [] })
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open')
  }
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mount(path = '/drive/trash') {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(DndRoot, null, {
        default: () => h(ModalHost, { service: appModal }, { default: () => h(RouterView) }),
      }),
    }),
  })
  app.use(createPinia())
  app.use(router)
  apps.push(app)
  await router.push(path)
  await router.isReady()
  app.mount(root)

  await vi.waitFor(() => {
    expect(root.querySelector('nav[aria-label="快捷入口"]')?.textContent ?? '').toContain('旅行资料')
    expect(root.querySelector('nav[aria-label="标签"]')?.textContent ?? '').toContain('待整理')
  })
  return root
}

it.each(['/drive/trash', '/tags', '/drive/all/0'])('直接打开 %s 时，侧栏加载并显示快捷入口和标签', async (path) => {
  const root = await mount(path)

  root.querySelector<HTMLButtonElement>('button[aria-label="打开菜单"]')!.click()
  await vi.waitFor(() => {
    const menu = document.querySelector('[data-ui-mobile-sider]')
    expect(menu?.querySelector('nav[aria-label="快捷入口"]')?.textContent ?? '').toContain('旅行资料')
    expect(menu?.querySelector('nav[aria-label="标签"]')?.textContent ?? '').toContain('待整理')
  })
  expect(api.getShortcuts).toHaveBeenCalledTimes(1)
  expect(api.getLabels).toHaveBeenCalledTimes(1)
})

it('切换文件夹时保留侧栏节点和滚动位置', async () => {
  const root = await mount('/drive/all/0')
  const sider = root.querySelector<HTMLElement>('[role="region"][aria-label="快捷入口和标签"]')!
  sider.scrollTop = 120
  await router.push('/drive/all/42')
  expect(root.querySelector('[role="region"][aria-label="快捷入口和标签"]')).toBe(sider)
  expect(sider.scrollTop).toBe(120)
})

it('切换网盘、回收站和标签页时保留侧栏节点和滚动位置', async () => {
  const root = await mount()
  const sider = root.querySelector<HTMLElement>('[role="region"][aria-label="快捷入口和标签"]')!
  sider.scrollTop = 120
  await router.push('/tags')
  expect(root.querySelector('[role="region"][aria-label="快捷入口和标签"]')).toBe(sider)
  expect(sider.scrollTop).toBe(120)
  await router.push('/drive/all/0')
  expect(root.querySelector('[role="region"][aria-label="快捷入口和标签"]')).toBe(sider)
  expect(sider.scrollTop).toBe(120)
})
