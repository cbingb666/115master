// @vitest-environment jsdom

import type { Ref } from 'vue'
import type { RecentItem } from '../model'
import { createModalService, ModalHost, PopupHost } from '@115master/ui'
import { fireEvent, screen, within } from '@testing-library/dom'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, shallowRef } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import * as routes from '@/app/routes'
import { spaceReadyKey } from '@/app/spaceReady'
import { provideGalleryPage } from '@/gallery/useGalleryRows'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'
import * as covers from '@/hooks/useVideoCover'
import * as sources from '@/pages/video/data/useVideoSource'

import RecentPage from '../RecentPage'

const useRecent = vi.hoisted(() => vi.fn())
vi.mock('../useRecent', () => ({ useRecent }))
const preview = vi.hoisted(() => ({ mute: vi.fn(), dispose: vi.fn() }))
vi.mock('@115master/player-session', async original => ({
  ...await original<typeof import('@115master/player-session')>(),
  usePlaybackSession() {
    const video = document.createElement('video')
    video.currentTime = 17.25
    const playerCore = ref({ duration: 210, currentTime: 17, paused: false, canplay: false, getRenderElement: () => video, setMute: preview.mute })
    queueMicrotask(() => playerCore.value.canplay = true)
    return {
      playerCore,
      fatalError: ref(),
      dispose: async () => {},
      releasePlayback: () => ({ dispose: preview.dispose }),
    }
  },
}))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { tag: { getLabels: vi.fn() } } }))
vi.mock('@/app/router', () => ({
  router: createRouter({
    history: createMemoryHistory(),
    routes: [{ name: 'drive', path: '/drive/:area?/:cid?', component: {} }],
  }),
}))

const videos: RecentItem[] = [
  { eventId: '101', fid: '11', name: '山脊.mkv', seconds: 65, duration: 210, watchedAt: 1720000000, cover: '/mock/a.jpg', tags: [] },
  { eventId: '102', fid: '12', name: '夜行.mp4', done: true, tags: [] },
  { eventId: '103', fid: '13', name: '海洋.mp4', duration: 320, tags: [] },
  { eventId: '104', fid: '14', name: '长镜头.mp4', seconds: 3670, tags: [] },
  { eventId: '105', fid: '15', name: '公路.mkv', seconds: 175, duration: 180, tags: [] },
  { eventId: '106', fid: '16', name: '视频文件', blocked: 'denied', cover: '/mock/private.jpg', tags: [] },
]
let app: ReturnType<typeof createApp>
let compact = false
const button = (name: string) => screen.getByRole('button', { name })

beforeEach(() => {
  compact = false
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width') ? !compact : query.includes('width <') && compact,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  document.elementFromPoint = () => document.body
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-recent-scroll') ? 810 : 100
  })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open')
  }
})

afterEach(() => {
  app.unmount()
  vi.useRealTimers()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mount(
  onUpdate?: (name: string, element: HTMLElement) => void,
  options?: { spaceReady?: Ref<boolean>, initial?: Partial<{ active: boolean, loading: boolean, checking: boolean, restoring: boolean, error: string }> },
) {
  const recent = {
    groups: shallowRef([{ title: '昨天', continued: true, items: videos }]),
    page: ref(2),
    size: ref(30),
    total: ref(36),
    view: ref('card'),
    accountId: ref('101'),
    status: ref('all'),
    ascending: ref(false),
    keyword: ref(''),
    starred: ref(false),
    tags: ref<string[]>([]),
    loading: ref(options?.initial?.loading ?? false),
    refreshing: ref(false),
    checking: ref(options?.initial?.checking ?? false),
    restoring: ref(options?.initial?.restoring ?? false),
    restoreItem: shallowRef<RecentItem>(),
    busy: ref(false),
    deleting: ref(false),
    paginated: ref(true),
    hasMore: ref(false),
    loadMore: vi.fn(),
    moreError: ref(''),
    error: ref(options?.initial?.error ?? ''),
    retryable: ref(true),
    filtered: ref(false),
    notice: ref(''),
    videoHref: vi.fn(),
    open: vi.fn(),
    starFiles: vi.fn(),
    rateFiles: vi.fn(),
    tagFiles: vi.fn(),
    removeFiles: vi.fn(),
    removeHistory: vi.fn(),
    retry: vi.fn(),
    refresh: vi.fn(),
    clearFilters: vi.fn(),
  }
  useRecent.mockReturnValue(recent)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ name: 'drive', path: '/drive/:area?/:cid?', component: {} }],
  })
  await router.push('/drive/recent')
  const entry = { id: 1, active: ref(options?.initial?.active ?? true), route: shallowRef(router.currentRoute.value), refresh: ref(0) }
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  app = createApp({
    setup() { provideGalleryPage() },
    render: () => h(PopupHost, null, {
      default: () => h(ModalHost, { service }, { default: () => h(RecentPage, { entry }) }),
    }),
  })
  if (options?.spaceReady)
    app.provide(spaceReadyKey, options.spaceReady)
  if (onUpdate) {
    app.mixin({
      updated() {
        onUpdate(this.$options.name ?? '', this.$el)
      },
    })
  }
  app.use(createPinia())
  app.use(router)
  app.mount(document.body.appendChild(document.createElement('div')))
  await nextTick()
  return { recent, router, entry }
}

it('空白右键刷新、全选后从底栏批量删除，结果返回前保留选择', async () => {
  const { recent } = await mount()
  const scroll = document.querySelector<HTMLElement>('[data-recent-scroll]')!
  fireEvent.contextMenu(scroll)
  const refresh = await screen.findByRole('menuitem', { name: '刷新' })
  refresh.click()
  await vi.waitFor(() => expect(recent.refresh).toHaveBeenCalledOnce())
  fireEvent.contextMenu(scroll)
  const select = await screen.findByRole('menuitem', { name: '全选' })
  select.click()
  const remove = await screen.findByRole('button', { name: '删除播放记录' })
  expect(screen.queryByText('复制文件名')).toBeNull()
  expect(screen.queryByText('打开所在文件夹')).toBeNull()
  remove.click()
  await nextTick()
  expect(recent.removeHistory).toHaveBeenCalledWith(videos)
  expect(button('删除文件').hasAttribute('disabled')).toBe(true)
  expect(recent.removeFiles).not.toHaveBeenCalled()
  expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(6)
  expect(screen.getAllByRole('button', { name: '退出多选' })).toHaveLength(1)
  expect(recent.open).not.toHaveBeenCalled()
})

it.each(['更多', '右键'])('%s菜单仅删除当前文件', async (trigger) => {
  const { recent } = await mount()
  if (trigger === '右键')
    fireEvent.contextMenu(button('打开 山脊.mkv'))
  else
    button('更多操作：山脊.mkv').click()
  const remove = await screen.findByRole('menuitem', { name: '删除文件' })
  expect(screen.getByRole('menuitem', { name: '删除播放记录' })).toBeTruthy()
  remove.click()
  expect(recent.removeFiles).toHaveBeenCalledWith([videos[0]])
  await nextTick()
  if (trigger === '右键')
    expect(screen.getByRole('checkbox', { checked: true }).getAttribute('aria-label')).toBe('选择 山脊.mkv')
  else
    expect(screen.queryByRole('checkbox', { checked: true })).toBeNull()
})

it('单选底栏同时保留定位操作', async () => {
  const { recent } = await mount()
  screen.getByRole('checkbox', { name: '选择 夜行.mp4' }).click()
  const dock = await screen.findByRole('button', { name: '删除文件' })
  button('删除播放记录').click()
  expect(recent.removeHistory).toHaveBeenCalledExactlyOnceWith([videos[1]])
  button('打开所在文件夹').click()
  expect(recent.open).toHaveBeenCalledWith(videos[1], 'folder', button('打开所在文件夹'))
  dock.click()
  expect(recent.removeFiles).toHaveBeenLastCalledWith([videos[1]])
})

it.each(['card', 'list'])('%s 框选后右键和 Shift+F10 仅操作选区，关闭菜单保留勾选', async (view) => {
  const { recent } = await mount()
  recent.view.value = view
  await nextTick()
  const scroll = document.querySelector<HTMLElement>('[data-recent-scroll]')!
  const first = screen.getByRole('article', { name: '山脊.mkv' })
  const second = screen.getByRole('article', { name: '夜行.mp4' })
  scroll.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600)
  first.getBoundingClientRect = () => new DOMRect(100, 100, 180, 90)
  second.getBoundingClientRect = () => view === 'card' ? new DOMRect(300, 100, 180, 90) : new DOMRect(100, 200, 180, 90)
  fireEvent.mouseDown(scroll, { clientX: 90, clientY: 90 })
  fireEvent.mouseMove(scroll, { clientX: 350, clientY: 250 })
  fireEvent.mouseUp(scroll)
  fireEvent.click(scroll)
  await nextTick()
  const checked = () => screen.getAllByRole('checkbox', { checked: true })
  const initial = checked()
  expect(initial).toHaveLength(2)

  fireEvent.contextMenu(button('打开 山脊.mkv'))
  await nextTick()
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['收藏', '评分', '打标签', '删除播放记录', '删除文件'])
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
  await nextTick()
  expect(screen.queryByRole('menu')).toBeNull()
  expect(checked()).toEqual(initial)

  fireEvent.contextMenu(second)
  const history = await screen.findByRole('menuitem', { name: '删除播放记录' })
  history.click()
  expect(recent.removeHistory).toHaveBeenCalledExactlyOnceWith(videos.slice(0, 2))
  await nextTick()
  fireEvent.keyDown(initial[0]!, { key: 'F10', shiftKey: true })
  const files = await screen.findByRole('menuitem', { name: '删除文件' })
  files.click()
  expect(recent.removeFiles).toHaveBeenCalledExactlyOnceWith(videos.slice(0, 2))
  expect(checked()).toEqual(initial)
  expect(recent.open).not.toHaveBeenCalled()
})

it('右键未选中项会替换单选或追加到多选，混合失效记录时只允许删除播放记录', async () => {
  const { recent } = await mount()
  screen.getByRole('checkbox', { name: '选择 海洋.mp4' }).click()
  await nextTick()
  fireEvent.contextMenu(button('打开 山脊.mkv'))
  const locate = await screen.findByRole('menuitem', { name: '打开所在文件夹' })
  expect(screen.queryByRole('menuitem', { name: '播放' })).toBeNull()
  expect(screen.getByRole('checkbox', { checked: true }).getAttribute('aria-label')).toBe('选择 山脊.mkv')
  fireEvent.keyDown(locate, { key: 'Escape' })
  await nextTick()
  button('夜行.mp4').click()
  await nextTick()
  fireEvent.contextMenu(screen.getByRole('article', { name: '视频文件' }))
  const files = await screen.findByRole('menuitem', { name: '删除文件' })
  expect(files.hasAttribute('disabled')).toBe(true)
  expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(3)
  screen.getByRole('menuitem', { name: '删除播放记录' }).click()
  expect(recent.removeHistory).toHaveBeenCalledExactlyOnceWith([videos[0], videos[1], videos[5]])
  expect(recent.removeFiles).not.toHaveBeenCalled()
  expect(recent.open).not.toHaveBeenCalled()
})

it('键盘菜单关闭时焦点回到触发项，右键空白区切回刷新和全选', async () => {
  const { recent } = await mount()
  const first = screen.getByRole('checkbox', { name: '选择 山脊.mkv' })
  first.focus()
  fireEvent.keyDown(first, { key: 'ContextMenu' })
  const menu = await screen.findByRole('menu')
  fireEvent.keyDown(menu, { key: 'Escape' })
  await vi.waitFor(() => expect(document.activeElement).toBe(first))
  expect(screen.getByRole('checkbox', { checked: true })).toBe(first)

  fireEvent.contextMenu(first)
  await screen.findByRole('menuitem', { name: '删除播放记录' })
  fireEvent.contextMenu(document.querySelector('[data-recent-scroll]')!)
  await nextTick()
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['刷新', '全选'])
  expect(recent.open).not.toHaveBeenCalled()
})

it('多选期间的更多菜单只针对点击项，成功后保留其他勾选', async () => {
  const { recent } = await mount()
  for (const name of ['山脊.mkv', '夜行.mp4']) {
    screen.getByRole('checkbox', { name: `选择 ${name}` }).click()
    await nextTick()
  }
  button('删除文件').click()
  expect(recent.removeFiles).toHaveBeenCalledWith(videos.slice(0, 2))
  button('更多操作：山脊.mkv').click()
  const remove = await screen.findByRole('menuitem', { name: '删除文件' })
  remove.click()
  expect(recent.removeFiles).toHaveBeenCalledWith([videos[0]])
  expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2)
  recent.groups.value = [{ title: '昨天', continued: false, items: [{ ...videos[0]!, blocked: 'trash' }, ...videos.slice(1)] }]
  await nextTick()
  expect(screen.getAllByRole('checkbox', { checked: true })).toEqual([screen.getByRole('checkbox', { name: '选择 夜行.mp4' })])
  expect(screen.getByText('已移入回收站')).toBeTruthy()
  button('删除文件').click()
  expect(recent.removeFiles).toHaveBeenLastCalledWith([videos[1]])
})

it('单条失效记录仍可从菜单删除播放记录，不能删除文件', async () => {
  const { recent } = await mount()
  button('更多操作：视频文件').click()
  const remove = await screen.findByRole('menuitem', { name: '删除播放记录' })
  expect(screen.queryByRole('menuitem', { name: '打开所在文件夹' })).toBeNull()
  screen.getByRole('menuitem', { name: '删除文件' }).click()
  expect(recent.removeFiles).not.toHaveBeenCalled()
  remove.click()
  expect(recent.removeHistory).toHaveBeenCalledExactlyOnceWith([videos[5]])
})

it('多选期间操作单条播放记录后只移除目标行的勾选，事件号变化不沿用旧勾选', async () => {
  const { recent } = await mount()
  for (const name of ['山脊.mkv', '夜行.mp4']) {
    screen.getByRole('checkbox', { name: `选择 ${name}` }).click()
    await nextTick()
  }
  button('更多操作：山脊.mkv').click()
  const remove = await screen.findByRole('menuitem', { name: '删除播放记录' })
  remove.click()
  expect(recent.removeHistory).toHaveBeenCalledExactlyOnceWith([videos[0]])
  expect(recent.removeFiles).not.toHaveBeenCalled()
  recent.groups.value = [{ title: '昨天', continued: false, items: videos.slice(1) }]
  await nextTick()
  expect(screen.getAllByRole('checkbox', { checked: true })).toEqual([screen.getByRole('checkbox', { name: '选择 夜行.mp4' })])
  recent.groups.value = [{ title: '昨天', continued: false, items: [{ ...videos[1]!, eventId: '200' }] }]
  await nextTick()
  expect(screen.queryByRole('checkbox', { checked: true })).toBeNull()
})

it('仅有播放码时仍可播放，混合选择不能静默跳过无文件号的一项', async () => {
  const { recent } = await mount()
  const items = [{ ...videos[0]!, fid: undefined, pickCode: '12345' }, videos[1]!]
  recent.groups.value = [{ title: '昨天', continued: false, items }]
  await nextTick()
  button('更多操作：山脊.mkv').click()
  const remove = await screen.findByRole('menuitem', { name: '删除文件' })
  remove.click()
  expect(recent.removeFiles).not.toHaveBeenCalled()
  fireEvent.keyDown(remove, { key: 'Escape' })
  await nextTick()
  screen.getByRole('checkbox', { name: '选择 山脊.mkv' }).click()
  await nextTick()
  button('全选本页').click()
  await nextTick()
  expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2)
  expect(button('删除文件').hasAttribute('disabled')).toBe(true)
  button('删除播放记录').click()
  expect(recent.removeHistory).toHaveBeenCalledExactlyOnceWith(items)
  button('删除文件').click()
  expect(recent.removeFiles).not.toHaveBeenCalled()
})

it.each(['list', 'card'])('%s 长列表只挂载邻近行，跨组选择与返回焦点使用原始索引', async (view) => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 660, 810))
  const { recent } = await mount()
  const items = Array.from({ length: 500 }, (_, id) => ({ eventId: String(id), name: `样例 ${id}.mp4`, tags: [] }))
  recent.view.value = view
  recent.groups.value = [
    { title: '今天', continued: true, items: items.slice(0, 3) },
    { title: '昨天', continued: false, items: items.slice(3) },
  ]
  await nextTick()
  const scroll = document.querySelector<HTMLElement>('[data-recent-scroll]')!
  const row = (id: number) => scroll.querySelector<HTMLElement>(`[data-recent-event="${id}"]`)
  expect(scroll.querySelector('[data-file-list-total="500"]')).toBeTruthy()
  expect(scroll.querySelectorAll('[data-recent-event]').length).toBeLessThan(60)
  expect(screen.getByText('接上页')).toBeTruthy()
  expect(row(3)?.dataset.fileListIndex).toBe('3')
  expect([2, 3, 4].map(index => row(index)?.dataset.stripe)).toEqual(['odd', 'even', 'odd'])
  expect(row(499)).toBeNull()
  fireEvent.click(row(3)!, { ctrlKey: true })
  await nextTick()
  expect(row(3)?.dataset.checked).toBe('true')
  expect(row(4)?.dataset.selectionSpace).toBe(view === 'list' ? 'true' : undefined)
  scroll.scrollTop = 100000
  fireEvent.scroll(scroll)
  await nextTick()
  expect(row(3)).toBeNull()
  expect(row(499)?.dataset.stripe).toBe('even')
  fireEvent.click(row(499)!, { shiftKey: true })
  await nextTick()
  expect(screen.getByText('497 项')).toBeTruthy()

  recent.restoreItem.value = items[3]
  await nextTick()
  const checkbox = row(3)!.querySelector('input')!
  expect(checkbox.checked).toBe(true)
  checkbox.focus()
  recent.restoreItem.value = undefined
  await nextTick()
  expect(document.activeElement).toBe(checkbox)
  checkbox.blur()
  await nextTick()
  expect(row(3)).toBeNull()
})

it('滚动模式下不展示分页和核验入口，临近底部追加时保留选择与滚动位置', async () => {
  const { recent } = await mount()
  recent.paginated.value = false
  recent.hasMore.value = true
  const scroll = document.querySelector<HTMLElement>('[data-recent-scroll]')!
  await vi.waitFor(() => expect(screen.queryByRole('navigation', { name: '最近播放分页' })).toBeNull())
  expect(screen.queryByText('继续核验')).toBeNull()
  Object.defineProperties(scroll, { clientHeight: { value: 500 }, scrollHeight: { value: 1500 } })
  screen.getByRole('checkbox', { name: '选择 山脊.mkv' }).click()
  scroll.scrollTop = 930
  fireEvent.scroll(scroll)
  expect(recent.loadMore).toHaveBeenCalledOnce()
  recent.page.value++
  recent.hasMore.value = false
  await nextTick()
  expect(scroll.scrollTop).toBe(930)
  expect(screen.getByText('1 项')).toBeTruthy()
  scroll.scrollTop = 0
  fireEvent.scroll(scroll)
  await nextTick()
  expect(screen.getByRole('checkbox', { checked: true })).toBeTruthy()
})

function keepCoversOffscreen() {
  vi.stubGlobal('IntersectionObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
}

async function mountPreview() {
  vi.useFakeTimers()
  vi.spyOn(routes, 'warmVideoPage').mockImplementation(() => {})
  vi.spyOn(covers, 'useSmartVideoCover').mockReturnValue({
    videoCover: { state: [], error: undefined, isReady: false, isLoading: true },
    retry: vi.fn(),
  })
  const load = vi.spyOn(sources, 'loadVideoSources').mockResolvedValue({
    list: [{ name: '720P', type: 'hls', quality: 720, extension: 'm3u8', url: '/mock.m3u8' }],
    error: undefined,
  })
  const { recent, entry } = await mount()
  const item = { ...videos[0], pickCode: 'mock-video' }
  recent.groups.value = [{ title: '昨天', continued: false, items: [item, videos[1], { ...videos[5], pickCode: 'blocked' }] }]
  await nextTick()
  const card = screen.getByRole('article', { name: item.name })
  const poster = card.querySelector<HTMLElement>('[data-video-quick-preview]')!
  const enter = () => fireEvent.pointerEnter(poster, { pointerType: 'mouse' })
  return { recent, entry, item, card, poster, enter, load }
}

it('只为可播放卡片提供快览，悬停出画后可切换声音，普通打开交还位置和资源', async () => {
  const { recent, item, card, poster, enter, load } = await mountPreview()
  expect(document.querySelectorAll('[data-video-quick-preview]')).toHaveLength(1)
  expect(load).not.toHaveBeenCalled()
  enter()
  await vi.advanceTimersByTimeAsync(549)
  expect(load).not.toHaveBeenCalled()
  expect(within(card).getByRole('slider', { name: '快览进度：山脊.mkv' }).getAttribute('aria-valuemax')).toBe('210')
  await vi.advanceTimersByTimeAsync(1)
  expect(load).toHaveBeenCalledExactlyOnceWith(item.pickCode, expect.any(AbortSignal), 'preview', item.fid)
  expect(poster.dataset.videoQuickPreview).toBe('ready')
  expect(within(card).queryByRole('checkbox')).toBeNull()
  expect(button('更多操作：山脊.mkv').classList.contains('invisible')).toBe(true)
  button('快览声音').click()
  expect(preview.mute).toHaveBeenCalledWith(false)
  expect(recent.open).not.toHaveBeenCalled()
  const target = button('打开 山脊.mkv')
  target.click()
  expect(recent.open).toHaveBeenCalledExactlyOnceWith(item, 'prompt', target, expect.any(Function))
  const transfer = recent.open.mock.calls[0]![3]()
  expect(transfer).toMatchObject({ pickCode: item.pickCode, seconds: 17.25 })
  expect(preview.dispose).not.toHaveBeenCalled()
  transfer.playback.dispose()
  expect(preview.dispose).toHaveBeenCalledOnce()
})

it('手动快览与长按多选互斥，离开卡片或滚动时停止，长按不会打开视频', async () => {
  const { recent, item, card, poster, enter, load } = await mountPreview()
  const control = button('播放预览：山脊.mkv')
  fireEvent.pointerDown(control, { pointerType: 'touch' })
  await vi.advanceTimersByTimeAsync(250)
  fireEvent.pointerUp(control)
  control.click()
  await vi.advanceTimersByTimeAsync(0)
  expect(load).toHaveBeenCalledExactlyOnceWith(item.pickCode, expect.any(AbortSignal), 'playback', item.fid)
  fireEvent.pointerLeave(card, { pointerType: 'mouse' })
  await nextTick()
  expect(load.mock.calls[0][1].aborted).toBe(true)
  enter()
  await vi.advanceTimersByTimeAsync(550)
  const scroll = document.querySelector('[data-recent-scroll]')!
  fireEvent.scroll(scroll)
  await nextTick()
  expect(load.mock.calls[1][1].aborted).toBe(true)
  enter()
  await vi.advanceTimersByTimeAsync(600)
  expect(load).toHaveBeenCalledTimes(2)
  enter()
  await vi.advanceTimersByTimeAsync(550)
  const open = button('打开 山脊.mkv')
  fireEvent.pointerDown(open, { pointerType: 'touch' })
  await vi.advanceTimersByTimeAsync(250)
  fireEvent.pointerUp(open)
  open.click()
  await nextTick()
  expect(poster.dataset.videoQuickPreview).toBe('idle')
  expect(screen.getByRole('checkbox', { checked: true })).toBeTruthy()
  expect(recent.open).not.toHaveBeenCalled()
})

it('菜单、切换会话、访问检查、多选和列表布局期间取消快览', async () => {
  const { recent, entry, poster, enter, load } = await mountPreview()
  const trigger = () => poster.querySelector('[data-video-preview-control]')
  for (const flag of [recent.checking, recent.busy, recent.refreshing, entry.active]) {
    enter()
    flag.value = !flag.value
    await vi.advanceTimersByTimeAsync(600)
    expect(trigger()).toBeNull()
    flag.value = !flag.value
    await nextTick()
    expect(trigger()).toBeTruthy()
  }
  const more = button('更多操作：山脊.mkv')
  more.click()
  await nextTick()
  expect(trigger()).toBeNull()
  more.click()
  await nextTick()
  fireEvent.click(button('打开 山脊.mkv'), { ctrlKey: true })
  await nextTick()
  expect(trigger()).toBeNull()
  expect(recent.open).not.toHaveBeenCalled()
  button('退出多选').click()
  await nextTick()
  expect(trigger()).toBeTruthy()
  recent.view.value = 'list'
  await nextTick()
  expect(document.querySelector('[data-video-quick-preview]')).toBeNull()
  expect(load).not.toHaveBeenCalled()
})

it('有播放码时复用文件列表的封面骨架，受限记录不启动加载', async () => {
  keepCoversOffscreen()
  const { recent } = await mount()
  recent.groups.value = [{
    title: '昨天',
    continued: false,
    items: [{ ...videos[0], pickCode: 'mock-video' }, { ...videos[5], pickCode: 'mock-blocked' }],
  }]
  for (const view of ['card', 'list']) {
    recent.view.value = view
    await nextTick()
    const poster = button('打开 山脊.mkv').closest('.recent-poster')!
    expect(poster.querySelector('[data-video-cover-skeleton]')).toBeTruthy()
    expect(poster.querySelector('img')).toBeNull()
    expect(button('打开 视频文件').closest('.recent-poster')!.querySelector('[data-video-cover], img')).toBeNull()
  }
})

it.each(['card', 'list'])('%s 用进度条表示播放位置，保留观看时刻和文件大小', async (view) => {
  const { recent } = await mount()
  recent.view.value = view
  recent.groups.value = [{
    title: '昨天',
    continued: false,
    items: [
      { ...videos[0], watchedAt: new Date(2025, 0, 2, 8, 9).getTime() / 1000, fileSize: 1.5 * 1024 ** 3 },
      { ...videos[1], duration: 3670 },
      videos[2],
      videos[3],
      { ...videos[5], fileSize: 2048 },
    ],
  }]
  await nextTick()
  const row = (name: string) => screen.getByRole('article', { name })
  const first = row('山脊.mkv')
  expect(within(first).getByText('1.5 GB').classList.contains('app-font-file-size')).toBe(true)
  expect(document.querySelectorAll('.app-font-file-size')).toHaveLength(1)
  expect(within(first).getByText('08:09').title).toBe('观看时间：2025-01-02 08:09')
  expect(within(row('长镜头.mp4')).getByText('时间未知')).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/继续|重播|01:01:10|01:05|03:30|05:20/)
  const bar = first.querySelector<HTMLElement>('[data-video-progress]')!
  expect(Number.parseFloat(bar.style.width)).toBeCloseTo(65 / 210 * 100)
  expect(row('长镜头.mp4').querySelector('[data-video-progress]')).toBeNull()
  expect(row('海洋.mp4').querySelector('[data-video-progress]')).toBeNull()
})

it('打开文件期间保留忙碌状态，不显示查找提示，失败时显示通知', async () => {
  const { recent } = await mount()
  recent.busy.value = true
  await nextTick()
  expect(document.querySelector('[data-recent-scroll]')?.getAttribute('aria-busy')).toBe('true')
  expect(screen.queryByText('正在查找文件…')).toBeNull()
  recent.busy.value = false
  recent.notice.value = '暂时无法打开文件，请重试'
  await nextTick()
  expect(screen.getByText('暂时无法打开文件，请重试').getAttribute('role')).toBe('status')
})

it('opens covers and names through the standard player for every progress state', async () => {
  const { recent } = await mount()
  expect(screen.getByText('接上页')).toBeTruthy()
  const poster = button('打开 山脊.mkv')
  fireEvent.error(poster.querySelector('img')!)
  await nextTick()
  expect(poster.querySelector('[data-file-kind="video"] svg')).not.toBeNull()
  for (const item of videos.slice(0, 5)) {
    for (const name of [`打开 ${item.name}`, item.name]) {
      const target = button(name)
      target.click()
      expect(recent.open).toHaveBeenLastCalledWith(item, 'prompt', target)
      expect(document.activeElement).toBe(target)
    }
  }
  expect(screen.queryByRole('button', { name: /^(播放|重播|继续播放)/ })).toBeNull()
  expect((button('打开 视频文件') as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText('无权访问')).toBeTruthy()
  button('切换视图，当前卡片').click()
  ;(await screen.findByRole('menuitem', { name: '列表' })).click()
  await nextTick()
  expect(recent.view.value).toBe('list')
  expect(screen.queryByText('03:30')).toBeNull()
})

it.each([
  ['card', '.aspect-video', 8],
  ['list', '.size-14', 6],
] as const)('uses the file list skeleton for %s only while waiting for the first record', async (view, selector, count) => {
  const { recent } = await mount()
  const groups = recent.groups.value
  recent.groups.value = []
  recent.view.value = view
  recent.loading.value = true
  await nextTick()
  const status = document.querySelector('[data-recent-scroll] [role="status"]')!
  expect(status.querySelectorAll(`[data-ui-skeleton]${selector}`)).toHaveLength(count)
  expect(status.querySelector('.sr-only')?.textContent).toBe('正在加载最近播放…')
  expect(screen.queryByText('正在读取最近播放…')).toBeNull()
  recent.groups.value = groups
  await nextTick()
  expect(document.querySelector('[data-ui-skeleton]')).toBeNull()
  recent.loading.value = false
  recent.refreshing.value = true
  await nextTick()
  expect(document.querySelector('[data-ui-skeleton]')).toBeNull()
  expect(button('打开 山脊.mkv')).toBeTruthy()
})

it.each(['menu', 'selection'])('keeps the active %s across first-batch appends, until the row is revoked', async (mode) => {
  const { recent } = await mount()
  const show = (items: RecentItem[]) => recent.groups.value = [{ title: '昨天', continued: false, items }]
  recent.loading.value = true
  show(videos.slice(0, 1))
  await nextTick()
  if (mode === 'menu') {
    button('更多操作：山脊.mkv').click()
    await screen.findByRole('menuitem', { name: '文件信息' })
  }
  else {
    screen.getByRole('checkbox', { name: '选择 山脊.mkv' }).click()
  }
  for (const count of [2, 3]) {
    show(videos.slice(0, count))
    recent.loading.value = count < 3
    await nextTick()
    if (mode === 'menu') {
      expect(screen.getByRole('menuitem', { name: '文件信息' })).toBeTruthy()
    }
    else {
      expect(screen.getByText('1 项')).toBeTruthy()
      expect(screen.getByRole('checkbox', { name: '选择 山脊.mkv', checked: true })).toBeTruthy()
    }
  }
  show(videos.slice(1))
  await nextTick()
  expect(screen.queryByRole('menuitem')).toBeNull()
  expect(screen.queryByText('1 项')).toBeNull()
})

it.each(['menu', 'info', 'selection'])('drops an unavailable row from the current %s', async (mode) => {
  const { recent } = await mount()
  if (mode === 'selection') {
    screen.getByRole('checkbox', { name: '选择 山脊.mkv' }).click()
    await nextTick()
    expect(screen.getByText('1 项')).toBeTruthy()
  }
  else {
    button('更多操作：山脊.mkv').click()
    const action = await screen.findByRole('menuitem', { name: '文件信息' })
    if (mode === 'info') {
      action.click()
      await nextTick()
      expect(screen.getByRole('dialog')).toBeTruthy()
    }
  }
  recent.groups.value = [{ title: '昨天', continued: true, items: videos.slice(1) }]
  await nextTick()
  expect(screen.queryByRole('menuitem')).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByText('1 项')).toBeNull()
  expect(document.body.textContent).not.toContain('山脊.mkv')
  expect(recent.open).not.toHaveBeenCalled()
})

it('anchors folder action at the more button and selects unavailable records for history removal', async () => {
  const { recent } = await mount()
  const more = button('更多操作：山脊.mkv')
  more.click()
  const action = await screen.findByRole('menuitem', { name: '打开所在文件夹' })
  expect(screen.queryByRole('menuitem', { name: '播放' })).toBeNull()
  action.click()
  expect(recent.open).toHaveBeenLastCalledWith(videos[0], 'folder', more)
  await nextTick()
  screen.getByRole('checkbox', { name: '选择 山脊.mkv' }).click()
  await nextTick()
  button('打开 夜行.mp4').click()
  await nextTick()
  expect(recent.open).toHaveBeenCalledOnce()
  button('全选本页').click()
  await nextTick()
  expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(6)
  fireEvent.keyDown(document, { key: 'Escape' })
  await nextTick()
  expect(button('刷新')).toBeTruthy()
})

it('opens the clicked video menu without changing a multi-selection or playing a video', async () => {
  const { recent } = await mount()
  fireEvent.click(button('打开 山脊.mkv'), { ctrlKey: true })
  await nextTick()
  button('夜行.mp4').click()
  await nextTick()
  expect(screen.getByText('2 项')).toBeTruthy()

  for (const name of ['山脊.mkv', '海洋.mp4']) {
    const more = button(`更多操作：${name}`)
    more.click()
    await nextTick()
    expect(more.getAttribute('aria-expanded')).toBe('true')
    const item = await screen.findByRole('menuitem', { name: '打开所在文件夹' })
    fireEvent.keyDown(item, { key: 'Escape' })
    await nextTick()
    expect(more.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getAllByRole('checkbox', { checked: true }).map(node => node.getAttribute('aria-label')))
      .toEqual(['选择 山脊.mkv', '选择 夜行.mp4'])
  }
  expect(recent.open).not.toHaveBeenCalled()
})

it.each(['card', 'list'])('closes the same more menu on a second click and keeps the %s selection', async (view) => {
  const { recent } = await mount()
  recent.view.value = view
  await nextTick()
  const first = screen.getByRole('checkbox', { name: '选择 山脊.mkv' })
  const second = screen.getByRole('checkbox', { name: '选择 夜行.mp4' })
  first.click()
  await nextTick()
  second.click()
  await nextTick()

  const more = button('更多操作：山脊.mkv')
  more.click()
  await screen.findByRole('menuitem', { name: '打开所在文件夹' })
  expect(more.getAttribute('aria-expanded')).toBe('true')
  more.click()
  await nextTick()
  expect(more.getAttribute('aria-expanded')).toBe('false')
  await vi.waitFor(() => expect(screen.queryByRole('menuitem', { name: '打开所在文件夹' })).toBeNull())
  expect(screen.getAllByRole('checkbox', { checked: true })).toEqual([first, second])
  expect(screen.getByText('2 项')).toBeTruthy()
  expect(recent.open).not.toHaveBeenCalled()
})

it('框选范围改变时只更新勾选变化的卡片，保留封面组件', async () => {
  keepCoversOffscreen()
  const updated: string[] = []
  const { recent } = await mount((name, el) => {
    if (name === 'RecentVideo')
      updated.push(el.dataset.recentEvent!)
    if (name === 'FileItemThumbnail')
      updated.push(name)
  })
  recent.groups.value = [{ title: '昨天', continued: false, items: videos.map(item => ({ ...item, pickCode: item.eventId })) }]
  await nextTick()
  updated.length = 0
  fireEvent.click(button('打开 山脊.mkv'), { ctrlKey: true })
  await nextTick()
  expect(updated).not.toContain('FileItemThumbnail')
  updated.length = 0
  button('打开 海洋.mp4').click()
  await nextTick()
  expect(updated).toEqual([videos[2]!.eventId])
})

it('keeps the progress bar in place while selecting and deselecting', async () => {
  const { recent } = await mount()
  const row = screen.getByRole('article', { name: '山脊.mkv' })
  const before = row.querySelector('[data-video-progress]')
  expect(before).toBeTruthy()
  fireEvent.click(button('打开 山脊.mkv'), { ctrlKey: true })
  await nextTick()
  expect(screen.getByText('1 项')).toBeTruthy()
  expect(row.querySelector('[data-video-progress]')).toBe(before)
  expect(recent.open).not.toHaveBeenCalled()
  button('退出多选').click()
  await nextTick()
  expect(row.querySelector('[data-video-progress]')).toBe(before)
})

it('toggles a checkbox with Space and extends the range on Shift-click', async () => {
  const { recent } = await mount()
  const first = screen.getByRole('checkbox', { name: '选择 山脊.mkv' })
  first.focus()
  fireEvent.keyDown(first, { key: ' ' })
  await nextTick()
  expect(document.activeElement).toBe(first)
  expect(screen.getByRole('checkbox', { checked: true })).toBe(first)
  const last = screen.getByRole<HTMLInputElement>('checkbox', { name: '选择 海洋.mp4' })
  for (const checked of [false, true]) {
    expect(last.checked).toBe(checked)
    fireEvent.click(last, { shiftKey: true })
    expect(last.checked).toBe(true)
    await nextTick()
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(3)
    expect(screen.getByText('3 项')).toBeTruthy()
  }
  last.click()
  await nextTick()
  expect(last.checked).toBe(false)
  expect(screen.getByText('2 项')).toBeTruthy()
  expect(recent.open).not.toHaveBeenCalled()
})

it('keeps the list visible, selected and in place during a tab focus check', async () => {
  const { recent } = await mount()
  const scroll = document.querySelector<HTMLElement>('[data-recent-scroll]')!
  fireEvent.click(button('打开 山脊.mkv'), { ctrlKey: true })
  await nextTick()
  const selected = screen.getByRole('checkbox', { checked: true })
  scroll.scrollTop = 120
  for (const checking of [true, false]) {
    recent.checking.value = checking
    await nextTick()
    expect(document.querySelector('[data-ui-skeleton]')).toBeNull()
    expect(screen.queryByText('正在读取最近播放…')).toBeNull()
    expect(getComputedStyle(scroll).visibility).toBe('visible')
    expect(scroll.isConnected && scroll.scrollTop).toBe(120)
    expect(screen.getByRole('checkbox', { checked: true })).toBe(selected)
  }
})

it('hides records during a route return without losing the scroll node and separates empty, filtered, and error states', async () => {
  const { recent } = await mount()
  const scroll = document.querySelector<HTMLElement>('[data-recent-scroll]')!
  scroll.scrollTop = 120
  recent.checking.value = true
  recent.restoring.value = true
  await nextTick()
  expect(scroll.closest('[inert]')).toBeTruthy()
  expect(getComputedStyle(scroll).visibility).toBe('hidden')
  expect(screen.queryByText('正在读取最近播放…')).toBeNull()
  expect(screen.getByRole('status').querySelectorAll('[data-ui-skeleton].aspect-video')).toHaveLength(8)
  recent.checking.value = false
  recent.restoring.value = false
  recent.moreError.value = '下一页加载失败'
  await nextTick()
  expect(document.querySelector('[data-ui-skeleton]')).toBeNull()
  expect(scroll.isConnected && scroll.scrollTop).toBe(120)
  button('重试').click()
  expect(recent.retry).toHaveBeenCalledOnce()
  recent.error.value = '记录已关闭'
  recent.retryable.value = false
  recent.moreError.value = ''
  await nextTick()
  expect(screen.getByText('记录已关闭')).toBeTruthy()
  expect(screen.queryByText('山脊.mkv')).toBeNull()
  recent.error.value = ''
  recent.groups.value = []
  recent.total.value = 0
  await nextTick()
  expect(screen.getByText('还没有播放记录')).toBeTruthy()
  recent.filtered.value = true
  await nextTick()
  button('清除筛选').click()
  expect(recent.clearFilters).toHaveBeenCalledOnce()
})

it('uses the playback scope locally and sends only an explicit all-files search to Space', async () => {
  const { recent, router } = await mount()
  const history = useGlobalSearch(router).history
  const previous = [...history.value]
  button('搜索').click()
  const form = within(await screen.findByRole('dialog', { name: '全局搜索' }))
  expect(form.getByRole('button', { name: '搜索范围：最近播放' })).toBeTruthy()
  fireEvent.input(form.getByRole('combobox'), { target: { value: '山脊' } })
  form.getByRole('button', { name: '搜索' }).click()
  await nextTick()
  expect(recent.keyword.value).toBe('山脊')
  expect(router.currentRoute.value.fullPath).toBe('/drive/recent')
  expect(history.value).toEqual(previous)
  button('修改搜索范围：最近播放').click()
  const all = await screen.findByRole('option', { name: '全部文件' })
  all.click()
  await nextTick()
  const inline = screen.getByRole('combobox', { name: '搜索文件' })
  fireEvent.input(inline, { target: { value: '全盘样例' } })
  fireEvent.keyDown(inline, { key: 'Enter' })
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/search/0'))
  expect(router.currentRoute.value.query.keyword).toBe('全盘样例')
})

it('keeps pagination outside the video scroller and swaps it for selection actions on mobile', async () => {
  compact = true
  const { recent } = await mount()
  const scroll = document.querySelector('[data-recent-scroll]')!
  const pagination = () => screen.queryByRole('navigation', { name: '最近播放分页' })
  expect(pagination()).toBeTruthy()
  expect(scroll.contains(pagination())).toBe(false)
  screen.getByRole('checkbox', { name: '选择 山脊.mkv' }).click()
  await vi.waitFor(() => expect(pagination()).toBeNull())
  expect(scroll.contains(button('打开所在文件夹'))).toBe(false)
  button('退出多选').click()
  await nextTick()
  const size = within(pagination()!).getByRole('combobox', { name: '每页数量' })
  fireEvent.change(size, { target: { value: '50' } })
  expect(recent.size.value).toBe(50)
  await vi.waitFor(() => expect(pagination()).toBeNull())
})

it('opens playback filters and layout in the compact more dialog', async () => {
  compact = true
  const { recent } = await mount()
  button('更多操作').click()
  const dialog = within(await screen.findByRole('dialog', { name: '更多操作' }))
  expect(dialog.getByRole('radiogroup', { name: '布局' })).toBeTruthy()
  dialog.getByRole('button', { name: '筛选，当前全部' }).click()
  const unfinished = await dialog.findByRole('radio', { name: '未看完' })
  unfinished.click()
  await nextTick()
  expect(recent.status.value).toBe('unfinished')
})

it.each([false, true])('keeps the title refresh button in place during loading, errors and refresh (compact=%s)', async (mobile) => {
  compact = mobile
  const { recent } = await mount()
  const capsule = screen.getByRole('heading', { name: '最近播放' }).closest<HTMLElement>('[data-app-location-capsule]')!
  const refresh = within(capsule).getByRole<HTMLButtonElement>('button', { name: '刷新' })
  recent.loading.value = true
  recent.groups.value = []
  await nextTick()
  expect(button('刷新')).toBe(refresh)
  expect(refresh.disabled).toBe(true)
  refresh.click()
  expect(recent.refresh).not.toHaveBeenCalled()
  recent.loading.value = false
  recent.error.value = '加载失败'
  await nextTick()
  expect(button('刷新')).toBe(refresh)
  refresh.click()
  expect(recent.refresh).toHaveBeenCalledOnce()
  recent.error.value = ''
  recent.refreshing.value = true
  await nextTick()
  expect(refresh.disabled).toBe(true)
  expect(refresh.querySelector('[class*="animate-spin"]')).toBeNull()
  refresh.click()
  recent.refreshing.value = false
  recent.retryable.value = false
  await nextTick()
  expect(refresh.disabled).toBe(true)
  refresh.click()
  expect(recent.refresh).toHaveBeenCalledOnce()
  recent.retryable.value = true
  await nextTick()
  expect(refresh.disabled).toBe(false)
  refresh.click()
  expect(recent.refresh).toHaveBeenCalledTimes(2)
})

it('shows only playback filters and watch-time order without a create action', async () => {
  const { recent } = await mount()
  expect(screen.queryByRole('button', { name: '新建文件夹' })).toBeNull()
  button('筛选，当前全部').click()
  const filter = within(await screen.findByRole('dialog', { name: '筛选' }))
  expect(filter.getAllByRole('radio').map(node => node.textContent)).toEqual(['全部', '未看完', '已看完'])
  filter.getByText('只看收藏').click()
  await nextTick()
  expect(recent.starred.value).toBe(true)
  filter.getByRole('radio', { name: '已看完' }).click()
  await nextTick()
  expect(recent.status.value).toBe('finished')
  button('当前排序：最近观看').click()
  const sort = within(await screen.findByRole('dialog', { name: '排序' }))
  expect(sort.queryByText('目录置顶')).toBeNull()
  sort.getByRole('radio', { name: '最早观看' }).click()
  await nextTick()
  expect(recent.ascending.value).toBe(true)
})

it('keeps a held video selected when the touch click follows, then clears on page changes', async () => {
  const { recent } = await mount()
  const poster = button('打开 山脊.mkv')
  fireEvent.pointerDown(poster, { button: 0, pointerType: 'touch' })
  await screen.findByRole('checkbox', { name: '选择 山脊.mkv', checked: true })
  fireEvent.contextMenu(poster)
  await nextTick()
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.pointerUp(poster)
  poster.click()
  await nextTick()
  expect(screen.getByRole('checkbox', { name: '选择 山脊.mkv', checked: true })).toBeTruthy()
  expect(recent.open).not.toHaveBeenCalled()
  recent.page.value = 1
  await nextTick()
  expect(screen.getByRole('checkbox', { name: '选择 山脊.mkv', checked: false })).toBeTruthy()
})

it.each([
  { view: 'card', target: 'checkbox' },
  { view: 'list', target: 'label' },
])('keeps the held video checked in $view view when the touch click lands on its $target', async ({ view, target }) => {
  compact = true
  const { recent } = await mount()
  recent.view.value = view
  await nextTick()
  const poster = button('打开 山脊.mkv')
  fireEvent.pointerDown(poster, { button: 0, pointerType: 'touch' })
  const first = await screen.findByRole<HTMLInputElement>('checkbox', { name: '选择 山脊.mkv', checked: true })
  fireEvent.pointerUp(poster)
  const control = target === 'label' ? first.closest('label')! : first
  control.click()
  await nextTick()
  expect(screen.getByText('1 项')).toBeTruthy()
  expect(first.checked).toBe(true)

  const second = screen.getByRole<HTMLInputElement>('checkbox', { name: '选择 夜行.mp4' })
  second.click()
  await nextTick()
  expect(screen.getByText('2 项')).toBeTruthy()
  expect([first.checked, second.checked]).toEqual([true, true])

  fireEvent.pointerDown(first, { button: 0, pointerType: 'touch' })
  fireEvent.pointerUp(first)
  first.click()
  await nextTick()
  expect(screen.getByText('1 项')).toBeTruthy()
  expect([first.checked, second.checked]).toEqual([false, true])
  expect(recent.open).not.toHaveBeenCalled()
})

it.each([
  { key: ' ', click: false },
  { key: 'Enter', click: true },
])('deselects on the first "$key" after holding the poster (poster click: $click)', async ({ key, click }) => {
  const { recent } = await mount()
  fireEvent.pointerDown(button('打开 山脊.mkv'), { button: 0, pointerType: 'touch' })
  const checkbox = await screen.findByRole<HTMLInputElement>('checkbox', { name: '选择 山脊.mkv', checked: true })
  const progress = button('打开 山脊.mkv')
  fireEvent.pointerUp(progress)
  if (click)
    progress.click()
  await nextTick()
  expect(checkbox.checked).toBe(true)

  checkbox.focus()
  fireEvent.keyDown(checkbox, { key })
  await nextTick()
  expect(checkbox.checked).toBe(false)
  expect(recent.open).not.toHaveBeenCalled()
})

it('signals Space ready only after an active RecentPage finishes loading without error', async () => {
  const spaceReady = ref(false)
  const { recent, entry } = await mount(undefined, {
    spaceReady,
    initial: { loading: true },
  })
  expect(spaceReady.value).toBe(false)

  entry.active.value = false
  recent.loading.value = false
  await nextTick()
  expect(spaceReady.value).toBe(false)

  recent.error.value = '加载失败'
  entry.active.value = true
  await nextTick()
  expect(spaceReady.value).toBe(false)

  recent.error.value = ''
  recent.checking.value = true
  await nextTick()
  expect(spaceReady.value).toBe(false)

  recent.checking.value = false
  await nextTick()
  expect(spaceReady.value).toBe(true)
})

it.each(['list', 'card'] as const)('%s 视图统一展示已收藏、评分与标签，受限项不泄露属性，点标签触发筛选', async (mode) => {
  const { drive115 } = await import('@/utils/drive115Instance')
  vi.mocked(drive115.tag.getLabels).mockResolvedValue({
    state: true,
    data: { list: [{ id: '1', name: '演示素材', color: '#2670FC', sort: '1' }] },
  } as never)
  const { recent } = await mount()
  recent.view.value = mode
  recent.groups.value = [{
    title: '今天',
    continued: false,
    items: [
      { ...videos[0]!, starred: true, score: 4, tags: ['1'] },
      { ...videos[5]!, starred: true, score: 5, tags: ['1'] },
    ],
  }]
  await vi.waitFor(() => expect(screen.getByRole('button', { name: '筛选标签：演示素材' })).toBeTruthy())

  const normal = screen.getByRole('article', { name: '山脊.mkv' })
  const blocked = screen.getByRole('article', { name: '视频文件' })
  expect(within(normal).getByText('已收藏')).toBeTruthy()
  expect(within(normal).getByRole('img', { name: '评分 4 星，满分 5 星' })).toBeTruthy()
  expect(within(blocked).queryByText('已收藏')).toBeNull()
  expect(within(blocked).queryByRole('img', { name: /评分/ })).toBeNull()
  expect(within(blocked).queryByText('演示素材')).toBeNull()

  within(normal).getByRole('button', { name: '筛选标签：演示素材' }).click()
  await nextTick()
  expect(recent.tags.value).toEqual(['1'])
  expect(recent.open).not.toHaveBeenCalled()
})

it('单选与多选右键菜单支持收藏、评分与打标签，含受限项时禁用文件操作', async () => {
  const { recent } = await mount()
  recent.groups.value = [{
    title: '今天',
    continued: false,
    items: [
      { ...videos[0]!, starred: true, score: 5, tags: ['1'] },
      { ...videos[1]!, starred: false, score: 3, tags: [] },
      videos[5]!,
    ],
  }]
  await nextTick()

  // 单选右键已收藏项：显示取消收藏、评分、打标签并传单个条目
  fireEvent.contextMenu(button('打开 山脊.mkv'))
  await nextTick()
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([
    '打开所在文件夹',
    '取消收藏',
    '评分',
    '打标签',
    '文件信息',
    '删除播放记录',
    '删除文件',
  ])
  screen.getByRole('menuitem', { name: '取消收藏' }).click()
  await nextTick()
  expect(recent.starFiles).toHaveBeenCalledExactlyOnceWith([recent.groups.value[0]!.items[0]])

  button('更多操作：山脊.mkv').click()
  await nextTick()
  screen.getByRole('menuitem', { name: '评分' }).click()
  await nextTick()
  expect(recent.rateFiles).toHaveBeenCalledExactlyOnceWith([recent.groups.value[0]!.items[0]])

  button('更多操作：山脊.mkv').click()
  await nextTick()
  screen.getByRole('menuitem', { name: '打标签' }).click()
  await nextTick()
  expect(recent.tagFiles).toHaveBeenCalledExactlyOnceWith([recent.groups.value[0]!.items[0]])

  // 多选两项有效视频：右键操作全部选中项
  screen.getByRole('checkbox', { name: '选择 夜行.mp4' }).click()
  await nextTick()
  fireEvent.contextMenu(button('打开 夜行.mp4'))
  await nextTick()
  const pair = recent.groups.value[0]!.items.slice(0, 2)
  screen.getByRole('menuitem', { name: '评分' }).click()
  await nextTick()
  expect(recent.rateFiles).toHaveBeenLastCalledWith(pair)

  fireEvent.contextMenu(button('打开 夜行.mp4'))
  await nextTick()
  screen.getByRole('menuitem', { name: '打标签' }).click()
  await nextTick()
  expect(recent.tagFiles).toHaveBeenLastCalledWith(pair)

  // 追加受限项后，收藏/评分/打标签/删除文件均禁用
  screen.getByRole('checkbox', { name: '选择 视频文件' }).click()
  await nextTick()
  fireEvent.contextMenu(button('打开 山脊.mkv'))
  await nextTick()
  for (const name of ['取消收藏', '评分', '打标签', '删除文件'])
    expect(screen.getByRole('menuitem', { name }).hasAttribute('disabled')).toBe(true)
})

it('长廊沿用最近播放的续播和选区，受限记录只允许选择', async () => {
  const { recent } = await mount()
  button('切换视图，当前卡片').click()
  ;(await screen.findByRole('menuitem', { name: '长廊' })).click()
  await nextTick()
  const rows = document.querySelectorAll<HTMLElement>('.gallery-row')
  expect(rows.length).toBe(videos.length)
  rows[0].querySelector<HTMLElement>('.gallery-cover')!.click()
  expect(recent.open).toHaveBeenCalledWith(videos[0], 'prompt', expect.any(HTMLElement))
  rows[5].querySelector<HTMLElement>('.gallery-cover')!.click()
  expect(recent.open).toHaveBeenCalledOnce()
  expect(rows[5].querySelector('[data-video-quick-preview]')).toBeNull()
  rows[0].querySelector<HTMLInputElement>('input')!.click()
  await nextTick()
  rows[1].querySelector<HTMLElement>('.gallery-cover')!.click()
  await nextTick()
  expect(recent.open).toHaveBeenCalledOnce()
  expect(rows[1].dataset.checked).toBe('true')
})
