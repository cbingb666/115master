// @vitest-environment jsdom

import type { Share } from '@115master/drive115'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import DriveLayout, { useSiderFileActions } from '../DriveLayout'

vi.mock('@/hooks/useDriveAction/useCloudDownloadAction', () => ({
  useCloudDownloadAction: () => ({ cloudDownload: async () => true }),
}))
vi.mock('@/store/userAq', () => ({ useUserAqStore: () => ({ state: null }) }))

vi.mock('@/components', async () => {
  const { defineComponent, h } = await import('vue')
  const container = defineComponent({
    setup: (_, { slots }) => () => h('div', slots.default?.()),
  })
  return {
    Layout: container,
    Sider: container,
    SiderContent: defineComponent({
      emits: ['dragMove', 'dragTag', 'offline'],
      setup: (_, { emit }) => () => h('aside', [
        h('button', {
          'aria-label': '离线下载',
          'onClick': () => emit('offline', 'global'),
        }),
        h('button', {
          'aria-label': '移动到快捷目录',
          'onClick': () => emit('dragMove', 'folder', [{ fid: 'file', fc: 1, n: '演示文件' }]),
        }),
        h('button', {
          'aria-label': '添加标签',
          'onClick': () => emit('dragTag', 'tag', [{ fid: 'file', fc: 1, n: '演示文件' }]),
        }),
      ]),
    }),
  }
})

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
})

it('侧栏只把移动、标签投放和离线刷新交给当前活跃会话，后退时恢复原会话', async () => {
  const active = ref<'first' | 'second'>('first')
  const session = () => ({
    view: {
      active: true,
      nav: { area: 'all', cid: '0' },
      isSearch: false,
      query: { tags: '' },
      error: null,
      path: [],
      beginRefresh: vi.fn(() => async () => true),
    },
    move: vi.fn(),
    addTag: vi.fn(),
  })
  const actions = { first: session(), second: session() }
  const firstMounted = ref(true)
  const secondMounted = ref(true)
  const probe = (id: 'first' | 'second') => defineComponent({
    setup() {
      useSiderFileActions(actions[id], () => active.value === id)
      return () => null
    },
  })
  const First = probe('first')
  const Second = probe('second')
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(DriveLayout, null, {
      default: () => [firstMounted.value && h(First), secondMounted.value && h(Second)],
    }),
  })
  apps.push(app)
  app.mount(root)

  const runActions = () => {
    root.querySelector<HTMLButtonElement>('[aria-label="离线下载"]')!.click()
    root.querySelector<HTMLButtonElement>('[aria-label="移动到快捷目录"]')!.click()
    root.querySelector<HTMLButtonElement>('[aria-label="添加标签"]')!.click()
  }
  const files = [{ fid: 'file', fc: 1, n: '演示文件' }] as Share.Entity.FilesItem[]

  runActions()
  expect(actions.first.move).toHaveBeenLastCalledWith('folder', files)
  expect(actions.first.addTag).toHaveBeenLastCalledWith('tag', files)
  expect(actions.second.move).not.toHaveBeenCalled()
  expect(actions.second.addTag).not.toHaveBeenCalled()

  active.value = 'second'
  runActions()
  expect(actions.first.move).toHaveBeenCalledTimes(1)
  expect(actions.first.addTag).toHaveBeenCalledTimes(1)
  expect(actions.second.move).toHaveBeenLastCalledWith('folder', files)
  expect(actions.second.addTag).toHaveBeenLastCalledWith('tag', files)

  // 先注册的会话重新接管时，后注册会话的清理不能移除新处理器。
  active.value = 'first'
  runActions()
  expect(actions.first.move).toHaveBeenCalledTimes(2)
  expect(actions.first.addTag).toHaveBeenCalledTimes(2)
  expect(actions.second.move).toHaveBeenCalledTimes(1)
  expect(actions.second.addTag).toHaveBeenCalledTimes(1)

  secondMounted.value = false
  await nextTick()
  runActions()
  expect(actions.first.move).toHaveBeenCalledTimes(3)
  expect(actions.first.addTag).toHaveBeenCalledTimes(3)

  firstMounted.value = false
  await nextTick()
  runActions()
  expect(actions.first.move).toHaveBeenCalledTimes(3)
  expect(actions.first.addTag).toHaveBeenCalledTimes(3)
  expect(actions.first.view.beginRefresh).toHaveBeenCalledTimes(3)
  expect(actions.second.view.beginRefresh).toHaveBeenCalledTimes(1)
})
