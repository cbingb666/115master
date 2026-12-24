// @vitest-environment jsdom

import type { createHostThePornDBClient } from '@/adapters/movieSource/clients'
import type { ThePornDBConfig } from '@/preferences/thePornDB'
import { PopupHost } from '@115master/ui'
import { findByRole, fireEvent, getByLabelText, getByRole, queryByRole } from '@testing-library/dom'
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

function openForm(root: HTMLElement) {
  const button = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find(candidate => ['填写 Key', '管理'].includes(candidate.textContent?.trim() ?? ''))
  expect(button).toBeTruthy()
  button!.click()
  return nextTick()
}

function save(root: HTMLElement) {
  const button = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find(candidate => candidate.type === 'submit')!
  button.click()
  return nextTick()
}

function storeKey(value: string) {
  gm.GM_setValue(storageKey, value)
}

function getByTextContent(root: HTMLElement, text: string) {
  const matches = [...root.querySelectorAll<HTMLElement>('[role="status"], span, p')].filter(el => el.textContent?.trim() === text)
  expect(matches.length, `text "${text}"`).toBeGreaterThan(0)
  return matches[0]!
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

it('默认收起，未设置时不发起连接；展开后可打开帮助链接且不写入配置', async () => {
  const root = mount()
  expect(getByTextContent(root, '未配置')).toBeTruthy()
  expect(queryByRole(root, 'button', { name: '保存并连接' })).toBeNull()
  expect(mocks.testConnection).not.toHaveBeenCalled()

  await openForm(root)
  expect(getByTextContent(root, '未设置 API Key。')).toBeTruthy()
  const help = '如何获取 ThePornDB API Key'
  getByRole(root, 'button', { name: help }).click()
  const panel = await findByRole(document.body, 'dialog', { name: help })
  expect(getByRole(panel, 'link', { name: 'API Tokens' }).getAttribute('href')).toBe('https://theporndb.net/user/api-tokens')
  expect(panel.textContent).toContain('创建只读权限的个人访问令牌')
  expect(readThePornDB()?.apiKey).toBe('')
})

it('开发密钥仅在展开表单中预填，可切换显隐并保存或移除', async () => {
  vi.stubEnv('THEPORNDB_API_KEY', 'example-dev-key')
  const root = mount()
  await openForm(root)
  expect(keyField(root).value).toBe('example-dev-key')
  expect(keyField(root).type).toBe('password')
  await edit(root, ` ${apiKey} `)
  getByRole(root, 'button', { name: '显示 API Key' }).click()
  await nextTick()
  expect(keyField(root).type).toBe('text')
  expect(readThePornDB()?.apiKey).toBe('')
  getByRole(root, 'button', { name: '隐藏 API Key' }).click()
  await nextTick()
  expect(keyField(root).type).toBe('password')

  await save(root)
  await vi.waitFor(() => expect(mocks.testConnection).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(getByRole(root, 'button', { name: '管理' })).toBeTruthy())
  expect(readThePornDB()).toEqual({ apiKey })
  expect(getByTextContent(root, '已连接')).toBeTruthy()

  unmount()
  const reopened = mount()
  await vi.waitFor(() => expect(mocks.testConnection).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect(getByTextContent(reopened, '已连接')).toBeTruthy())
  await openForm(reopened)
  expect(keyField(reopened).value).toBe(apiKey)
  expect(keyField(reopened).type).toBe('password')
  expect(keyField(reopened).placeholder).toContain('••')
  expect(reopened.innerHTML).not.toContain(apiKey)

  storeKey(apiKey)
  mocks.testConnection.mockResolvedValueOnce('connected')
  getByRole(reopened, 'button', { name: '移除 Key' }).click()
  await vi.waitFor(() => expect(readThePornDB()).toEqual({ apiKey: '' }))
  await vi.waitFor(() => expect(getByRole(reopened, 'button', { name: '填写 Key' })).toBeTruthy())
})

it('保存后自动连接期间显示连接中，完成后收起', async () => {
  let resolve!: (result: 'connected') => void
  mocks.testConnection.mockReturnValue(new Promise(result => resolve = result))
  const root = mount()
  await openForm(root)
  await edit(root, apiKey)
  await save(root)

  expect(getByTextContent(root, '连接中…')).toBeTruthy()
  const submit = [...root.querySelectorAll<HTMLButtonElement>('button')].find(button => button.type === 'submit')!
  expect(submit.disabled).toBe(true)
  expect(submit.textContent).toContain('连接中…')
  expect(readThePornDB()).toEqual({ apiKey })

  resolve('connected')
  await vi.waitFor(() => expect(getByRole(root, 'button', { name: '管理' })).toBeTruthy())
  expect(queryByRole(root, 'button', { name: '保存' })).toBeNull()
})

it('同时存在另一个标签页的更新时，保留该密钥并提示重新编辑', async () => {
  const root = mount()
  await openForm(root)
  await edit(root, apiKey)
  storeKey('example-theporndb-rotated')

  await save(root)

  expect(getByRole(root, 'alert').textContent).toContain('请重新编辑')
  expect(readThePornDB()).toEqual({ apiKey: 'example-theporndb-rotated' })
  expect(keyField(root).type).toBe('password')
})

it('保存失败后保留输入，重试可以保存', async () => {
  const root = mount()
  await openForm(root)
  vi.spyOn(gm, 'GM_setValue').mockImplementationOnce(() => {
    throw new Error(apiKey)
  })
  await edit(root, apiKey)

  await save(root)
  expect(getByRole(root, 'alert').textContent).toBe('无法保存 ThePornDB 配置，请重试。')
  expect(root.innerHTML).not.toContain(apiKey)
  expect(keyField(root).value).toBe(apiKey)
  expect(readThePornDB()?.apiKey).toBe('')

  await save(root)
  await vi.waitFor(() => expect(readThePornDB()).toEqual({ apiKey }))
})

it.each([
  ['unauthorized', '身份验证失败'],
  ['invalid', 'ThePornDB 响应异常'],
  ['unreachable', '无法连接到 ThePornDB'],
] as const)('对 %s 显示原因', async (result, message) => {
  mocks.testConnection.mockResolvedValue(result)
  storeKey(apiKey)
  const root = mount()
  await vi.waitFor(() => expect(getByTextContent(root, '未连接')).toBeTruthy())
  expect(root.innerHTML).not.toContain(apiKey)
  if (result === 'unauthorized') {
    await openForm(root)
    expect(getByRole(root, 'alert').textContent).toContain(message)
  }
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
