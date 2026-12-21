// @vitest-environment jsdom

import type { createHostThePornDBClient } from '@/adapters/movieSource/clients'
import type { ThePornDBConfig } from '@/preferences/thePornDB'
import { PopupHost } from '@115master/ui'
import { findByRole, findByText, fireEvent, getByLabelText, getByRole, getByText, queryByRole } from '@testing-library/dom'
import * as gm from 'vite-plugin-monkey/dist/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import GM_VALUE_KEY from '@/constants/gm.value.key'
import { readThePornDB, watchThePornDB } from '@/preferences/thePornDB'
import ThePornDBPreferences from '../ThePornDBPreferences'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn<(config: ThePornDBConfig) => Pick<ReturnType<typeof createHostThePornDBClient>, 'testConnection'>>(),
  testConnection: vi.fn<ReturnType<typeof createHostThePornDBClient>['testConnection']>(),
}))

vi.mock('@/adapters/movieSource/clients', () => ({ createHostThePornDBClient: mocks.createClient }))

const storageKey = GM_VALUE_KEY.THEPORNDB_API_KEY
const apiKey = 'example-theporndb-key'
const apps: ReturnType<typeof createApp>[] = []

function mount() {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(PopupHost, null, { default: () => h(ThePornDBPreferences) }) })
  app.mount(root)
  apps.push(app)
  return root
}

function unmount() {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
}

function keyField(root: HTMLElement) {
  return getByLabelText<HTMLInputElement>(root, 'API Key')
}

function edit(root: HTMLElement, value: string) {
  fireEvent.input(keyField(root), { target: { value } })
  return nextTick()
}

function click(root: HTMLElement, name: string) {
  getByRole(root, 'button', { name }).click()
  return nextTick()
}

function storeKey(value: string) {
  gm.GM_setValue(storageKey, value)
}

beforeEach(() => {
  mocks.testConnection.mockResolvedValue('connected')
  mocks.createClient.mockReturnValue({ testConnection: mocks.testConnection })
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
})

afterEach(() => {
  unmount()
  vi.resetAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  storeKey('')
  localStorage.clear()
})

it('帮助链接指向个人访问令牌页面，未设置时不发起连接', async () => {
  const root = mount()
  expect(getByText(root, '未设置 API Key。')).toBeTruthy()
  expect(mocks.testConnection).not.toHaveBeenCalled()

  const help = '如何获取 ThePornDB API Key'
  await click(root, help)
  const panel = await findByRole(document.body, 'dialog', { name: help })
  expect(getByRole(panel, 'link', { name: 'API Tokens' }).getAttribute('href')).toBe('https://theporndb.net/user/api-tokens')
  expect(panel.textContent).toContain('创建只读权限的个人访问令牌')
  expect(readThePornDB()?.apiKey).toBe('')
})

it('回填时默认遮罩密钥，可切换显隐并保存或清空', async () => {
  vi.stubEnv('THEPORNDB_API_KEY', 'example-dev-key')
  const root = mount()
  expect(keyField(root).value).toBe('example-dev-key')
  await edit(root, ` ${apiKey} `)
  expect(keyField(root).type).toBe('password')
  await click(root, '显示 API Key')
  expect(keyField(root).type).toBe('text')
  expect(readThePornDB()?.apiKey).toBe('')
  await click(root, '隐藏 API Key')
  expect(keyField(root).type).toBe('password')

  await click(root, '保存')
  expect(readThePornDB()).toEqual({ apiKey })
  expect(getByRole(root, 'status').textContent).toBe('ThePornDB 配置已保存。')

  unmount()
  const reopened = mount()
  const status = await findByText(reopened, '已连接')
  expect(status.getAttribute('role')).toBe('status')
  expect(status.parentElement?.contains(getByRole(reopened, 'button', { name: '测试连接' }))).toBe(true)
  expect(keyField(reopened).value).toBe('')
  expect(keyField(reopened).placeholder).toContain('••')
  expect(localStorage.length).toBe(0)
  await click(reopened, '显示 API Key')
  expect(keyField(reopened).value).toBe(apiKey)
  await click(reopened, '隐藏 API Key')
  expect(keyField(reopened).type).toBe('password')
  expect(reopened.innerHTML).not.toContain(apiKey)
  await click(reopened, '清除 API Key')
  expect(readThePornDB()).toEqual({ apiKey })
  await click(reopened, '保存')
  expect(readThePornDB()).toEqual({ apiKey: '' })
  expect(keyField(reopened).value).toBe('example-dev-key')
})

it('同时存在另一个标签页的更新时，保留该密钥并重新遮罩', async () => {
  const root = mount()
  await edit(root, apiKey)
  await click(root, '显示 API Key')
  storeKey('example-theporndb-rotated')

  await click(root, '保存')

  expect(getByRole(root, 'alert').textContent).toContain('请重新编辑')
  expect(readThePornDB()).toEqual({ apiKey: 'example-theporndb-rotated' })
  expect(keyField(root).value).toBe('')
  expect(keyField(root).placeholder).toContain('••')
  expect(keyField(root).type).toBe('password')
})

it('保存失败后保留输入，重试可以保存', async () => {
  const root = mount()
  vi.spyOn(gm, 'GM_setValue').mockImplementationOnce(() => {
    throw new Error(apiKey)
  })
  await edit(root, apiKey)

  await click(root, '保存')
  expect(getByRole(root, 'alert').textContent).toBe('无法保存 ThePornDB 配置，请重试。')
  expect(root.innerHTML).not.toContain(apiKey)
  expect(keyField(root).value).toBe(apiKey)
  expect(readThePornDB()?.apiKey).toBe('')

  await click(root, '保存')
  expect(readThePornDB()).toEqual({ apiKey })
})

it('测试未保存的 API Key，编辑和关闭表单会取消请求', async () => {
  let resolve!: (result: 'connected') => void
  mocks.testConnection.mockReturnValue(new Promise(result => resolve = result))
  const root = mount()
  await click(root, '测试连接')
  expect(getByRole(root, 'alert').textContent).toBe('请先填写 API Key。')
  expect(mocks.testConnection).not.toHaveBeenCalled()

  await edit(root, ` ${apiKey} `)
  await click(root, '测试连接')
  expect(mocks.createClient).toHaveBeenLastCalledWith({ apiKey })
  expect(getByRole(root, 'status').textContent).toBe('检测中')
  expect(readThePornDB()?.apiKey).toBe('')
  const [[first]] = mocks.testConnection.mock.calls

  await edit(root, 'example-theporndb-replacement')
  expect(first.aborted).toBe(true)
  resolve('connected')
  await nextTick()
  expect(queryByRole(root, 'status')).toBeNull()

  mocks.testConnection.mockReturnValue(new Promise(() => {}))
  await click(root, '测试连接')
  const [, [second]] = mocks.testConnection.mock.calls
  unmount()
  expect(second.aborted).toBe(true)
})

it.each([
  ['unauthorized', '身份验证失败'],
  ['invalid', 'ThePornDB 响应异常'],
  ['unreachable', '无法连接到 ThePornDB'],
] as const)('对 %s 显示原因', async (result, message) => {
  mocks.testConnection.mockResolvedValue(result)
  storeKey(apiKey)
  const root = mount()

  expect((await findByRole(root, 'alert')).textContent).toContain(message)
  expect(root.innerHTML).not.toContain(apiKey)
})

it('仅从用户脚本存储同步令牌，忽略页面存储，卸载后停止同步', () => {
  localStorage.setItem('115Master_user_settings', JSON.stringify({ thePornDB: { apiKey: 'page-key' } }))
  expect(readThePornDB()?.apiKey).toBe('')
  const update = vi.fn()
  const stop = watchThePornDB(update)
  storeKey(apiKey)
  expect(update).toHaveBeenCalledExactlyOnceWith({ apiKey })
  stop()
  storeKey('')
  expect(update).toHaveBeenCalledOnce()
})
