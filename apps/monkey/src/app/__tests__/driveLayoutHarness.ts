import type { Mock } from 'vitest'
import type { VNodeChild } from 'vue'
import { DndRoot, ModalHost, PopupHost } from '@115master/ui'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import { createApp, h } from 'vue'
import DriveHistoryHost from '@/app/DriveHistoryHost'
import { appModal } from '@/app/modal'
import { router } from '@/app/router'

export interface DriveLayoutApiMock {
  getShortcuts: Mock
  getLabels: Mock
  getRbList: Mock
  getFilesIndexInfo: Mock
  getFilesWithFallback: Mock
}

const apps: ReturnType<typeof createApp>[] = []

export function unmountLastDriveLayoutApp() {
  apps.pop()?.unmount()
}

export function setupDriveLayoutHooks(
  api: DriveLayoutApiMock,
  databases: Map<string, Map<string, unknown>>,
) {
  beforeEach(() => {
    vi.resetAllMocks()
    databases.forEach(values => values.clear())
    localStorage.clear()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    vi.stubGlobal('scrollTo', vi.fn())
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
      configurable: true,
      value(this: HTMLElement, options: ScrollToOptions) {
        this.scrollTop = options.top ?? 0
      },
    })
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => document.documentElement })
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(100)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, top: 0, left: 0, right: 1024, bottom: 100, width: 1024, height: 100, toJSON: () => ({}) })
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

  afterEach(async () => {
    appModal.closeAll()
    apps.splice(0).forEach(app => app.unmount())
    await router.replace({ path: '/drive/0', query: { __cleanup: '1' } }).catch(() => undefined)
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
}

export async function mount(
  path = '/drive/trash',
  content?: VNodeChild,
  expectedTagContent: string | null = '待整理',
) {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(DndRoot, null, {
        default: () => h(ModalHost, { service: appModal }, { default: () => [h(DriveHistoryHost), content] }),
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
    if (expectedTagContent !== null)
      expect(root.querySelector('nav[aria-label="标签"]')?.textContent ?? '').toContain(expectedTagContent)
  })
  return root
}

export async function contextmenu(target: Element, label = '目录操作') {
  target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 180 }))
  await vi.waitFor(() => expect(document.querySelector(`[role="menu"][aria-label="${label}"]`)).not.toBeNull())
  return document.querySelector<HTMLElement>(`[role="menu"][aria-label="${label}"]`)!
}
