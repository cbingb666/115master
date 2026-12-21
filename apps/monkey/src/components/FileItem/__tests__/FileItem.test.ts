// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import type { Ref } from 'vue'
import type { GalleryRowData } from '../gallery'
import { DndRoot, ModalHost } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, reactive, ref, shallowRef } from 'vue'
import { createLocalizedModalService } from '@/app/modal'
import { router } from '@/app/router'
import { fileListScrollingKey } from '@/components/FileList/scrolling'
import { useSmartVideoCover } from '@/hooks/useVideoCover'
import RecentVideo, { recentGalleryFile } from '@/pages/recent/RecentVideo'
import { prepareVideoIntent } from '@/pages/video/data/videoOpenIntent'
import { actressFaceDB } from '@/utils/actressFaceDB'
import { userSettings } from '@/utils/userSettings'
import FileItem from '../FileItem'
import { galleryFileNames } from '../gallery'

vi.mock('@/app/router', () => ({ router: { push: vi.fn() } }))
vi.mock('@/utils/actressFaceDB', () => ({ actressFaceDB: { init: vi.fn(), findActress: vi.fn() } }))

vi.hoisted(() => {
  class MediaErrorStub {
    static readonly MEDIA_ERR_ABORTED = 1
    static readonly MEDIA_ERR_NETWORK = 2
    static readonly MEDIA_ERR_DECODE = 3
    static readonly MEDIA_ERR_SRC_NOT_SUPPORTED = 4
  }

  Object.defineProperty(globalThis, 'MediaError', {
    configurable: true,
    value: MediaErrorStub,
  })
})

vi.mock('@/utils/openFilesItem', () => ({
  openFilesItem: vi.fn(),
  resolveFileLink: () => ({ href: '#file' }),
}))
vi.mock('@/hooks/useVideoCover', () => ({ useSmartVideoCover: vi.fn(), isVideoCoverNotTranscodedError: () => false }))
vi.mock('@/pages/video/data/videoOpenIntent', () => ({ prepareVideoIntent: vi.fn() }))

vi.mock('../FileItemThumbnail', () => ({
  default: {
    name: 'FileItemThumbnailStub',
    render: () => null,
  },
}))

const apps: ReturnType<typeof createApp>[] = []
const portrait = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="8" fill="blue"/></svg>'
const Host = defineComponent({
  setup: (_, { slots }) => {
    const service = createLocalizedModalService()
    return () => h(ModalHost, { service }, {
      default: () => h(DndRoot, null, slots),
    })
  },
})

function mockIntersectionObserver() {
  let callback: IntersectionObserverCallback = () => {}
  let instance: IntersectionObserver
  const created = vi.fn()
  const observe = vi.fn()

  vi.stubGlobal('IntersectionObserver', class {
    observe = observe
    unobserve = vi.fn()
    disconnect = vi.fn()

    constructor(cb: IntersectionObserverCallback) {
      callback = cb
      instance = this as unknown as IntersectionObserver
      created()
    }
  })

  return {
    created,
    observe,
    show(target: Element, isIntersecting: boolean) {
      callback([{ isIntersecting, target } as IntersectionObserverEntry], instance)
    },
  }
}

function mountItem(options: {
  data?: Share.Entity.FilesItem
  keyword?: string
  search?: boolean
  location?: { name: string, path: string }
  onMore?: (position: { x: number, y: number }) => void
  onVisible?: () => void
  onClick?: (event: MouseEvent) => void
  onNfoPreview?: (item: Share.Entity.FileItem) => void
  checked?: boolean
  dragging?: boolean
  dragPayload?: () => Share.Entity.FilesItem[]
  onChecked?: (checked: boolean) => void
  selectMode?: boolean
  pathSelect?: boolean
  disabled?: boolean
  viewType?: 'card' | 'list' | 'gallery'
  gallery?: GalleryRowData
  videoPreview?: boolean
} = {}, scrolling?: Ref<boolean>) {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const data = {
    fc: 1,
    fid: 'file-a',
    iv: 0,
    n: 'file-a.txt',
    pc: 'pick-a',
  } as Share.Entity.FilesItem
  const app = createApp(defineComponent({
    setup: () => () => h(Host, null, {
      default: () => h(FileItem, {
        data,
        ...options,
      }, {
        thumbnail: () => h('span', { id: 'thumbnail' }, 'file'),
      }),
    }),
  }))
  if (scrolling)
    app.provide(fileListScrollingKey, scrolling)
  app.mount(root)
  apps.push(app)
  return root
}

function mountRecent(gallery?: GalleryRowData) {
  const props = reactive({
    item: { eventId: 'history', name: 'sample.mp4', pickCode: 'sample', duration: 100, sha1: 'sha', tags: [], cover: '/cover.jpg' },
    previewScope: '/recent',
    active: true,
    list: false,
    selecting: false,
    menuOpen: false,
    busy: false,
  })
  const root = document.createElement('div')
  document.body.appendChild(root)
  const scrolling = shallowRef(false)
  const open = vi.fn()
  const actions = { open, onPick: vi.fn(), onMenu: vi.fn() }
  const app = createApp(() => h(Host, null, {
    default: () => h(RecentVideo, {
      ...props,
      ...actions,
      item: gallery ? { ...props.item, starred: true, score: 3 } : props.item,
      gallery,
      galleryFile: gallery && recentGalleryFile(props.item),
      resolvedTags: gallery && [{ id: 'tag', name: '待看' }],
    }),
  }))
  app.provide(fileListScrollingKey, scrolling)
  app.mount(root)
  apps.push(app)
  return { props, root, scrolling, open }
}

beforeEach(() => {
  vi.mocked(useSmartVideoCover).mockReturnValue({
    videoCover: { state: [], error: undefined, isReady: false, isLoading: false },
    retry: vi.fn(),
  })
  vi.mocked(actressFaceDB.init).mockResolvedValue()
  vi.mocked(actressFaceDB.findActress).mockResolvedValue(undefined)
})

afterEach(() => {
  userSettings.value.showDriveActressAvatar = false
  vi.clearAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  apps.splice(0).forEach(app => app.unmount())
  document.body.innerHTML = ''
})

describe('fileItem', () => {
  it.each([
    ['普通列表', false, 'list'],
    ['普通卡片', false, 'card'],
    ['搜索列表', true, 'list'],
    ['搜索卡片', true, 'card'],
  ] as const)('%s 单击文件名或缩略图各激活文件一次', (_, search, viewType) => {
    const activate = vi.fn()
    const root = mountItem({ search, viewType, onClick: activate })
    const name = root.querySelector<HTMLElement>('[title="file-a.txt"]')!

    name.closest<HTMLElement>('a, button')!.click()
    expect(activate).toHaveBeenCalledOnce()
    root.querySelector<HTMLElement>('#thumbnail')!.click()
    expect(activate).toHaveBeenCalledTimes(2)
  })

  it.each(['list', 'card'] as const)('%s 的 NFO 文件名可聚焦并用 Enter 或空格打开', (viewType) => {
    const activate = vi.fn()
    const root = mountItem({
      viewType,
      data: { fc: 1, fid: 'nfo', n: '灯塔来信.NFO', pc: 'example' } as Share.Entity.FileItem,
      onClick: activate,
      onNfoPreview: vi.fn(),
    })
    const name = root.querySelector<HTMLElement>('[role="button"]')!

    expect(name.getAttribute('href')).toBeNull()
    expect(name.tabIndex).toBe(0)
    name.focus()
    expect(document.activeElement).toBe(name)
    name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    name.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    expect(activate).toHaveBeenCalledTimes(2)
  })

  it('路径选择使用可聚焦按钮，中键不会选择或留下原文件链接', () => {
    const activate = vi.fn()
    const root = mountItem({ pathSelect: true, onClick: activate })
    const action = root.querySelector<HTMLButtonElement>('button')
    expect(action).not.toBeNull()
    expect(root.querySelector('a')).toBeNull()
    expect(root.querySelector('input[type="checkbox"]')).toBeNull()
    action!.focus()
    expect(document.activeElement).toBe(action)
    action!.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true }))
    expect(activate).not.toHaveBeenCalled()
    action!.click()
    expect(activate).toHaveBeenCalledOnce()
  })

  it('禁用的路径选择按钮不会选择或导航，普通文件保留链接和点击动作', () => {
    const activate = vi.fn()
    const root = mountItem({ pathSelect: true, disabled: true, onClick: activate })
    const action = root.querySelector<HTMLButtonElement>('button')
    expect(action?.disabled).toBe(true)
    expect(root.querySelector('a')).toBeNull()
    action!.click()
    action!.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true }))
    expect(activate).not.toHaveBeenCalled()

    const regular = mountItem({ onClick: activate })
    const link = regular.querySelector<HTMLAnchorElement>('a')!
    expect(link.getAttribute('href')).toBe('#file')
    link.click()
    expect(activate).toHaveBeenCalledOnce()
  })

  it.each(['list', 'card'] as const)('%s 结果保留演员目录头像，普通目录和失效头像不显示路径图标', async (viewType) => {
    userSettings.value.showDriveActressAvatar = true
    const viewport = mockIntersectionObserver()
    vi.mocked(actressFaceDB.findActress).mockResolvedValue({ url: portrait, folder: 'fixture', filename: 'avatar.svg', timestamp: 0 })
    const root = mountItem({
      viewType,
      search: true,
      data: { fc: 1, fid: 'result', cid: '42', n: '旅行.mp4' } as Share.Entity.FilesItem,
      location: { name: '演员示例', path: '全部文件 / 演员示例' },
    })
    await nextTick()
    expect(actressFaceDB.findActress).not.toHaveBeenCalled()
    viewport.show(root.querySelector('[role="listitem"]')!, true)
    const location = root.querySelector('[aria-label="打开所在文件夹：旅行.mp4"]')!
    await vi.waitFor(() => expect(location.querySelector('img')?.getAttribute('src')).toBe(portrait))
    expect(actressFaceDB.findActress).toHaveBeenCalledWith('演员示例')
    location.querySelector('img')!.dispatchEvent(new Event('error'))
    await vi.waitFor(() => expect(location.querySelector('img')).toBeNull())
    expect(location.querySelector('svg')).toBeNull()
    expect(location.textContent).toContain('演员示例')

    vi.mocked(actressFaceDB.findActress).mockResolvedValue(undefined)
    const regular = mountItem({
      viewType,
      search: true,
      data: { fc: 1, fid: 'ordinary', cid: '7', n: '资料.mp4' } as Share.Entity.FilesItem,
      location: { name: '普通目录', path: '全部文件 / 普通目录' },
    })
    await nextTick()
    viewport.show(regular.querySelector('[role="listitem"]')!, true)
    await vi.waitFor(() => expect(actressFaceDB.findActress).toHaveBeenCalledWith('普通目录'))
    expect(regular.querySelector('[aria-label="打开所在文件夹：资料.mp4"] img')).toBeNull()
    expect(regular.querySelector('[aria-label="打开所在文件夹：资料.mp4"] svg')).toBeNull()
  })

  it.each([false, true])('搜索列表的留白与主链接调用相同动作且不重复触发，多选=%s', (selectMode) => {
    const activate = vi.fn()
    const root = mountItem({ search: true, selectMode, onClick: activate })
    root.querySelector<HTMLElement>('[role="listitem"]')!.click()
    expect(activate).toHaveBeenCalledOnce()
    root.querySelector<HTMLAnchorElement>('a')!.click()
    expect(activate).toHaveBeenCalledTimes(2)
  })

  it('搜索结果在主链接之外展示所在目录和明确定位入口，普通目录不添加入口', () => {
    const activate = vi.fn()
    const root = mountItem({
      data: { fc: 1, fid: 'result', cid: '42', pid: '0', n: '旅行记录.mp4' } as Share.Entity.FilesItem,
      search: true,
      location: { name: '旅行归档', path: '全部文件 / 旅行归档' },
      onClick: activate,
    })
    const locate = root.querySelector<HTMLButtonElement>('[aria-label="打开所在文件夹：旅行记录.mp4"]')
    expect(locate).not.toBeNull()
    expect(locate!.textContent).toContain('旅行归档')
    expect(locate!.closest('a')).toBeNull()
    locate!.click()
    expect(router.push).toHaveBeenCalledWith('/drive/42')
    expect(activate).not.toHaveBeenCalled()
    expect(mountItem().querySelector('[aria-label^="打开所在文件夹"]')).toBeNull()
  })

  it.each(['list', 'card'] as const)('%s 搜索结果的文件和所在目录入口各自独立', (viewType) => {
    const activate = vi.fn()
    const root = mountItem({
      search: true,
      viewType,
      data: {
        fc: 1,
        fid: 'result',
        cid: '42',
        n: '旅行.mp4',
        s: 1024,
        t: '2024-01-02 03:04',
        fl: [{ id: 'travel', name: '旅行' }],
      } as Share.Entity.FilesItem,
      location: { name: '旅行归档', path: '全部文件 / 旅行归档' },
      onClick: activate,
    })
    const name = root.querySelector<HTMLElement>('[title="旅行.mp4"]')!
    const location = root.querySelector<HTMLButtonElement>('[aria-label="打开所在文件夹：旅行.mp4"]')!
    const tag = root.querySelector<HTMLButtonElement>('[aria-label="筛选标签：旅行"]')!
    expect(location.closest('a')).toBeNull()
    expect(tag.closest('a')).toBeNull()
    name.closest('a')!.click()
    expect(activate).toHaveBeenCalledOnce()
    location.click()
    expect(router.push).toHaveBeenCalledWith('/drive/42')
    expect(activate).toHaveBeenCalledOnce()
    root.querySelector<HTMLElement>('#thumbnail')!.click()
    expect(activate).toHaveBeenCalledTimes(2)
  })

  it.each(['list', 'card'] as const)('%s 视图的目录入口保留完整路径提示，卡片优先显示末级目录名', (viewType) => {
    const root = mountItem({
      search: true,
      viewType,
      data: { fc: 1, fid: 'result', cid: '42', n: '旅行.mp4' } as Share.Entity.FilesItem,
      location: { name: '旅行归档', path: '全部文件 / 资料 / 旅行归档' },
    })
    const locate = root.querySelector<HTMLButtonElement>('[aria-label^="打开所在文件夹"]')!
    expect(locate.textContent).toBe(viewType === 'card' ? '旅行归档' : '全部文件 / … / 旅行归档')
    expect(locate.title).toBe('打开所在文件夹：全部文件 / 资料 / 旅行归档')
  })

  it.each(['list', 'card'] as const)('%s 视图在目录名不可用时仍能打开所在文件夹', (viewType) => {
    const cid = '115000000000000042'
    const root = mountItem({
      search: true,
      viewType,
      data: { fc: 1, fid: 'result', cid, n: '旅行.mp4' } as Share.Entity.FilesItem,
    })
    const locate = root.querySelector<HTMLButtonElement>('[aria-label="打开所在文件夹：旅行.mp4"]')!
    expect(locate.textContent).toBe('所在文件夹')
    expect(locate.title).toBe('打开所在文件夹')
    locate.click()
    expect(router.push).toHaveBeenCalledWith(`/drive/${cid}`)
  })

  it('未知父目录不伪装根目录；已知根目录可定位，文件夹结果定位其父级', () => {
    const missing = mountItem({ search: true })
    expect(missing.querySelector('[aria-label^="打开所在文件夹"]')).toBeNull()
    expect(missing.textContent).toContain('所在目录未知')
    const folder = mountItem({
      search: true,
      data: { fc: 0, cid: '42', pid: '0', n: '旅行归档' } as Share.Entity.FilesItem,
    })
    const locate = folder.querySelector<HTMLButtonElement>('[aria-label="打开所在文件夹：旅行归档"]')!
    expect(locate.textContent).toContain('全部文件')
    locate.click()
    expect(router.push).toHaveBeenCalledWith('/drive')
  })

  it.each(['list', 'card'] as const)('%s 搜索结果通过更多入口触发操作，不打开文件', (viewType) => {
    const more = vi.fn()
    const activate = vi.fn()
    const name = '旅行记录-春季山间徒步与沿途风景合集及原始视频记录-完整版.mp4'
    const root = mountItem({
      search: true,
      viewType,
      data: { fc: 1, fid: 'long', cid: '42', n: name } as Share.Entity.FilesItem,
      onMore: more,
      onClick: activate,
    })
    const button = root.querySelector<HTMLButtonElement>(`[aria-label="更多操作：${name}"]`)!
    expect(button).not.toBeNull()
    expect(button.closest('a')).toBeNull()
    button.click()
    expect(more).toHaveBeenCalledOnce()
    expect(activate).not.toHaveBeenCalled()
  })

  it('文件和最近播放按相同参数取封面，复用滚动缓存，禁用最近会话时停止加载', async () => {
    const data = { fc: 1, iv: 1, pc: 'sample', n: 'sample.mp4', play_long: 100, sha: 'sha' } as Share.Entity.FilesItem
    mountItem({ data, viewType: 'card', videoPreview: true })
    const { props, root, scrolling } = mountRecent()
    const calls = vi.mocked(useSmartVideoCover).mock.calls
    expect(calls).toHaveLength(2)
    for (const [source, config] of calls) {
      expect(source.value).toEqual({ pickCode: 'sample', sha1: 'sha', duration: 100, coverNum: 1 })
      expect(config.reuseWhileScrolling).toBe(true)
      expect(config.visibility?.value).toBe(true)
    }
    const config = calls[1][1]
    expect(config.scrolling).toBe(scrolling)
    props.active = false
    await nextTick()
    expect(config.additionalVisible?.value).toBe(false)
    props.item.pickCode = ''
    await nextTick()
    expect(root.querySelector('img, [data-video-quick-preview]')).toBeNull()
    props.active = true
    await nextTick()
    expect(root.querySelector('img')?.getAttribute('src')).toBe('/cover.jpg')
    expect(useSmartVideoCover).toHaveBeenCalledTimes(2)
  })

  it('最近播放允许封面按钮、文件名预热，排除多选、更多、快览控件和触摸', async () => {
    vi.useFakeTimers()
    const { root, open } = mountRecent()
    await nextTick()
    const poster = root.querySelector<HTMLButtonElement>('.recent-poster button[data-recent-action="prompt"]')!
    const filename = root.querySelector<HTMLButtonElement>('.recent-name')!
    const hover = (target: Element, pointerType = 'mouse') => target.dispatchEvent(new PointerEvent('pointerover', { pointerType, bubbles: true }))
    for (const control of root.querySelectorAll('input, [data-recent-action="more"], [data-video-preview-control], [data-video-preview-timeline]')) {
      hover(poster)
      hover(control)
      await vi.advanceTimersByTimeAsync(100)
    }
    hover(poster, 'touch')
    await vi.advanceTimersByTimeAsync(100)
    expect(prepareVideoIntent).not.toHaveBeenCalled()
    hover(poster)
    await vi.advanceTimersByTimeAsync(99)
    expect(prepareVideoIntent).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(prepareVideoIntent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ pc: 'sample', n: 'sample.mp4', ico: 'mp4' }), 'hover')
    root.querySelector('article')!.dispatchEvent(new PointerEvent('pointerleave'))
    const focused = vi.spyOn(filename, 'matches').mockImplementation(selector => selector === ':focus-visible')
    filename.focus()
    filename.blur()
    await vi.advanceTimersByTimeAsync(100)
    expect(prepareVideoIntent).toHaveBeenCalledOnce()
    filename.focus()
    await vi.advanceTimersByTimeAsync(100)
    expect(prepareVideoIntent).toHaveBeenCalledTimes(2)
    filename.blur()
    focused.mockRestore()
    hover(poster)
    poster.click()
    expect(open).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(100)
    expect(prepareVideoIntent).toHaveBeenCalledTimes(2)
  })

  it('最近播放离开、滚动、会话变化和选择操作取消待执行的预热', async () => {
    vi.useFakeTimers()
    const { root, props, scrolling } = mountRecent()
    await nextTick()
    const card = root.querySelector('article')!
    const control = () => root.querySelector('[data-video-preview-control]')
    const hover = () => card.dispatchEvent(new PointerEvent('pointerover', { pointerType: 'mouse' }))
    expect(control()).not.toBeNull()
    hover()
    card.dispatchEvent(new PointerEvent('pointerleave'))
    await vi.advanceTimersByTimeAsync(100)
    hover()
    scrolling.value = true
    await vi.advanceTimersByTimeAsync(100)
    scrolling.value = false
    hover()
    props.previewScope = '/recent?page=2'
    await vi.advanceTimersByTimeAsync(100)
    for (const key of ['menuOpen', 'selecting', 'busy', 'active', 'list'] as const) {
      hover()
      props[key] = !props[key]
      await nextTick()
      expect(control()).toBeNull()
      hover()
      await vi.advanceTimersByTimeAsync(100)
      props[key] = !props[key]
      await nextTick()
      expect(control()).not.toBeNull()
    }
    expect(prepareVideoIntent).not.toHaveBeenCalled()
  })

  it('普通列表保留预热，自定义缩略图、非视频和拖动状态不引入快览请求', async () => {
    vi.useFakeTimers()
    const data = { fc: 1, iv: 1, pc: 'sample', n: 'sample.mp4', play_long: 100 } as Share.Entity.FilesItem
    const row = mountItem({ data, viewType: 'list', videoPreview: true })
    expect(row.querySelector('#thumbnail')).not.toBeNull()
    const roots = [
      row,
      mountItem({ data, viewType: 'card', videoPreview: true, dragging: true }),
      mountItem({ data, viewType: 'card', videoPreview: true, pathSelect: true }),
      mountItem({ viewType: 'card', videoPreview: true }),
    ]
    expect(useSmartVideoCover).toHaveBeenCalledTimes(3)
    for (const root of roots) {
      expect(root.querySelector('[data-video-preview-control]')).toBeNull()
      root.querySelector('[role="listitem"]')!.dispatchEvent(new PointerEvent('pointerover', { pointerType: 'mouse', bubbles: true }))
    }
    await vi.advanceTimersByTimeAsync(100)
    expect(prepareVideoIntent).toHaveBeenCalledExactlyOnceWith(data, 'hover')
  })

  it('滚动时取消悬停预取并停用快览，停下后恢复交互', async () => {
    vi.useFakeTimers()
    const viewport = mockIntersectionObserver()
    const scrolling = shallowRef(false)
    const data = { fc: 1, fid: 'video', iv: 1, pc: 'sample', n: 'sample.mp4', play_long: 100 } as Share.Entity.FilesItem
    const root = mountItem({ data, viewType: 'card', videoPreview: true }, scrolling)
    const card = root.querySelector<HTMLElement>('[role="listitem"]')!
    const hover = () => card.dispatchEvent(new PointerEvent('pointerover', { pointerType: 'mouse' }))
    const track = () => root.querySelector('[data-video-preview-timeline]')
    const slider = () => root.querySelector('[role="slider"]')
    await nextTick()
    viewport.show(card, true)
    await nextTick()
    expect(vi.mocked(useSmartVideoCover).mock.calls[0]?.[1].scrolling).toBe(scrolling)
    expect(vi.mocked(useSmartVideoCover).mock.calls[0]?.[1].visibility?.value).toBe(true)
    expect(card.dataset.inViewport).toBe('true')
    const original = track()
    expect(original).not.toBeNull()

    hover()
    card.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }))
    await nextTick()
    expect(slider()).not.toBeNull()
    scrolling.value = true
    await nextTick()
    hover()
    original!.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }))
    await vi.advanceTimersByTimeAsync(150)
    expect(prepareVideoIntent).not.toHaveBeenCalled()
    expect(slider()).toBeNull()
    expect(track()).toBe(original)

    scrolling.value = false
    await nextTick()
    expect(track()).toBe(original)
    expect(slider()).not.toBeNull()
    hover()
    await vi.advanceTimersByTimeAsync(150)
    expect(prepareVideoIntent).toHaveBeenCalledExactlyOnceWith(data, 'hover')

    scrolling.value = true
    viewport.show(card, false)
    await nextTick()
    expect(track()).toBe(original)
    scrolling.value = false
    await nextTick()
    expect(track()).toBeNull()
  })

  it('快览播放前，鼠标进入卡片进度条时隐藏勾选和更多，移出时恢复', async () => {
    const root = mountItem({
      data: { fc: 1, fid: 'video', iv: 1, pc: 'sample', n: 'sample.mp4', play_long: 100 } as Share.Entity.FilesItem,
      viewType: 'card',
      videoPreview: true,
      onMore: vi.fn(),
    })
    const track = root.querySelector('[data-video-preview-timeline]')!
    const checkbox = () => root.querySelector('input[type="checkbox"]')
    const more = () => root.querySelector('[aria-label="更多操作：sample.mp4"]')
    expect(checkbox()).not.toBeNull()
    expect(more()).not.toBeNull()

    track.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }))
    await nextTick()
    expect(checkbox()).toBeNull()
    expect(more()).toBeNull()

    track.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }))
    await nextTick()
    expect(checkbox()).not.toBeNull()
    expect(more()).not.toBeNull()
  })

  it('仅可见搜索结果通知目录名称解析，不为不可见项或普通目录发起读取', async () => {
    const viewport = mockIntersectionObserver()
    const visible = vi.fn()
    const ordinary = vi.fn()
    const root = mountItem({ search: true, onVisible: visible })
    const regular = mountItem({ onVisible: ordinary })
    await nextTick()
    expect(visible).not.toHaveBeenCalled()
    viewport.show(root.querySelector('[data-view-type]')!, true)
    viewport.show(regular.querySelector('[data-view-type]')!, true)
    await nextTick()
    expect(visible).toHaveBeenCalledOnce()
    expect(ordinary).not.toHaveBeenCalled()
  })

  it('可见结果的父目录变化后重新通知解析，而非继续显示原目录', async () => {
    const viewport = mockIntersectionObserver()
    const visible = vi.fn()
    const data = ref({ fc: 1, fid: 'same', cid: '42', n: '旅行.mp4' } as Share.Entity.FilesItem)
    const root = document.createElement('div')
    document.body.appendChild(root)
    const app = createApp({
      render: () => h(Host, null, {
        default: () => h(FileItem, { data: data.value, search: true, onVisible: visible }),
      }),
    })
    app.mount(root)
    apps.push(app)
    await nextTick()
    viewport.show(root.querySelector('[data-view-type]')!, true)
    await nextTick()
    expect(visible).toHaveBeenCalledOnce()
    data.value = { ...data.value, cid: '7' }
    await nextTick()
    expect(visible).toHaveBeenCalledTimes(2)
  })

  it.each(['list', 'card'] as const)('%s 视图在接口未返回高亮 HTML 时仍标出搜索命中词', (viewType) => {
    const root = mountItem({
      data: { fc: 1, fid: 'search', n: 'Test-0-3600.mp4', ns: 'Test-0-3600.mp4' } as Share.Entity.FilesItem,
      keyword: 'Test-0',
      viewType,
    })

    expect([...root.querySelectorAll('mark')].map(mark => mark.textContent).join('')).toBe('Test-0')
    expect(root.querySelector('[title="Test-0-3600.mp4"]')?.textContent).toBe('Test-0-3600.mp4')
  })

  it('搜索词按字面量匹配，忽略大小写并保留每次命中的原文', () => {
    const root = mountItem({
      data: { fc: 1, fid: 'search', n: '[Test.0]+test-[test.0]+.mp4' } as Share.Entity.FilesItem,
      keyword: '  [test.0]+  ',
    })

    expect([...root.querySelectorAll('mark')].map(mark => mark.textContent).join('')).toBe('[Test.0]+[test.0]+')
  })

  it('忽略服务端高亮样式，按当前搜索词渲染纯文本文件名', () => {
    const name = '<Test-0> & Test-1.mp4'
    const root = mountItem({
      data: { fc: 1, fid: 'search', n: name, ns: '<font style="color:red;background:yellow">Test-0</font> &amp; Test-1.mp4' } as Share.Entity.FilesItem,
      keyword: 'Test-1',
    })

    expect([...root.querySelectorAll('[title]')].find(node => node.getAttribute('title') === name)?.textContent).toBe(name)
    expect([...root.querySelectorAll('mark')].map(mark => mark.textContent).join('')).toBe('Test-1')
    expect(root.querySelector('font')).toBeNull()
  })

  it('无搜索词或没有命中时保持文件名原文', () => {
    for (const keyword of ['', '   ', 'other']) {
      const root = mountItem({
        data: { fc: 1, fid: 'search', n: 'Test-0-3600.mp4' } as Share.Entity.FilesItem,
        keyword,
      })
      expect(root.querySelector('mark')).toBeNull()
      expect(root.querySelector('[title="Test-0-3600.mp4"]')?.textContent).toBe('Test-0-3600.mp4')
    }
  })

  it('把框选标识透传到真实根元素', () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const data = {
      fc: 1,
      fid: 'file-a',
      iv: 0,
      n: 'file-a.txt',
      pc: 'pick-a',
    } as Share.Entity.FilesItem
    const app = createApp(defineComponent({
      setup: () => () => h(Host, null, {
        default: () => h(FileItem, {
          'data': data,
          'data-ui-collection-selection-key': 'pick-a',
        }, {
          thumbnail: () => h('span', 'file'),
        }),
      }),
    }))
    app.mount(root)
    apps.push(app)

    expect(root.querySelector('[data-ui-collection-selection-key="pick-a"]')).not.toBeNull()
  })

  it('在根元素建立层叠隔离边界，防止内部覆盖层越出压住框选框', () => {
    const root = mountItem({ viewType: 'card', selectMode: true })
    const item = root.querySelector<HTMLElement>('[role="listitem"]')!

    expect(item.classList.contains('isolate')).toBe(true)
  })

  it('列表普通模式的选择框不进入 Tab 顺序', () => {
    const root = mountItem()
    const checkbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!

    expect(checkbox.tabIndex).toBe(-1)
  })

  it('列表多选模式的选择框可以键盘聚焦', () => {
    const root = mountItem({ selectMode: true })
    const checkbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!

    expect(checkbox.tabIndex).toBe(0)
  })

  it('大量列表项共享一个视口 observer', async () => {
    const viewport = mockIntersectionObserver()

    mountItem()
    mountItem()
    await nextTick()

    expect(viewport.created).toHaveBeenCalledOnce()
    expect(viewport.observe).toHaveBeenCalledTimes(2)
  })
})

it.each(['card', 'list', 'gallery'] as const)('在 %s 视频封面底部显示已有的观看进度', (viewType) => {
  const data = { fc: 1, fid: 'v', iv: 1, n: 'movie.mp4', ico: 'mp4', pc: 'movie', current_time: 25, play_long: 100 } as Share.Entity.FileItem
  const bar = (data: Share.Entity.FileItem) => mountItem({ data, viewType }).querySelector<HTMLElement>('[data-video-progress]')
  expect(bar(data)?.style.width).toBe('25%')
  expect(bar({ ...data, current_time: 0 })).toBeNull()
  expect(bar({ ...data, play_long: 0 })).toBeNull()
  expect(bar({ ...data, current_time: 120 })?.style.width).toBe('100%')
  expect(bar({ ...data, n: 'doc.txt', ico: 'txt', iv: 0 })).toBeNull()
})

describe('长廊', () => {
  const data = {
    fc: 1,
    fid: 'g1',
    iv: 1,
    ico: 'mp4',
    n: 'Coast.2160p.mp4',
    pc: 'coast',
    vdi: 4,
    score: 4,
    play_long: 5000,
    fl: [{ id: 'tag', name: '海边' }],
  } as Share.Entity.FilesItem
  const pictures = Array.from({ length: 7 }, (_, i) => ({ id: String(i), src: `blob:image-${i}` }))

  it.each(['潮声', undefined])('片名为 %s 时，影片和文件各自成组，文件名只显示文件名', (title) => {
    const gallery = {
      title,
      year: 2025,
      source: 'NFO',
      actors: [{ name: '林舟', src: portrait }],
      genres: ['纪录片'],
      rating: { name: 'IMDb', value: 8, max: 10 },
      dimensions: '3840×2160',
    }
    const root = mountItem({ viewType: 'gallery', data, gallery })
    expect(root.querySelector('[data-gallery-name]')?.textContent).toBe('Coast.2160p')
    const film = root.querySelector('[role="group"][aria-label="影片信息"]')
    const file = root.querySelector('[role="group"][aria-label="文件信息"]')
    if (title)
      expect(film?.textContent).toContain(title)
    for (const text of ['2025', 'NFO', '林舟', '纪录片', 'IMDb 8/10'])
      expect(film?.textContent).toContain(text)
    expect(film?.querySelector('img[alt="林舟"]')).toBeTruthy()
    expect(film?.textContent).not.toContain('Coast')
    expect(file?.textContent).not.toContain('IMDb')
    expect(file?.textContent).toContain('Coast.2160p')
    expect(file?.textContent).toContain('3840×2160')
    expect(file?.querySelector('[data-file-tag]')?.textContent).toBe('海边')
    expect(file?.querySelector('[data-file-rating]')?.getAttribute('aria-label')).toContain('4 星')
  })

  it('七位演员均显示姓名，只有前三位缺少头像时查询头像库', async () => {
    userSettings.value.showDriveActressAvatar = true
    const actors = ['林夏', '陈远', '沈青', '周遥', '李川', '温宁', '韩雪'].map((name, i) => ({ name, src: i === 0 ? portrait : undefined }))
    const root = mountItem({ viewType: 'gallery', data, gallery: { actors } })
    const film = root.querySelector('[aria-label="影片信息"]')
    for (const { name } of actors)
      expect(film?.textContent).toContain(name)
    await vi.waitFor(() => expect(vi.mocked(actressFaceDB.findActress).mock.calls).toEqual([['陈远'], ['沈青']]))
  })

  it('没有影片资料时只展示文件信息', () => {
    const root = mountItem({ viewType: 'gallery', data })
    expect(root.querySelector('[aria-label="影片信息"]')).toBeNull()
    expect(root.querySelector('[aria-label="文件信息"]')?.textContent).toContain('Coast.2160p')
  })

  it.each(['潮声', undefined])('片名为 %s 时，悬停显示含扩展名的文件全名，重命名后同步更新', async (title) => {
    const file = reactive({ ...data })
    const root = mountItem({ viewType: 'gallery', data: file, gallery: { title } })
    const name = () => root.querySelector('[data-gallery-name] .app-file-name')
    expect(name()?.getAttribute('title')).toBe('Coast.2160p.mp4')
    file.n = '北岸.S01E08.1080p.mkv'
    await nextTick()
    expect(name()?.textContent).toBe('北岸.S01E08.1080p')
    expect(name()?.getAttribute('title')).toBe('北岸.S01E08.1080p.mkv')
  })

  it('最近播放的收藏、星级和标签属于文件', () => {
    const { root } = mountRecent({ title: '潮声' })
    const file = root.querySelector('[aria-label="文件信息"]')
    expect(file?.textContent).toContain('已收藏')
    expect(file?.querySelector('[data-file-rating]')?.getAttribute('aria-label')).toContain('3 星')
    expect(file?.querySelector('[data-file-tag]')?.textContent).toBe('待看')
  })

  it('隐藏最后一级扩展名，追加同名文件后整组恢复，目录和点文件保留', () => {
    const names = ['Coast.zh.srt', 'Coast.en.srt', '.env', 'coast.zh.ass'].map((n, i) => ({ ...data, n, fid: String(i) }))
    expect([...galleryFileNames(names.slice(0, 3)).values()]).toEqual(['Coast.zh', 'Coast.en', '.env'])
    expect([...galleryFileNames([...names, { ...data, fc: 0, n: 'Coast.zh', cid: '4' }]).values()])
      .toEqual(['Coast.zh.srt', 'Coast.en', '.env', 'coast.zh.ass', 'Coast.zh'])
  })

  it('追加带点目录或无后缀文件后，逐级恢复冲突的名称', () => {
    const files = ['夏日.2026.mp4', 'README.txt.bak.old', 'README.txt.bak', 'README.txt']
      .map((n, i) => ({ ...data, n, fid: String(i) }))
    expect([...galleryFileNames(files).values()]).toEqual(['夏日.2026', 'README.txt.bak', 'README.txt', 'README'])
    const appended: Share.Entity.FilesItem[] = [
      ...files,
      { ...data, n: 'readme', fid: '4' },
      { ...data, fc: 0, n: '夏日.2026', cid: '5' },
    ]
    expect([...galleryFileNames(appended).values()]).toEqual(appended.map(item => item.n))
  })

  it('真重名保留各自原名，恢复后仍能识别同名备份', () => {
    const files = ['Note.txt', 'Note.txt', 'Note.txt.bak'].map((n, i) => ({ ...data, n, fid: String(i) }))
    expect([...galleryFileNames(files).values()]).toEqual(['Note.txt', 'Note.txt', 'Note.txt.bak'])
  })

  it.each([
    ['North.Tide.Winter.Returning.From.South', 'S01E08.2160p.zh'],
    ['North.Tide.Winter.Returning.From.South', 'S01E09.v2.en'],
    ['North.Tide.Winter.Returning.From.South', 'S01E10.v2.zh.ass'],
    ['北岸潮声冬季归来', 'S01E08.v2.2160p.zh'],
    ['北岸潮声冬季归来', '第1季第9集.v2.zh'],
  ])('中间省略时保留 %s 的 %s', (prefix, tail) => {
    const filename = `${prefix}.${tail}`
    const n = tail.endsWith('.ass') ? filename : `${filename}.srt`
    const root = mountItem({ viewType: 'gallery', data: { ...data, n }, gallery: { filename } })
    const name = root.querySelector('.app-file-name')!
    expect(name.getAttribute('title')).toBe(n)
    expect(name.textContent).toBe(filename)
    expect(name.querySelector('bdi')?.textContent).toBe(tail)
  })

  it('禁用旧单帧和悬停预热，保留文件打开和键盘入口', async () => {
    vi.useFakeTimers()
    const onClick = vi.fn()
    const root = mountItem({ viewType: 'gallery', data, videoPreview: true, onClick })
    const cover = root.querySelector<HTMLElement>('.gallery-cover')!
    cover.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))
    root.querySelector<HTMLElement>('[data-gallery-name]')!.focus()
    await vi.advanceTimersByTimeAsync(800)
    expect(useSmartVideoCover).not.toHaveBeenCalled()
    expect(prepareVideoIntent).not.toHaveBeenCalled()
    expect(root.querySelector('[data-video-preview-timeline]')).not.toBeNull()
    expect(root.querySelector('[data-gallery-control=play]')).not.toBeNull()
    expect(root.textContent).toContain('Coast.2160p')
    cover.click()
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('行内最多五张，坏图递补，资料分与个人分分离', async () => {
    const onPictureError = vi.fn()
    const gallery = reactive({ title: '海岸', pictures, onPictureError, rating: { name: '图鉴', value: 4.5, max: 5 } })
    const root = mountItem({ viewType: 'gallery', data, gallery })
    expect(root.querySelectorAll('[data-gallery-image]')).toHaveLength(5)
    expect(root.querySelector('[data-gallery-image="4"]')?.textContent).toBe('+2')
    expect(root.textContent).toContain('图鉴 4.5/5')
    expect(root.querySelector('[data-file-rating]')?.getAttribute('aria-label')).toContain('4 星')
    root.querySelector('[data-gallery-image="4"] img')!.dispatchEvent(new Event('error'))
    gallery.rating.max = 0
    await nextTick()
    expect(root.querySelector('[data-gallery-image="5"]')?.textContent).toBe('+1')
    expect(onPictureError).toHaveBeenCalledWith('4')
    expect(root.textContent).not.toContain('图鉴')
    expect(root.querySelector('[data-file-rating]')?.getAttribute('aria-label')).toContain('4 星')
  })

  it.each([0, 93])('长廊还焦末图后手动回滑到 %i，按下可见图片不跳回末尾', async (left) => {
    const onScroll = vi.fn()
    const gallery = { pictures, scrollLeft: 156, onScroll }
    const root = mountItem({ viewType: 'gallery', data, gallery })
    await nextTick()
    const strip = root.querySelector<HTMLElement>('[data-gallery-strip]')!
    expect(strip.scrollLeft).toBe(156)
    strip.querySelector<HTMLElement>('[data-gallery-image="4"]')!.focus()
    strip.scrollLeft = left
    strip.dispatchEvent(new Event('scroll'))
    expect(onScroll).toHaveBeenCalledWith(left)

    const image = strip.querySelector<HTMLElement>('[data-gallery-image="2"]')!
    image.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerType: 'touch' }))
    await nextTick()
    expect(strip.scrollLeft).toBe(left)
  })

  it('未转码视频只在确认无图且有观看记录时显示已看时间，重试出帧后让位给图带', async () => {
    const gallery = reactive<GalleryRowData>({})
    const file = reactive({ ...data, vdi: 0, current_time: 62 })
    const root = mountItem({ viewType: 'gallery', data: file, gallery })
    expect(root.textContent).not.toContain('已看至')
    gallery.pictures = []
    gallery.loading = 5
    await nextTick()
    expect(root.textContent).not.toContain('已看至')
    gallery.loading = 0
    gallery.message = '视频预览失败'
    gallery.onRetry = vi.fn()
    await nextTick()
    expect(root.textContent).toContain('已看至 01:02')
    expect(root.querySelector('[data-gallery-control="retry"]')).not.toBeNull()
    file.current_time = 0
    await nextTick()
    expect(root.textContent).not.toContain('已看至')
    file.current_time = 62
    gallery.pictures = [{ id: 'frame', seconds: 25, src: 'blob:frame' }]
    await nextTick()
    expect(root.textContent).not.toContain('已看至')
    expect(root.querySelector('[data-gallery-image="frame"]')).not.toBeNull()
  })

  it('长廊首图到达时，第二格的滚动吸附目标留在原位', async () => {
    const gallery = reactive<GalleryRowData>({ loading: 5 })
    const root = mountItem({ viewType: 'gallery', data, gallery })
    const strip = root.querySelector('[data-gallery-strip]')!
    const second = strip.children[1]
    gallery.loading = 4
    gallery.pictures = pictures.slice(0, 1)
    await nextTick()
    expect(strip.children[1] === second).toBe(true)
  })

  it('长廊补图时保留用户回滑后的位置', async () => {
    const gallery = reactive({ pictures: pictures.slice(0, 4), scrollLeft: 106 })
    const root = mountItem({ viewType: 'gallery', data, gallery })
    await nextTick()
    const strip = root.querySelector<HTMLElement>('[data-gallery-strip]')!
    strip.scrollLeft = 0
    strip.dispatchEvent(new Event('scroll'))
    gallery.pictures = pictures
    await nextTick()
    expect(strip.scrollLeft).toBe(0)
  })

  it('封面优先海报、帧再剧照，选择时标签及带时码小图均只选择', async () => {
    const onClick = vi.fn()
    const gallery = { poster: 'blob:poster', pictures: [pictures[0]!, { id: 'frame', seconds: 2264, src: 'blob:frame' }] }
    const root = mountItem({ viewType: 'gallery', data, gallery, selectMode: true, onClick })
    const cover = () => root.querySelector<HTMLImageElement>('.gallery-art')!
    expect(cover().src).toBe('blob:poster')
    cover().dispatchEvent(new Event('error'))
    await nextTick()
    expect(cover().src).toBe('blob:frame')
    expect(root.querySelector('time')?.textContent).toBe('37:44')
    root.querySelector<HTMLElement>('[data-file-tag]')!.click()
    root.querySelector<HTMLElement>('time')!.click()
    expect(onClick).toHaveBeenCalledTimes(2)
    expect(router.push).not.toHaveBeenCalled()
    expect(document.querySelector('dialog[open]')).toBeNull()
    cover().dispatchEvent(new Event('error'))
    await nextTick()
    expect(cover().src).toBe('blob:image-0')
  })
})

it('长廊等待限流结束才启用重试按钮，切换资料时清理等待', async () => {
  vi.useFakeTimers()
  const onRetry = vi.fn()
  const gallery = reactive({ onRetry, retryAt: Date.now() + 3000 })
  const root = mountItem({ viewType: 'gallery', gallery })
  const button = root.querySelector<HTMLButtonElement>('[data-gallery-control="retry"]')!
  expect(button.disabled).toBe(true)
  button.click()
  await vi.advanceTimersByTimeAsync(2999)
  button.click()
  await vi.advanceTimersByTimeAsync(1)
  expect(onRetry).not.toHaveBeenCalled()
  button.click()
  expect(onRetry).toHaveBeenCalledOnce()
  await nextTick()
  const timers = vi.getTimerCount()
  gallery.retryAt = Date.now() + 30000
  await nextTick()
  expect(button.disabled).toBe(true)
  gallery.retryAt = 0
  await nextTick()
  expect(button.disabled).toBe(false)
  expect(vi.getTimerCount()).toBe(timers)
})

it.each([0, 1000])('长廊重试在 %i ms 后补图，连按仍落在原按钮，保留已就绪图片', async (delay) => {
  vi.useFakeTimers()
  const onClick = vi.fn()
  const onRetry = vi.fn()
  const first = { id: 'first', src: 'blob:first' }
  const gallery = reactive<GalleryRowData>({ onRetry, pictures: [first], message: '资料暂时不可用' })
  const root = mountItem({ viewType: 'gallery', gallery, onClick })
  const strip = root.querySelector('[data-gallery-strip]')!
  const picture = strip.querySelector('[data-gallery-picture]')!
  const button = root.querySelector<HTMLButtonElement>('[data-gallery-control="retry"]')!
  button.focus()
  button.click()
  gallery.onRetry = undefined
  gallery.message = undefined
  gallery.loading = 4
  await nextTick()
  await vi.advanceTimersByTimeAsync(delay)
  const next = { id: 'next', src: 'blob:next' }
  gallery.pictures = delay ? [first, next] : [next, first]
  gallery.loading = delay ? 3 : 0
  await vi.advanceTimersByTimeAsync(150)

  expect(document.activeElement === button).toBe(true)
  expect(button.getAttribute('aria-disabled')).toBe('true')
  expect(strip.querySelector('[data-gallery-image="first"]')).toBe(picture)
  document.activeElement!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  expect(onRetry).toHaveBeenCalledOnce()
  expect(onClick).not.toHaveBeenCalled()

  gallery.loading = 0
  await vi.advanceTimersByTimeAsync(1000)
  expect(button.isConnected).toBe(false)
  expect(strip.querySelectorAll('[data-gallery-picture]')).toHaveLength(2)
})

it.each(['资料暂时不可用', '视频预览失败', '部分截帧失败'])('长廊用单个图标重试，保留原因且不打开或选择行：%s', (message) => {
  const onClick = vi.fn()
  const onRetry = vi.fn()
  const onMore = vi.fn()
  const root = mountItem({ viewType: 'gallery', gallery: { onRetry, message }, onClick, onMore })
  expect(root.querySelector('[data-gallery-strip]')).toBeNull()
  expect(root.textContent).not.toContain(message)
  expect(root.textContent).not.toContain('重试')
  const buttons = root.querySelectorAll<HTMLButtonElement>('[data-gallery-control="retry"]')
  expect(buttons).toHaveLength(1)
  const button = buttons[0]
  expect(button.title).toContain(message)
  expect(button.getAttribute('aria-label')).toContain(message)
  expect(button.getAttribute('aria-label')).toContain('重试')
  expect(button.querySelector('svg')).not.toBeNull()
  button.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
  expect(onRetry).toHaveBeenCalledOnce()
  expect(onClick).not.toHaveBeenCalled()
  expect(onMore).not.toHaveBeenCalled()
  root.querySelector<HTMLElement>('.gallery-row')!.click()
  expect(onClick).toHaveBeenCalledOnce()
})

it('长廊不可重试时仅保留图标说明', () => {
  const root = mountItem({ viewType: 'gallery', gallery: { message: '目录尚未查全' } })
  expect(root.querySelector('[data-gallery-strip]')).toBeNull()
  const status = root.querySelector('[title="目录尚未查全"]')
  expect(status?.getAttribute('aria-label')).toBe('目录尚未查全')
  expect(status?.closest('button')).toBeNull()
})

it.each(['mouse', 'touch'])('长廊重试跨过暂留期限，保留 %s 按下的图片和按钮直至点击', async (pointerType) => {
  vi.useFakeTimers()
  const late = { id: 'late', seconds: 4.6, src: 'blob:late' }
  const early = { id: 'early', seconds: 2.3, src: 'blob:early' }
  const gallery = reactive<GalleryRowData>({ onRetry: vi.fn(), pictures: [late] })
  const onClick = vi.fn()
  const root = mountItem({ viewType: 'gallery', gallery, onClick })
  const strip = root.querySelector('[data-gallery-strip]')!
  const button = root.querySelector<HTMLButtonElement>('[data-gallery-control="retry"]')!
  const image = strip.querySelector<HTMLElement>('[data-gallery-picture]')!
  const pointer = { bubbles: true, isPrimary: true, pointerId: 1, pointerType }
  button.click()
  gallery.onRetry = undefined
  await vi.advanceTimersByTimeAsync(400)
  image.dispatchEvent(new PointerEvent('pointerdown', pointer))
  gallery.pictures = [early, late]
  await vi.advanceTimersByTimeAsync(180)
  image.dispatchEvent(new PointerEvent('pointerup', pointer))
  if (pointerType === 'touch')
    await vi.advanceTimersByTimeAsync(200)
  expect(button.isConnected).toBe(true)
  expect(strip.querySelector('[data-gallery-picture]')).toBe(image)
  expect(strip.querySelectorAll('[data-gallery-picture]')).toHaveLength(2)
  image.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, ctrlKey: true }))
  expect(onClick).toHaveBeenCalledOnce()
  await nextTick()
  expect(button.isConnected).toBe(false)
  expect(strip.querySelector('[data-gallery-picture]')?.getAttribute('data-gallery-image')).toBe('early')
})

it('长廊按住重试时不撤按钮，横滑取消后立即结束暂留', async () => {
  vi.useFakeTimers()
  const gallery = reactive<GalleryRowData>({ onRetry: vi.fn() })
  const root = mountItem({ viewType: 'gallery', gallery })
  const button = root.querySelector<HTMLButtonElement>('[data-gallery-control="retry"]')!
  const pointer = { bubbles: true, isPrimary: true, pointerId: 2, pointerType: 'touch' }
  button.click()
  gallery.onRetry = undefined
  await vi.advanceTimersByTimeAsync(400)
  button.dispatchEvent(new PointerEvent('pointerdown', pointer))
  await vi.advanceTimersByTimeAsync(250)
  expect(button.isConnected).toBe(true)
  button.dispatchEvent(new PointerEvent('pointercancel', pointer))
  await nextTick()
  expect(button.isConnected).toBe(false)
})

it('长廊重试后键盘已移到新帧，按时间重新排序时仍停在该帧', async () => {
  vi.useFakeTimers()
  const late = { id: 'late', seconds: 4.6, src: 'blob:late' }
  const gallery = reactive<GalleryRowData>({ onRetry: vi.fn(), pictures: [late] })
  const root = mountItem({ viewType: 'gallery', gallery })
  root.querySelector<HTMLButtonElement>('[data-gallery-control="retry"]')!.click()
  gallery.onRetry = undefined
  gallery.pictures = [{ id: 'early', seconds: 2.3, src: 'blob:early' }, late]
  await nextTick()
  const early = root.querySelector<HTMLButtonElement>('[data-gallery-image="early"]')!
  early.focus()
  await vi.advanceTimersByTimeAsync(600)
  expect(document.activeElement === early).toBe(true)
  expect(root.querySelector('[data-gallery-picture]')).toBe(early)
})

it('长廊撤权移除图带后，取消原图片上的触摸合成点击', async () => {
  const gallery = reactive<GalleryRowData>({ pictures: [{ id: 'image', src: 'blob:image' }] })
  const root = mountItem({ viewType: 'gallery', gallery })
  const image = root.querySelector<HTMLElement>('[data-gallery-picture] img')!
  image.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerType: 'touch' }))
  gallery.pictures = []
  await nextTick()
  expect(image.isConnected).toBe(false)
  const end = new Event('touchend', { bubbles: true, cancelable: true })
  image.dispatchEvent(end)
  expect(end.defaultPrevented).toBe(true)
})

function loadMainImage(image: HTMLImageElement) {
  Object.defineProperties(image, {
    naturalWidth: { value: 640 },
    naturalHeight: { value: 360 },
  })
  image.dispatchEvent(new Event('load'))
}

it('长廊头像忽略中央人脸，主图失效后清空旧色，逐次切换至网盘封面、海报和文件夹', async () => {
  userSettings.value.showDriveActressAvatar = true
  vi.mocked(actressFaceDB.findActress).mockResolvedValue({ url: portrait, folder: 'fixture', filename: 'avatar.svg', timestamp: 0 })
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const { width, height } = this
    return {
      drawImage() {},
      getImageData() {
        const data = new Uint8ClampedArray(width * height * 4)
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const center = Math.hypot(x / width - 0.5, y / height - 0.5) < 0.35
            data.set(center ? [255, 0, 0, 255] : [80 + x, 120 + y, 160, 255], (y * width + x) * 4)
          }
        }
        return { data }
      },
    } as unknown as CanvasRenderingContext2D
  })
  try {
    const root = mountItem({
      viewType: 'gallery',
      data: { fc: 0, cid: '42', n: '演员示例', u: 'blob:drive' } as Share.Entity.FilesItem,
      gallery: { poster: 'blob:poster' },
    })
    const scene = () => root.querySelector<HTMLElement>('.gallery-scene')!
    await vi.waitFor(() => expect(root.querySelector('.gallery-cover img')?.getAttribute('src')).toBe(portrait))
    for (const src of [portrait, 'blob:drive', 'blob:poster']) {
      const cover = root.querySelector<HTMLImageElement>('.gallery-cover img:not(.gallery-blur)')!
      expect(cover.getAttribute('src')).toBe(src)
      expect(scene().style.getPropertyValue('--top-left')).toBe('')
      loadMainImage(cover)
      await nextTick()
      const color = scene().style.getPropertyValue('--top-left')
      const zones = ['top-left', 'top-right', 'bottom-left', 'bottom-right']
      expect(new Set(zones.map(zone => scene().style.getPropertyValue(`--${zone}`))).size).toBe(4)
      const [r, , b] = color.match(/\d+/g)!.map(Number)
      expect(b > r).toBe(src === portrait)
      expect(scene().querySelector('canvas:not([hidden])')).toBeNull()
      cover.dispatchEvent(new Event('error'))
      await nextTick()
    }
    expect(root.querySelector('[data-file-kind="folder"]')).toBeTruthy()
    expect(scene().style.getPropertyValue('--top-left')).toBe('')
  }
  finally {
    context.mockRestore()
  }
})

it('长廊跨域头像保留原图并用已绘制的外圈生成柔光，只有头像失效后才用文件夹底色', async () => {
  userSettings.value.showDriveActressAvatar = true
  vi.mocked(actressFaceDB.findActress).mockResolvedValue({ url: portrait, folder: 'fixture', filename: 'avatar.svg', timestamp: 0 })
  const drawImage = vi.fn()
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
    getImageData() { throw new DOMException('tainted', 'SecurityError') },
  } as unknown as CanvasRenderingContext2D)
  try {
    const root = mountItem({
      viewType: 'gallery',
      data: { fc: 0, cid: '42', n: '演员示例' } as Share.Entity.FilesItem,
    })
    await vi.waitFor(() => expect(root.querySelector('.gallery-cover img')).toBeTruthy())
    const image = root.querySelector<HTMLImageElement>('.gallery-cover img')!
    loadMainImage(image)
    await nextTick()
    expect(root.querySelector('.gallery-icon-glow')).toBeNull()
    expect(root.querySelectorAll('img')).toHaveLength(1)
    expect(image.getAttribute('src')).toBe(portrait)
    const canvas = root.querySelector<HTMLCanvasElement>('.gallery-scene canvas')!
    expect(canvas.hidden).toBe(false)
    expect(context.mock.instances).toContain(canvas)
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(image, 140, 0, 360, 360, 0, 0, canvas.width, canvas.height)
    image.dispatchEvent(new Event('error'))
    await nextTick()
    expect(root.querySelector('.gallery-scene canvas')).toBeNull()
    expect(root.querySelector('.gallery-icon-glow')).toBeTruthy()
    expect(root.querySelector('[data-file-kind="folder"]')).toBeTruthy()
  }
  finally {
    context.mockRestore()
  }
})

it('长廊只采当前主图一次，跳过图带、小头像、迟到的旧封面和已卸载的行，跨域不可读时保留主图', async () => {
  const drawImage = vi.fn()
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
    getImageData() { throw new DOMException('tainted', 'SecurityError') },
  } as unknown as CanvasRenderingContext2D)
  try {
    const gallery = reactive<GalleryRowData>({
      poster: 'blob:first',
      actors: [{ name: '演员', src: 'blob:avatar' }],
      pictures: [{ id: 'shot', src: 'blob:shot' }],
    })
    const root = mountItem({ viewType: 'gallery', gallery })
    const cover = () => root.querySelector<HTMLImageElement>('.gallery-art')!
    const first = cover()
    gallery.poster = 'blob:next'
    await nextTick()
    loadMainImage(first)
    loadMainImage(root.querySelector<HTMLImageElement>('[data-gallery-picture] img')!)
    loadMainImage(root.querySelector<HTMLImageElement>('.gallery-film img')!)
    expect(drawImage).not.toHaveBeenCalled()
    loadMainImage(cover())
    cover().dispatchEvent(new Event('load'))
    await nextTick()
    expect(drawImage).toHaveBeenCalledTimes(1)
    expect(cover().getAttribute('src')).toBe('blob:next')
    expect(root.querySelector('.gallery-icon-glow')).toBeTruthy()
    gallery.poster = 'blob:last'
    await nextTick()
    const last = cover()
    apps.pop()!.unmount()
    loadMainImage(last)
    expect(drawImage).toHaveBeenCalledTimes(1)
  }
  finally {
    context.mockRestore()
  }
})
