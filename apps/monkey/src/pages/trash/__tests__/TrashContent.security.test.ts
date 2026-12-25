// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import {
  act,
  all,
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
  setupTrashContentHooks,
  verification,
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

describe('回收站页面：安全校验与删除清空', () => {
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
    { is_set: true, message: '请先在 115 升级安全密钥', url: 'https://115.com/?nav=safe&mode=my_set&open=forgot_superpwd' },
    { is_set: false, message: '请先在 115 设置安全密钥', url: 'https://115.com/?nav=safe&child=user&mode=my_set&type=superpwd' },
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
    button('已完成，刷新状态', confirmation).click()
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
    await vi.waitFor(() => expect(confirmation.textContent).toContain('请先在 115 升级安全密钥'))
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
    expect(document.body.textContent).not.toContain('请先在 115 升级安全密钥')
    expect(api.cleanRbFiles).not.toHaveBeenCalled()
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
    expect(confirmation.textContent).toContain('清空回收站的全部')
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
    await vi.waitFor(() => expect(confirmation.textContent).toContain('请先在 115 设置安全密钥'))
    expect(confirmation.querySelector('input[type="password"]')).toBeNull()
    expect(confirmation.textContent).not.toContain(action === '清空回收站' ? '确认清空' : '确认彻底删除')
    expect(confirmation.querySelector('a')?.getAttribute('href')).toBe('https://115.com/?nav=safe&child=user&mode=my_set&type=superpwd')
    expect(api.cleanRbFiles).not.toHaveBeenCalled()
    expect(api.cleanAllRbFiles).not.toHaveBeenCalled()
  })
})
