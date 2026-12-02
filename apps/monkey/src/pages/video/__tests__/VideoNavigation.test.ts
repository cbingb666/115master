// @vitest-environment jsdom

import { PlayerCoreType } from '@115master/player-session'
import { DndRoot, ModalHost, PopupHost } from '@115master/ui'
import { getByRole, queryByRole } from '@testing-library/dom'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import { RouterView } from 'vue-router'
import { appModal } from '@/app/modal'
import { router } from '@/app/router'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { clearVideoSourceRequests } from '../data/videoSourceRequests'
import VideoPage from '../VideoPage'

const api = vi.hoisted(() => ({
  history: vi.fn(),
  update: vi.fn(),
  download: vi.fn(),
  hls: vi.fn(),
  info: vi.fn(),
  playlist: vi.fn(),
  subtitles: vi.fn(),
  attributes: vi.fn(),
  openDownload: vi.fn(),
  getFilesWithFallback: vi.fn(),
  getShortcuts: vi.fn(),
  getMoveTargets: vi.fn(),
}))

vi.mock('$', async original => ({
  ...await original<typeof import('$')>(),
  GM_openInTab: api.openDownload,
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    video: { getFileDownloadUrl: api.download, getM3u8: api.hls, getFilesVideo: api.info },
    file: { getFilesHistory: api.history, updateFilesHistory: api.update, getPlaylist: api.playlist, getMoviesSubtitle: api.subtitles, getFileInfo: api.attributes, getFilesWithFallback: api.getFilesWithFallback, getShortcuts: api.getShortcuts, getMoveTargets: api.getMoveTargets },
  },
}))

// 这些用例使用原生 MP4，避免加载没有参与测试的外部 AV 解码器。
vi.mock('@libmedia/avplayer', () => ({ Events: {} }))
// 导航用例不显示 ASS 字幕；字形测量由真实浏览器中的字幕 Story 覆盖。
vi.mock('assjs', () => ({ default: class { destroy() {} } }))
vi.mock('@115master/subtitle-source', () => ({
  subtitleSource: {
    SubtitleCat: class { fetchSubtitle = async () => [] },
    Thunder: class { fetchSubtitle = async () => [] },
  },
}))
vi.mock('localforage', async original => ({
  default: {
    ...(await original<{ default: typeof import('localforage') }>()).default,
    createInstance: () => ({
      ready: async () => {},
      getItem: async () => null,
      setItem: async (_: string, value: unknown) => value,
      removeItem: async () => {},
      iterate: async () => {},
    }),
  },
}))

const apps: ReturnType<typeof createApp>[] = []
const scrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
const scrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo')
const elementFromPoint = Object.getOwnPropertyDescriptor(document, 'elementFromPoint')
const dialogMethods = ['showModal', 'close'] as const
const dialogDescriptors = dialogMethods.map(name => Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

beforeEach(() => {
  clearVideoSourceRequests()
  vi.resetAllMocks()
  // Import the tested page during collection; route assertions do not depend on Vite's lazy compilation time.
  router.addRoute({ name: 'video', path: '/video/:pickCode', component: VideoPage })
  document.title = 'video-test'
  localStorage.clear()
  Object.assign(usePlayerPreferences().value, { preferredCore: PlayerCoreType.Native, autoPlay: false, autoPlayNext: true, autoPlayNextCountdownSeconds: 5, autoLoadThumbnails: false })
  vi.stubGlobal('scrollTo', vi.fn())
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() })
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null })
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  /** jsdom 没有布局尺寸；为真实播放列表虚拟视口提供浏览器边界。 */
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(480)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(768)
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width') || query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(300)
  const setter = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!.set!
  vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLMediaElement, url) {
    setter.call(this, url)
    if (url)
      queueMicrotask(() => this.dispatchEvent(new Event('loadedmetadata')))
  })
  api.history.mockResolvedValue({ data: { time: 0 } })
  api.download.mockImplementation(async (pickcode: string) => ({ url: { url: `https://video.example/${pickcode}.mp4` } }))
  api.hls.mockResolvedValue([])
  api.info.mockImplementation(async ({ pickcode }: { pickcode: string }) => ({
    state: true,
    parent_id: '42',
    file_id: pickcode,
    file_name: `${pickcode}.mp4`,
    pick_code: pickcode,
    width: 1920,
    height: 1080,
    play_long: '10',
    file_size: '100',
  }))
  api.playlist.mockResolvedValue({ path: [{ cid: '42', name: '视频' }], data: [] })
  api.subtitles.mockResolvedValue({ data: { list: [] } })
  api.attributes.mockResolvedValue({ state: true, data: { file_name: '文件属性.mp4', file_category: 1, size: '100B' } })
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  if (scrollIntoView)
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollIntoView)
  else
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  if (scrollTo)
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', scrollTo)
  else
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
  if (elementFromPoint)
    Object.defineProperty(document, 'elementFromPoint', elementFromPoint)
  else
    Reflect.deleteProperty(document, 'elementFromPoint')
  dialogMethods.forEach((name, index) => {
    const descriptor = dialogDescriptors[index]
    if (descriptor)
      Object.defineProperty(HTMLDialogElement.prototype, name, descriptor)
    else
      Reflect.deleteProperty(HTMLDialogElement.prototype, name)
  })
})

async function mount(path = '/video/A') {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(DndRoot, null, { default: () => h(ModalHost, { service: appModal }, { default: () => h(RouterView) }) }),
    }),
  })
  app.use(createPinia())
  app.use(router)
  apps.push(app)
  await router.push(path)
  await router.isReady()
  app.mount(root)
  return root
}

async function openFileMenu(root: HTMLElement) {
  await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('button[aria-label="更多文件操作"]')).not.toBeNull())
  root.querySelector<HTMLButtonElement>('button[aria-label="更多文件操作"]')!.click()
  return await vi.waitFor(() => {
    const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="播放器操作"]')
    expect(menu).not.toBeNull()
    return menu!
  })
}

it('关闭自动播放下一集时停留当前视频，重新开启后播完切换到下一项', async () => {
  api.playlist.mockResolvedValue({
    path: [{ cid: '42', name: '视频' }],
    data: ['A', 'B'].map(pc => ({ pc, fid: pc, n: `${pc}.mp4`, s: '100', play_long: 300, current_time: 0, sha: pc })),
  })
  const preferences = usePlayerPreferences()
  preferences.value.autoPlayNext = false
  const root = await mount()
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/A.mp4'))
  await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('button[title^="下一集"]')?.disabled).toBe(false))

  vi.useFakeTimers()
  root.querySelector('video')!.dispatchEvent(new Event('ended'))
  await vi.advanceTimersByTimeAsync(100)
  expect(router.currentRoute.value.params).toMatchObject({ pickCode: 'A' })
  expect(root.querySelector('video')?.src).toBe('https://video.example/A.mp4')

  preferences.value.autoPlayNext = true
  root.querySelector('video')!.dispatchEvent(new Event('ended'))
  await vi.advanceTimersByTimeAsync(100)
  const countdown = root.querySelector('[data-app-next-episode-countdown]')
  expect(countdown?.textContent).toContain('即将播放下一集')
  expect(countdown?.textContent).toContain('2 / 2')
  expect(countdown?.textContent).toContain('B.mp4')
  expect(root.querySelector('[aria-label="自动播放下一集倒计时"]')?.getAttribute('aria-valuenow')).toBe('5')
  await vi.advanceTimersByTimeAsync(4900)
  await vi.advanceTimersByTimeAsync(100)
  vi.useRealTimers()
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/B.mp4'))
})

it.each([
  ['65', 65],
  ['0', 0],
  ['invalid', 0],
])('播放器收到快览定位 %s 时从 %i 秒开始', async (time, expectedTime) => {
  api.history.mockResolvedValue({ data: { time: 80 } })
  const root = await mount(`/video/A?t=${time}`)
  await vi.waitFor(() => {
    const media = root.querySelector('video')
    expect(media?.src).toBe('https://video.example/A.mp4')
    expect(media?.currentTime).toBeCloseTo(expectedTime, 3)
    expect(queryByRole(root, 'button', { name: '恢复上次播放位置 01:20' })).not.toBeNull()
  })

  await router.push('/video/B')
  await vi.waitFor(() => {
    const media = root.querySelector('video')
    expect(media?.src).toBe('https://video.example/B.mp4')
    expect(media?.currentTime).toBe(0)
  })
})

it('倒计时中跳转进度后不会自动切换', async () => {
  api.playlist.mockResolvedValue({
    path: [{ cid: '42', name: '视频' }],
    data: ['A', 'B'].map(pc => ({ pc, fid: pc, n: `${pc}.mp4`, s: '100', play_long: 300, current_time: 0, sha: pc })),
  })
  const root = await mount()
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/A.mp4'))
  await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('button[title^="下一集"]')?.disabled).toBe(false))
  vi.useFakeTimers()
  const video = root.querySelector('video')!
  video.dispatchEvent(new Event('ended'))
  await vi.advanceTimersByTimeAsync(0)
  video.dispatchEvent(new Event('seeking'))
  await vi.advanceTimersByTimeAsync(6000)
  expect(root.textContent).not.toContain('即将播放下一集')
  expect(router.currentRoute.value.params).toMatchObject({ pickCode: 'A' })
})

it('倒计时可以取消或立即播放，取消后的计时器不会再切换', async () => {
  api.playlist.mockResolvedValue({
    path: [{ cid: '42', name: '视频' }],
    data: ['A', 'B'].map(pc => ({ pc, fid: pc, n: `${pc}.mp4`, s: '100', play_long: 300, current_time: 0, sha: pc })),
  })
  const root = await mount()
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/A.mp4'))
  await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('button[title^="下一集"]')?.disabled).toBe(false))
  vi.useFakeTimers()
  root.querySelector('video')!.dispatchEvent(new Event('ended'))
  await vi.advanceTimersByTimeAsync(1000)
  const countdown = root.querySelector('[data-app-next-episode-countdown]')
  expect(countdown?.textContent).toContain('即将播放下一集')
  expect(countdown?.textContent).toContain('2 / 2')
  expect(countdown?.textContent).toContain('B.mp4')
  expect(root.querySelector('[aria-label="自动播放下一集倒计时"]')?.getAttribute('aria-valuenow')).toBe('4')
  expect(root.querySelector('[data-app-player-play-animation]')).toBeNull()
  const next = [...root.querySelectorAll('button')].find(button => button.textContent?.trim() === '下一集')!
  expect(document.activeElement).toBe(next)
  next.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await vi.advanceTimersByTimeAsync(6000)
  expect(router.currentRoute.value.params).toMatchObject({ pickCode: 'A' })
  root.querySelector('video')!.dispatchEvent(new Event('ended'))
  // Vue 忽略捕获阶段记录时间与新注册的按钮监听器处于同一毫秒的点击。
  await vi.advanceTimersByTimeAsync(1)
  ;[...root.querySelectorAll('button')].find(button => button.textContent?.trim() === '下一集')!.click()
  await vi.advanceTimersByTimeAsync(0)
  vi.useRealTimers()
  await vi.waitFor(() => expect(router.currentRoute.value.params).toMatchObject({ pickCode: 'B' }))
})

it('播放列表未就绪时仍可查看当前文件信息', async () => {
  api.playlist.mockReturnValue(new Promise(() => {}))
  const root = await mount()
  const menu = await openFileMenu(root)
  expect(menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="rename"]')?.disabled).toBe(true)
  expect(menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="info"]')?.disabled).toBe(false)
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="info"]')!.click()
  await vi.waitFor(() => expect(api.attributes).toHaveBeenCalledWith({ cid: 'A' }, expect.any(AbortSignal)))
  await vi.waitFor(() => expect(document.body.textContent).toContain('文件属性.mp4'))
  await vi.waitFor(() => expect(document.body.textContent).toContain('1920 × 1080'))
  expect(document.body.textContent).toContain('00:10')
  expect(api.info).toHaveBeenCalledWith({ pickcode: 'A', share_id: '0', local: '1' }, expect.any(AbortSignal))
})

it('播放列表未就绪时仍可从顶部菜单下载当前视频原文件', async () => {
  api.playlist.mockReturnValue(new Promise(() => {}))
  const root = await mount()
  const menu = await openFileMenu(root)
  expect(menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="download"]')?.disabled).toBe(false)
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="download"]')!.click()

  await vi.waitFor(() => expect(api.openDownload).toHaveBeenCalledExactlyOnceWith(
    'https://video.example/A.mp4',
    { active: false, insert: true },
  ))
  expect(document.querySelector('dialog[open]')?.textContent).toContain('A.mp4')
  expect(document.querySelector('dialog[open]')?.textContent).toContain('已交给浏览器')
  expect(root.querySelector('video')?.src).toBe('https://video.example/A.mp4')
})

it('旧历史查询迟到时，实际播放地址和文件标题仍属于当前视频', async () => {
  const history = deferred<{ data: { time: number } }>()
  api.history.mockReturnValueOnce(history.promise)
  const root = await mount()
  await router.push('/video/B')
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/B.mp4'))

  vi.useFakeTimers()
  history.resolve({ data: { time: 20 } })
  await vi.advanceTimersByTimeAsync(100)

  expect({
    url: root.querySelector('video')?.src,
    heading: root.querySelector('[data-app-video-title]')?.textContent?.trim(),
    title: document.title,
  }).toEqual({ url: 'https://video.example/B.mp4', heading: 'B.MP4', title: 'B.mp4' })
})

it('新视频先从头开始，历史到达后可点击恢复且不受旧查询影响', async () => {
  const oldHistory = deferred<{ data: { time: number } }>()
  const history = deferred<{ data: { time: number } }>()
  const resumeButton = { name: '恢复上次播放位置 00:40' }
  api.history.mockReturnValueOnce(oldHistory.promise).mockReturnValueOnce(history.promise)
  const root = await mount()
  await router.push('/video/B')
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/B.mp4'))
  expect(root.querySelector('video')?.currentTime).toBe(0)
  expect(queryByRole(root, 'button', { name: /^恢复上次播放位置/ })).toBeNull()

  history.resolve({ data: { time: 40 } })
  oldHistory.resolve({ data: { time: 200 } })
  const resume = await vi.waitFor(() => getByRole<HTMLButtonElement>(root, 'button', resumeButton))
  expect(root.querySelector('video')?.currentTime).toBe(0)
  expect(resume.disabled).toBe(false)
  resume.click()
  await vi.waitFor(() => {
    expect(root.querySelector('video')?.currentTime).toBeCloseTo(40, 3)
    expect(queryByRole(root, 'button', { name: /^恢复上次播放位置/ })).toBeNull()
  })
})

it('首集信息迟到时，切换后的当前视频仍有可用的播放列表', async () => {
  const info = deferred<object>()
  api.info.mockReturnValueOnce(info.promise)
  api.playlist.mockResolvedValue({
    path: [{ cid: '42', name: '视频' }],
    data: [{ pc: 'B', fid: 'B', n: 'B.mp4', s: '100', play_long: 300, current_time: 0, sha: 'B' }],
  })
  const root = await mount()
  await router.push('/video/B')
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/B.mp4'))
  root.querySelector<HTMLButtonElement>('button[aria-label="播放列表"]')!.click()

  await vi.waitFor(() => expect(document.querySelector('a[aria-current="true"]')?.textContent).toContain('B.mp4'))
  document.querySelector<HTMLButtonElement>('button[aria-label="关闭播放列表"]')!.click()
  info.resolve({ parent_id: 'old-folder', file_id: 'A', file_name: 'A.mp4', pick_code: 'A' })
  vi.useFakeTimers()
  await vi.advanceTimersByTimeAsync(100)
  expect(document.title).toBe('B.mp4')
})

it('新视频等待历史和文件信息期间，迟到的旧信息不会显示或启用文件操作', async () => {
  const oldInfo = deferred<object>()
  const currentInfo = deferred<object>()
  const history = deferred<{ data: { time: number } }>()
  api.info.mockReturnValueOnce(oldInfo.promise).mockReturnValueOnce(currentInfo.promise)
  api.history.mockResolvedValueOnce({ data: { time: 0 } }).mockReturnValueOnce(history.promise)
  const root = await mount()
  await router.push('/video/B')
  vi.useFakeTimers()
  oldInfo.resolve({ parent_id: 'old-folder', file_id: 'A', file_name: 'A.mp4', pick_code: 'A' })
  await vi.advanceTimersByTimeAsync(100)

  expect(root.querySelector('[data-app-video-title-skeleton]')).not.toBeNull()
  expect(root.querySelector('button[aria-label="收藏"]')).toBeNull()
  expect(root.querySelector('button[aria-label="更多文件操作"]')).toBeNull()
  expect(document.title).toBe('video-test')

  vi.useRealTimers()
  currentInfo.resolve({ parent_id: '42', file_id: 'B', file_name: 'B.mp4', pick_code: 'B' })
  history.resolve({ data: { time: 0 } })
  await vi.waitFor(() => {
    expect(root.querySelector('[data-app-video-title]')?.textContent?.trim()).toBe('B.MP4')
    expect(root.querySelector('video')?.src).toBe('https://video.example/B.mp4')
  })
  const menu = await openFileMenu(root)
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="download"]')!.click()
  await vi.waitFor(() => expect(api.openDownload).toHaveBeenCalledExactlyOnceWith(
    'https://video.example/B.mp4',
    { active: false, insert: true },
  ))
  expect(document.querySelector('dialog[open]')?.textContent).toContain('B.mp4')
})

it('浏览器后退和前进后，地址与标题保持当前导航，旧响应不能覆盖', async () => {
  const staleInfo = deferred<object>()
  api.info.mockResolvedValueOnce({ parent_id: '42', file_id: 'A', file_name: 'A.mp4', pick_code: 'A' })
    .mockReturnValueOnce(staleInfo.promise)
  const root = await mount()
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/A.mp4'))
  await router.push('/video/B')
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/B.mp4'))

  router.back()
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/A.mp4'))
  expect(document.title).toBe('A.mp4')
  router.forward()
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/B.mp4'))
  vi.useFakeTimers()
  staleInfo.resolve({ parent_id: 'old-folder', file_id: 'B', file_name: '旧标题.mp4', pick_code: 'B' })
  await vi.advanceTimersByTimeAsync(100)

  expect(root.querySelector('[data-app-video-title]')?.textContent?.trim()).toBe('B.MP4')
  expect(document.title).toBe('B.mp4')
  expect(root.querySelector('video')?.src).toBe('https://video.example/B.mp4')
})

it('离开播放页会取消片源请求，迟到的资料不会启动播放或更新标题', async () => {
  const history = deferred<{ data: { time: number } }>()
  const info = deferred<object>()
  const download = deferred<{ url: { url: string } }>()
  api.history.mockReturnValueOnce(history.promise)
  api.info.mockReturnValueOnce(info.promise)
  api.download.mockReturnValueOnce(download.promise)
  await mount()
  expect(api.download).toHaveBeenCalledExactlyOnceWith('A', expect.any(AbortSignal), {
    allowFallback: false,
    silentGlobalError: true,
  })
  apps.pop()!.unmount()
  document.title = '其他页面'
  vi.useFakeTimers()
  history.resolve({ data: { time: 20 } })
  info.resolve({ parent_id: '42', file_id: 'A', file_name: 'A.mp4', pick_code: 'A' })
  download.resolve({ url: { url: 'https://video.example/A.mp4' } })
  await vi.advanceTimersByTimeAsync(100)

  expect(document.title).toBe('其他页面')
  expect(document.querySelector('video')).toBeNull()
  expect(api.download.mock.calls[0]?.[1].aborted).toBe(true)
  expect(api.download).toHaveBeenCalledTimes(1)
})

it.each(['0', '42'])('从播放器移动时默认打开当前视频所在目录 %s', async (cid) => {
  api.info.mockResolvedValue({ state: true, parent_id: cid, file_id: 'A', file_name: 'A.mp4', pick_code: 'A' })
  api.playlist.mockReturnValue(new Promise(() => {}))
  api.getShortcuts.mockResolvedValue({ state: true, data: { list: [] } })
  api.getMoveTargets.mockResolvedValue({ state: true, data: { list: [] } })
  api.getFilesWithFallback.mockResolvedValue({
    state: true,
    data: [],
    count: 0,
    path: [{ cid: '0', name: '根目录' }, ...(cid === '0' ? [] : [{ cid, name: '视频目录' }])],
  })
  const root = await mount()
  const menu = await openFileMenu(root)
  expect(menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="move"]')?.disabled).toBe(false)
  menu.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="move"]')!.click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).not.toBeNull())
  const dialog = document.querySelector('dialog[open]')!
  try {
    const label = cid === '0' ? '当前位置：全部文件' : '查看路径，当前：视频目录'
    await vi.waitFor(() => expect(dialog.querySelector(`[aria-label="${label}"]`)).not.toBeNull())
    expect(router.currentRoute.value.query.fb_cid).toBe(cid)
    expect(api.getFilesWithFallback).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cid, nf: '1' }), expect.any(AbortSignal))
  }
  finally {
    ;[...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '取消')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBeUndefined())
    await vi.waitFor(() => expect(document.body.contains(dialog)).toBe(false))
  }
})

it.each(['empty', 'rejected'] as const)('未转码视频（HLS %s）显示预览图警告且悬停与拖动不显示缩略图，切到转码视频后清除警告', async (hlsMode) => {
  if (hlsMode === 'empty')
    api.hls.mockResolvedValueOnce([])
  else
    api.hls.mockRejectedValueOnce(new Error('m3u8 不可用'))
  api.hls.mockResolvedValueOnce([{ url: 'https://video.example/B.m3u8', quality: 1080 }])
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 404 })))

  const resizeListeners: { target: Element, callback: ResizeObserverCallback, observer: ResizeObserver }[] = []
  vi.stubGlobal('ResizeObserver', class implements ResizeObserver {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) {
      resizeListeners.push({ target, callback: this.callback, observer: this })
    }

    unobserve() {}
    disconnect() {}
  })

  const root = await mount()
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/A.mp4'))
  root.querySelector('video')!.dispatchEvent(new Event('canplay'))

  const warningButton = await vi.waitFor(() => {
    const button = root.querySelector<HTMLButtonElement>('button[aria-label="查看播放警告"]')
    expect(button).not.toBeNull()
    return button!
  })
  warningButton.click()
  await vi.waitFor(() => {
    expect(root.textContent).toContain('预览图')
    expect(root.textContent).toContain('视频未转码，不支持悬停与拖拽预览图')
  })
  warningButton.click()
  await vi.waitFor(() => expect(warningButton.getAttribute('aria-expanded')).toBe('false'))

  const viewport = root.querySelector<HTMLElement>('[data-app-player-viewport]')!
  const track = root.querySelector<HTMLElement>('[data-canplay="true"]:not([aria-hidden="true"]) [data-app-player-progress-track]')!
  vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1064, 600))
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(32, 500, 1000, 24))
  for (const listener of resizeListeners) {
    if (listener.target === track) {
      listener.callback([
        {
          target: track,
          contentRect: new DOMRect(0, 0, 1000, 24),
          contentBoxSize: [{ inlineSize: 1000, blockSize: 24 }],
          borderBoxSize: [{ inlineSize: 1000, blockSize: 24 }],
        } as unknown as ResizeObserverEntry,
      ], listener.observer)
    }
  }

  track.dispatchEvent(new PointerEvent('pointerenter', { clientX: 532, bubbles: true }))
  await vi.waitFor(() => {
    const caption = root.querySelector('[data-app-player-preview-caption]')
    expect(caption?.textContent).toContain('02:30')
    expect(caption?.closest('[aria-hidden]')?.getAttribute('aria-hidden')).toBe('false')
  })
  expect(root.querySelector('[data-app-player-thumbnail] canvas')).toBeNull()
  expect(root.querySelector('[aria-label="预览加载中"]')).toBeNull()
  expect(root.querySelector('[role="alert"]')).toBeNull()

  track.dispatchEvent(new PointerEvent('pointerdown', { isPrimary: true, clientX: 282, bubbles: true }))
  await vi.waitFor(() => {
    expect(root.querySelector('[data-app-player-preview-caption]')?.textContent).toContain('01:15')
  })
  expect(root.querySelector('[data-app-player-scrub-preview]')).toBeNull()
  expect(root.querySelector('[data-app-player-thumbnail] canvas')).toBeNull()
  expect(root.querySelector('[aria-label="预览加载中"]')).toBeNull()
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: 282, bubbles: true }))
  track.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }))

  await router.push('/video/B')
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/B.mp4'))
  await vi.waitFor(() => expect(root.querySelector('button[aria-label="查看播放警告"]')).toBeNull())
})

it('播放页将恢复历史、暂停确认与关闭自动连播时的播完事件正确同步到播放历史', async () => {
  api.history.mockResolvedValue({ data: { time: 40, add_time: 1000 } })
  api.update.mockResolvedValue({ state: true })
  const preferences = usePlayerPreferences()
  preferences.value.autoPlayNext = false

  const root = await mount('/video/A')
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/A.mp4'))
  const resume = await vi.waitFor(() => {
    const button = getByRole<HTMLButtonElement>(root, 'button', { name: '恢复上次播放位置 00:40' })
    expect(button.disabled).toBe(false)
    return button
  })
  const video = root.querySelector('video')!

  vi.useFakeTimers()
  resume.click()
  video.dispatchEvent(new Event('seeked'))
  await vi.advanceTimersByTimeAsync(2_000)
  // 恢复上次播放位置本身不重复上报 40
  expect(api.update).not.toHaveBeenCalled()

  // 持续暂停满 1s 上报暂停点
  video.currentTime = 75
  video.dispatchEvent(new Event('pause'))
  await vi.advanceTimersByTimeAsync(1_000)
  expect(api.update).toHaveBeenCalledTimes(1)
  expect(api.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ pick_code: 'A', time: 75 }),
    { silentGlobalError: true },
  )

  // 即使关闭自动连播，播完事件也应立即上报完整时长 300
  video.dispatchEvent(new Event('ended'))
  await vi.advanceTimersByTimeAsync(0)
  expect(api.update).toHaveBeenCalledTimes(2)
  expect(api.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ pick_code: 'A', time: 300 }),
    { silentGlobalError: true },
  )
})
