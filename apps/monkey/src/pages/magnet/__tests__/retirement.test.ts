// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://115.com/"}

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const unregister = vi.fn()
const register = vi.fn()
const key = '115Master_magnet_retirement_v1'
const relay = '/web/lixian/master/magnet/'

async function visit(path = '/') {
  history.replaceState(null, '', path)
  vi.resetModules()
  return (await import('../index')).retiredMagnetPage
}

beforeEach(() => {
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('navigator', { unregisterProtocolHandler: unregister, registerProtocolHandler: register })
  localStorage.clear()
  sessionStorage.clear()
})

afterEach(() => {
  expect(register).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  unregister.mockReset()
  document.body.replaceChildren()
})

it('无历史标记也按发布版原模板尝试一次，复访仍清理旧任务，不改用户设置', async () => {
  const settings = '{"player":{"showMagnetDownload":false}}'
  localStorage.setItem('115Master_user_settings', settings)
  expect(await visit()).toBe(false)
  expect(localStorage.getItem(key)).toBe('attempted')
  sessionStorage.setItem('magnetTask', 'sample')
  await visit('/?ct=file')
  await visit('/storage')
  expect(unregister).toHaveBeenCalledExactlyOnceWith('magnet', '/web/lixian/master/magnet/?url=%s')
  expect(sessionStorage.getItem('magnetTask')).toBeNull()
  expect(localStorage.getItem('115Master_user_settings')).toBe(settings)
})

it('嵌入、不安全或来源不匹配时不消耗首次机会', async () => {
  vi.stubGlobal('top', {})
  await visit()
  vi.stubGlobal('top', window)
  vi.stubGlobal('isSecureContext', false)
  await visit()
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('origin', 'null')
  await visit()
  expect(localStorage.getItem(key)).toBeNull()
  expect(unregister).not.toHaveBeenCalled()
  vi.stubGlobal('origin', location.origin)
  await visit()
  expect(unregister).toHaveBeenCalledOnce()
})

it('缺少接口不标记完成，接口恢复后重试', async () => {
  vi.stubGlobal('navigator', {})
  await visit()
  expect(localStorage.getItem(key)).toBeNull()
  vi.stubGlobal('navigator', { unregisterProtocolHandler: unregister })
  await visit()
  expect(unregister).toHaveBeenCalledOnce()
})

it('同步异常及异步拒绝都只有限重试', async () => {
  unregister.mockImplementationOnce(() => {
    throw new DOMException('blocked', 'SecurityError')
  })
    .mockRejectedValue(new Error('denied'))
  for (let i = 0; i < 5; i++)
    expect(await visit()).toBe(false)
  expect(unregister).toHaveBeenCalledTimes(3)
  expect(localStorage.getItem(key)).toBe('3')
})

it('短暂异常后可再次尝试，正常返回后停止', async () => {
  unregister.mockRejectedValueOnce(new Error('denied'))
  await visit()
  await visit()
  await visit()
  expect(unregister).toHaveBeenCalledTimes(2)
  expect(localStorage.getItem(key)).toBe('attempted')
})

it('本地存储被禁用时使用会话去重，两者均不可用也不阻塞', async () => {
  vi.stubGlobal('localStorage', undefined)
  await visit()
  await visit()
  expect(unregister).toHaveBeenCalledOnce()
  vi.stubGlobal('sessionStorage', undefined)
  expect(await visit()).toBe(false)
  expect(unregister).toHaveBeenCalledTimes(2)
})

it.each([
  `${relay}?url=sample#fragment`,
  '/web/lixian/master/#/?offline_url=sample&dn=test',
  '/web/lixian/master/#/drive/0?offline_url=sample',
])('旧入口 %s 只显示移除和恢复指引，清理参数且不转发', async (path) => {
  const open = vi.spyOn(window, 'open')
  const back = vi.spyOn(history, 'back')
  expect(await visit(path)).toBe(true)
  expect(location.href).toBe(`https://115.com${relay}`)
  expect(document.body.textContent).not.toContain('sample')
  expect(document.body.textContent).toContain('chrome://settings/handlers')
  expect(document.querySelector('a')?.href).toBe('https://115.com/web/lixian/master/#/drive')
  expect(open).not.toHaveBeenCalled()
  expect(back).not.toHaveBeenCalled()
})

it('无法改写地址栏时保留安全出口', async () => {
  history.replaceState(null, '', `${relay}?url=sample`)
  vi.spyOn(history, 'replaceState').mockImplementation(() => {
    throw new Error('blocked')
  })
  vi.resetModules()
  expect((await import('../index')).retiredMagnetPage).toBe(true)
  expect(document.querySelector('a')?.rel).toBe('noreferrer')
  expect(document.body.textContent).not.toContain('sample')
})
