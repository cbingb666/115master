// @vitest-environment jsdom

import type { StashDBConfig } from '@/preferences/stashDB'
import { PopupHost } from '@115master/ui'
import { findByRole, fireEvent, getByLabelText, getByRole, queryByRole } from '@testing-library/dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createHostStashDBClient as createStashDBClient } from '@/adapters/movieSource/clients'
import { userSettings } from '@/utils/userSettings'
import StashDBPreferences from '../StashDBPreferences'

vi.mock('@/adapters/movieSource/clients', () => ({ createHostStashDBClient: vi.fn() }))

const testConnection = vi.fn<ReturnType<typeof createStashDBClient>['testConnection']>()
const storageKey = '115Master_user_settings'
const defaultEndpoint = 'https://stashdb.org/graphql'
const customEndpoint = 'https://stash.example.test/graphql'
const savedKey = 'example-stashdb-key'
const apps: ReturnType<typeof createApp>[] = []

function mount() {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(PopupHost, null, { default: () => h(StashDBPreferences) }),
  })
  app.mount(root)
  apps.push(app)
  return root
}

function field(root: HTMLElement, label: string) {
  return getByLabelText<HTMLInputElement>(root, label)
}

function openForm(root: HTMLElement) {
  const button = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find(candidate => ['填写 Key', '管理'].includes(candidate.textContent?.trim() ?? ''))
  expect(button).toBeTruthy()
  button!.click()
  return nextTick()
}

function openAdvanced(root: HTMLElement) {
  getByRole(root, 'button', { name: '高级 · Endpoint' }).click()
  return nextTick()
}

function edit(root: HTMLElement, label: string, value: string) {
  fireEvent.input(field(root, label), { target: { value } })
  return nextTick()
}

function save(root: HTMLElement) {
  const button = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find(candidate => candidate.type === 'submit')!
  button.click()
  return nextTick()
}

function readConfig(): StashDBConfig | undefined {
  const stored = localStorage.getItem(storageKey)
  return stored === null ? undefined : JSON.parse(stored).stashDB
}

function storeConfig(stashDB: StashDBConfig) {
  localStorage.setItem(storageKey, JSON.stringify({ stashDB }))
}

function toggleKeyVisibility(root: HTMLElement, action: '显示' | '隐藏') {
  getByRole(root, 'button', { name: `${action} API Key` }).click()
  return nextTick()
}

function unmount() {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
}

beforeEach(() => {
  testConnection.mockResolvedValue('connected')
  vi.mocked(createStashDBClient).mockReturnValue({ id: 'StashDB', baseUrl: 'https://stashdb.org', lookup: vi.fn(), testConnection, findMovieByCode: vi.fn(), findMovieByOshash: vi.fn() })
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
})

afterEach(() => {
  unmount()
  testConnection.mockReset()
  vi.mocked(createStashDBClient).mockReset()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('默认收起，开发密钥只在展开表单中预填，切换 Endpoint 后清空', async () => {
  vi.stubEnv('STASHDB_API_KEY', 'example-dev-key')
  const root = mount()
  expect(queryByRole(root, 'textbox', { name: 'API Key' })).toBeNull()
  await openForm(root)
  expect(field(root, 'API Key').value).toBe('example-dev-key')
  expect(readConfig()).toBeUndefined()
  await openAdvanced(root)
  await edit(root, 'Endpoint', customEndpoint)
  expect(field(root, 'API Key').value).toBe('')
})

it('从展开表单打开帮助，不会写入配置', async () => {
  const write = vi.spyOn(Storage.prototype, 'setItem')
  const root = mount()
  await openForm(root)
  const help = { name: '如何获取 StashDB API Key' }
  expect(queryByRole(document.body, 'dialog', help)).toBeNull()

  getByRole(root, 'button', help).click()

  const panel = await findByRole(document.body, 'dialog', help)
  const guide = getByRole(panel, 'link', { name: '官方指南' })
  const registration = getByRole(panel, 'link', { name: '注册页' })
  expect(guide.getAttribute('href')).toBe('https://guidelines.stashdb.org/docs/faq_getting-started/stashdb/accessing-stashdb/')
  expect(registration.getAttribute('href')).toBe('https://stashdb.org/register')
  expect(panel.textContent).toContain('激活账户')
  expect(panel.textContent).toContain('复制完整的 API Key')
  expect(write).not.toHaveBeenCalled()
})

it('回填已保存的 API Key 与 Endpoint，默认遮罩，切换显隐不会写入配置，保存后自动连接并收起', async () => {
  storeConfig({ endpoint: customEndpoint, apiKey: savedKey })
  const write = vi.spyOn(Storage.prototype, 'setItem')
  const root = mount()
  await vi.waitFor(() => expect(testConnection).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(getByTextContent(root, '已连接')).toBeTruthy())

  await openForm(root)
  expect(field(root, 'API Key').value).toBe(savedKey)
  expect(field(root, 'API Key').type).toBe('password')
  expect(queryByRole(root, 'textbox', { name: 'Endpoint' })).toBeNull()
  await openAdvanced(root)
  expect(field(root, 'Endpoint').value).toBe(customEndpoint)

  await toggleKeyVisibility(root, '显示')
  expect(field(root, 'API Key').type).toBe('text')
  await toggleKeyVisibility(root, '隐藏')
  expect(field(root, 'API Key').type).toBe('password')
  expect(write).not.toHaveBeenCalled()

  testConnection.mockClear()
  await save(root)
  await vi.waitFor(() => expect(testConnection).toHaveBeenCalledOnce())
  testConnection.mockResolvedValueOnce('connected')
  await vi.waitFor(() => expect(getByTextContent(root, '已连接')).toBeTruthy())
  await vi.waitFor(() => expect(queryByRole(root, 'button', { name: '收起' })).toBeNull())
  expect(readConfig()).toEqual({ endpoint: customEndpoint, apiKey: savedKey })

  unmount()
  const reopened = mount()
  await vi.waitFor(() => expect(testConnection).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect(getByTextContent(reopened, '已连接')).toBeTruthy())
  await openForm(reopened)
  expect(field(reopened, 'API Key').value).toBe(savedKey)
  expect(field(reopened, 'API Key').type).toBe('password')
  expect(reopened.innerHTML).not.toContain(savedKey)
})

it('高级 Endpoint 可恢复默认，保存后才写入', async () => {
  const config = { endpoint: customEndpoint, apiKey: savedKey }
  storeConfig(config)
  const root = mount()
  await vi.waitFor(() => expect(testConnection).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(getByTextContent(root, '已连接')).toBeTruthy())
  await openForm(root)
  await openAdvanced(root)
  const reset = getByRole<HTMLButtonElement>(root, 'button', { name: '恢复默认' })
  expect(reset.disabled).toBe(false)
  reset.click()
  await nextTick()
  expect(field(root, 'Endpoint').value).toBe(defaultEndpoint)
  expect(reset.disabled).toBe(true)
  expect(readConfig()).toEqual(config)

  await save(root)
  await vi.waitFor(() => expect(readConfig()).toEqual({ endpoint: defaultEndpoint, apiKey: savedKey }))
})

it('移除 Key 保留 Endpoint、收起表单并清空 API Key', async () => {
  storeConfig({ endpoint: customEndpoint, apiKey: savedKey })
  const root = mount()
  await vi.waitFor(() => expect(testConnection).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(getByTextContent(root, '已连接')).toBeTruthy())
  await openForm(root)
  getByRole(root, 'button', { name: '移除 Key' }).click()
  await vi.waitFor(() => expect(readConfig()).toEqual({ endpoint: customEndpoint, apiKey: '' }))
  await vi.waitFor(() => expect(queryByRole(root, 'button', { name: '移除 Key' })).toBeNull())
  expect(getByTextContent(root, '未配置')).toBeTruthy()
})

it('保存写入新配置并自动连接，连接失败时保留表单显示原因', async () => {
  testConnection.mockResolvedValueOnce('unauthorized')
  const root = mount()
  await openForm(root)
  await edit(root, 'API Key', ` ${savedKey} `)
  await save(root)
  const alert = await findByRole(root, 'alert')
  expect(alert.textContent).toContain('身份验证失败')
  expect(readConfig()).toEqual({ endpoint: defaultEndpoint, apiKey: savedKey })
  expect(getByTextContent(root, '未连接')).toBeTruthy()
  expect(field(root, 'API Key').value).toBe(savedKey)
})

it('无效 Endpoint 保留已保存配置并显示字段错误', async () => {
  const config = { endpoint: customEndpoint, apiKey: savedKey }
  storeConfig(config)
  const root = mount()
  await vi.waitFor(() => expect(testConnection).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(getByTextContent(root, '已连接')).toBeTruthy())
  await openForm(root)
  await openAdvanced(root)
  await edit(root, 'Endpoint', '/graphql')
  await save(root)
  expect(field(root, 'Endpoint').getAttribute('aria-invalid')).toBe('true')
  expect(root.textContent).toContain('地址里不能带用户名和密码。')
  expect(readConfig()).toEqual(config)
})

it('其他标签页变更配置后，在旧表单保存会显示最新配置并提示重新编辑', async () => {
  storeConfig({ endpoint: defaultEndpoint, apiKey: savedKey })
  const root = mount()
  await vi.waitFor(() => expect(testConnection).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(getByTextContent(root, '已连接')).toBeTruthy())
  await openForm(root)
  await edit(root, 'API Key', 'example-unsaved-key')
  const updated = { endpoint: defaultEndpoint, apiKey: 'example-rotated-key' }
  storeConfig(updated)

  await save(root)

  expect(readConfig()).toEqual(updated)
  expect(getByRole(root, 'alert').textContent).toContain('配置已在别处更新')
  expect(field(root, 'API Key').value).toBe(updated.apiKey)
  expect(field(root, 'API Key').type).toBe('password')
})

it('存储异常时显示失败提示并允许重试', async () => {
  const root = mount()
  await openForm(root)
  await edit(root, 'API Key', savedKey)
  const previous = userSettings.value.stashDB
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new Error(savedKey)
  })
  await save(root)
  expect(getByRole(root, 'alert').textContent).toContain('保存失败，请重试')
  expect(root.innerHTML).not.toContain(savedKey)
  expect(readConfig()).toBeUndefined()
  expect(userSettings.value.stashDB).toEqual(previous)

  await save(root)
  expect(readConfig()).toEqual({ endpoint: defaultEndpoint, apiKey: savedKey })
  expect(userSettings.value.stashDB).toEqual({ endpoint: defaultEndpoint, apiKey: savedKey })
})

it('进入时用已保存配置检查连接，失败时显示未连接并在表单内说明原因', async () => {
  testConnection.mockResolvedValueOnce('unreachable')
  storeConfig({ endpoint: customEndpoint, apiKey: savedKey })
  const root = mount()
  await vi.waitFor(() => expect(testConnection).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(getByTextContent(root, '未连接')).toBeTruthy())
  expect(createStashDBClient).toHaveBeenCalledWith({ endpoint: customEndpoint, apiKey: savedKey })
  await openForm(root)
  expect(getByRole(root, 'alert').textContent).toContain('无法连接')
})

function getByTextContent(root: HTMLElement, text: string) {
  const matches = [...root.querySelectorAll<HTMLElement>('[role="status"], span, p')].filter(el => el.textContent?.trim() === text)
  expect(matches.length, `text "${text}"`).toBeGreaterThan(0)
  return matches[0]!
}
