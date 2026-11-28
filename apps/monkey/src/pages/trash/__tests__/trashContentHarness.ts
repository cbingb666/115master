import type { Share } from '@115master/drive115'
import type { Mock } from 'vitest'
import { ModalHost, PopupHost } from '@115master/ui'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import TrashContent from '../TrashContent'

export interface TrashApiMock {
  getRbList: Mock
  getSecurityKeyStatus: Mock
}

export const files: Share.Entity.RbItem[] = [
  { id: 'rb-1', file_name: '旅行笔记.txt', type: '1', file_size: '2048', dtime: '1788825600', status: '0', cid: 10, parent_name: '文档' },
  { id: 'rb-2', file_name: '旅行照片', type: '2', file_size: '4096', dtime: '1788825600', status: '0', cid: 0, parent_name: '根目录' },
  { id: 'rb-3', file_name: '正在还原的目录', type: '2', file_size: '0', dtime: '1788825600', status: '-1', cid: 0, parent_name: '' },
]

const apps: ReturnType<typeof createApp>[] = []
let bottom = 10000

export function setBottom(value: number) {
  bottom = value
}

export function batch(start: number, count: number) {
  return Array.from({ length: count }, (_, index) => ({ ...files[0]!, id: `file-${start + index}`, file_name: `文件${start + index}.txt` }))
}

export function response(data = files, count = String(data.length)) {
  return { state: true, message: '', count, rb_pass: 1, offset: 0, page_size: 30, data }
}

export function mount() {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    setup: () => () => h(PopupHost, null, { default: () => h(ModalHost, null, { default: () => h(TrashContent) }) }),
  })
  app.mount(root)
  apps.push(app)
  return root
}

export function button(name: string, root: ParentNode = document.body) {
  const target = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find(item => (item.getAttribute('aria-label') ?? item.textContent?.trim()) === name)
  if (!target)
    throw new Error(`未找到按钮：${name}`)
  return target
}

export function checkbox(name: string) {
  const target = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    .find(item => item.getAttribute('aria-label') === name)
  if (!target)
    throw new Error(`未找到复选框：${name}`)
  return target
}

export function row(name: string) {
  const target = [...document.querySelectorAll<HTMLElement>('[role="list"][aria-label="回收站文件"] [role="listitem"]')]
    .find(item => item.textContent?.includes(name))
  if (!target)
    throw new Error(`未找到文件：${name}`)
  return target
}

export async function select(name: string) {
  row(name).click()
  await nextTick()
}

export async function all() {
  await select('旅行笔记.txt')
  button('全选').click()
  await nextTick()
}

export async function globalAction(name: string) {
  button('更多操作').click()
  await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="更多操作"]')).not.toBeNull())
  button(name, document.querySelector('[role="menu"][aria-label="更多操作"]')!).click()
}

export async function act(name: string) {
  if (name === '清空回收站')
    return globalAction(name)
  if (name.startsWith('彻底删除 ')) {
    await select(name.slice('彻底删除 '.length))
    button('彻底删除').click()
    return
  }
  button(name).click()
}

export async function dialog() {
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).not.toBeNull())
  return document.querySelector<HTMLDialogElement>('dialog[open]')!
}

export async function verification() {
  const openDialog = document.querySelector('dialog[open]')!
  const confirm = [...openDialog.querySelectorAll<HTMLButtonElement>('button')]
    .find(item => ['确定', '继续验证'].includes(item.textContent?.trim() ?? ''))
  if (!confirm)
    throw new Error('未找到验证按钮')
  confirm.click()
  await vi.waitFor(() => expect(document.querySelector('input[aria-label="安全密钥"]')).not.toBeNull())
}

export async function password(value: string) {
  if (!document.querySelector('input[aria-label="安全密钥"]'))
    await verification()
  const input = document.querySelector<HTMLInputElement>('input[aria-label="安全密钥"]')
  if (!input)
    throw new Error('未找到安全密钥输入框')
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
}

export function setupTrashContentHooks(api: TrashApiMock) {
  beforeEach(() => {
    vi.resetAllMocks()
    localStorage.clear()
    bottom = 10000
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    })
    vi.stubGlobal('innerHeight', 4000)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(100)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('aria-label') === '文件加载状态'
        ? new DOMRect(0, bottom, 100, 64)
        : new DOMRect(0, 0, 1024, 100)
    })
    vi.stubGlobal('scrollTo', vi.fn())
    document.elementFromPoint ??= () => document.body
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width') || query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    api.getRbList.mockResolvedValue(response())
    api.getSecurityKeyStatus.mockResolvedValue({ state: true, data: { is_new: true, is_set: true } })
    HTMLDialogElement.prototype.showModal ??= function () {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close ??= function () {
      this.removeAttribute('open')
    }
  })

  afterEach(() => {
    apps.splice(0).forEach(app => app.unmount())
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })
}
