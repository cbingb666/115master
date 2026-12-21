// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import type { FileViewport } from '../anchor'
import type { FileListViewportHandle } from '../FileListViewport'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, inject, nextTick, onMounted, shallowRef } from 'vue'
import FileList from '../FileList'
import FileListViewport from '../FileListViewport'
import { fileCoverModeKey } from '../scrolling'

const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width') && Number(query.match(/[\d.]+/)?.[0]) <= 1024,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(100)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, top: 0, left: 0, right: 1024, bottom: 100, width: 1024, height: 100, toJSON: () => ({}) })
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('fileList 条目复用', () => {
  it.each((['card', 'list'] as const).flatMap(viewType => [
    { viewType, operation: '删除首项', removed: '0' },
    { viewType, operation: '删除中间项', removed: '5' },
    { viewType, operation: '重新排序', removed: undefined },
  ]))('$viewType $operation 后保留其他封面节点与组件实例', async ({ viewType, removed }) => {
    const mounted = vi.fn()
    const Cover = defineComponent({
      props: { id: { type: String, required: true } },
      setup(props) {
        onMounted(() => mounted(props.id))
        return () => h('img', { 'data-cover': props.id, 'src': `https://example.test/${props.id}.jpg` })
      },
    })
    const items = shallowRef(Array.from({ length: 12 }, (_, index) => ({
      fc: 1,
      fid: String(index),
      n: `${index}.mp4`,
    } as Share.Entity.FilesItem)))
    const root = document.createElement('div')
    document.body.appendChild(root)
    const app = createApp({
      setup: () => () => h(FileList, { items: items.value, viewType }, {
        item: ({ item }: { item: Share.Entity.FileItem }) => h(Cover, { key: item.fid, id: item.fid }),
      }),
    })
    apps.push(app)
    app.mount(root)
    await vi.waitFor(() => expect(root.querySelectorAll('[data-cover]')).toHaveLength(12))
    const covers = [...root.querySelectorAll('[data-cover]')].filter(cover => cover.getAttribute('data-cover') !== removed)
    mounted.mockClear()

    items.value = removed === undefined ? [...items.value].reverse() : items.value.filter(item => item.fc !== 1 || item.fid !== removed)
    await nextTick()

    if (removed !== undefined)
      expect(root.querySelector(`[data-cover="${removed}"]`)).toBeNull()
    expect(mounted).not.toHaveBeenCalled()
    covers.forEach(cover => expect(root.querySelector(`[data-cover="${cover.getAttribute('data-cover')}"]`)).toBe(cover))
  })
})

it('在空态展示恢复操作，恢复列表后移除空态', async () => {
  const empty = shallowRef(true)
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp({
    setup: () => () => h(FileList, {
      items: [],
      empty: empty.value,
      emptyTitle: '没有符合条件的文件',
    }, {
      emptyAction: () => h('button', { type: 'button', onClick: () => empty.value = false }, '清除筛选'),
    }),
  })
  apps.push(app)
  app.mount(root)
  await nextTick()

  expect(root.textContent).toContain('没有符合条件的文件')
  const clear = root.querySelector('button')
  expect(clear).not.toBeNull()
  clear!.click()
  await nextTick()
  expect(root.textContent).not.toContain('没有符合条件的文件')
  expect(root.querySelector('button')).toBeNull()
  expect(root.querySelector('[role="list"]')).not.toBeNull()
})

it('空态与错误态使用流内居中布局，不依赖绝对定位覆盖', async () => {
  const state = shallowRef<'empty' | 'error-default' | 'error-slot'>('empty')
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp({
    setup: () => () => h(FileList, {
      items: [],
      empty: state.value === 'empty',
      error: state.value === 'empty' ? null : new Error('加载失败'),
    }, state.value === 'error-slot'
      ? {
          error: ({ error }: { error: Error | string }) => h('div', { 'data-custom-error': '' }, error instanceof Error ? error.message : error),
        }
      : {}),
  })
  apps.push(app)
  app.mount(root)
  await nextTick()

  const container = root.firstElementChild as HTMLElement
  expect(container.className).toContain('flex-col')
  expect(container.className).toContain('grow')
  expect(container.className).toContain('shrink-0')
  expect(container.className).not.toContain('min-h-full')

  const emptyBox = root.querySelector<HTMLElement>('[data-file-list-empty]')
  expect(emptyBox).not.toBeNull()
  expect(emptyBox!.className).toContain('flex-1')
  expect(emptyBox!.className).toContain('items-center')
  expect(emptyBox!.className).toContain('justify-center')
  expect(emptyBox!.className).not.toContain('absolute')
  expect(emptyBox!.className).not.toContain('items-start')

  state.value = 'error-default'
  await nextTick()
  const defaultErrorBox = root.querySelector<HTMLElement>('[data-file-list-error]')
  expect(defaultErrorBox).not.toBeNull()
  expect(defaultErrorBox!.className).toContain('flex-1')
  expect(defaultErrorBox!.className).toContain('items-center')
  expect(defaultErrorBox!.className).toContain('justify-center')
  expect(defaultErrorBox!.className).not.toContain('absolute')
  expect(defaultErrorBox!.textContent).toContain('加载失败')

  state.value = 'error-slot'
  await nextTick()
  const customErrorBox = root.querySelector<HTMLElement>('[data-file-list-error]')
  expect(customErrorBox).not.toBeNull()
  expect(customErrorBox!.querySelector('[data-custom-error]')?.textContent).toBe('加载失败')
  expect(customErrorBox!.className).not.toContain('absolute')
})

it('挂载列表时在条目内容全部写入后测量行高', async () => {
  const measured: { rows: number, items: number }[] = []
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-index')) {
      measured.push({
        rows: this.parentElement!.querySelectorAll('[data-index]').length,
        items: this.parentElement!.querySelectorAll('[data-probe-file]').length,
      })
    }
    return 100
  })
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp({
    render: () => h(FileList, {
      items: Array.from({ length: 30 }, (_, index) => ({ fc: 1, fid: String(index), n: `文件 ${index}` } as Share.Entity.FilesItem)),
    }, {
      item: ({ item }: { item: Share.Entity.FilesItem }) => h('article', { 'data-probe-file': '' }, item.n),
    }),
  })
  apps.push(app)
  app.mount(root)
  await nextTick()
  await nextTick()

  expect(measured.length).toBeGreaterThan(0)
  measured.forEach(({ rows, items }) => expect(items).toBe(rows))
})

it('切出长廊后停止测量骨架高度，切回时按当前高度铺满', async () => {
  const scroll = document.body.appendChild(document.createElement('div'))
  const height = vi.fn(() => 420)
  Object.defineProperty(scroll, 'clientHeight', { get: height })
  const root = scroll.appendChild(document.createElement('div'))
  const viewType = shallowRef<'gallery' | 'list' | 'card'>('gallery')
  const app = createApp({
    render: () => h(FileListViewport, {
      items: [],
      getKey: () => '',
      loading: true,
      getScrollElement: () => scroll,
      viewType: viewType.value,
    }),
  })
  apps.push(app)
  app.mount(root)
  await nextTick()
  expect(root.querySelectorAll('.gallery-skeleton')).toHaveLength(3)

  height.mockClear().mockReturnValue(630)
  viewType.value = 'list'
  await nextTick()
  viewType.value = 'card'
  await nextTick()
  expect(height).not.toHaveBeenCalled()

  viewType.value = 'gallery'
  await nextTick()
  expect(root.querySelectorAll('.gallery-skeleton')).toHaveLength(4)
})

describe('fileList 加载骨架屏', () => {
  it.each(['card', 'list'] as const)('%s 视图在 loading 期间渲染对应骨架屏，加载完成后替换为文件列表', async (viewType) => {
    const loading = shallowRef(true)
    const items = shallowRef<Share.Entity.FilesItem[]>([])
    const root = document.createElement('div')
    document.body.appendChild(root)
    const app = createApp({
      setup: () => () => h(FileList, {
        items: items.value,
        viewType,
        loading: loading.value,
      }, {
        item: ({ item }: { item: Share.Entity.FilesItem }) => h('article', { 'data-file-row': '' }, item.n),
      }),
    })
    apps.push(app)
    app.mount(root)
    await nextTick()

    const status = root.querySelector('[role="status"]')
    expect(status?.textContent).toContain('正在加载文件列表…')
    expect(root.querySelector('[data-ui-progress]')).toBeNull()
    expect(root.querySelector('[role="list"]')).toBeNull()
    const skeletons = status?.querySelectorAll('[data-ui-skeleton]') ?? []
    expect(skeletons.length).toBeGreaterThan(0)
    expect([...skeletons].every(node => node.getAttribute('aria-hidden') === 'true')).toBe(true)

    if (viewType === 'card') {
      const grid = status?.querySelector('.grid')
      expect(grid?.children).toHaveLength(8)
      expect(status?.querySelectorAll('[data-ui-skeleton].aspect-video')).toHaveLength(8)
      expect(status?.querySelectorAll('[data-ui-skeleton][data-shape="line"]')).toHaveLength(24)
    }
    else {
      expect(status?.querySelector('.grid')).toBeNull()
      expect(status?.querySelectorAll('[data-ui-skeleton].size-14')).toHaveLength(6)
      const listContainer = status?.querySelector('[aria-hidden="true"]')
      expect(listContainer?.children).toHaveLength(6)
      expect(listContainer?.children[0]?.className).not.toContain('bg-base-content/[0.03]')
      expect(listContainer?.children[1]?.className).toContain('bg-base-content/[0.03]')
    }

    items.value = [{ fc: 1, fid: '1', n: '示例.mp4' } as Share.Entity.FilesItem]
    loading.value = false
    await nextTick()

    expect(root.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
    expect(root.querySelector('[role="status"]')).toBeNull()
    expect(root.querySelector('[role="list"]')).not.toBeNull()
    expect(root.textContent).toContain('示例.mp4')
  })

  it('支持自定义 loadingLabel 与显式 columns，且错误态下不渲染骨架屏', async () => {
    const error = shallowRef<string | null>(null)
    const root = document.createElement('div')
    document.body.appendChild(root)
    const app = createApp({
      setup: () => () => h(FileListViewport, {
        items: [],
        getKey: (item: { id: string }) => item.id,
        viewType: 'card',
        columns: 3,
        loading: true,
        loadingLabel: '正在加载压缩包目录…',
        error: error.value,
      }, {
        item: () => null,
        overlay: () => null,
      }),
    })
    apps.push(app)
    app.mount(root)
    await nextTick()

    const status = root.querySelector('[role="status"]')
    expect(status?.textContent).toContain('正在加载压缩包目录…')
    const grid = status?.querySelector<HTMLElement>('.grid')
    expect(grid?.style.gridTemplateColumns).toBe('repeat(3, minmax(0, 1fr))')

    error.value = '网络异常'
    await nextTick()
    expect(root.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
  })
})

describe('fileList 视口测量与滚动开销', () => {
  it('长廊切到列表只多挂载少量屏外行，跳滚往返保留焦点并铺满视口', async () => {
    const scroll = document.body.appendChild(document.createElement('div'))
    Object.defineProperty(scroll, 'offsetHeight', { value: 12 * 68 - 4 })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(64)
    const root = scroll.appendChild(document.createElement('div'))
    const viewType = shallowRef<'gallery' | 'list'>('gallery')
    const items = Array.from({ length: 1000 }, (_, id) => ({ id }))
    const app = createApp({
      render: () => h(FileListViewport, {
        items,
        preserveAnchor: true,
        viewType: viewType.value,
        getKey: (item: { id: number }) => String(item.id),
        getScrollElement: () => scroll,
      }, {
        item: ({ index }: { index: number }) => h('button', { 'data-file-list-index': index }),
      }),
    })
    apps.push(app)
    app.mount(root)
    await nextTick()
    viewType.value = 'list'
    await nextTick()
    const cells = () => [...root.querySelectorAll<HTMLElement>('[data-file-cell]')].map(cell => Number(cell.dataset.fileCell))
    expect(cells().length).toBeLessThanOrEqual(15)
    const initial = cells()
    scroll.dispatchEvent(new Event('pointerdown'))
    scroll.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(cells()).toEqual(initial)
    const focused = root.querySelector('button')!
    focused.focus()
    for (const first of [0, 500, 25, 0]) {
      scroll.scrollTop = first * 68
      scroll.dispatchEvent(new Event('scroll'))
      await nextTick()
      expect(cells()).toEqual(expect.arrayContaining(Array.from({ length: 13 }, (_, index) => first + index)))
      expect(document.activeElement).toBe(focused)
      expect(cells().slice(0, 2)).toEqual([0, 1])
      if (first > 0)
        expect(cells()).toEqual(expect.arrayContaining([first - 8, first + 19]))
    }

    root.querySelector<HTMLElement>('[data-file-list-index="10"]')!.focus()
    scroll.scrollTop = 500 * 68
    scroll.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(cells().slice(0, 3)).toEqual([9, 10, 11])
  })

  it.each(['list', 'card'] as const)('%s 滚动换行时只渲染新进入的文件，停止时不重绘保留项', async (viewType) => {
    vi.useFakeTimers()
    const scroll = document.body.appendChild(document.createElement('div'))
    const root = scroll.appendChild(document.createElement('div'))
    const rendered = vi.fn((index: number) => h('article', { 'data-cell': index }))
    const items = Array.from({ length: 100 }, (_, index) => ({ id: String(index) }))
    const app = createApp({
      render: () => h(FileListViewport, {
        items,
        viewType,
        getKey: (item: { id: string }) => item.id,
        getScrollElement: () => scroll,
      }, {
        item: ({ index }: { index: number }) => rendered(index),
      }),
    })
    apps.push(app)
    app.mount(root)
    await nextTick()
    const cells = () => [...root.querySelectorAll<HTMLElement>('[data-cell]')].map(node => Number(node.dataset.cell))
    const before = cells()
    rendered.mockClear()

    scroll.scrollTop = 320
    scroll.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(root.querySelector('[data-file-list-scrolling]')).not.toBeNull()
    if (viewType === 'card') {
      expect(rendered).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(16)
    }
    const added = cells().filter(index => !before.includes(index))
    expect(added.length).toBeGreaterThan(0)
    expect(added.length).toBeLessThan(cells().length)
    expect(rendered.mock.calls.map(([index]) => index)).toEqual(added)

    rendered.mockClear()
    await vi.advanceTimersByTimeAsync(100)
    expect(root.querySelector('[data-file-list-scrolling]')).toBeNull()
    expect(rendered).not.toHaveBeenCalled()
  })

  it('卡片跨区跳滚时首帧就挂载目标行和上下缓冲行', async () => {
    vi.useFakeTimers()
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(320)
    const scroll = document.body.appendChild(document.createElement('div'))
    const root = scroll.appendChild(document.createElement('div'))
    const app = createApp({
      render: () => h(FileListViewport, {
        items: Array.from({ length: 200 }, (_, id) => ({ id })),
        viewType: 'card',
        columns: 7,
        getKey: (item: { id: number }) => String(item.id),
        getScrollElement: () => scroll,
      }, {
        item: ({ index }: { index: number }) => h('article', { 'data-cell': index }),
      }),
    })
    apps.push(app)
    app.mount(root)
    await nextTick()
    expect(root.querySelector('[data-cell="70"]')).toBeNull()

    scroll.scrollTop = (320 + 16) * 10
    scroll.dispatchEvent(new Event('scroll'))
    await nextTick()
    for (const index of [63, 70, 77])
      expect(root.querySelector(`[data-cell="${index}"]`)).not.toBeNull()
  })

  it.each([
    { viewType: 'gallery', columns: 1, height: 206, gap: 0, keys: ['30', '31'] },
    { viewType: 'list', columns: 1, height: 64, gap: 4, keys: ['30', '31'] },
    { viewType: 'card', columns: 3, height: 320, gap: 16, keys: ['91', '94'] },
    { viewType: 'card', columns: 3, height: 192, gap: 16, keys: ['91', '94'] },
  ] as const)('$viewType 视图以实测行高 $height 按坐标查询未挂载的文件', async ({ viewType, columns, height, gap, keys }) => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(40, 65, 1024, 100))
    const viewport = shallowRef<FileListViewportHandle>()
    const active = shallowRef(true)
    const items = Array.from({ length: 150 }, (_, index) => ({ id: String(index) }))
    const root = document.createElement('div')
    document.body.appendChild(root)
    const app = createApp({
      setup: () => () => h(FileListViewport, {
        ref: viewport,
        items,
        getKey: (item: { id: string }) => item.id,
        active: active.value,
        viewType,
        columns,
      }, {
        item: ({ item }: { item: { id: string } }) => h('div', { 'data-file-key': item.id }),
      }),
    })
    apps.push(app)
    app.mount(root)
    await nextTick()
    await nextTick()

    for (const key of keys)
      expect(root.querySelector(`[data-file-key="${key}"]`)).toBeNull()

    const rect = {
      left: 400,
      right: 420,
      top: 65 + 30 * (height + gap) + 1,
      bottom: 65 + 31 * (height + gap) + 1,
    }
    expect(viewport.value?.queryKeysInRect?.(rect)).toEqual(keys)
    expect(viewport.value?.queryKeysInRect?.({ ...rect, left: 0, right: 39 })).toEqual([])
    if (viewType === 'card')
      expect(viewport.value?.queryKeysInRect?.({ ...rect, left: 372, right: 385 })).toEqual([])
    if (gap) {
      expect(viewport.value?.queryKeysInRect?.({
        ...rect,
        top: 65 + 30 * (height + gap) + height + 1,
        bottom: 65 + 31 * (height + gap) - 1,
      })).toEqual([])
    }

    active.value = false
    await nextTick()
    expect(viewport.value?.queryKeysInRect?.(rect)).toBeUndefined()
  })

  it('分组卡片跨屏框选略过组标题和末行空列，标题高度不混入卡片估高', async () => {
    const scroll = document.body.appendChild(document.createElement('div'))
    const root = scroll.appendChild(document.createElement('div'))
    const viewport = shallowRef<FileListViewportHandle>()
    const headings = [0, 2, 4]
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      if (this === scroll)
        return 250
      return headings.includes(Number(this.dataset.index)) ? 38 : 192
    })
    const app = createApp({
      render: () => h(FileListViewport, {
        ref: viewport,
        items: Array.from({ length: 102 }, (_, id) => ({ id })),
        groupSizes: [1, 1, 100],
        viewType: 'card',
        columns: 2,
        getKey: (item: { id: number }) => String(item.id),
        getScrollElement: () => scroll,
      }, {
        group: ({ index }: { index: number }) => h('h2', String(index)),
        item: ({ index }: { index: number }) => h('article', { 'data-cell': index }),
      }),
    })
    apps.push(app)
    app.mount(root)
    await nextTick()
    await nextTick()
    const query = (top: number, bottom: number, left = 0) =>
      viewport.value!.queryKeysInRect({ top, bottom, left, right: 1024 })
    expect(query(0, 38)).toEqual([])
    expect(query(54, 246, 600)).toEqual([])
    expect(query(54, 530)).toEqual(['0', '1'])
    const distant = 3 * (38 + 16) + 32 * (192 + 16)
    expect(root.querySelector('[data-cell="62"]')).toBeNull()
    expect(query(distant + 1, distant + 209, 600)).toEqual(['63', '65'])
    expect(query(0, distant + 1)).toEqual(Array.from({ length: 64 }, (_, i) => String(i)))
  })

  it('更新列表插槽的选中状态时不重新测量已观察的行', async () => {
    const selected = shallowRef(false)
    const items = [{ id: 'a' }, { id: 'b' }]
    const root = document.createElement('div')
    document.body.appendChild(root)
    const app = createApp({
      render: () => h(FileListViewport, {
        items,
        getKey: (item: { id: string }) => item.id,
      }, {
        item: () => h('div', { 'data-selected': String(selected.value) }),
      }),
    })
    apps.push(app)
    app.mount(root)
    await nextTick()
    await nextTick()

    const rows = [...root.querySelectorAll('[data-index]')]
    expect(rows).toHaveLength(2)
    const reads = rows.map(row => vi.spyOn(row, 'getAttribute'))
    selected.value = true
    await nextTick()
    expect(root.querySelectorAll('[data-selected="true"]')).toHaveLength(2)
    reads.forEach(read => expect(read).not.toHaveBeenCalledWith('data-index'))
  })

  it('卡片视图在 loading 期间预测量容器内容宽度，加载完成后首帧即按多列渲染', async () => {
    const observers = new Map<Element, ResizeObserverCallback>()
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly callback: ResizeObserverCallback) {}

      observe(target: Element) {
        observers.set(target, this.callback)
      }

      unobserve(target: Element) {
        observers.delete(target)
      }

      disconnect() {
        observers.clear()
      }
    })
    const loading = shallowRef(true)
    const items = shallowRef<Share.Entity.FilesItem[]>([])
    const firstMountLayouts: { index: number, gridTemplateColumns: string, gridColumn: string }[] = []
    const Probe = defineComponent({
      props: { index: { type: Number, required: true } },
      setup(props) {
        const el = shallowRef<HTMLElement>()
        onMounted(() => {
          const cell = el.value?.parentElement
          const track = cell?.parentElement
          firstMountLayouts.push({
            index: props.index,
            gridTemplateColumns: track?.style.gridTemplateColumns ?? '',
            gridColumn: cell?.style.gridColumn ?? '',
          })
        })
        return () => h('article', { 'ref': el, 'data-card-probe': String(props.index) }, `item-${props.index}`)
      },
    })

    const root = document.createElement('div')
    document.body.appendChild(root)
    const app = createApp({
      setup: () => () => h(FileList, {
        items: items.value,
        viewType: 'card',
        loading: loading.value,
      }, {
        item: ({ index }: { index: number }) => h(Probe, { index }),
      }),
    })
    apps.push(app)
    app.mount(root)
    await nextTick()

    const container = root.firstElementChild as HTMLElement
    const notify = observers.get(container)
    expect(notify).toBeDefined()
    notify!([{ target: container, contentRect: { width: 1100 } } as unknown as ResizeObserverEntry], {} as ResizeObserver)

    items.value = Array.from({ length: 10 }, (_, index) => ({
      fc: 1,
      fid: String(index),
      n: `${index}.mp4`,
    } as Share.Entity.FilesItem))
    loading.value = false
    await nextTick()

    expect(firstMountLayouts.length).toBeGreaterThanOrEqual(5)
    expect(firstMountLayouts.every(entry => entry.gridTemplateColumns === 'repeat(5, minmax(0, 1fr))')).toBe(true)
    expect(firstMountLayouts.find(entry => entry.index === 1)?.gridColumn).toBe('2')
  })

  it('失活时不主动同步读取 scrollTop，恢复后仍保持原滚动位置暂停直到实际滚动', async () => {
    const active = shallowRef(true)
    const onLoadMore = vi.fn()
    const scrollEl = document.createElement('div')
    let scrollTopValue = 0
    const scrollTopGetter = vi.fn(() => scrollTopValue)
    Object.defineProperty(scrollEl, 'scrollTop', {
      configurable: true,
      get: scrollTopGetter,
      set: (value: number) => {
        scrollTopValue = value
      },
    })
    document.body.appendChild(scrollEl)

    const root = document.createElement('div')
    scrollEl.appendChild(root)
    const app = createApp({
      setup: () => () => h(FileListViewport, {
        active: active.value,
        items: [{ id: '1' }],
        getKey: (item: { id: string }) => item.id,
        getScrollElement: () => scrollEl,
        infinite: true,
        hasMore: true,
        onLoadMore,
      }, {
        item: ({ item }: { item: { id: string } }) => h('div', item.id),
        overlay: () => null,
      }),
    })
    apps.push(app)
    app.mount(root)
    await nextTick()
    await nextTick()

    scrollTopGetter.mockClear()
    active.value = false
    await nextTick()
    expect(scrollTopGetter).not.toHaveBeenCalled()

    active.value = true
    await nextTick()
    await nextTick()
    scrollTopValue = 240
    scrollTopGetter.mockClear()
    scrollEl.dispatchEvent(new Event('scroll'))
    expect(scrollTopGetter).toHaveBeenCalledTimes(1)
    onLoadMore.mockClear()
    scrollTopGetter.mockClear()

    active.value = false
    await nextTick()
    expect(scrollTopGetter).not.toHaveBeenCalled()

    active.value = true
    await nextTick()
    await nextTick()
    scrollEl.dispatchEvent(new Event('scroll'))
    expect(onLoadMore).not.toHaveBeenCalled()

    scrollTopValue = 360
    scrollEl.dispatchEvent(new Event('scroll'))
    expect(onLoadMore).toHaveBeenCalledTimes(1)
  })

  it('已在顶部时不重复调用 scrollTo，仅在滚动后重新加载时回到顶部', async () => {
    const loading = shallowRef(true)
    const items = shallowRef<{ id: string }[]>([])
    const scrollEl = document.createElement('div')
    let scrollTopValue = 0
    Object.defineProperty(scrollEl, 'scrollTop', {
      configurable: true,
      get: () => scrollTopValue,
      set: (value: number) => {
        scrollTopValue = value
      },
    })
    const scrollTo = vi.fn((options?: ScrollToOptions) => {
      scrollTopValue = options?.top ?? 0
    })
    Object.defineProperty(scrollEl, 'scrollTo', {
      configurable: true,
      value: scrollTo,
    })
    document.body.appendChild(scrollEl)

    const root = document.createElement('div')
    scrollEl.appendChild(root)
    const app = createApp({
      setup: () => () => h(FileListViewport, {
        items: items.value,
        getKey: (item: { id: string }) => item.id,
        getScrollElement: () => scrollEl,
        loading: loading.value,
      }, {
        item: ({ item }: { item: { id: string } }) => h('div', item.id),
        overlay: () => null,
      }),
    })
    apps.push(app)
    app.mount(root)
    await nextTick()
    await nextTick()
    expect(scrollTo).not.toHaveBeenCalled()

    items.value = [{ id: '1' }]
    loading.value = false
    await nextTick()
    await nextTick()
    expect(scrollTo).not.toHaveBeenCalled()

    loading.value = true
    await nextTick()
    expect(scrollTo).not.toHaveBeenCalled()

    loading.value = false
    await nextTick()
    await nextTick()
    expect(scrollTo).not.toHaveBeenCalled()

    scrollTopValue = 300
    scrollEl.dispatchEvent(new Event('scroll'))
    loading.value = true
    await nextTick()
    expect(scrollTo).toHaveBeenCalledTimes(1)
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' })

    scrollTo.mockClear()
    loading.value = false
    await nextTick()
    await nextTick()
    expect(scrollTo).not.toHaveBeenCalled()
  })
})

describe('普通目录刷新', () => {
  async function afterLayout() {
    await nextTick()
    for (let frame = 0; frame < 3; frame++)
      await new Promise(requestAnimationFrame)
  }

  function mountDirectory(onLoadMore?: () => void) {
    const scroll = document.body.appendChild(document.createElement('div'))
    Object.defineProperty(scroll, 'clientHeight', { value: 420 })
    const root = scroll.appendChild(document.createElement('div'))
    const items = shallowRef(['甲', '乙', '丙', '丁'].map(id => ({ id, action: true })))
    const app = createApp({
      render: () => h(FileListViewport, {
        items: items.value,
        empty: !items.value.length,
        infinite: !!onLoadMore,
        hasMore: !!onLoadMore,
        onLoadMore,
        preserveAnchor: true,
        viewType: 'gallery',
        getKey: (item: { id: string }) => item.id,
        getScrollElement: () => scroll,
      }, {
        item: ({ item }: { item: { id: string, action: boolean } }) => [
          h('button', { 'data-gallery-name': '' }, item.id),
          item.action && h('button', { 'aria-label': `${item.id}操作` }),
        ],
      }),
    })
    apps.push(app)
    app.mount(root)
    return { root, items, scroll }
  }

  it('前方插入、删除时保留首行偏移，定位后的滚动事件不触发追加', async () => {
    const loadMore = vi.fn()
    const { root, items, scroll } = mountDirectory(loadMore)
    await nextTick()
    const rowHeight = 206
    Object.defineProperty(scroll, 'scrollHeight', { get: () => items.value.length * rowHeight })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const top = this.hasAttribute('data-file-cell') ? Number(this.dataset.fileCell) * rowHeight - scroll.scrollTop : 0
      return new DOMRect(0, top, 1024, this === scroll ? 420 : rowHeight)
    })
    scroll.scrollTop = rowHeight + 45
    const before = items.value
    const first = root.querySelector('[data-file-cell="1"]')!
    expect(first.getBoundingClientRect().top).toBe(-45)

    for (const next of [
      [{ id: '新', action: true }, ...before.slice(0, -1)],
      before,
      [{ id: '新', action: true }, ...before],
      before,
    ]) {
      loadMore.mockClear()
      items.value = next
      await afterLayout()
      expect(first.getBoundingClientRect().top).toBe(-45)
      scroll.dispatchEvent(new Event('scroll'))
      await nextTick()
      expect(loadMore).not.toHaveBeenCalled()
    }

    scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: 80 }))
    await vi.waitFor(() => expect(loadMore).toHaveBeenCalledOnce())
  })

  it.each(['乙', '丁'])('非首行 %s 消失时按焦点行的后邻、前邻还焦，清空后回列表', async (id) => {
    const { root, items } = mountDirectory()
    await nextTick()
    root.querySelector<HTMLButtonElement>(`[aria-label="${id}操作"]`)!.focus()
    items.value = items.value.filter(item => item.id !== id)
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe('丙'))
    items.value = []
    await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('[data-view-type]')))
  })

  it('文件仍在而控件消失时回到同行文件名，不夺回已移走的焦点', async () => {
    const { root, items } = mountDirectory()
    await nextTick()
    root.querySelector<HTMLButtonElement>('[aria-label="乙操作"]')!.focus()
    items.value = items.value.map(item => ({ ...item, action: item.id !== '乙' }))
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe('乙'))
    items.value = items.value.slice(1)
    await nextTick()
    const outside = document.body.appendChild(document.createElement('button'))
    outside.focus()
    await afterLayout()
    expect(document.activeElement).toBe(outside)
  })
})

it('多列卡片按可见条目向下、向上各预取三项，边界截断', async () => {
  vi.useFakeTimers()
  const scroll = document.body.appendChild(document.createElement('div'))
  Object.defineProperty(scroll, 'clientHeight', { value: 90 })
  const root = scroll.appendChild(document.createElement('div'))
  const items = Array.from({ length: 14 }, (_, index) => ({ id: String(index) }))
  const Cover = defineComponent(() => {
    const mode = inject(fileCoverModeKey)!
    return () => h('article', { 'data-mode': mode.value })
  })
  let view: FileViewport | undefined
  const app = createApp({
    render: () => h(FileListViewport, {
      items,
      viewType: 'card',
      columns: 4,
      estimateItemHeight: () => 100,
      getKey: (item: { id: string }) => item.id,
      getScrollElement: () => scroll,
      onViewport: (next: FileViewport) => { view = next },
    }, { item: () => h(Cover) }),
  })
  apps.push(app)
  app.mount(root)
  await nextTick()
  expect(view).toMatchObject({ start: 0, end: 4, ahead: [4, 5, 6] })
  expect(root.querySelectorAll('[data-mode=visible]')).toHaveLength(4)
  expect(root.querySelectorAll('[data-mode=ahead]')).toHaveLength(3)
  for (const [top, start, ahead] of [[232, 8, [12, 13]], [116, 4, [3, 2, 1]], [0, 0, []]] as const) {
    scroll.scrollTop = top
    scroll.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(view).toMatchObject({ start, end: start + 4, ahead })
  }
  expect(root.querySelectorAll('[data-mode=cache]')).toHaveLength(4)
  await vi.advanceTimersByTimeAsync(100)
  expect(root.querySelectorAll('[data-mode=visible]')).toHaveLength(4)
  expect(root.querySelectorAll('[data-mode=ahead]')).toHaveLength(0)
})
