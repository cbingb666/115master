// @vitest-environment jsdom

import type { StashDBConfig } from '@/preferences/stashDB'
import { PopupHost } from '@115master/ui'
import { findByRole, fireEvent, getByLabelText, getByRole, getByText, queryByRole } from '@testing-library/dom'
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

function edit(root: HTMLElement, label: string, value: string) {
  fireEvent.input(field(root, label), { target: { value } })
  return nextTick()
}

function save(root: HTMLElement) {
  getByRole(root, 'button', { name: '保存' }).click()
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

it('开发密钥只预填空白草稿，切换 Endpoint 后清空', async () => {
  vi.stubEnv('STASHDB_API_KEY', 'example-dev-key')
  const root = mount()
  expect(field(root, 'API Key').value).toBe('example-dev-key')
  expect(readConfig()).toBeUndefined()
  await edit(root, 'Endpoint', customEndpoint)
  expect(field(root, 'API Key').value).toBe('')
})

it('从 StashDB 分组打开注册和获取 API Key 的帮助，不会提交配置', async () => {
  const write = vi.spyOn(Storage.prototype, 'setItem')
  const root = mount()
  const group = getByRole(root, 'region', { name: 'StashDB' })
  const help = { name: '如何获取 StashDB API Key' }
  expect(queryByRole(document.body, 'dialog', help)).toBeNull()

  getByRole(group, 'button', help).click()

  const panel = await findByRole(document.body, 'dialog', help)
  const guide = getByRole(panel, 'link', { name: '官方指南' })
  const registration = getByRole(panel, 'link', { name: '注册页' })
  expect(guide.getAttribute('href')).toBe('https://guidelines.stashdb.org/docs/faq_getting-started/stashdb/accessing-stashdb/')
  expect(registration.getAttribute('href')).toBe('https://stashdb.org/register')
  expect(panel.textContent).toContain('激活账户')
  expect(panel.textContent).toContain('复制完整的 API Key')
  expect(write).not.toHaveBeenCalled()
})

it('回填已保存的 API Key，默认遮罩，切换显隐不会写入配置', async () => {
  const write = vi.spyOn(Storage.prototype, 'setItem')
  const root = mount()
  expect(field(root, 'Endpoint').value).toBe(defaultEndpoint)
  expect(field(root, 'API Key').value).toBe('')
  expect(field(root, 'API Key').type).toBe('password')

  await edit(root, 'Endpoint', ` ${customEndpoint} `)
  await edit(root, 'API Key', ` ${savedKey} `)
  await toggleKeyVisibility(root, '显示')
  expect(field(root, 'API Key').type).toBe('text')
  expect(readConfig()).toBeUndefined()
  expect(write).not.toHaveBeenCalled()

  await save(root)
  expect(readConfig()).toEqual({ endpoint: customEndpoint, apiKey: savedKey })
  expect(field(root, 'API Key').value).toBe(savedKey)
  expect(field(root, 'API Key').type).toBe('password')
  expect(getByRole(root, 'status').textContent).toContain('已保存')

  unmount()
  const reopened = mount()
  expect(field(reopened, 'Endpoint').value).toBe(customEndpoint)
  expect(field(reopened, 'API Key').value).toBe(savedKey)
  expect(field(reopened, 'API Key').type).toBe('password')
  expect(reopened.innerHTML).not.toContain(savedKey)

  await toggleKeyVisibility(reopened, '显示')
  expect(field(reopened, 'API Key').type).toBe('text')
  expect(field(reopened, 'API Key').value).toBe(savedKey)
  await toggleKeyVisibility(reopened, '隐藏')
  expect(field(reopened, 'API Key').type).toBe('password')
  expect(write).toHaveBeenCalledTimes(1)
})

it('从分组右上角恢复默认 Endpoint，保留并遮罩密钥，保存后才写入', async () => {
  const config = { endpoint: customEndpoint, apiKey: savedKey }
  storeConfig(config)
  const root = mount()
  await findByRole(root, 'status')
  await toggleKeyVisibility(root, '显示')
  const reset = getByRole<HTMLButtonElement>(root, 'button', { name: '恢复默认 Endpoint' })
  expect(reset.closest('.ui-field-group__header')).toBeTruthy()
  reset.click()
  await nextTick()

  expect(field(root, 'Endpoint').value).toBe(defaultEndpoint)
  expect(field(root, 'API Key').value).toBe(savedKey)
  expect(field(root, 'API Key').type).toBe('password')
  expect(reset.disabled).toBe(true)
  expect(queryByRole(root, 'status')).toBeNull()
  expect(readConfig()).toEqual(config)
  expect(testConnection).toHaveBeenCalledOnce()
  await save(root)
  expect(readConfig()).toEqual({ endpoint: defaultEndpoint, apiKey: savedKey })
})

it('主动删空 API Key 再保存时只移除密钥', async () => {
  storeConfig({ endpoint: customEndpoint, apiKey: savedKey })
  const root = mount()
  expect(field(root, 'API Key').getAttribute('aria-describedby')).toBeNull()
  expect(queryByRole(root, 'button', { name: '清除配置' })).toBeNull()

  await edit(root, 'Endpoint', 'https://STASH.example.test/graphql')
  await edit(root, 'API Key', '')
  await save(root)

  expect(readConfig()).toEqual({ endpoint: customEndpoint, apiKey: '' })
  expect(field(root, 'API Key').value).toBe('')
  expect(getByText(root, '未设置 API Key。')).toBeTruthy()
})

it('更换 Endpoint 会重新遮罩密钥，保存并重开后仍回填原密钥', async () => {
  storeConfig({ endpoint: defaultEndpoint, apiKey: savedKey })
  const root = mount()
  await toggleKeyVisibility(root, '显示')

  await edit(root, 'Endpoint', customEndpoint)
  expect(field(root, 'API Key').value).toBe(savedKey)
  expect(field(root, 'API Key').type).toBe('password')
  expect(field(root, 'API Key').getAttribute('aria-describedby')).toBeNull()
  await save(root)

  expect(readConfig()).toEqual({ endpoint: customEndpoint, apiKey: savedKey })
  unmount()
  const reopened = mount()
  expect(field(reopened, 'Endpoint').value).toBe(customEndpoint)
  expect(field(reopened, 'API Key').value).toBe(savedKey)
  expect(field(reopened, 'API Key').type).toBe('password')
})

it('更换 Endpoint 时保留并保存已经输入的新密钥', async () => {
  storeConfig({ endpoint: defaultEndpoint, apiKey: savedKey })
  const root = mount()

  await edit(root, 'API Key', 'example-replacement-key')
  await edit(root, 'Endpoint', customEndpoint)
  expect(field(root, 'API Key').value).toBe('example-replacement-key')
  await save(root)

  expect(readConfig()).toEqual({ endpoint: customEndpoint, apiKey: 'example-replacement-key' })
})

it.each(['', '/graphql', 'http:/stash.example.test/graphql', 'ftp://stash.example.test/graphql', 'https://example-user:example-password@stash.example.test/graphql'])(
  '拒绝无效 Endpoint %j 并保留已保存的配置',
  async (endpoint) => {
    const config = { endpoint: customEndpoint, apiKey: savedKey }
    storeConfig(config)
    const root = mount()
    await edit(root, 'Endpoint', endpoint)

    await save(root)

    expect(field(root, 'Endpoint').getAttribute('aria-invalid')).toBe('true')
    expect(getByRole(root, 'status').textContent).toContain('完整 HTTP 或 HTTPS 地址')
    expect(readConfig()).toEqual(config)
  },
)

it('遇到无效的已存 Endpoint 时恢复默认值且不保留原密钥', async () => {
  storeConfig({ endpoint: '/graphql', apiKey: savedKey })
  const root = mount()

  expect(field(root, 'Endpoint').value).toBe(defaultEndpoint)
  expect(field(root, 'API Key').value).toBe('')
  expect(getByText(root, '未设置 API Key。')).toBeTruthy()
  await save(root)
  expect(readConfig()).toEqual({ endpoint: defaultEndpoint, apiKey: '' })
})

it('其他标签页更换 Endpoint 后，在旧表单保存会显示最新配置', async () => {
  const root = mount()
  const updated = { endpoint: customEndpoint, apiKey: savedKey }
  storeConfig(updated)

  await save(root)

  expect(readConfig()).toEqual(updated)
  expect(field(root, 'Endpoint').value).toBe(customEndpoint)
  expect(field(root, 'API Key').value).toBe(savedKey)
  expect(getByRole(root, 'alert').textContent).toContain('配置已变更')
})

it('其他标签页只替换密钥后，在旧表单保存会回填并遮罩新密钥', async () => {
  storeConfig({ endpoint: defaultEndpoint, apiKey: savedKey })
  const root = mount()
  await edit(root, 'API Key', 'example-unsaved-key')
  await toggleKeyVisibility(root, '显示')
  const updated = { endpoint: defaultEndpoint, apiKey: 'example-rotated-key' }
  storeConfig(updated)

  await save(root)

  expect(readConfig()).toEqual(updated)
  expect(field(root, 'API Key').value).toBe(updated.apiKey)
  expect(field(root, 'API Key').type).toBe('password')
  expect(getByRole(root, 'alert').textContent).toContain('配置已变更')
})

it('其他标签页清空密钥后，在旧表单保存会同步为空', async () => {
  storeConfig({ endpoint: defaultEndpoint, apiKey: savedKey })
  const root = mount()
  storeConfig({ endpoint: defaultEndpoint, apiKey: '' })

  await save(root)

  expect(readConfig()).toEqual({ endpoint: defaultEndpoint, apiKey: '' })
  expect(field(root, 'API Key').value).toBe('')
})

it('存储异常时仅显示操作失败，保存失败后可以重试', async () => {
  function failStorage(): never {
    throw new Error(savedKey)
  }

  vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(failStorage)
  const root = mount()
  expect(getByRole(root, 'alert').textContent).toContain('无法读取')

  await edit(root, 'API Key', savedKey)
  const previous = userSettings.value.stashDB
  const write = vi.spyOn(Storage.prototype, 'setItem')
  write.mockImplementationOnce(failStorage)
  await save(root)
  expect(getByRole(root, 'alert').textContent).toContain('无法保存')
  expect(root.innerHTML).not.toContain(savedKey)
  expect(field(root, 'API Key').value).toBe(savedKey)
  expect(readConfig()).toBeUndefined()
  expect(userSettings.value.stashDB).toEqual(previous)

  await save(root)
  expect(readConfig()).toEqual({ endpoint: defaultEndpoint, apiKey: savedKey })
  expect(userSettings.value.stashDB).toEqual({ endpoint: defaultEndpoint, apiKey: savedKey })
})

it('每次进入都用已保存配置检查一次，在底部操作行左侧显示已连接', async () => {
  vi.stubEnv('STASHDB_API_KEY', 'example-dev-key')
  const config = { endpoint: customEndpoint, apiKey: savedKey }
  storeConfig(config)
  const write = vi.spyOn(Storage.prototype, 'setItem')
  const root = mount()
  const status = await findByRole(root, 'status')
  expect(status.textContent).toBe('已连接')
  const row = status.parentElement!
  expect(row.firstElementChild).toBe(status)
  expect(getByRole(row, 'button', { name: '测试连接' })).toBeTruthy()
  expect(getByRole(row, 'button', { name: '保存' })).toBeTruthy()
  const header = getByRole(root, 'heading', { name: 'StashDB' }).parentElement!
  expect(queryByRole(header, 'status')).toBeNull()
  expect(getByRole(header, 'button', { name: '如何获取 StashDB API Key' })).toBeTruthy()
  expect(root.textContent).not.toContain('连接成功')
  expect(createStashDBClient).toHaveBeenCalledWith(config)
  expect(testConnection).toHaveBeenCalledOnce()
  unmount()

  testConnection.mockResolvedValueOnce('unreachable')
  const reopened = mount()
  expect((await findByRole(reopened, 'alert')).textContent).toContain('无法连接')
  expect(queryByRole(reopened, 'status')).toBeNull()
  expect(testConnection).toHaveBeenCalledTimes(2)
  expect(write).not.toHaveBeenCalled()
})

it('已连接时保存相同配置保留状态，遇到其他标签页变更则移除状态', async () => {
  storeConfig({ endpoint: customEndpoint, apiKey: savedKey })
  const root = mount()
  await findByRole(root, 'status')
  await save(root)
  expect(getByText(root, '已连接')).toBeTruthy()
  expect(testConnection).toHaveBeenCalledOnce()
  storeConfig({ endpoint: defaultEndpoint, apiKey: savedKey })
  await save(root)
  expect(queryByRole(root, 'status')).toBeNull()
  expect(getByRole(root, 'alert').textContent).toContain('配置已变更')
})

it('用当前草稿测试连接，不写入偏好设置', async () => {
  const write = vi.spyOn(Storage.prototype, 'setItem')
  const root = mount()
  expect(getByText(root, '未设置 API Key。')).toBeTruthy()
  await edit(root, 'Endpoint', ` ${customEndpoint} `)
  await edit(root, 'API Key', ' example-draft-key ')

  getByRole(root, 'button', { name: '测试连接' }).click()

  expect((await findByRole(root, 'status')).textContent).toBe('已连接')
  expect(root.textContent).not.toContain('未设置 API Key。')
  expect(createStashDBClient).toHaveBeenCalledWith({ endpoint: customEndpoint, apiKey: 'example-draft-key' })
  expect(write).not.toHaveBeenCalled()
  await edit(root, 'API Key', savedKey)
  expect(queryByRole(root, 'status')).toBeNull()
})

it('缺少 API Key 或 Endpoint 无效时不发起测试请求', async () => {
  storeConfig({ endpoint: customEndpoint, apiKey: '' })
  const root = mount()
  const button = getByRole(root, 'button', { name: '测试连接' })
  expect(queryByRole(root, 'alert')).toBeNull()
  await edit(root, 'API Key', ' ')
  button.click()
  expect((await findByRole(root, 'alert')).textContent).toContain('填写 API Key')
  await edit(root, 'API Key', savedKey)
  await edit(root, 'Endpoint', '/graphql')
  button.click()
  await nextTick()
  expect(field(root, 'Endpoint').getAttribute('aria-invalid')).toBe('true')
  expect(testConnection).not.toHaveBeenCalled()
})

it.each([
  ['unauthorized', 'API Key'],
  ['invalid', '响应异常'],
  ['unreachable', '无法连接'],
] as const)('测试连接失败时提示 %s 且不展示密钥', async (result, expected) => {
  storeConfig({ endpoint: customEndpoint, apiKey: savedKey })
  const root = mount()
  await findByRole(root, 'status')
  testConnection.mockResolvedValueOnce(result)
  getByRole(root, 'button', { name: '测试连接' }).click()
  const alert = await findByRole(root, 'alert')
  expect(queryByRole(root, 'status')).toBeNull()
  expect(alert.textContent).toContain(expected)
  expect(alert.textContent).not.toContain(savedKey)
})

it('请求期间防止重复测试，编辑、保存和卸载会取消请求并忽略过期结果', async () => {
  storeConfig({ endpoint: customEndpoint, apiKey: savedKey })
  let resolveFirst!: (response: 'connected') => void
  testConnection.mockReturnValueOnce(new Promise<'connected'>((resolve) => {
    resolveFirst = resolve
  }))
  const root = mount()
  const button = getByRole<HTMLButtonElement>(root, 'button', { name: '测试连接' })
  await nextTick()
  expect(button.disabled).toBe(true)
  button.click()
  expect(testConnection).toHaveBeenCalledOnce()
  await edit(root, 'Endpoint', defaultEndpoint)
  expect(testConnection.mock.calls[0]?.[0].aborted).toBe(true)
  expect(button.disabled).toBe(false)

  testConnection.mockResolvedValueOnce('unreachable')
  button.click()
  const alert = await findByRole(root, 'alert')
  expect(alert.textContent).toContain('无法连接')
  expect(alert.textContent).not.toContain(savedKey)
  resolveFirst('connected')
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(getByRole(root, 'alert')).toBe(alert)
  expect(queryByRole(root, 'status')).toBeNull()

  testConnection.mockImplementation(() => new Promise(() => {}))
  button.click()
  await save(root)
  expect(testConnection.mock.calls[2]?.[0].aborted).toBe(true)
  expect(getByRole(root, 'status').textContent).toContain('已保存')
  button.click()
  unmount()
  expect(testConnection.mock.calls[3]?.[0].aborted).toBe(true)
})
