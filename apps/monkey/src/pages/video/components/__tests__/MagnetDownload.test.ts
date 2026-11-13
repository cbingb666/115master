// @vitest-environment jsdom

import { createModalService, ModalHost, PopupHost } from '@115master/ui'
import { createPinia } from 'pinia'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import { offlineTasksOpen } from '@/components/OfflineTasks/runtime'
import MagnetDownload from '../MagnetDownload'

vi.hoisted(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})

vi.mock('assjs', () => ({ default: class { destroy() {} } }))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    offline: {
      getOfflineGetQuotaPackageInfo: vi.fn().mockResolvedValue({ surplus: 10, count: 20 }),
    },
  },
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
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
  document.elementFromPoint = () => null
  HTMLElement.prototype.scrollIntoView = () => {}
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  offlineTasksOpen.value = false
})

afterAll(() => {
  vi.restoreAllMocks()
})

function mount(path = [
  { cid: '0', pid: '0', name: '根目录' },
  { cid: '42', pid: '0', name: '旅行视频' },
], target: { cid?: string } = { cid: '42' }) {
  const root = document.createElement('div')
  document.body.append(root)
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(ModalHost, { service }, {
        default: () => h(MagnetDownload, {
          cid: target.cid,
          path: path.map(item => ({
            aid: '1',
            p_cid: '0',
            isp: '0',
            iss: '0',
            fv: '0',
            fvs: '0',
            ...item,
          })),
        }),
      }),
    }),
  })
  app.use(createPinia())
  app.mount(root)
  apps.push(app)
  return root
}

it('点击磁力下载打开离线下载弹窗，默认保存到当前视频目录', async () => {
  const root = mount()
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="磁力下载"]')
  expect(button).not.toBeNull()
  button!.click()

  await vi.waitFor(() => {
    const dialog = document.querySelector('dialog[open]')
    expect(dialog?.textContent).toContain('离线下载')
    expect(dialog?.querySelector('textarea')?.placeholder).toContain('磁力链')
    expect(dialog?.querySelector('button[aria-label="选择保存目录，当前：旅行视频"]')).not.toBeNull()
  })
})

it('连续点击只打开一个弹窗，关闭后可以再次打开', async () => {
  const root = mount()
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="磁力下载"]')!
  button.click()
  button.click()

  await vi.waitFor(() => expect(document.querySelectorAll('dialog[open]')).toHaveLength(1))
  const cancel = [...document.querySelectorAll<HTMLButtonElement>('dialog[open] button')]
    .find(item => item.textContent?.trim() === '取消')
  expect(cancel).toBeDefined()
  cancel!.click()
  await vi.waitFor(() => expect(document.querySelectorAll('dialog[open]')).toHaveLength(0))

  button.click()
  await vi.waitFor(() => expect(document.querySelectorAll('dialog[open]')).toHaveLength(1))
})

it.each([
  { path: [] },
  { path: [{ cid: '7', pid: '0', name: '上一个视频目录' }] },
])('当前目录路径未就绪时禁用入口：$path', (state) => {
  const root = mount(state.path)
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="磁力下载"]')!
  expect(button.disabled).toBe(true)
})

it('文件信息未就绪时保留并禁用磁力下载入口', () => {
  const root = mount([], {})
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="磁力下载"]')!
  expect(button.disabled).toBe(true)
  button.click()
  expect(document.querySelector('dialog[open]')).toBeNull()
})

it('查看下载任务保留独立入口，不创建新的下载任务', () => {
  const root = mount()
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="下载任务"]')
  expect(button).not.toBeNull()
  button!.click()

  expect(offlineTasksOpen.value).toBe(true)
  expect(document.querySelector('dialog[open]')).toBeNull()
})

it('目录信息未就绪时仍可查看已有下载任务', () => {
  const root = mount([], {})
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="下载任务"]')!
  expect(button.disabled).toBe(false)
  button.click()

  expect(offlineTasksOpen.value).toBe(true)
  expect(document.querySelector('dialog[open]')).toBeNull()
})
