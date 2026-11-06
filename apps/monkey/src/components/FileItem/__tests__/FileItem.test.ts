// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import { DndRoot, ModalHost } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, defineComponent, h, nextTick, reactive, ref, shallowRef } from 'vue'
import { router } from '@/app/router'
import { actressFaceDB } from '@/utils/actressFaceDB'
import FileItem from '../FileItem'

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

vi.mock('../useFileItem', () => ({
  useFileItem: () => ({
    itemRef: shallowRef<HTMLElement>(),
    isVideo: computed(() => false),
    isFolder: computed(() => false),
    link: computed(() => ({ href: '#file' })),
    hasActressCover: computed(() => false),
    hasVideoCover: computed(() => false),
    isVideoCoverLoading: computed(() => false),
    hasImagePreview: computed(() => false),
    actressAsyncState: {
      isReady: shallowRef(true),
      state: shallowRef(null),
    },
    videoCoverResult: null,
    open: vi.fn(),
  }),
}))

vi.mock('../FileItemThumbnail', () => ({
  default: {
    name: 'FileItemThumbnailStub',
    render: () => null,
  },
}))

const apps: ReturnType<typeof createApp>[] = []
const portrait = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="8" fill="blue"/></svg>'
const Host = defineComponent({
  setup: (_, { slots }) => () => h(ModalHost, null, {
    default: () => h(DndRoot, null, slots),
  }),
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
  onRename?: (item: Share.Entity.FilesItem) => void
  checked?: boolean
  dragPayload?: () => Share.Entity.FilesItem[]
  onChecked?: (checked: boolean) => void
  selectMode?: boolean
  pathSelect?: boolean
  disabled?: boolean
  viewType?: 'card' | 'list'
} = {}) {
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
  app.mount(root)
  apps.push(app)
  return root
}

beforeEach(() => {
  vi.mocked(actressFaceDB.init).mockResolvedValue()
  vi.mocked(actressFaceDB.findActress).mockResolvedValue(undefined)
})

afterEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  apps.splice(0).forEach(app => app.unmount())
  document.body.innerHTML = ''
})

describe('fileItem', () => {
  it.each([false, true])('双击文件名重命名，单击文件名或缩略图打开文件，搜索=%s', async (search) => {
    vi.useFakeTimers()
    const activate = vi.fn()
    const rename = vi.fn()
    const root = mountItem({ search, onClick: activate, onRename: rename })
    const name = root.querySelector<HTMLElement>('[title="file-a.txt"]')!
    const clickName = (detail: number) => name.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))

    clickName(1)
    clickName(2)
    name.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2 }))
    await vi.runAllTimersAsync()
    expect(rename).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ fid: 'file-a' }))
    expect(activate).not.toHaveBeenCalled()

    clickName(1)
    vi.runAllTimers()
    expect(activate).toHaveBeenCalledOnce()
    root.querySelector<HTMLElement>('#thumbnail')!.click()
    expect(activate).toHaveBeenCalledTimes(2)
  })

  it('等待双击期间操作其他位置时取消打开文件', async () => {
    vi.useFakeTimers()
    const activate = vi.fn()
    const root = mountItem({ onClick: activate, onRename: vi.fn() })
    root.querySelector('[title="file-a.txt"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await vi.runAllTimersAsync()
    expect(activate).not.toHaveBeenCalled()
  })

  it('等待双击期间条目被替换时取消旧的打开操作', async () => {
    vi.useFakeTimers()
    const activate = vi.fn()
    const options = reactive({
      data: { fc: 1, fid: 'old', n: '旧文件.txt', pc: 'old' } as Share.Entity.FilesItem,
      onClick: activate,
      onRename: vi.fn(),
    })
    const root = mountItem(options)
    root.querySelector('[title="旧文件.txt"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    options.data = { ...options.data, fc: 1, fid: 'new', n: '新文件.txt', pc: 'new' }
    await nextTick()
    await vi.runAllTimersAsync()
    expect(activate).not.toHaveBeenCalled()
  })

  it('路径选择使用可聚焦按钮，中键不会选择或留下原文件链接', () => {
    const activate = vi.fn()
    const root = mountItem({ pathSelect: true, onClick: activate })
    const action = root.querySelector<HTMLButtonElement>('button')
    expect(action).not.toBeNull()
    expect(root.querySelector('a')).toBeNull()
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
    const viewport = mockIntersectionObserver()
    vi.mocked(actressFaceDB.findActress).mockResolvedValue({ url: portrait, folder: 'fixture', filename: 'avatar.svg', timestamp: 0 })
    const root = mountItem({
      viewType,
      search: true,
      data: { fc: 1, fid: 'result', cid: '42', n: '旅行.mp4' } as Share.Entity.FilesItem,
      location: { name: '演员示例', path: '根目录 / 演员示例' },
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
      location: { name: '普通目录', path: '根目录 / 普通目录' },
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
      location: { name: '旅行归档', path: '根目录 / 旅行归档' },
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
      location: { name: '旅行归档', path: '根目录 / 旅行归档' },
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
      location: { name: '旅行归档', path: '根目录 / 资料 / 旅行归档' },
    })
    const locate = root.querySelector<HTMLButtonElement>('[aria-label^="打开所在文件夹"]')!
    expect(locate.textContent).toBe(viewType === 'card' ? '旅行归档' : '根目录 / 资料 / 旅行归档')
    expect(locate.title).toBe('打开所在文件夹：根目录 / 资料 / 旅行归档')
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
    expect(locate.textContent).toContain('根目录')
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

    expect(root.querySelector('mark')?.textContent).toBe('Test-0')
    expect(root.querySelector('[title="Test-0-3600.mp4"]')?.textContent).toBe('Test-0-3600.mp4')
  })

  it('搜索词按字面量匹配，忽略大小写并保留每次命中的原文', () => {
    const root = mountItem({
      data: { fc: 1, fid: 'search', n: '[Test.0]+test-[test.0]+.mp4' } as Share.Entity.FilesItem,
      keyword: '  [test.0]+  ',
    })

    expect([...root.querySelectorAll('mark')].map(mark => mark.textContent)).toEqual(['[Test.0]+', '[test.0]+'])
  })

  it('忽略服务端高亮样式，按当前搜索词渲染纯文本文件名', () => {
    const name = '<Test-0> & Test-1.mp4'
    const root = mountItem({
      data: { fc: 1, fid: 'search', n: name, ns: '<font style="color:red;background:yellow">Test-0</font> &amp; Test-1.mp4' } as Share.Entity.FilesItem,
      keyword: 'Test-1',
    })

    expect([...root.querySelectorAll('[title]')].find(node => node.getAttribute('title') === name)?.textContent).toBe(name)
    expect(root.querySelector('mark')?.textContent).toBe('Test-1')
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
