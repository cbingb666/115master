// @vitest-environment jsdom

import type { DialogConfirmOptions } from '@115master/ui'
import type { useDataMovieInfo } from '@/pages/video/data/useDataMovieInfo'
import type { JavInfo } from '@/utils/jav/jav'
import { ModalHost } from '@115master/ui'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { JAV_SOURCE } from '@/utils/jav/jav'
import { JavBus } from '@/utils/jav/javBus'
import MovieInfo from '../index'

const mocks = vi.hoisted(() => ({
  alert: vi.fn(),
  confirm: vi.fn(),
  get: vi.fn(),
}))

vi.mock('@/app/modal', () => ({
  useAppModal: () => ({ confirm: mocks.confirm }),
}))

vi.mock('@/utils/request/gmRequest', () => ({
  GMRequest: class {
    get = mocks.get
  },
  GMRequestInstance: { get: mocks.get },
}))

vi.mock('@/utils/cache/imageCache', () => ({
  imageCache: { get: async () => null, set: async () => {} },
}))

const apps: ReturnType<typeof createApp>[] = []

function mount(actors?: JavInfo['actors'], javBusInfo?: JavInfo) {
  const source = {
    error: ref(actors ? undefined : new Error('影片信息服务不可用')),
    isLoading: ref(false),
    state: ref(actors && {
      actors,
      source: JAV_SOURCE.JAVDB,
      baseUrl: 'https://javdb.com',
      detailUrl: 'https://javdb.com/v/example',
      searchUrl: '',
    }),
  }
  const root = document.createElement('div')
  const app = createApp({
    render: () => h(ModalHost, () => h(MovieInfo, {
      movieInfos: {
        javBusState: javBusInfo ? { ...source, state: ref(javBusInfo) } : source,
        javDBState: source,
        clear: vi.fn(),
      } as unknown as ReturnType<typeof useDataMovieInfo>,
    })),
  })
  app.mount(root)
  apps.push(app)
  return root
}

beforeEach(() => {
  vi.stubGlobal('alert', mocks.alert)
  mocks.confirm.mockResolvedValue(false)
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  mocks.alert.mockReset()
  mocks.confirm.mockReset()
  mocks.get.mockReset()
  vi.unstubAllGlobals()
})

it.each([404, 410])('头像返回 HTTP %i 时显示灰色占位头像', async (status) => {
  mocks.get.mockResolvedValue(new Response(null, { status }))
  const root = mount([
    { name: '示例演员', face: 'https://c0.jdbstatic.com/avatars/ex/example.jpg' },
    { name: '无头像演员' },
  ])

  await vi.waitFor(() => {
    const placeholder = root.querySelector('img[alt="无头像演员"]')?.getAttribute('src')
    expect(placeholder).toMatch(/^data:image\/svg\+xml/)
    expect(root.querySelector('img[alt="示例演员"]')?.getAttribute('src')).toBe(placeholder)
  })
  expect(mocks.get).toHaveBeenCalledTimes(1)
})

it('头像服务暂时不可用时显示加载失败', async () => {
  mocks.get.mockResolvedValue(new Response(null, { status: 503 }))
  const root = mount([{ name: '示例演员', face: 'https://c0.jdbstatic.com/avatars/ex/example.jpg' }])

  await vi.waitFor(() => expect(root.textContent).toContain('图片加载失败'))
})

it('根据演员资料页区分 JavDB 头像返回 403 时的头像缺失与加载失败', async () => {
  mocks.get.mockImplementation(async (url: string) => {
    if (url === 'https://javdb.com/actors/WithPhoto')
      return new Response('<div class="actor-avatar"><span class="avatar"></span></div><span class="actor-section-name"></span>')
    if (url === 'https://javdb.com/actors/NoPhoto')
      return new Response('<span class="actor-section-name"></span>')
    return new Response(null, { status: 403 })
  })
  const root = mount([
    { name: '头像缺失', face: 'https://c0.jdbstatic.com/avatars/no/NoPhoto.jpg' },
    { name: '无法访问的头像', face: 'https://c0.jdbstatic.com/avatars/wi/WithPhoto.jpg' },
  ])

  await vi.waitFor(() => {
    expect(root.querySelector('img[alt="头像缺失"]')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
    expect(root.querySelector('[aria-label="无法访问的头像加载失败"]')).not.toBeNull()
  })
})

it('切换到 JavBus 后显示真实头像，并为站点占位图和 404 使用灰色头像', async () => {
  const javBusInfo = await new JavBus().parseInfo(`
    <div class="container"><div class="movie"><div class="info">
      <p class="header">演員</p></div>
      <ul>
        <li><a href="/star/example"><img title="有头像" src="/pics/actress/example.jpg"></a></li>
        <li><a href="/star/missing"><img title="地址已失效" src="/pics/actress/missing.jpg"></a></li>
        <li><a href="/star/empty"><img title="无头像"></a></li>
        <li><a href="/star/placeholder"><img title="站点占位" src="/pics/actress/nowprinting.gif?v=1"></a></li>
      </ul>
    </div></div>
  `)
  expect(javBusInfo).toBeDefined()
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = () => 'blob:javbus-avatar'
    static override revokeObjectURL = () => {}
  })
  mocks.get
    .mockResolvedValueOnce(new Response('photo', { headers: { 'Content-Type': 'image/jpeg' } }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
  const root = mount([], javBusInfo)
  const tab = [...root.querySelectorAll<HTMLAnchorElement>('.tabs a')].find(link => link.textContent?.trim() === 'JavBus')
  expect(tab).toBeDefined()
  tab?.click()

  const avatarSrc = (name: string) => root.querySelector(`img[alt="${name}"]`)?.getAttribute('src')
  await vi.waitFor(() => {
    expect(avatarSrc('有头像')).toBe('blob:javbus-avatar')
    expect(avatarSrc('无头像')).toMatch(/^data:image\/svg\+xml/)
    expect(avatarSrc('站点占位')).toBe(avatarSrc('无头像'))
    expect(avatarSrc('地址已失效')).toBe(avatarSrc('无头像'))
  })
  expect(mocks.get).toHaveBeenCalledTimes(2)
  expect(mocks.get).toHaveBeenCalledWith('https://www.javbus.com/pics/actress/example.jpg', expect.objectContaining({
    headers: { Referer: 'https://www.javbus.com/' },
  }))
})

it('影片信息加载失败时通过应用 Dialog 显示错误详情', async () => {
  const root = mount()
  const detail = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find(button => button.textContent?.includes('查看'))

  expect(detail).toBeDefined()
  detail?.click()
  await nextTick()

  expect(mocks.alert).not.toHaveBeenCalled()
  expect(mocks.confirm).toHaveBeenCalledOnce()
  const options = mocks.confirm.mock.calls[0]![0] as DialogConfirmOptions
  expect(options).toEqual(expect.objectContaining({
    title: '影片信息错误',
    cancelText: '关闭',
    confirmOnEnter: false,
  }))
})
