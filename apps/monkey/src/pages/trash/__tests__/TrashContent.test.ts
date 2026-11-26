// @vitest-environment jsdom

import type { Share } from '@115master/drive115'
import { ModalHost, PopupHost } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import TrashContent from '../TrashContent'

const api = vi.hoisted(() => ({
  getRbList: vi.fn(),
  restoreRbFiles: vi.fn(),
  cleanRbFiles: vi.fn(),
  cleanAllRbFiles: vi.fn(),
  getSecurityKeyStatus: vi.fn(),
}))

vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: api, user: { getSecurityKeyStatus: api.getSecurityKeyStatus } } }))

const files: Share.Entity.RbItem[] = [
  { id: 'rb-1', file_name: '旅行笔记.txt', type: '1', file_size: '2048', dtime: '1788825600', status: '0', cid: 10, parent_name: '文档' },
  { id: 'rb-2', file_name: '旅行照片', type: '2', file_size: '4096', dtime: '1788825600', status: '0', cid: 0, parent_name: '根目录' },
  { id: 'rb-3', file_name: '正在还原的目录', type: '2', file_size: '0', dtime: '1788825600', status: '-1', cid: 0, parent_name: '' },
]
const apps: ReturnType<typeof createApp>[] = []
let bottom = 10000

function batch(start: number, count: number) {
  return Array.from({ length: count }, (_, index) => ({ ...files[0]!, id: `file-${start + index}`, file_name: `文件${start + index}.txt` }))
}

function response(data = files, count = String(data.length)) {
  return { state: true, message: '', count, rb_pass: 1, offset: 0, page_size: 30, data }
}

function mount() {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    setup: () => () => h(PopupHost, null, { default: () => h(ModalHost, null, { default: () => h(TrashContent) }) }),
  })
  app.mount(root)
  apps.push(app)
  return root
}

function button(name: string, root: ParentNode = document.body) {
  const target = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find(item => (item.getAttribute('aria-label') ?? item.textContent?.trim()) === name)
  if (!target)
    throw new Error(`未找到按钮：${name}`)
  return target
}

function checkbox(name: string) {
  const target = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    .find(item => item.getAttribute('aria-label') === name)
  if (!target)
    throw new Error(`未找到复选框：${name}`)
  return target
}

function row(name: string) {
  const target = [...document.querySelectorAll<HTMLElement>('[role="list"][aria-label="回收站文件"] [role="listitem"]')]
    .find(item => item.textContent?.includes(name))
  if (!target)
    throw new Error(`未找到文件：${name}`)
  return target
}

async function select(name: string) {
  row(name).click()
  await nextTick()
}

async function all() {
  await select('旅行笔记.txt')
  button('全选').click()
  await nextTick()
}

async function globalAction(name: string) {
  button('更多操作').click()
  await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="更多操作"]')).not.toBeNull())
  button(name, document.querySelector('[role="menu"][aria-label="更多操作"]')!).click()
}

async function act(name: string) {
  if (name === '清空回收站')
    return globalAction(name)
  if (name.startsWith('彻底删除 ')) {
    await select(name.slice('彻底删除 '.length))
    button('彻底删除').click()
    return
  }
  button(name).click()
}

async function dialog() {
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).not.toBeNull())
  return document.querySelector<HTMLDialogElement>('dialog[open]')!
}

async function password(value: string) {
  if (!document.querySelector('input[aria-label="安全密钥"]'))
    await verification()
  const input = document.querySelector<HTMLInputElement>('input[aria-label="安全密钥"]')
  if (!input)
    throw new Error('未找到安全密钥输入框')
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
}

async function verification() {
  const dialog = document.querySelector('dialog[open]')!
  const confirm = [...dialog.querySelectorAll<HTMLButtonElement>('button')]
    .find(item => ['确定', '继续验证'].includes(item.textContent?.trim() ?? ''))
  if (!confirm)
    throw new Error('未找到验证按钮')
  confirm.click()
  await vi.waitFor(() => expect(document.querySelector('input[aria-label="安全密钥"]')).not.toBeNull())
}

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
  document.body.innerHTML = ''
})

describe('回收站页面', () => {
  it('遵循滚动无限加载偏好，滚动追加下一批并保留已选项目', async () => {
    localStorage.setItem('115Master_drive_list_load_mode', 'infinite')
    localStorage.setItem('115Master_file_page_size', '30')
    api.getRbList.mockImplementation(async (params: { offset: number }) => response(params.offset === 0 ? batch(1, 30) : batch(30, 3), '32'))
    const root = mount()
    await vi.waitFor(() => expect(row('文件1.txt')).toBeDefined())
    expect(root.querySelector('[aria-label="回收站分页"]')).toBeNull()
    expect(root.querySelector('[aria-label^="每页数量"]')).toBeNull()
    button('更多操作').click()
    await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="更多操作"]')).not.toBeNull())
    expect(document.querySelector('select[aria-label="每页数量"]')).toBeNull()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="更多操作"]')).toBeNull())
    await select('文件1.txt')
    vi.mocked(window.scrollTo).mockClear()
    bottom = 500
    window.dispatchEvent(new Event('scroll'))
    await vi.waitFor(() => expect(row('文件32.txt')).toBeDefined())
    expect(api.getRbList).toHaveBeenLastCalledWith({ aid: 7, cid: 0, offset: 30, limit: 30, format: 'json' })
    expect(root.querySelectorAll('[role="list"][aria-label="回收站文件"] [role="listitem"]')).toHaveLength(32)
    expect(checkbox('选择 文件1.txt').checked).toBe(true)
    expect(window.scrollTo).not.toHaveBeenCalled()
    expect(root.textContent).toContain('已加载全部 32 项')
  })

  it('无限加载失败保留已有列表与选择，重试仍读取同一批', async () => {
    localStorage.setItem('115Master_drive_list_load_mode', 'infinite')
    localStorage.setItem('115Master_file_page_size', '30')
    api.getRbList.mockResolvedValueOnce(response(batch(1, 30), '31')).mockRejectedValueOnce(new Error('网络中断')).mockResolvedValue(response(batch(31, 1), '31'))
    const root = mount()
    await vi.waitFor(() => expect(row('文件1.txt')).toBeDefined())
    await select('文件1.txt')
    bottom = 500
    window.dispatchEvent(new Event('scroll'))
    await vi.waitFor(() => expect(button('加载失败，点击重试')).toBeDefined())
    expect(root.querySelectorAll('[role="list"][aria-label="回收站文件"] [role="listitem"]')).toHaveLength(30)
    expect(checkbox('选择 文件1.txt').checked).toBe(true)
    expect(api.getRbList).toHaveBeenCalledTimes(2)
    button('加载失败，点击重试').click()
    await vi.waitFor(() => expect(row('文件31.txt')).toBeDefined())
    expect(api.getRbList).toHaveBeenLastCalledWith({ aid: 7, cid: 0, offset: 30, limit: 30, format: 'json' })
    expect(checkbox('选择 文件1.txt').checked).toBe(true)
    expect(root.textContent).not.toContain('加载失败，点击重试')
  })

  it('无限模式刷新失败后保留列表，停止自动追加并等待重试', async () => {
    localStorage.setItem('115Master_drive_list_load_mode', 'infinite')
    localStorage.setItem('115Master_file_page_size', '30')
    api.getRbList.mockResolvedValue(response(batch(1, 30), '31'))
    const root = mount()
    await vi.waitFor(() => expect(row('文件1.txt')).toBeDefined())
    api.getRbList.mockRejectedValueOnce(new Error('刷新失败'))
    button('刷新回收站', root).click()
    await vi.waitFor(() => expect(root.textContent).toContain('刷新失败'))
    bottom = 500
    window.dispatchEvent(new Event('scroll'))
    expect(api.getRbList).toHaveBeenCalledTimes(2)
    expect(row('文件1.txt')).toBeDefined()
    bottom = 10000
    button('重试').click()
    await vi.waitFor(() => expect(root.textContent).not.toContain('刷新失败'))
    expect(api.getRbList).toHaveBeenLastCalledWith({ aid: 7, cid: 0, offset: 0, limit: 30, format: 'json' })
  })

  it('加载更多期间切回分页，迟到的数据不会混入新列表', async () => {
    localStorage.setItem('115Master_drive_list_load_mode', 'infinite')
    localStorage.setItem('115Master_file_page_size', '30')
    let finish!: (value: ReturnType<typeof response>) => void
    api.getRbList.mockImplementation(async (params: { offset: number }) => params.offset === 0
      ? response(batch(1, 30), '31')
      : new Promise<ReturnType<typeof response>>((resolve) => { finish = resolve }))
    const root = mount()
    await vi.waitFor(() => expect(row('文件1.txt')).toBeDefined())
    bottom = 500
    window.dispatchEvent(new Event('scroll'))
    await vi.waitFor(() => expect(root.textContent).toContain('正在加载更多'))
    window.dispatchEvent(new Event('scroll'))
    expect(api.getRbList).toHaveBeenCalledTimes(2)
    localStorage.setItem('115Master_drive_list_load_mode', 'pagination')
    window.dispatchEvent(new StorageEvent('storage', { key: '115Master_drive_list_load_mode', oldValue: 'infinite', newValue: 'pagination', storageArea: localStorage }))
    await vi.waitFor(() => expect(root.querySelector('[aria-label="回收站分页"]')).not.toBeNull())
    expect(root.querySelector('select[aria-label="每页数量"]')).not.toBeNull()
    finish(response(batch(31, 1), '31'))
    await Promise.resolve()
    await nextTick()
    expect(root.querySelectorAll('[role="list"][aria-label="回收站文件"] [role="listitem"]')).toHaveLength(30)
    expect(root.textContent).not.toContain('文件31.txt')
    expect(root.querySelector('[aria-label="文件加载状态"]')).toBeNull()
  })

  it('从分页切换到无限加载时从头开始，继续同步 Drive 的每批数量', async () => {
    localStorage.setItem('115Master_file_page_size', '30')
    api.getRbList.mockImplementation(async (params: { offset: number, limit: number }) => response(batch(1, 60).slice(params.offset, params.offset + params.limit), '60'))
    const root = mount()
    await vi.waitFor(() => expect(row('文件1.txt')).toBeDefined())
    button('下一页').click()
    await vi.waitFor(() => expect(row('文件31.txt')).toBeDefined())
    await select('文件31.txt')
    localStorage.setItem('115Master_drive_list_load_mode', 'infinite')
    window.dispatchEvent(new StorageEvent('storage', { key: '115Master_drive_list_load_mode', oldValue: 'pagination', newValue: 'infinite', storageArea: localStorage }))
    await vi.waitFor(() => expect(row('文件1.txt')).toBeDefined())
    expect(root.textContent).not.toContain('文件31.txt')
    await vi.waitFor(() => expect(root.querySelector('[aria-label="回收站分页"]')).toBeNull())
    expect(checkbox('选择 文件1.txt').checked).toBe(false)
    localStorage.setItem('115Master_file_page_size', '50')
    window.dispatchEvent(new StorageEvent('storage', { key: '115Master_file_page_size', oldValue: '30', newValue: '50', storageArea: localStorage }))
    await vi.waitFor(() => expect(row('文件50.txt')).toBeDefined())
    expect(api.getRbList).toHaveBeenLastCalledWith({ aid: 7, cid: 0, offset: 0, limit: 50, format: 'json' })
    bottom = 500
    window.dispatchEvent(new Event('scroll'))
    await vi.waitFor(() => expect(row('文件60.txt')).toBeDefined())
    expect(api.getRbList).toHaveBeenLastCalledWith({ aid: 7, cid: 0, offset: 50, limit: 50, format: 'json' })
  })

  it('无限加载后的还原刷新所有已加载批次，补齐移动后的边界项目', async () => {
    localStorage.setItem('115Master_drive_list_load_mode', 'infinite')
    localStorage.setItem('115Master_file_page_size', '30')
    let removed = false
    api.getRbList.mockImplementation(async (params: { offset: number, limit: number }) => {
      const values = removed ? batch(2, 34) : batch(1, 35)
      return response(values.slice(params.offset, params.offset + params.limit), String(values.length))
    })
    api.restoreRbFiles.mockImplementation(async () => {
      removed = true
      return { state: true }
    })
    const root = mount()
    await vi.waitFor(() => expect(row('文件1.txt')).toBeDefined())
    bottom = 500
    window.dispatchEvent(new Event('scroll'))
    await vi.waitFor(() => expect(row('文件35.txt')).toBeDefined())
    await select('文件1.txt')
    button('还原').click()
    const confirmation = await dialog()
    api.getRbList.mockClear()
    button('确认还原', confirmation).click()
    await vi.waitFor(() => expect(root.textContent).not.toContain('文件1.txt'))
    expect(root.querySelectorAll('[role="list"][aria-label="回收站文件"] [role="listitem"]')).toHaveLength(34)
    expect(row('文件31.txt')).toBeDefined()
    expect(row('文件35.txt')).toBeDefined()
    expect(api.getRbList).toHaveBeenNthCalledWith(1, { aid: 7, cid: 0, offset: 0, limit: 30, format: 'json' })
    expect(api.getRbList).toHaveBeenNthCalledWith(2, { aid: 7, cid: 0, offset: 30, limit: 30, format: 'json' })
    expect(root.textContent).toContain('已加载全部 34 项')
  })

  it('无限加载后清空回收站，缺失 data 的响应仍显示完整空状态', async () => {
    localStorage.setItem('115Master_drive_list_load_mode', 'infinite')
    localStorage.setItem('115Master_file_page_size', '30')
    api.getRbList.mockImplementation(async (params: { offset: number, limit: number }) => response(batch(1, 31).slice(params.offset, params.offset + params.limit), '31'))
    const root = mount()
    await vi.waitFor(() => expect(row('文件1.txt')).toBeDefined())
    bottom = 500
    window.dispatchEvent(new Event('scroll'))
    await vi.waitFor(() => expect(row('文件31.txt')).toBeDefined())
    await globalAction('清空回收站')
    const confirmation = await dialog()
    await password('012345')
    api.cleanAllRbFiles.mockResolvedValue({ state: true })
    api.getRbList.mockResolvedValue({ state: true, count: '0', rb_pass: 0 })
    button('确认清空', confirmation).click()
    await vi.waitFor(() => expect(root.textContent).toContain('回收站为空'))
    expect(root.querySelector('h1')?.textContent).toBe('回收站')
    expect(root.querySelector('[aria-label="文件加载状态"]')).toBeNull()
    expect(root.querySelector('[aria-label="回收站分页"]')).toBeNull()
    expect(root.querySelector('button[aria-label="清空回收站"]')).toBeNull()
    button('更多操作', root).click()
    await vi.waitFor(() => expect(button('清空回收站').disabled).toBe(true))
  })

  it('先确认删除目标，再读取当前安全密钥状态并进入验证', async () => {
    mount()
    await vi.waitFor(() => expect(row('旅行笔记.txt')).toBeDefined())
    await select('旅行笔记.txt')
    button('彻底删除').click()
    const confirmation = await dialog()
    expect(confirmation.textContent).toContain('旅行笔记.txt')
    expect(confirmation.querySelector('input[type="password"]')).toBeNull()
    expect(api.getSecurityKeyStatus).not.toHaveBeenCalled()
    button('确定', confirmation).click()
    await vi.waitFor(() => expect(document.querySelector('input[aria-label="安全密钥"]')).not.toBeNull())
    expect(document.activeElement).toBe(document.querySelector('input[aria-label="安全密钥"]'))
    expect(api.getSecurityKeyStatus).toHaveBeenCalledOnce()
    expect(api.cleanRbFiles).not.toHaveBeenCalled()
  })

  it.each([
    { is_set: true, message: '安全密钥需要升级', url: 'https://115.com/?nav=safe&mode=my_set&open=forgot_superpwd' },
    { is_set: false, message: '尚未设置安全密钥', url: 'https://115.com/?nav=safe&child=user&mode=my_set&type=superpwd' },
  ])('按当前密钥状态引导：$message，完成后重新检查', async ({ is_set, message, url }) => {
    api.getRbList.mockResolvedValue({ ...response(), rb_pass: is_set ? 1 : 0 })
    api.getSecurityKeyStatus.mockResolvedValueOnce({ state: true, data: { is_new: false, is_set } })
    mount()
    await vi.waitFor(() => expect(row('旅行笔记.txt')).toBeDefined())
    await select('旅行笔记.txt')
    button('彻底删除').click()
    const confirmation = await dialog()
    button('确定', confirmation).click()
    await vi.waitFor(() => expect(confirmation.textContent).toContain(message))
    expect(confirmation.querySelector('input[type="password"]')).toBeNull()
    expect(confirmation.querySelector('a')?.getAttribute('href')).toBe(url)
    expect(api.cleanRbFiles).not.toHaveBeenCalled()
    button('我已完成，重新检查', confirmation).click()
    await vi.waitFor(() => expect(confirmation.querySelector('input[type="password"]')).not.toBeNull())
    expect(api.cleanRbFiles).not.toHaveBeenCalled()
  })

  it('已配置的旧账号仍需重置密钥，即使新接口未标记 is_set', async () => {
    api.getSecurityKeyStatus.mockResolvedValue({ state: true, data: { is_new: false, is_set: false } })
    mount()
    await vi.waitFor(() => expect(row('旅行笔记.txt')).toBeDefined())
    await select('旅行笔记.txt')
    button('彻底删除').click()
    const confirmation = await dialog()
    button('确定', confirmation).click()
    await vi.waitFor(() => expect(confirmation.textContent).toContain('安全密钥需要升级'))
    expect(confirmation.querySelector('a')?.getAttribute('href')).toBe('https://115.com/?nav=safe&mode=my_set&open=forgot_superpwd')
    expect(confirmation.querySelector('input[type="password"]')).toBeNull()
  })

  it.each(['state', 'throw'])('安全状态检查发生 %s 失败时可重试，且不会提交删除', async (failure) => {
    if (failure === 'state')
      api.getSecurityKeyStatus.mockResolvedValueOnce({ state: false, message: '状态检查失败' })
    if (failure === 'throw')
      api.getSecurityKeyStatus.mockRejectedValueOnce(new Error('状态检查失败'))
    mount()
    await vi.waitFor(() => expect(row('旅行笔记.txt')).toBeDefined())
    await select('旅行笔记.txt')
    button('彻底删除').click()
    const confirmation = await dialog()
    button('确定', confirmation).click()
    await vi.waitFor(() => expect(confirmation.textContent).toContain('状态检查失败'))
    expect(confirmation.querySelector('input[type="password"]')).toBeNull()
    expect(api.cleanRbFiles).not.toHaveBeenCalled()
    button('重试验证', confirmation).click()
    await vi.waitFor(() => expect(confirmation.querySelector('input[type="password"]')).not.toBeNull())
    expect(api.cleanRbFiles).not.toHaveBeenCalled()
  })

  it('使用当前新版密钥状态，不因列表旧 rb_pass 标记而阻止验证', async () => {
    api.getRbList.mockResolvedValue({ ...response(), rb_pass: 0 })
    mount()
    await vi.waitFor(() => expect(row('旅行笔记.txt')).toBeDefined())
    await select('旅行笔记.txt')
    button('彻底删除').click()
    await dialog()
    await verification()
    expect(document.querySelector('input[aria-label="安全密钥"]')).not.toBeNull()
    expect(api.cleanRbFiles).not.toHaveBeenCalled()
  })

  it('密钥输入框回车仅提交一次，输入法组合按键不提交', async () => {
    const root = mount()
    await vi.waitFor(() => expect(row('旅行笔记.txt')).toBeDefined())
    await select('旅行笔记.txt')
    button('彻底删除').click()
    await dialog()
    await password('012345')
    const input = document.querySelector<HTMLInputElement>('input[aria-label="安全密钥"]')!
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true }))
    expect(api.cleanRbFiles).not.toHaveBeenCalled()
    api.cleanRbFiles.mockResolvedValue({ state: true })
    api.getRbList.mockResolvedValue(response(files.slice(1)))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, repeat: true }))
    await vi.waitFor(() => expect(root.textContent).not.toContain('旅行笔记.txt'))
    expect(api.cleanRbFiles).toHaveBeenCalledOnce()
    expect(api.cleanRbFiles).toHaveBeenCalledWith({ 'rid[0]': 'rb-1', 'password': '012345' })
  })

  it('取消状态检查后，迟到的响应不会覆盖下一次验证', async () => {
    let complete!: (value: { state: boolean, data: { is_new: boolean, is_set: boolean } }) => void
    api.getSecurityKeyStatus.mockImplementationOnce(() => new Promise((resolve) => {
      complete = resolve
    }))
    mount()
    await vi.waitFor(() => expect(row('旅行笔记.txt')).toBeDefined())
    await select('旅行笔记.txt')
    button('彻底删除').click()
    const confirmation = await dialog()
    const proceed = button('确定', confirmation)
    proceed.click()
    proceed.click()
    await nextTick()
    expect(api.getSecurityKeyStatus).toHaveBeenCalledOnce()
    expect(button('取消', confirmation).disabled).toBe(false)
    button('取消', confirmation).click()
    await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())
    button('彻底删除').click()
    await dialog()
    await verification()
    complete({ state: true, data: { is_new: false, is_set: true } })
    await nextTick()
    expect(document.querySelector('input[aria-label="安全密钥"]')).not.toBeNull()
    expect(document.body.textContent).not.toContain('安全密钥需要升级')
    expect(api.cleanRbFiles).not.toHaveBeenCalled()
  })

  it('不显示顶部项目计数，并将清空回收站收进更多操作菜单', async () => {
    const root = mount()
    await vi.waitFor(() => expect(row('旅行笔记.txt')).toBeDefined())
    expect(root.textContent).not.toContain('3 项')
    expect(button('刷新回收站', root)).toBeDefined()
    expect(root.querySelector('button[aria-label="清空回收站"]')).toBeNull()
    button('更多操作', root).click()
    await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="更多操作"]')).not.toBeNull())
    const menu = document.querySelector('[role="menu"][aria-label="更多操作"]')!
    expect(menu.getAttribute('data-ui-responsive-menu')).toBe('dropdown')
    expect(button('清空回收站', menu).disabled).toBe(false)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="更多操作"]')).toBeNull())
    const size = root.querySelector<HTMLSelectElement>('select[aria-label="每页数量"]')!
    expect(size).not.toBeNull()
    expect([...size.options].map(option => option.value)).toEqual(['30', '50', '100', '200', '500', '1000'])
    expect(api.getRbList).toHaveBeenCalledWith({ aid: 7, cid: 0, offset: 0, limit: 30, format: 'json' })
  })

  it('紧凑视口下更多操作以底部抽屉展开并可触发清空回收站', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    const root = mount()
    await vi.waitFor(() => expect(row('旅行笔记.txt')).toBeDefined())
    button('更多操作', root).click()
    await vi.waitFor(() => expect(document.querySelector('[data-ui-responsive-menu="drawer"]')).not.toBeNull())
    const menu = document.querySelector('[role="menu"][aria-label="更多操作"]')!
    button('清空回收站', menu).click()
    const confirmation = await dialog()
    expect(confirmation.textContent).toContain('清空回收站')
  })

  it('像 Drive 一样在选择时切换顶部状态与底部操作，退出后恢复分页', async () => {
    api.getRbList.mockResolvedValue(response(files, '31'))
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    expect(root.querySelector('[aria-label="回收站分页"]')).not.toBeNull()
    row('旅行笔记.txt').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
    await nextTick()
    expect(button('退出多选').textContent).toContain('1 项')
    expect(button('还原')).toBeDefined()
    await vi.waitFor(() => expect(root.querySelector('[aria-label="回收站分页"]')).toBeNull())
    expect([...row('旅行笔记.txt').querySelectorAll('button')].map(item => item.getAttribute('aria-label') ?? item.textContent?.trim())).toEqual(['更多操作：旅行笔记.txt'])
    button('全选').click()
    await nextTick()
    expect(button('退出多选').textContent).toContain('2 项')
    expect(checkbox('选择 正在还原的目录').checked).toBe(false)
    button('退出多选').click()
    await nextTick()
    expect(root.querySelector('[aria-label="退出多选"]')).toBeNull()
    expect(root.querySelector('[aria-label="回收站分页"]')).not.toBeNull()
    expect(checkbox('选择 旅行笔记.txt').checked).toBe(false)
  })

  it('沿用 Drive 的 Ctrl/Shift 选择，右键操作当前选择且弹窗中保留选择', async () => {
    api.getRbList.mockResolvedValue(response([...files, { ...files[0]!, id: 'rb-unselected', file_name: '未选择的文件.txt' }]))
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    row('旅行笔记.txt').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
    row('旅行照片').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    await nextTick()
    expect(button('退出多选').textContent).toContain('2 项')
    row('旅行笔记.txt').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 100, clientY: 120 }))
    await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="回收站操作"]')).not.toBeNull())
    const menu = document.querySelector('[role="menu"][aria-label="回收站操作"]')!
    button('还原', menu).click()
    const confirmation = await dialog()
    expect(confirmation.textContent).toContain('将 2 项还原')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true }))
    expect(checkbox('选择 正在还原的目录').checked).toBe(false)
    expect(checkbox('选择 未选择的文件.txt').checked).toBe(false)
    button('取消', confirmation).click()
    await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())
    expect(checkbox('选择 旅行笔记.txt').checked).toBe(true)
    expect(checkbox('选择 旅行照片').checked).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(root.querySelector('[aria-label="退出多选"]')).toBeNull()
  })

  it('保留布局偏好，更多操作不提供每页数量选择', async () => {
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    button('切换布局，当前卡片').click()
    await nextTick()
    expect(button('切换布局，当前列表')).toBeDefined()
    button('更多操作').click()
    await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="更多操作"]')).not.toBeNull())
    expect(document.querySelector('[role="menu"][aria-label="更多操作"] select[aria-label="每页数量"]')).toBeNull()
  })

  it('沿用已保存的每页数量翻页', async () => {
    localStorage.setItem('115Master_file_page_size', '500')
    api.getRbList.mockResolvedValue(response(files, '2000'))
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    expect(api.getRbList).toHaveBeenLastCalledWith({ aid: 7, cid: 0, offset: 0, limit: 500, format: 'json' })
    button('下一页', root).click()
    await vi.waitFor(() => expect(api.getRbList).toHaveBeenLastCalledWith({ aid: 7, cid: 0, offset: 500, limit: 500, format: 'json' }))
    expect(root.querySelector<HTMLSelectElement>('select[aria-label="每页数量"]')?.value).toBe('500')
  })

  it('切换每页数量失败保留当前页，重试成功后回到第一页并保存偏好', async () => {
    api.getRbList.mockResolvedValue(response(files, '90'))
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    button('下一页', root).click()
    await vi.waitFor(() => expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('2'))
    const size = root.querySelector<HTMLSelectElement>('select[aria-label="每页数量"]')!
    expect(size).not.toBeNull()
    api.getRbList.mockRejectedValueOnce(new Error('切换数量失败'))
    size.value = '50'
    size.dispatchEvent(new Event('change', { bubbles: true }))
    await vi.waitFor(() => expect(root.textContent).toContain('切换数量失败'))
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('2')
    expect(root.textContent).toContain('旅行笔记.txt')
    expect(size.value).toBe('30')
    expect(localStorage.getItem('115Master_file_page_size')).toBe('30')

    button('重试', root).click()
    await vi.waitFor(() => expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('1'))
    expect(api.getRbList).toHaveBeenLastCalledWith({ aid: 7, cid: 0, offset: 0, limit: 50, format: 'json' })
    expect(size.value).toBe('50')
    expect(localStorage.getItem('115Master_file_page_size')).toBe('50')
    button('下一页', root).click()
    await vi.waitFor(() => expect(api.getRbList).toHaveBeenLastCalledWith({ aid: 7, cid: 0, offset: 50, limit: 50, format: 'json' }))
  })

  it('翻页请求期间保持分页器可见，请求完成后更新页码', async () => {
    const first = response(files, '90')
    let resolvePage!: (value: typeof first) => void
    api.getRbList.mockResolvedValueOnce(first).mockImplementationOnce(() => new Promise((resolve) => {
      resolvePage = resolve
    }))
    const root = mount()
    await vi.waitFor(() => expect(root.querySelector('[data-ui-pagination]')).not.toBeNull())
    const pagination = root.querySelector('[data-ui-pagination]')!
    button('下一页', root).click()
    await vi.waitFor(() => expect(resolvePage).toBeDefined())
    expect(root.querySelector<HTMLElement>('[data-app-drive-bottom]')?.dataset.appDriveBottom).toBe('pagination')
    expect(root.querySelector('[data-ui-pagination]')).toBe(pagination)
    expect(pagination.closest('fieldset')?.disabled).toBe(true)
    resolvePage(first)
    await vi.waitFor(() => expect(pagination.querySelector('[aria-current="page"]')?.textContent).toBe('2'))
    expect(pagination.closest('fieldset')?.disabled).toBe(false)
  })

  it('其他页面更新每页数量偏好后，重新加载第一页并清除旧选择', async () => {
    localStorage.setItem('115Master_file_page_size', '500')
    api.getRbList.mockResolvedValue(response(files, '2000'))
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    button('下一页', root).click()
    await vi.waitFor(() => expect(api.getRbList).toHaveBeenLastCalledWith({ aid: 7, cid: 0, offset: 500, limit: 500, format: 'json' }))
    await vi.waitFor(() => expect(button('更多操作').disabled).toBe(false))
    await select('旅行笔记.txt')
    localStorage.setItem('115Master_file_page_size', '300')
    window.dispatchEvent(new StorageEvent('storage', { key: '115Master_file_page_size', oldValue: '500', newValue: '300', storageArea: localStorage }))
    await vi.waitFor(() => expect(api.getRbList).toHaveBeenLastCalledWith({ aid: 7, cid: 0, offset: 0, limit: 300, format: 'json' }))
    expect(api.getRbList).toHaveBeenLastCalledWith({ aid: 7, cid: 0, offset: 0, limit: 300, format: 'json' })
    expect(button('上一页', root).disabled).toBe(true)
    expect(checkbox('选择 旅行笔记.txt').checked).toBe(false)
  })

  it('展示文件原位置与还原状态，翻页后展示下一页', async () => {
    api.getRbList.mockResolvedValueOnce(response(files, '31'))
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    expect(root.textContent).toContain('文档')
    expect(root.textContent).toContain('全部文件')
    expect(root.textContent).toContain('还原中')
    expect(root.querySelector('time')?.getAttribute('datetime')).toBe('2026-09-08T00:00:00.000Z')
    expect(api.getRbList).toHaveBeenCalledWith({ aid: 7, cid: 0, offset: 0, limit: 30, format: 'json' })

    api.getRbList.mockResolvedValueOnce(response([{ ...files[0]!, id: 'rb-4', file_name: '下一页.txt' }], '31'))
    button('下一页', root).click()
    await vi.waitFor(() => expect(root.textContent).toContain('下一页.txt'))
    expect(root.textContent).not.toContain('旅行笔记.txt')
    expect(api.getRbList).toHaveBeenLastCalledWith({ aid: 7, cid: 0, offset: 30, limit: 30, format: 'json' })
  })

  it('翻页成功后像 Drive 一样回到列表顶部', async () => {
    api.getRbList.mockResolvedValue(response(files, '60'))
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    vi.mocked(window.scrollTo).mockClear()
    button('下一页').click()
    await vi.waitFor(() => expect(api.getRbList).toHaveBeenLastCalledWith({ aid: 7, cid: 0, offset: 30, limit: 30, format: 'json' }))
    await vi.waitFor(() => expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' }))
  })

  it('全选当前页可操作的项目，确认后批量还原并刷新列表', async () => {
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    expect(checkbox('选择 正在还原的目录').disabled).toBe(true)
    await all()
    await nextTick()
    expect(button('退出多选').textContent).toContain('2 项')
    button('还原').click()
    const confirmation = await dialog()
    expect(confirmation.textContent).toContain('2 项')
    expect(confirmation.textContent).toContain('旅行笔记.txt')
    expect(confirmation.textContent).toContain('旅行照片')
    expect(api.restoreRbFiles).not.toHaveBeenCalled()

    api.restoreRbFiles.mockResolvedValue({ state: true })
    api.getRbList.mockResolvedValue(response([files[2]!]))
    button('确认还原', confirmation).click()
    await vi.waitFor(() => expect(root.textContent).not.toContain('旅行笔记.txt'))
    expect(api.restoreRbFiles).toHaveBeenCalledWith({ 'rid[0]': 'rb-1', 'rid[1]': 'rb-2' })
    expect(root.textContent).toContain('已提交还原 2 项')
    expect(root.querySelector('[aria-label="退出多选"]')).toBeNull()
  })

  it('彻底删除仅发送确认项目的 ID，并校验密钥且保留前导零', async () => {
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    await select('旅行笔记.txt')
    button('彻底删除').click()
    const confirmation = await dialog()
    expect(confirmation.textContent).toContain('旅行笔记.txt')
    expect(confirmation.textContent).not.toContain('旅行照片')
    expect(confirmation.textContent).toContain('无法恢复')
    await verification()
    expect(button('确认彻底删除', confirmation).disabled).toBe(true)
    await password('12345')
    expect(button('确认彻底删除', confirmation).disabled).toBe(true)
    await password('abcdef')
    expect(button('确认彻底删除', confirmation).disabled).toBe(true)
    expect(api.cleanRbFiles).not.toHaveBeenCalled()

    await password('012345')
    api.cleanRbFiles.mockResolvedValue({ state: true })
    api.getRbList.mockResolvedValue(response(files.slice(1)))
    button('确认彻底删除', confirmation).click()
    await vi.waitFor(() => expect(root.textContent).not.toContain('旅行笔记.txt'))
    expect(api.cleanRbFiles).toHaveBeenCalledWith({ 'rid[0]': 'rb-1', 'password': '012345' })
    expect(api.cleanAllRbFiles).not.toHaveBeenCalled()
    expect(root.textContent).toContain('旅行照片')
    expect(root.textContent).not.toContain('已彻底删除 1 项')
  })

  it('清空成功后立即移除当前列表，即使刷新接口暂时返回旧快照', async () => {
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    await globalAction('清空回收站')
    const confirmation = await dialog()
    await password('012345')
    api.cleanAllRbFiles.mockResolvedValue({ state: true })
    api.getRbList.mockResolvedValue(response(files))
    button('确认清空', confirmation).click()
    await vi.waitFor(() => expect(root.textContent).toContain('回收站为空'))
    expect(root.querySelector('[aria-label="回收站文件"]')).toBeNull()
  })

  it.each([
    { name: '空数组', data: [] },
    { name: '空对象', data: {} },
    { name: '空值', data: null },
    { name: '缺失列表', data: undefined },
  ])('清空明确作用于全部页面，返回$name后仍显示完整空状态', async ({ data }) => {
    api.getRbList.mockResolvedValue(response(files, '257'))
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    await globalAction('清空回收站')
    const confirmation = await dialog()
    expect(confirmation.textContent).toContain('全部 257 项')
    expect(confirmation.textContent).toContain('包括其他页面')
    expect(confirmation.textContent).toContain('无法恢复')
    await password('012345')
    api.cleanAllRbFiles.mockResolvedValue({ state: true })
    api.getRbList.mockResolvedValue({ ...response([]), data })
    button('确认清空', confirmation).click()
    await vi.waitFor(() => expect(root.textContent).toContain('回收站为空'))
    expect(root.querySelector('h1')?.textContent).toBe('回收站')
    expect(button('刷新回收站', root).disabled).toBe(false)
    expect(api.cleanAllRbFiles).toHaveBeenCalledWith({ password: '012345' })
    expect(api.cleanRbFiles).not.toHaveBeenCalled()
    button('更多操作').click()
    await vi.waitFor(() => expect(button('清空回收站').disabled).toBe(true))
  })

  it('直接进入空回收站时兼容真实响应缺失 data，且刷新后仍可查看文件', async () => {
    api.getRbList.mockResolvedValueOnce({ count: '0', rb_pass: 0, state: true, error: '', offset: 0, page_size: 115, order: 'dtime', is_asc: 0 })
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('回收站为空'))
    expect(root.querySelector('h1')?.textContent).toBe('回收站')
    expect(root.textContent).not.toContain('0 项')
    expect(root.querySelector('button[aria-label="清空回收站"]')).toBeNull()
    button('更多操作', root).click()
    await vi.waitFor(() => expect(button('清空回收站').disabled).toBe(true))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="更多操作"]')).toBeNull())
    button('刷新回收站', root).click()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    expect(root.textContent).not.toContain('回收站为空')
  })

  it('末页最后一项还原后回到仍有文件的上一页', async () => {
    api.getRbList.mockResolvedValueOnce(response(files, '31'))
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    api.getRbList.mockResolvedValueOnce(response([{ ...files[0]!, id: 'rb-last', file_name: '末页文件.txt' }], '31'))
    button('下一页').click()
    await vi.waitFor(() => expect(root.textContent).toContain('末页文件.txt'))
    await select('末页文件.txt')
    button('还原').click()
    const confirmation = await dialog()
    api.restoreRbFiles.mockResolvedValue({ state: true })
    api.getRbList.mockResolvedValueOnce(response([], '30')).mockResolvedValue(response(files, '30'))
    button('确认还原', confirmation).click()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    expect(root.textContent).not.toContain('回收站为空')
    expect(api.getRbList).toHaveBeenLastCalledWith({ aid: 7, cid: 0, offset: 0, limit: 30, format: 'json' })
    expect(button('下一页', root).disabled).toBe(true)
    expect(root.querySelector('select[aria-label="每页数量"]')).not.toBeNull()
  })

  it('翻页失败后仍可选择当前列表，重试继续请求目标页', async () => {
    api.getRbList.mockResolvedValueOnce(response(files, '31'))
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    api.getRbList.mockRejectedValueOnce(new Error('网络断开'))
    button('下一页').click()
    await vi.waitFor(() => expect(root.textContent).toContain('网络断开'))
    await select('旅行笔记.txt')
    expect(root.textContent).toContain('旅行笔记.txt')
    expect(checkbox('选择 旅行笔记.txt').checked).toBe(true)
    api.getRbList.mockImplementation(async (params: { offset: number }) => params.offset === 30
      ? response([{ ...files[0]!, id: 'rb-next', file_name: '下一页文件.txt' }], '31')
      : response(files, '31'))
    button('重试').click()
    await vi.waitFor(() => expect(root.textContent).toContain('下一页文件.txt'))
    expect(root.textContent).not.toContain('旅行笔记.txt')
    expect(root.querySelector('[aria-label="退出多选"]')).toBeNull()
  })

  it.each(['card', 'list'] as const)('初次加载%s视图时显示对应布局的占位骨架，加载完成后替换为文件列表', async (view) => {
    localStorage.setItem('115Master_drive_view_type', view)
    let finish!: (value: ReturnType<typeof response>) => void
    api.getRbList.mockImplementationOnce(() => new Promise<ReturnType<typeof response>>((resolve) => {
      finish = resolve
    }))
    const root = mount()
    const section = root.querySelector('section[aria-label="回收站"]')!
    expect(section.getAttribute('aria-busy')).toBe('true')
    const status = root.querySelector('[role="status"]')
    expect(status?.textContent).toContain('正在加载回收站')
    const skeletons = root.querySelectorAll('[data-ui-skeleton]')
    expect(skeletons.length).toBeGreaterThan(0)
    expect([...skeletons].every(node => node.getAttribute('aria-hidden') === 'true')).toBe(true)
    if (view === 'card') {
      expect(status?.querySelector('.grid')?.children).toHaveLength(8)
      expect(status?.querySelectorAll('[data-ui-skeleton].aspect-video')).toHaveLength(8)
    }
    else {
      expect(status?.querySelector('.grid')).toBeNull()
      expect(status?.querySelectorAll('[data-ui-skeleton].size-14')).toHaveLength(6)
    }
    expect(root.querySelector('ul[aria-label="回收站文件"]')).toBeNull()
    expect(root.textContent).not.toContain('回收站为空')

    finish(response())
    await vi.waitFor(() => expect(row('旅行笔记.txt')).toBeDefined())
    expect(section.getAttribute('aria-busy')).toBe('false')
    expect(root.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
  })

  it('初次加载失败不显示空回收站，重试后可以查看文件', async () => {
    api.getRbList.mockResolvedValueOnce({ state: false, message: '暂时无法读取回收站' })
    const root = mount()
    expect(root.textContent).toContain('正在加载回收站')
    await vi.waitFor(() => expect(root.textContent).toContain('暂时无法读取回收站'))
    expect(root.textContent).not.toContain('回收站为空')
    button('重试').click()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
  })

  it.each(['还原', '彻底删除', '清空回收站'])('取消%s后保留选择与数据，并清除已输入的密钥', async (action) => {
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    if (action !== '清空回收站')
      await select('旅行笔记.txt')
    await act(action)
    const confirmation = await dialog()
    if (action !== '还原')
      await password('012345')
    button('取消', confirmation).click()
    await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())
    expect(checkbox('选择 旅行笔记.txt').checked).toBe(action !== '清空回收站')
    expect(root.textContent).toContain('旅行照片')
    expect(api.restoreRbFiles).not.toHaveBeenCalled()
    expect(api.cleanRbFiles).not.toHaveBeenCalled()
    expect(api.cleanAllRbFiles).not.toHaveBeenCalled()
    await act(action)
    await dialog()
    if (action !== '还原') {
      await verification()
      expect(document.querySelector<HTMLInputElement>('input[aria-label="安全密钥"]')?.value).toBe('')
    }
  })

  it.each(['state', 'throw'])('批量删除发生 %s 失败时保留数据和选择，可在原弹窗重试', async (failure) => {
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    await all()
    await nextTick()
    button('彻底删除').click()
    const confirmation = await dialog()
    await password('012345')
    if (failure === 'state')
      api.cleanRbFiles.mockResolvedValueOnce({ state: false, message: '安全密钥错误' })
    if (failure === 'throw')
      api.cleanRbFiles.mockRejectedValueOnce(new Error('网络断开'))
    button('确认彻底删除', confirmation).click()
    await vi.waitFor(() => expect(confirmation.querySelector('[role="alert"]')?.textContent).toBe(failure === 'state' ? '安全密钥错误' : '网络断开'))
    expect(root.textContent).toContain('旅行笔记.txt')
    expect(checkbox('选择 旅行笔记.txt').checked).toBe(true)
    expect(checkbox('选择 旅行照片').checked).toBe(true)
    expect(root.textContent).not.toContain('已彻底删除')
    api.cleanRbFiles.mockResolvedValue({ state: true })
    api.getRbList.mockResolvedValue(response([files[2]!]))
    button('确认彻底删除', confirmation).click()
    await vi.waitFor(() => expect(root.textContent).not.toContain('旅行笔记.txt'))
    expect(api.cleanRbFiles).toHaveBeenLastCalledWith({ 'rid[0]': 'rb-1', 'rid[1]': 'rb-2', 'password': '012345' })
    expect(api.cleanAllRbFiles).not.toHaveBeenCalled()
  })

  it.each(['彻底删除 旅行笔记.txt', '清空回收站'])('未设置密钥时阻止%s并提供安全设置入口', async (action) => {
    api.getRbList.mockResolvedValue({ ...response(), rb_pass: 0 })
    api.getSecurityKeyStatus.mockResolvedValue({ state: true, data: { is_new: false, is_set: false } })
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    await act(action)
    const confirmation = await dialog()
    button(action === '清空回收站' ? '继续验证' : '确定', confirmation).click()
    await vi.waitFor(() => expect(confirmation.textContent).toContain('尚未设置安全密钥'))
    expect(confirmation.querySelector('input[type="password"]')).toBeNull()
    expect(confirmation.textContent).not.toContain(action === '清空回收站' ? '确认清空' : '确认彻底删除')
    expect(confirmation.querySelector('a')?.getAttribute('href')).toBe('https://115.com/?nav=safe&child=user&mode=my_set&type=superpwd')
    expect(api.cleanRbFiles).not.toHaveBeenCalled()
    expect(api.cleanAllRbFiles).not.toHaveBeenCalled()
  })

  it('还原提交期间禁用重复提交和取消，成功后只刷新列表', async () => {
    let complete!: (value: { state: boolean }) => void
    api.restoreRbFiles.mockImplementation(() => new Promise((resolve) => {
      complete = resolve
    }))
    const root = mount()
    await vi.waitFor(() => expect(root.textContent).toContain('旅行笔记.txt'))
    await select('旅行笔记.txt')
    button('还原').click()
    const confirmation = await dialog()
    button('确认还原', confirmation).click()
    button('确认还原', confirmation).click()
    await nextTick()
    expect(button('确认还原', confirmation).disabled).toBe(true)
    expect(button('取消', confirmation).disabled).toBe(true)
    expect(checkbox('选择 旅行笔记.txt').disabled).toBe(true)
    expect(api.restoreRbFiles).toHaveBeenCalledOnce()
    api.getRbList.mockRejectedValueOnce(new Error('刷新失败'))
    complete({ state: true })
    await vi.waitFor(() => expect(root.textContent).toContain('刷新失败'))
    expect(root.textContent).toContain('已提交还原 1 项')
    api.getRbList.mockResolvedValue(response(files.slice(1)))
    button('重试').click()
    await vi.waitFor(() => expect(root.textContent).not.toContain('旅行笔记.txt'))
    expect(api.restoreRbFiles).toHaveBeenCalledOnce()
  })

  it('单条目的更多操作入口打开菜单、选中该项并可触发还原或彻底删除', async () => {
    mount()
    await vi.waitFor(() => expect(row('旅行笔记.txt')).toBeDefined())
    const trigger = button('更多操作：旅行笔记.txt', row('旅行笔记.txt'))
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    trigger.click()
    await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="回收站操作"]')).not.toBeNull())
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(checkbox('选择 旅行笔记.txt').checked).toBe(true)

    const menu = document.querySelector('[role="menu"][aria-label="回收站操作"]')!
    button('还原', menu).click()
    const restoreDialog = await dialog()
    expect(restoreDialog.textContent).toContain('将 1 项还原')
    expect(restoreDialog.textContent).toContain('旅行笔记.txt')
    button('取消', restoreDialog).click()
    await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())

    trigger.click()
    await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="回收站操作"]')).not.toBeNull())
    button('彻底删除', document.querySelector('[role="menu"][aria-label="回收站操作"]')!).click()
    const deleteDialog = await dialog()
    expect(deleteDialog.textContent).toContain('将彻底删除 1 项')
    expect(deleteDialog.textContent).toContain('旅行笔记.txt')
  })

  it('还原中的条目不提供更多操作入口且禁用复选框', async () => {
    mount()
    await vi.waitFor(() => expect(row('正在还原的目录')).toBeDefined())
    const restoringRow = row('正在还原的目录')
    expect(restoringRow.querySelector('button[aria-label^="更多操作"]')).toBeNull()
    expect(checkbox('选择 正在还原的目录').disabled).toBe(true)
    expect(checkbox('选择 正在还原的目录').tabIndex).toBe(-1)
  })

  it('桌面端列表预留悬停选择空间，卡片与列表条目同步外观与选择状态属性', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('hover: hover') || query.includes('min-width') || query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    localStorage.setItem('115Master_drive_view_type', 'list')
    mount()
    await vi.waitFor(() => expect(row('旅行笔记.txt')).toBeDefined())

    const first = row('旅行笔记.txt')
    const second = row('旅行照片')
    expect(first.dataset.viewType).toBe('list')
    expect(first.dataset.stripe).toBe('odd')
    expect(second.dataset.stripe).toBe('even')
    expect(first.dataset.selectionSpace).toBe('true')
    expect(first.dataset.selectMode).toBe('false')
    expect(first.dataset.checked).toBe('false')

    await select('旅行笔记.txt')
    expect(first.dataset.selectMode).toBe('true')
    expect(first.dataset.checked).toBe('true')
    expect(second.dataset.selectMode).toBe('true')
    expect(second.dataset.checked).toBe('false')

    button('退出多选').click()
    await nextTick()
    button('切换布局，当前列表').click()
    await nextTick()
    const cardFirst = row('旅行笔记.txt')
    expect(cardFirst.dataset.viewType).toBe('card')
    expect(cardFirst.dataset.selectionSpace).toBeUndefined()
  })

  it('带有缩略图链接的回收站条目渲染图片预览', async () => {
    api.getRbList.mockResolvedValueOnce(response([
      { ...files[0]!, id: 'rb-img', file_name: '海边.jpg', ico: 'jpg', u: 'https://example.test/thumb.jpg' },
    ]))
    mount()
    await vi.waitFor(() => expect(row('海边.jpg')).toBeDefined())
    await vi.waitFor(() => expect(row('海边.jpg').querySelector<HTMLImageElement>('img')?.getAttribute('src')).toBe('https://example.test/thumb.jpg'))
  })

  it('空白区域右键打开回收站列表菜单并支持刷新与全选', async () => {
    const root = mount()
    await vi.waitFor(() => expect(row('旅行笔记.txt')).toBeDefined())
    const listContainer = root.querySelector<HTMLElement>('[role="list"][aria-label="回收站文件"]')!
    listContainer.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 90 }))
    await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="回收站列表操作"]')).not.toBeNull())

    const blankMenu = document.querySelector('[role="menu"][aria-label="回收站列表操作"]')!
    button('全选', blankMenu).click()
    await nextTick()
    expect(button('退出多选').textContent).toContain('2 项')
    expect(checkbox('选择 旅行笔记.txt').checked).toBe(true)
    expect(checkbox('选择 旅行照片').checked).toBe(true)

    api.getRbList.mockClear()
    listContainer.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 90 }))
    await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="回收站列表操作"]')).not.toBeNull())
    button('刷新', document.querySelector('[role="menu"][aria-label="回收站列表操作"]')!).click()
    await vi.waitFor(() => expect(api.getRbList).toHaveBeenCalledOnce())
  })
})
