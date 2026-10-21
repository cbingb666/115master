// @vitest-environment jsdom

import type { AppModalOpenOptions } from '@/app/modal'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, ref } from 'vue'
import { useFileInfoAction } from '../useFileInfoAction'

const mocks = vi.hoisted(() => ({ open: vi.fn(), getFileInfo: vi.fn() }))
vi.mock('@/app/modal', () => ({ useAppModal: () => ({ open: mocks.open }) }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: { getFileInfo: mocks.getFileInfo } } }))

const apps: ReturnType<typeof createApp>[] = []
const views: HTMLDivElement[] = []
beforeEach(() => {
  vi.resetAllMocks()
  mocks.open.mockImplementation((options: AppModalOpenOptions) => {
    const host = document.createElement('div')
    const app = createApp({ render: () => typeof options.content === 'function' ? options.content() : options.content })
    app.mount(host)
    apps.push(app)
    views.push(host)
    let settle: () => void = () => {}
    const closed = new Promise<void>((resolve) => {
      settle = resolve
    })
    return { close: vi.fn(() => settle()), closed }
  })
})
afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  views.splice(0)
})

function setup() {
  const active = ref(true)
  let action: ReturnType<typeof useFileInfoAction>
  const app = createApp({ setup() {
    action = useFileInfoAction(active)
    return () => h('div')
  } })
  app.mount(document.createElement('div'))
  apps.push(app)
  return { get action() {
    return action!
  }, active, app }
}

it('opens immediately, captures the target and retries business failures', async () => {
  mocks.getFileInfo.mockResolvedValueOnce({ state: false, message: '文件不存在' })
    .mockResolvedValueOnce({ state: true, data: { file_name: '已恢复.txt', file_category: 1, size: '1KB' } })
  const { action } = setup()
  const target = { id: '1', n: '原名.txt', fc: 1 as const }
  action.showInfo(target)
  target.id = '2'
  expect(views[0]!.textContent).toContain('正在读取文件信息…')
  expect(mocks.open.mock.calls[0]![0]).toMatchObject({ title: '文件信息', size: 'lg', history: true, showConfirm: false })
  await vi.waitFor(() => expect(views[0]!.textContent).toContain('文件不存在'))
  views[0]!.querySelector<HTMLButtonElement>('[aria-label="重试读取信息"]')!.click()
  await vi.waitFor(() => expect(views[0]!.textContent).toContain('已恢复.txt'))
  expect(mocks.getFileInfo.mock.calls.map(call => call[0])).toEqual([{ cid: '1' }, { cid: '1' }])
})

it.each(['close', 'inactive', 'unmount'] as const)('cancels and ignores late data on %s', async (event) => {
  let finish: (value: unknown) => void = () => {}
  mocks.getFileInfo.mockImplementation(() => new Promise((resolve) => {
    finish = resolve
  }))
  const context = setup()
  context.action.showInfo({ id: '3', n: '旅行', fc: 0 })
  const signal = mocks.getFileInfo.mock.calls[0]![1] as AbortSignal
  if (event === 'close')
    context.action.closeInfo()
  if (event === 'inactive')
    context.active.value = false
  if (event === 'unmount')
    context.app.unmount()
  await vi.waitFor(() => expect(signal.aborted).toBe(true))
  finish({ state: true, data: { file_name: '迟到的响应' } })
  await Promise.resolve()
  expect(views[0]!.textContent).not.toContain('迟到的响应')
})

it('cancels via the dialog close action and rereads when reopened', async () => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_category: 0, file_name: '旅行' } })
  const { action } = setup()
  action.showInfo({ id: '3', n: '旅行', fc: 0 })
  const options = mocks.open.mock.calls[0]![0] as AppModalOpenOptions
  if (options.surface !== 'drawer')
    options.onCancel?.()
  expect((mocks.getFileInfo.mock.calls[0]![1] as AbortSignal).aborted).toBe(true)
  action.showInfo({ id: '3', n: '旅行', fc: 0 })
  expect(mocks.getFileInfo).toHaveBeenCalledTimes(2)
})

it('does not request root or targets from an inactive visit', () => {
  const { action, active } = setup()
  action.showInfo({ id: '0', n: '根目录', fc: 0 })
  active.value = false
  action.showInfo({ id: '3', n: '旅行', fc: 0 })
  expect(mocks.open).not.toHaveBeenCalled()
  expect(mocks.getFileInfo).not.toHaveBeenCalled()
})

it('closes through the header icon without a footer action', () => {
  mocks.getFileInfo.mockImplementation(() => new Promise(() => {}))
  const { action } = setup()
  action.showInfo({ id: '3', n: '旅行', fc: 0 })
  expect(mocks.open.mock.calls[0]![0]).toMatchObject({ showConfirm: false, showCancel: false })
  views[0]!.querySelector<HTMLButtonElement>('[aria-label="关闭"]')!.click()
  expect((mocks.getFileInfo.mock.calls[0]![1] as AbortSignal).aborted).toBe(true)
})
