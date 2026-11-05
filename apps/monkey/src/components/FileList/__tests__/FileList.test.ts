// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, onMounted, shallowRef } from 'vue'
import FileList from '../FileList'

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
      emptyDescription: '没有符合条件的文件',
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
