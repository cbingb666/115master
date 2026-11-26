// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, onMounted, shallowRef } from 'vue'
import FileList from '../FileList'
import FileListViewport from '../FileListViewport'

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
