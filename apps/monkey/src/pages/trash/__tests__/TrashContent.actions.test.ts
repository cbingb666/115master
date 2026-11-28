// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import {
  all,
  button,
  checkbox,
  dialog,
  files,
  mount,
  response,
  row,
  select,
  setupTrashContentHooks,
} from './trashContentHarness'

const api = vi.hoisted(() => ({
  getRbList: vi.fn(),
  restoreRbFiles: vi.fn(),
  cleanRbFiles: vi.fn(),
  cleanAllRbFiles: vi.fn(),
  getSecurityKeyStatus: vi.fn(),
}))

vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: api, user: { getSecurityKeyStatus: api.getSecurityKeyStatus } } }))

setupTrashContentHooks(api)

describe('回收站页面：选择、菜单与还原交互', () => {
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
