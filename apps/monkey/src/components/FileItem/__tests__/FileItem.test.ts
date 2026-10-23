// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import { DndRoot, ModalHost } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, defineComponent, h, nextTick, ref, shallowRef } from 'vue'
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
  checked?: boolean
  dragPayload?: () => Share.Entity.FilesItem[]
  onChecked?: (checked: boolean) => void
  selectMode?: boolean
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

  it.each(['list', 'card'] as const)('%s 搜索结果按文件名、所在目录、元信息阅读且操作各自独立', (viewType) => {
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
    const time = root.querySelector<HTMLElement>('[aria-label="创建时间：2024-01-02 03:04"]')!
    const tag = root.querySelector<HTMLButtonElement>('[aria-label="筛选标签：旅行"]')!
    expect(name.compareDocumentPosition(location) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(location.compareDocumentPosition(time) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(location.compareDocumentPosition(tag) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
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

  it('列表视图普通模式不显示也不占位 checkbox', () => {
    const root = mountItem()
    const label = root.querySelector('label')!
    const checkbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!

    expect(label.classList).toContain('group-data-[view-type=list]:w-9')
    expect(label.classList).toContain('group-data-[view-type=list]:absolute')
    expect(label.classList).toContain('group-data-[view-type=list]:-translate-x-9')
    expect(label.classList).toContain('group-data-[view-type=list]:transition-transform')
    expect(label.className).not.toContain('transition-[width]')
    expect(label.className).not.toContain('transition-[margin-left]')
    expect(label.classList).toContain('pointer-events-none')
    expect(checkbox.classList).toContain('group-data-[view-type=list]:opacity-100')
    expect(checkbox.className).not.toContain('group-data-[view-type=list]:transition-transform')
    expect(checkbox.tabIndex).toBe(-1)
  })

  it('列表视图进入多选模式后 checkbox 随固定槽滑入并推开原内容', () => {
    const root = mountItem({ selectMode: true })
    const label = root.querySelector('label')!
    const checkbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    const link = root.querySelector('a')!

    expect(label.classList).toContain('group-data-[view-type=list]:w-9')
    expect(label.classList).toContain('group-data-[view-type=list]:translate-x-[var(--main-content-gutter)]')
    expect(label.classList).not.toContain('group-data-[view-type=list]:-translate-x-9')
    expect(label.classList).not.toContain('pointer-events-none')
    expect(checkbox.classList).toContain('group-data-[view-type=list]:opacity-100')
    expect(link.classList).toContain('pl-9')
    expect(link.classList).not.toContain('translate-x-9')
    expect(link.classList).not.toContain('pr-9')
    expect(link.classList).toContain('group-data-[view-type=list]:transition-[padding-left]')
    expect(link.classList).not.toContain('group-data-[view-type=list]:transition-transform')
    expect(checkbox.tabIndex).toBe(0)
  })

  it('卡片视图多选时不应用列表内容位移', () => {
    const root = mountItem({ selectMode: true, viewType: 'card' })
    const link = root.querySelector('a')!

    expect(link.classList).not.toContain('pl-9')
  })

  it('切换列表视图时不复用带有旧 opacity 状态的 checkbox', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const viewType = ref<'card' | 'list'>('list')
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
          viewType: viewType.value,
        }),
      }),
    }))
    app.mount(root)
    apps.push(app)

    const listCheckbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    expect(listCheckbox.classList).toContain('group-data-[view-type=list]:opacity-100')

    viewType.value = 'card'
    await nextTick()

    const cardCheckbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    expect(cardCheckbox).not.toBe(listCheckbox)
    expect(cardCheckbox.classList).toContain('group-data-[view-type=card]:opacity-0')
  })

  it('不可见列表项不挂载多选过渡，进入视口后恢复', async () => {
    const viewport = mockIntersectionObserver()
    const root = mountItem({ selectMode: true })
    await nextTick()
    const item = root.querySelector<HTMLElement>('[data-view-type="list"]')!
    const label = root.querySelector('label')!
    const link = root.querySelector('a')!

    expect(item.dataset.inViewport).toBe('false')
    expect(label.classList).not.toContain('group-data-[view-type=list]:transition-transform')
    expect(link.classList).not.toContain('group-data-[view-type=list]:transition-[padding-left]')

    viewport.show(item, true)
    await nextTick()

    expect(item.dataset.inViewport).toBe('true')
    expect(label.classList).toContain('group-data-[view-type=list]:transition-transform')
    expect(link.classList).toContain('group-data-[view-type=list]:transition-[padding-left]')
  })

  it('大量列表项共享一个视口 observer', async () => {
    const viewport = mockIntersectionObserver()

    mountItem()
    mountItem()
    await nextTick()

    expect(viewport.created).toHaveBeenCalledOnce()
    expect(viewport.observe).toHaveBeenCalledTimes(2)
  })

  it('多选态文件主体使用 pointer 光标', () => {
    const root = mountItem({ selectMode: true })
    const link = root.querySelector('a')!
    const checkbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!

    expect(link.classList).toContain('group-data-[select-mode=true]:cursor-pointer')
    expect(link.classList).toContain('focus:outline-none')
    expect(link.classList).toContain('focus-visible:outline-2')
    expect(checkbox.classList).toContain('group-data-[view-type=list]:opacity-100')
    expect(checkbox.className).not.toContain('group-data-[view-type=list]:transition-transform')
    expect(checkbox.classList).not.toContain('group-hover:opacity-100')
  })

  it('卡片视图为未选中勾选框提供暗色封面上的对比底色', () => {
    const root = mountItem()
    const checkbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!

    expect(checkbox.classList).toContain('group-data-[view-type=card]:bg-white/85')
    expect(checkbox.classList).toContain('group-data-[view-type=card]:border-black/25')
  })

  it('卡片视图的选中勾选框只使用 primary 反馈', () => {
    const root = mountItem({ checked: true })
    const checkbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!

    expect(checkbox.classList).not.toContain('group-data-[view-type=card]:bg-white/85')
    expect(checkbox.classList).toContain('checked:bg-primary')
  })
})
