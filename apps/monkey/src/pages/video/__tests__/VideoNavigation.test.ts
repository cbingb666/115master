// @vitest-environment jsdom

import { PlayerCoreType, VIDEO_SOURCE_EXTENSION } from '@115master/player-session'
import { DndRoot, ModalHost, PopupHost } from '@115master/ui'
import { getByRole, queryByRole } from '@testing-library/dom'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import { RouterView } from 'vue-router'
import { appModal } from '@/app/modal'
import { router } from '@/app/router'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import * as accounts from '../data/historyAccount'
import { historyPrivacy } from '../data/historyPrivacy'
import { startPendingHistoryBootSync } from '../data/historySync'
import { openRecentVideo } from '../data/recentIntent'
import * as historyData from '../data/useDataHistory'
import { clearVideoSourceRequests } from '../data/videoSourceRequests'
import VideoPage from '../VideoPage'

const api = vi.hoisted(() => ({
  user: vi.fn(),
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
    user: { getUserAq: api.user },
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

function historyAt(pickCode: string, time: number) {
  return { state: true, data: { category: 1, pick_code: pickCode, time, add_time: Math.floor(Date.now() / 1000) } }
}

beforeEach(async () => {
  clearVideoSourceRequests()
  vi.resetAllMocks()
  api.user.mockResolvedValue({ state: true, data: { uid: '101' } })
  await accounts.verifyHistoryAccount()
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
  api.history.mockImplementation(async ({ pick_code }) => historyAt(pick_code, 0))
  api.update.mockResolvedValue({ state: true })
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
  accounts.clearHistoryAccount()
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

async function mountRecent() {
  router.addRoute({ name: 'recent-test', path: '/drive/recent', component: { render: () => null } })
  return mount('/drive/recent')
}

async function mountContinue() {
  const root = await mountRecent()
  const read = deferred<number | undefined>()
  const freshTime = shallowRef<number>()
  const lastTime = shallowRef(80)
  const handleRestored = vi.fn()
  const fetch = vi.fn(async (pickCode: string) => {
    if (pickCode === 'A')
      freshTime.value = await read.promise
  })
  const useHistory = historyData.useDataHistory
  vi.spyOn(historyData, 'useDataHistory').mockImplementation(() => ({
    ...useHistory(),
    isinit: shallowRef(true),
    freshTime,
    lastTime,
    fetch,
    handleRestored,
  }))
  await openRecentVideo(router, '101', 'A', 'continue', 'A')
  return { root, read, handleRestored, fetch }
}

async function currentVideo(root: HTMLElement, code = 'A') {
  return vi.waitFor(() => {
    const video = root.querySelector('video')!
    expect(video?.src).toBe(`https://video.example/${code}.mp4`)
    return video
  })
}

it('直达视频的首次账号核验未返回时，跨标签退出立即清屏，迟到回包不会重开', async () => {
  accounts.clearHistoryAccount()
  const pending = deferred<object>()
  api.user.mockReturnValueOnce(pending.promise)
  const stop = startPendingHistoryBootSync()
  try {
    const root = await mount()
    await currentVideo(root)
    expect(document.title).toBe('A.mp4')
    window.dispatchEvent(new StorageEvent('storage', { key: '115_master_history_reset', newValue: '1' }))
    await nextTick()
    expect(root.querySelector('video')).toBeNull()
    expect(document.title).toBe('115Master')
    expect(root.textContent).not.toContain('A.mp4')
    pending.resolve({ state: true, data: { uid: '101' } })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(accounts.historyAccount.value).toBeUndefined()
    expect(api.history).not.toHaveBeenCalled()
    expect(root.querySelector('video')).toBeNull()
  }
  finally {
    stop()
  }
})

it('重新聚焦时短暂离线保留原播放器，核验失败不写，恢复同账号后允许更新', async () => {
  api.history.mockResolvedValue({ state: true, data: { category: 1, pick_code: 'A', time: 0, add_time: 1000 } })
  const stop = startPendingHistoryBootSync()
  try {
    const root = await mount()
    const video = await currentVideo(root)
    vi.useFakeTimers()
    api.user.mockRejectedValue(new Error('offline'))
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(root.querySelector('video')).toBe(video)
    expect(document.title).toBe('A.mp4')
    video.currentTime = 40
    video.dispatchEvent(new Event('pause'))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(api.update).not.toHaveBeenCalled()
    api.user.mockResolvedValue({ state: true, data: { uid: '101' } })
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    video.currentTime = 70
    video.dispatchEvent(new Event('pause'))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(api.update).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(14_000)
    expect(api.history).toHaveBeenCalledTimes(2)
    expect(root.querySelector('video')).toBe(video)
    expect(api.update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ time: 70 }), expect.anything())
  }
  finally {
    stop()
  }
})

it.each(['continue', 'prompt', 'replay'] as const)('断点读取失败时只向主动继续播放的用户提示，当前模式为 %s', async (mode) => {
  api.history.mockRejectedValueOnce(new Error('offline'))
  const root = await mountRecent()
  await openRecentVideo(router, '101', 'A', mode, 'A')
  const video = await currentVideo(root)
  expect(video.currentTime).toBe(0)
  const hint = root.querySelector('[data-app-player-hud]')?.textContent ?? ''
  expect(hint.includes('读取进度失败')).toBe(mode === 'continue')
  if (mode === 'continue')
    expect(hint).toContain('原进度保留')
  vi.useFakeTimers()
  video.dispatchEvent(new Event('pause'))
  await vi.advanceTimersByTimeAsync(4_500)
  expect(root.textContent).not.toContain('自动恢复超时')
  expect(api.update).not.toHaveBeenCalled()
})

it('最近播放继续时仍拒绝缺少提取码的断点', async () => {
  api.history.mockResolvedValueOnce({ state: true, data: { time: 13, add_time: 1000 } })
  const root = await mountRecent()
  await openRecentVideo(router, '101', 'A', 'continue', 'A')
  const video = await currentVideo(root)
  video.dispatchEvent(new Event('canplay'))
  await vi.waitFor(() => expect(root.textContent).toContain('读取进度失败'))
  expect(video.currentTime).toBe(0)
  expect(queryByRole(root, 'button', { name: /恢复到/ })).toBeNull()
  expect(api.update).not.toHaveBeenCalled()
})

it.each(['prompt', 'replay'] as const)('最近播放 %s 从头开始，只有普通打开保留手动恢复', async (mode) => {
  api.history.mockResolvedValue(historyAt('A', 80))
  const root = await mountRecent()
  await openRecentVideo(router, '101', 'A', mode, 'A')
  const video = await currentVideo(root)
  expect(api.history).toHaveBeenCalledOnce()
  const prompt = queryByRole(root, 'button', { name: '恢复到 01:20' })
  expect(Boolean(prompt)).toBe(mode === 'prompt')
  expect(video.currentTime).toBe(0)
  video.dispatchEvent(new Event('pause'))
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/drive/recent'))
  expect(api.update).not.toHaveBeenCalled()
})

function readyPreview() {
  return {
    pickCode: 'A',
    seconds: 17.25,
    positionChosen: true,
    sources: [{ name: 'Ultra', type: 'auto' as const, quality: 99999, url: 'https://video.example/A.mp4', extension: VIDEO_SOURCE_EXTENSION.unknown }],
    playback: { take: vi.fn(), dispose: vi.fn() },
  }
}

it('最近播放查到文件不匹配时释放快览，不启用缓存片源', async () => {
  const root = await mountRecent()
  const preview = readyPreview()
  api.info.mockResolvedValueOnce({ state: true, file_id: 'B', pick_code: 'A' })
  await openRecentVideo(router, '101', 'A', 'prompt', 'A', 'event-a', () => preview)
  await vi.waitFor(() => expect(preview.playback.dispose).toHaveBeenCalledOnce())
  expect(preview.playback.take).not.toHaveBeenCalled()
  expect(api.history).not.toHaveBeenCalled()
  expect(root.querySelector('video')).toBeNull()
})

it('最近播放从快览位置打开时保留手动恢复，下一条不继承快览位置', async () => {
  api.history.mockResolvedValueOnce(historyAt('A', 80))
  const root = await mountRecent()
  const preview = readyPreview()
  const info = deferred<unknown>()
  api.info.mockReturnValueOnce(info.promise)
  await openRecentVideo(router, '101', 'A', 'prompt', 'A', 'event-a', () => preview)
  expect(router.currentRoute.value.fullPath).toBe('/video/A')
  expect(preview.playback.take).not.toHaveBeenCalled()
  expect(api.history).not.toHaveBeenCalled()
  info.resolve({ state: true, file_id: 'A', pick_code: 'A', file_name: 'A.mp4', parent_id: '42' })
  const video = await currentVideo(root)
  expect(preview.playback.take).toHaveBeenCalledOnce()
  expect(api.download).not.toHaveBeenCalled()
  expect(api.hls).not.toHaveBeenCalled()
  expect(video.currentTime).toBeCloseTo(17.25, 4)
  expect(queryByRole(root, 'button', { name: '恢复到 01:20' })).not.toBeNull()
  await router.push('/video/B')
  expect((await currentVideo(root, 'B')).currentTime).toBe(0)
})

it('只有播放码的最近记录在视频接口补回已撤销文件号后不能取源、恢复或评分', async () => {
  const root = await mountRecent()
  historyPrivacy(accounts.historyAccount.value!).revoke({ fid: 'A' })
  await openRecentVideo(router, '101', 'A', 'continue')
  await vi.waitFor(() => expect(api.info).toHaveBeenCalledOnce())
  expect(api.download).not.toHaveBeenCalled()
  expect(api.attributes).not.toHaveBeenCalled()
  expect(api.history).not.toHaveBeenCalled()
  expect(root.textContent).not.toContain('A.mp4')
})

it.each(['评分先到', '断点先到', '文件冲突', '评分失败'])('评分属性只撤销当前同文件的私密结果：%s', async (order) => {
  const root = await mountRecent()
  const result = { state: true, code: 0, data: { file_id: order === '文件冲突' ? 'B' : 'A', is_private: 1, pick_code: 'A' } }
  const late = deferred<unknown>()
  if (order === '断点先到')
    api.attributes.mockReturnValueOnce(late.promise)
  else if (order === '评分失败')
    api.attributes.mockRejectedValueOnce(new Error('离线'))
  else
    api.attributes.mockResolvedValueOnce(result)
  api.history.mockResolvedValue(historyAt('A', 8))
  await openRecentVideo(router, '101', 'A', 'continue')
  await vi.waitFor(() => expect(api.attributes).toHaveBeenCalledOnce())
  if (order === '文件冲突' || order === '评分失败') {
    const video = await currentVideo(root)
    video.dispatchEvent(new Event('canplay'))
    await vi.waitFor(() => expect(video.currentTime).toBeCloseTo(8, 3))
    return
  }
  if (order === '断点先到') {
    await currentVideo(root)
    expect(api.history).toHaveBeenCalledOnce()
    late.resolve(result)
    await nextTick()
  }
  await vi.waitFor(() => expect(root.querySelector('[data-app-video-player]')).toBeNull())
  expect(historyPrivacy(accounts.historyAccount.value!).hidden({ pickCode: 'A' })).toBe(true)
  expect(root.textContent).not.toContain('A.mp4')
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/drive/recent'))
  expect(api.update).not.toHaveBeenCalled()
})

it.each(['切文件', '换号'])('迟到的私密评分只对发起时的账号与文件生效：%s', async (action) => {
  const root = await mountRecent()
  const late = deferred<unknown>()
  api.attributes.mockReturnValueOnce(late.promise)
  await openRecentVideo(router, '101', 'A', 'continue')
  await currentVideo(root)
  if (action === '换号') {
    accounts.clearHistoryAccount()
    await accounts.verifyHistoryAccount()
  }
  else {
    await router.push('/video/B')
    await vi.waitFor(() => expect(api.attributes).toHaveBeenCalledTimes(2))
  }
  late.resolve({ state: true, data: { file_id: 'A', pick_code: 'A', is_private: true } })
  await nextTick()
  const privacy = historyPrivacy(accounts.historyAccount.value!)
  expect(privacy.hidden({ pickCode: 'A' })).toBe(action === '切文件')
  expect(privacy.hidden({ pickCode: 'B' })).toBe(false)
})

it('继续播放等待媒体可用，用实际时长核对新断点，只恢复一次并保留同目录选集', async () => {
  usePlayerPreferences().value.autoPlay = true
  const { root, read, handleRestored, fetch } = await mountContinue()
  read.resolve(40)
  const video = await currentVideo(root)
  expect(fetch).toHaveBeenCalledExactlyOnceWith('A', 'recent', 'A', undefined)
  expect(video.currentTime).toBe(0)
  expect(api.playlist).toHaveBeenCalledWith('42')
  video.dispatchEvent(new Event('canplay'))
  await vi.waitFor(() => expect(handleRestored).toHaveBeenCalledExactlyOnceWith(40))
  expect(video.currentTime).toBeCloseTo(40, 3)
  expect(queryByRole(root, 'button', { name: /恢复到/ })).toBeNull()
  video.currentTime = 75
  video.dispatchEvent(new Event('canplay'))
  await nextTick()
  expect(video.currentTime).toBe(75)
  expect(handleRestored).toHaveBeenCalledOnce()
})

it.each([295, 300, 0, -1, Number.NaN, undefined])('断点 %s 未通过校验时不跳转到缓存时间', async (time) => {
  const { root, read, handleRestored } = await mountContinue()
  read.resolve(time)
  const video = await currentVideo(root)
  await vi.waitFor(() => expect(queryByRole(root, 'button', { name: '恢复到 01:20' })).not.toBeNull())
  expect(video.currentTime).toBe(0)
  expect(handleRestored).not.toHaveBeenCalled()
})

it.each(['拖动', '键盘', '跳转', '切集', '切号'] as const)('用户%s后，迟到的新断点不改变播放位置', async (action) => {
  const { root, read, handleRestored } = await mountContinue()
  let video = await currentVideo(root)
  const track = root.querySelector<HTMLElement>('[data-app-player-progress-track][role="slider"]')!
  if (action === '拖动') {
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 24))
    track.dispatchEvent(new PointerEvent('pointerdown', { isPrimary: true, clientX: 200, bubbles: true }))
    await nextTick()
    expect(track.closest('[data-dragging]')?.getAttribute('data-dragging')).toBe('true')
  }
  else if (action === '键盘') {
    track.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(video.currentTime).toBeGreaterThan(0)
  }
  else if (action === '跳转') {
    video.currentTime = 12
    video.dispatchEvent(new Event('seeking'))
  }
  else if (action === '切集') {
    await router.push('/video/B')
    video = await currentVideo(root, 'B')
  }
  else {
    api.user.mockResolvedValueOnce({ state: true, data: { uid: '102' } })
    await accounts.verifyHistoryAccount()
    await nextTick()
    expect(root.querySelector('video')).toBeNull()
    expect(root.textContent).not.toContain('A.mp4')
    expect(document.title).toBe('115Master')
  }
  const position = video.currentTime
  vi.useFakeTimers()
  read.resolve(40)
  await vi.advanceTimersByTimeAsync(50)
  expect(video.currentTime).toBe(position)
  expect(handleRestored).not.toHaveBeenCalled()
})

it.each(['断点', '时长'])('等候%s超时后不跳转', async (late) => {
  if (late === '时长')
    vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(Number.NaN)
  vi.useFakeTimers()
  const { root, read, handleRestored } = await mountContinue()
  if (late === '时长')
    read.resolve(40)
  const video = await currentVideo(root)
  await vi.advanceTimersByTimeAsync(4000)
  expect(root.querySelector('[data-app-player-hud]')?.textContent).toContain('自动恢复超时')
  read.resolve(40)
  await vi.advanceTimersByTimeAsync(50)
  expect(video.currentTime).toBe(0)
  expect(handleRestored).not.toHaveBeenCalled()
  expect(queryByRole(root, 'button', { name: '恢复到 01:20' })).not.toBeNull()
})

it('主动继续在跳转前无法复核账号时提示并保留原播放器', async () => {
  const { root, read, handleRestored } = await mountContinue()
  const video = await currentVideo(root)
  api.user.mockRejectedValueOnce(new Error('offline'))
  read.resolve(40)
  await vi.waitFor(() => expect(root.querySelector('[data-app-player-hud]')?.textContent).toContain('暂时无法确认账号'))
  expect(root.querySelector('video')).toBe(video)
  expect(video.currentTime).toBe(0)
  expect(handleRestored).not.toHaveBeenCalled()
  expect(api.update).not.toHaveBeenCalled()
})

it('跳转前重验身份期间用户已经选点，核验成功也不抢回位置', async () => {
  const { root, read, handleRestored } = await mountContinue()
  const video = await currentVideo(root)
  const verify = deferred<typeof accounts.historyAccount.value>()
  const check = vi.spyOn(accounts, 'verifyHistoryAccount').mockReturnValueOnce(verify.promise)
  read.resolve(40)
  await vi.waitFor(() => expect(check).toHaveBeenCalledOnce())
  video.currentTime = 17
  video.dispatchEvent(new Event('seeking'))
  verify.resolve(accounts.historyAccount.value)
  await vi.waitFor(() => expect(queryByRole(root, 'button', { name: '恢复到 01:20' })).not.toBeNull())
  expect(video.currentTime).toBe(17)
  expect(handleRestored).not.toHaveBeenCalled()
})

it('账号不匹配或导航失败不会给下次普通播放留下意图', async () => {
  const root = await mountRecent()
  await expect(openRecentVideo(router, '102', 'A', 'replay')).rejects.toThrow('无法确认播放账号或文件')
  const remove = router.beforeEach(() => false)
  try {
    await expect(openRecentVideo(router, '101', 'A', 'replay')).rejects.toThrow('未能打开播放器')
  }
  finally {
    remove()
  }
  api.history.mockResolvedValue(historyAt('A', 80))
  await router.push('/video/A')
  await currentVideo(root)
  expect(queryByRole(root, 'button', { name: '恢复到 01:20' })).not.toBeNull()
})

it.each([
  { file_id: 'other' },
  { pick_code: 'other' },
  { share_id: 82 },
])('最近播放的视频响应与个人文件不符时不取源或同步，重试时重新核实 %o', async (conflict) => {
  api.info.mockResolvedValueOnce({ state: true, file_id: 'A', pick_code: 'A', file_name: '错误文件.mp4', parent_id: '42', ...conflict })
  const { root, fetch, read, handleRestored } = await mountContinue()
  const retry = await vi.waitFor(() => getByRole<HTMLButtonElement>(root, 'button', { name: '重试' }))
  expect(root.textContent).not.toContain('错误文件')
  expect(document.title).not.toContain('错误文件')
  expect(api.download).not.toHaveBeenCalled()
  expect(api.hls).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
  retry.click()
  read.resolve(40)
  const video = await currentVideo(root)
  expect(fetch).toHaveBeenCalledExactlyOnceWith('A', 'recent', 'A', undefined)
  expect(video.currentTime).toBe(0)
  expect(handleRestored).not.toHaveBeenCalled()
})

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
  api.history.mockImplementation(async ({ pick_code }) => historyAt(pick_code, 80))
  const root = await mount(`/video/A?t=${time}`)
  await vi.waitFor(() => {
    const media = root.querySelector('video')
    expect(media?.src).toBe('https://video.example/A.mp4')
    expect(media?.currentTime).toBeCloseTo(expectedTime, 3)
    expect(queryByRole(root, 'button', { name: '恢复到 01:20' })).not.toBeNull()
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

it.each([
  [4.2, []],
  [12.24, [12]],
] as const)('重播到 4.2 秒，读取断点期间跳到 %s 秒时区分原地换源和真实拖动', async (target, expected) => {
  const history = deferred<ReturnType<typeof historyAt>>()
  api.history.mockReturnValueOnce(history.promise)
  const root = await mountRecent()
  await openRecentVideo(router, '101', 'A', 'replay', 'A')
  const video = await currentVideo(root)
  await vi.waitFor(() => expect(api.history).toHaveBeenCalledOnce())
  vi.useFakeTimers()
  video.currentTime = 4.2
  video.dispatchEvent(new Event('timeupdate'))
  video.currentTime = target
  video.dispatchEvent(new Event('seeking'))
  history.resolve(historyAt('A', 80))
  await vi.advanceTimersByTimeAsync(0)
  video.dispatchEvent(new Event('timeupdate'))
  video.dispatchEvent(new Event('seeked'))
  await vi.advanceTimersByTimeAsync(2_000)
  expect(api.update.mock.calls.map(([data]) => data.time)).toEqual(expected)
})

it('旧历史查询迟到时，实际播放地址和文件标题仍属于当前视频', async () => {
  const history = deferred<ReturnType<typeof historyAt>>()
  api.history.mockReturnValueOnce(history.promise)
  const root = await mount()
  await vi.waitFor(() => expect(api.history).toHaveBeenCalledOnce())
  await router.push('/video/B')
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/B.mp4'))

  vi.useFakeTimers()
  history.resolve(historyAt('A', 20))
  await vi.advanceTimersByTimeAsync(100)

  expect({
    url: root.querySelector('video')?.src,
    heading: root.querySelector('[data-app-video-title]')?.textContent?.trim(),
    title: document.title,
  }).toEqual({ url: 'https://video.example/B.mp4', heading: 'B.MP4', title: 'B.mp4' })
})

it('普通视频历史缺少提取码时可手动恢复到 13 秒，拖到 24 秒退出只写一次', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(34)
  api.history.mockResolvedValueOnce({ state: true, data: { time: 13, category: 1, add_time: 1000 } })
  const root = await mount('/video/A')
  const video = await currentVideo(root)
  const resume = await vi.waitFor(() => {
    const button = getByRole<HTMLButtonElement>(root, 'button', { name: '恢复到 00:13' })
    expect(button.disabled).toBe(false)
    return button
  })
  expect(video.currentTime).toBe(0)
  resume.click()
  await vi.waitFor(() => expect(video.currentTime).toBeCloseTo(13, 3))
  video.dispatchEvent(new Event('seeked'))
  await nextTick()
  video.currentTime = 24.14
  video.dispatchEvent(new Event('seeking'))
  video.dispatchEvent(new Event('timeupdate'))
  video.dispatchEvent(new Event('seeked'))
  apps.pop()?.unmount()
  await vi.waitFor(() => expect(api.update.mock.calls.map(([data]) => [data.pick_code, data.time])).toEqual([['A', 24]]))
})

it('新视频先从头开始，历史到达后可点击恢复且不受旧查询影响', async () => {
  const oldHistory = deferred<ReturnType<typeof historyAt>>()
  const history = deferred<ReturnType<typeof historyAt>>()
  const resumeButton = { name: '恢复到 00:40' }
  api.history.mockReturnValueOnce(oldHistory.promise).mockReturnValueOnce(history.promise)
  const root = await mount()
  await vi.waitFor(() => expect(api.history).toHaveBeenCalledOnce())
  await router.push('/video/B')
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/B.mp4'))
  expect(root.querySelector('video')?.currentTime).toBe(0)
  expect(queryByRole(root, 'button', { name: /^恢复到 / })).toBeNull()

  history.resolve(historyAt('B', 40))
  oldHistory.resolve(historyAt('A', 200))
  const resume = await vi.waitFor(() => getByRole<HTMLButtonElement>(root, 'button', resumeButton))
  expect(root.querySelector('video')?.currentTime).toBe(0)
  expect(resume.disabled).toBe(false)
  resume.click()
  await vi.waitFor(() => {
    expect(root.querySelector('video')?.currentTime).toBeCloseTo(40, 3)
    expect(queryByRole(root, 'button', { name: /^恢复到 / })).toBeNull()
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
  const history = deferred<ReturnType<typeof historyAt>>()
  api.info.mockReturnValueOnce(oldInfo.promise).mockReturnValueOnce(currentInfo.promise)
  api.history.mockResolvedValueOnce(historyAt('A', 0)).mockReturnValueOnce(history.promise)
  const root = await mount()
  await vi.waitFor(() => expect(api.history).toHaveBeenCalledOnce())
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
  history.resolve(historyAt('B', 0))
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
  const history = deferred<ReturnType<typeof historyAt>>()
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
  history.resolve(historyAt('A', 20))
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
  api.history.mockResolvedValue(historyAt('A', 40))
  const preferences = usePlayerPreferences()
  preferences.value.autoPlayNext = false

  const root = await mount('/video/A')
  await vi.waitFor(() => expect(root.querySelector('video')?.src).toBe('https://video.example/A.mp4'))
  const resume = await vi.waitFor(() => {
    const button = getByRole<HTMLButtonElement>(root, 'button', { name: '恢复到 00:40' })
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
    expect.objectContaining({ silentGlobalError: true }),
  )

  // 即使关闭自动连播，播完事件也应立即上报完整时长 300
  video.dispatchEvent(new Event('ended'))
  await vi.advanceTimersByTimeAsync(0)
  expect(api.update).toHaveBeenCalledTimes(2)
  expect(api.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ pick_code: 'A', time: 300 }),
    expect.objectContaining({ silentGlobalError: true }),
  )
})
