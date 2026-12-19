// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick } from 'vue'

const mocks = vi.hoisted(() => ({
  pick: vi.fn(),
  files: vi.fn(),
  confirm: vi.fn(),
  execute: vi.fn(),
  logout: vi.fn(),
  showLogin: vi.fn(),
  user: {
    state: null as {
      state: boolean
      data: {
        uid: number
        uname: string
        face: { face_l: string }
        vip: {
          is_vip: boolean
          is_global_vip: boolean
          is_forever: boolean
          desc: string
          expire_str: string
        }
      }
    } | null,
    isLoading: false,
    error: null as Error | null,
  },
  space: {
    state: null as {
      state: boolean
      data?: {
        space_info?: {
          all_total: { size: number, size_format: string }
          all_use: { size: number, size_format: string }
          all_remain: { size: number, size_format: string }
        }
      }
    } | null,
    isLoading: false,
    error: null as Error | null,
    execute: vi.fn(),
  },
}))

vi.mock('@/app/modal', () => ({
  useAppModal: () => ({ confirm: mocks.confirm }),
}))
vi.mock('@/app/login', () => ({ showLogin: mocks.showLogin }))
vi.mock('@/components/FileBroswer/useFileBrowserDialog', () => ({ useFileBrowserDialog: () => ({ pick: mocks.pick }) }))
vi.mock('@/store/userAq', () => ({
  useUserAqStore: () => ({ ...mocks.user, execute: mocks.execute }),
}))
vi.mock('@/store/driveSpaceInfo', () => ({
  useDriveSpaceInfoStore: () => mocks.space,
}))
vi.mock('@/utils/drive115Instance', () => ({
  drive115: { auth: { logout: mocks.logout }, file: { getFilesWithFallback: mocks.files } },
}))
vi.mock('@/icons', () => ({
  I: {
    ERROR: 'error',
    LOGOUT: 'logout',
  },
  Icon: defineComponent({ setup: () => () => h('i') }),
}))
vi.mock('@115master/ui', async (importOriginal) => {
  const ui = await importOriginal<typeof import('@115master/ui')>()
  return {
    ...ui,
    Button: defineComponent({
      setup: (_, { slots }) => () => h('button', slots.default?.()),
    }),
    Image: defineComponent({
      setup: (_, { slots }) => () => h('div', slots.fallback?.()),
    }),
  }
})

const { default: AccountPreferences } = await import('../AccountPreferences')

let app: ReturnType<typeof createApp> | undefined

beforeEach(() => {
  localStorage.clear()
  mocks.confirm.mockReset().mockResolvedValue(false)
  mocks.execute.mockReset()
  mocks.space.execute.mockReset()
  mocks.user.state = {
    state: true,
    data: {
      uid: 10001,
      uname: '10001',
      face: { face_l: '' },
      vip: {
        is_vip: true,
        is_global_vip: false,
        is_forever: false,
        desc: 'VIP 用户',
        expire_str: '2031-11-16',
      },
    },
  }
  mocks.user.isLoading = false
  mocks.user.error = null
  mocks.space.state = {
    state: true,
    data: {
      space_info: {
        all_total: { size: 2199023255552, size_format: '2 TB' },
        all_use: { size: 549755813888, size_format: '512 GB' },
        all_remain: { size: 1649267441664, size_format: '1.5 TB' },
      },
    },
  }
  mocks.space.isLoading = false
  mocks.space.error = null
})

afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.replaceChildren()
})

function mount() {
  const root = document.createElement('div')
  document.body.append(root)
  app = createApp(AccountPreferences)
  app.mount(root)
  return root
}

function definition(root: HTMLElement, label: string | RegExp) {
  const term = [...root.querySelectorAll('dt')].find((item) => {
    const text = item.textContent?.trim() || ''
    return typeof label === 'string' ? text === label : label.test(text)
  })
  expect(term).toBeDefined()
  return term!.nextElementSibling?.textContent?.trim() || ''
}

function section(root: HTMLElement, name: string) {
  const heading = [...root.querySelectorAll('h2, h3')].find(item => item.textContent?.includes(name))
  expect(heading).toBeDefined()
  const group = heading!.closest('section')
  expect(group).not.toBeNull()
  return group!
}

it('用户名等于 UID 时只显示一次 UID 数值', () => {
  const root = mount()

  const values = [...root.querySelectorAll('p, dd')]
    .filter(item => item.textContent?.trim() === '10001')

  expect(values).toHaveLength(1)
})

it('账号偏好只保存显式选择的目录，取消更改保留原值', async () => {
  const root = mount()
  const group = section(root, '全局默认目录')
  expect(group.textContent).toContain('尚未设置')
  mocks.pick.mockResolvedValueOnce({ cid: '42' }).mockResolvedValueOnce(false)
  mocks.files.mockResolvedValueOnce({ state: true, path: [{ cid: '0', name: '' }, { cid: '42', name: '收件箱' }] })
  group.querySelector('button')!.click()
  await vi.waitFor(() => expect(group.textContent).toContain('全部文件 / 收件箱'))
  expect(group.querySelector('button')!.textContent).toContain('更改')
  group.querySelector('button')!.click()
  await nextTick()
  expect(mocks.pick).toHaveBeenLastCalledWith(expect.objectContaining({ initialCid: '42' }))
  expect(group.textContent).toContain('全部文件 / 收件箱')
  expect(localStorage.getItem('115Master_transfer_directory:10001')).toBe('42')
})

it('退出登录前请求用户确认', async () => {
  const root = mount()

  const button = [...root.querySelectorAll('button')]
    .find(item => item.textContent?.trim() === '退出登录')
  button?.click()
  await nextTick()

  expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({
    cancelText: '取消',
    content: '确定要退出账号吗？',
    confirmText: '确定',
  }))
})

it.each([
  { name: '普通用户', isVip: false, global: false, forever: false, desc: '', expected: '普通用户' },
  { name: '普通会员描述', isVip: true, global: false, forever: false, desc: 'VIP 用户', expected: 'VIP 用户' },
  { name: '全局标记不覆盖接口描述', isVip: true, global: true, forever: false, desc: ' VIP 用户 ', expected: 'VIP 用户' },
  { name: '永久标记不覆盖接口描述', isVip: true, global: true, forever: true, desc: 'VIP 用户', expected: 'VIP 用户' },
  { name: '永久会员描述', isVip: true, global: false, forever: true, desc: '永久VIP', expected: '永久VIP' },
  { name: '会员缺少描述时兜底', isVip: true, global: true, forever: false, desc: ' ', expected: 'VIP 用户' },
  { name: '永久会员缺少描述时兜底', isVip: true, global: true, forever: true, desc: '', expected: '永久会员' },
])('会员状态使用$name', ({ isVip, global, forever, desc, expected }) => {
  Object.assign(mocks.user.state!.data.vip, { is_vip: isVip, is_global_vip: global, is_forever: forever, desc })
  const root = mount()
  const status = definition(root, '会员状态')
  expect(status).toBe(expected)
  if (forever) {
    expect(root.textContent).not.toContain('会员到期')
    expect(root.textContent).not.toContain('2031-11-16')
  }
})

it('账号信息初次加载时展示占位骨架并播报状态，失败后可重试加载', async () => {
  mocks.user.state = null
  mocks.user.isLoading = true
  const loadingRoot = mount()
  const status = loadingRoot.querySelector('[role="status"]')
  expect(status?.textContent).toContain('正在加载账号信息…')
  const skeletons = loadingRoot.querySelectorAll('[data-ui-skeleton]')
  expect(skeletons.length).toBeGreaterThan(0)
  expect([...skeletons].every(node => node.getAttribute('aria-hidden') === 'true')).toBe(true)
  expect(loadingRoot.textContent).not.toContain('重新加载')

  app?.unmount()
  app = undefined
  document.body.replaceChildren()

  mocks.user.isLoading = false
  mocks.user.error = new Error('网络超时')
  const errorRoot = mount()
  expect(errorRoot.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
  expect(errorRoot.textContent).toContain('网络超时')
  const retry = [...errorRoot.querySelectorAll('button')].find(item => item.textContent?.trim() === '重新加载')
  expect(retry).toBeDefined()
  retry!.click()
  await nextTick()
  expect(mocks.execute).toHaveBeenCalledOnce()
})

it('展示接口提供的总容量、已用容量和剩余容量', () => {
  const root = mount()
  const space = section(root, '网盘容量')
  expect(definition(space, '总容量')).toBe('2 TB')
  expect(definition(space, /^已用(?:容量)?$/)).toBe('512 GB')
  expect(definition(space, /^剩余(?:容量)?$/)).toBe('1.5 TB')
})

it('账号页不再显示云下载额度', () => {
  const root = mount()
  expect(root.textContent).not.toContain('云下载')
  expect(root.querySelector('[aria-label="云下载配额"]')).toBeNull()
})

it('容量为零时明确显示 0 KB', () => {
  mocks.space.state!.data!.space_info!.all_use = { size: 0, size_format: '0 B' }
  const root = mount()
  expect(definition(section(root, '网盘容量'), /^已用(?:容量)?$/)).toBe('0 KB')
})

it.each(['未返回', '加载中', '请求失败', '接口未成功', '成功但缺少字段'] as const)('容量%s时不伪装成零', (status) => {
  mocks.space.state = null
  if (status === '加载中') {
    mocks.space.isLoading = true
  }
  else if (status === '请求失败') {
    mocks.space.error = new Error('容量加载失败')
  }
  else if (status === '接口未成功') {
    mocks.space.state = { state: false }
  }
  else if (status === '成功但缺少字段') {
    mocks.space.state = { state: true, data: {} }
  }
  const root = mount()
  const text = section(root, '网盘容量').textContent || ''
  expect(text).toContain(status === '加载中' ? '加载中…' : '暂不可用')
  expect(text).not.toMatch(/(?:^|\D)0\s*(?:B|KB|MB|GB|TB)(?:\D|$)/)
})

it.each([-1, Number.NaN])('容量数值 %s 无效时不采用格式串伪造容量', (size) => {
  mocks.space.state!.data!.space_info!.all_total = { size, size_format: '0 B' }
  const root = mount()
  const text = section(root, '网盘容量').textContent || ''
  expect(text).toContain('暂不可用')
  expect(text).not.toContain('0 B')
})

it('重试容量时只重新请求容量数据', async () => {
  mocks.space.state = null
  mocks.space.error = new Error('容量加载失败')
  const root = mount()
  const reloadSpace = root.querySelector<HTMLButtonElement>('[aria-label="重新加载网盘容量"]')
  expect(reloadSpace).not.toBeNull()
  reloadSpace!.click()
  await nextTick()
  expect(mocks.space.execute).toHaveBeenCalledOnce()
  expect(mocks.execute).not.toHaveBeenCalled()
})
