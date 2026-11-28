// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import {
  batch,
  button,
  checkbox,
  dialog,
  files,
  globalAction,
  mount,
  password,
  response,
  row,
  select,
  setBottom,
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

describe('回收站页面：列表加载与分页', () => {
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
    setBottom(500)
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
    setBottom(500)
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
    setBottom(500)
    window.dispatchEvent(new Event('scroll'))
    expect(api.getRbList).toHaveBeenCalledTimes(2)
    expect(row('文件1.txt')).toBeDefined()
    setBottom(10000)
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
    setBottom(500)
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
    setBottom(500)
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
    setBottom(500)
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
    setBottom(500)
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
})
