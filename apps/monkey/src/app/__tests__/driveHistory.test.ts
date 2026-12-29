import { afterEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import {
  createDriveHistory,
  MAX_ACTIVE_DRIVE_ENTRIES,
  MAX_BACKGROUND_DRIVE_ENTRIES,
} from '../driveHistory'
import { trackHistoryPosition } from '../historyPosition'

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))

async function setup() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { name: 'drive', path: '/drive/:area?/:cid?', component: {} },
      { name: 'tags', path: '/tags', component: {} },
      { name: 'video', path: '/video/:pickCode', component: {} },
    ],
  })
  await router.push('/drive/search/0?keyword=film&page=3')
  const scope = effectScope()
  scopes.push(scope)
  const history = scope.run(() => createDriveHistory(router))!
  return { router, history }
}

it('后退恢复同一次访问，保留页码且不要求刷新', async () => {
  const { router, history } = await setup()
  const original = history.current.value!
  await router.push('/drive/42')
  expect(original.active.value).toBe(false)
  const navigated = new Promise<void>((resolve) => {
    const remove = router.afterEach(() => {
      remove()
      resolve()
    })
  })
  router.back()
  await navigated
  expect(history.current.value).toBe(original)
  expect(original.active.value).toBe(true)
  expect(original.route.value.query.page).toBe('3')
  expect(original.refresh.value).toBe(0)
  expect(history.entries.value).toHaveLength(2)
})

async function travel(router: Awaited<ReturnType<typeof setup>>['router'], delta: number) {
  const completed = new Promise<void>((resolve) => {
    const remove = router.afterEach(() => {
      remove()
      resolve()
    })
  })
  router.go(delta)
  await completed
}

it.each(['/drive', '/drive/0', '/drive/42?page=3'])('删除后回到 %s 不复用旧列表，其他访问仍保留', async (path) => {
  const { router, history } = await setup()
  const search = history.current.value
  await router.push(path)
  const previous = history.current.value
  await router.push('/drive/55')
  const folder = history.current.value
  history.discardDirectory(path.includes('42') ? '42' : '0')
  expect(history.entries.value).toEqual([search, folder])
  await router.replace('/drive/42?locate=18&locateKind=folder&focus=1')
  await travel(router, -1)
  expect(history.current.value).not.toBe(previous)
  expect(history.current.value?.route.value.fullPath).toBe(path)
})

it('返回最近的普通父目录时保留页码，跳过弹窗、定位、筛选和其他账号的访问', async () => {
  const { router, history } = await setup()
  await router.push('/drive/42')
  await router.push('/drive/42?page=3')
  await router.push('/drive/42?page=3&_modal=dialog')
  await router.push('/drive/42?locate=18')
  await router.push('/drive/42?tags=2')
  await router.push('/drive/55')
  expect(history.backToDirectory('42')).toBe(true)
  await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/drive/42?page=3'))
  await router.push('/drive/55')
  history.discardAccountVisits()
  expect(history.backToDirectory('42')).toBe(false)
})

it('切号后返回定位目录不复用旧账号的访问或高亮数据', async () => {
  const { router, history } = await setup()
  await router.push('/drive/42?locate=18')
  const old = history.current.value
  await router.push('/drive/recent')
  const recent = history.current.value
  history.discardAccountVisits()
  expect(history.entries.value).toEqual([recent])
  await travel(router, -1)
  expect(history.current.value).not.toBe(old)
  expect(history.current.value?.route.value.path).toBe('/drive/42')
})

it('返回能力只计算不同文件页，忽略当前页面的弹窗历史', async () => {
  const { router, history } = await setup()
  expect(history.canBack.value).toBe(false)
  await router.push({ query: { ...router.currentRoute.value.query, _modal: 'dialog' } })
  await router.push({ query: { ...router.currentRoute.value.query, fb_cid: '42' } })
  expect(history.canBack.value).toBe(false)
  expect(history.back()).toBe(false)
  await router.push('/drive/42')
  expect(history.canBack.value).toBe(true)
  const completed = new Promise<void>((resolve) => {
    const remove = router.afterEach(() => {
      remove()
      resolve()
    })
  })
  expect(history.back()).toBe(true)
  await completed
  expect(router.currentRoute.value.fullPath).toBe('/drive/search/0?keyword=film&page=3')
  expect(history.canBack.value).toBe(false)
  await travel(router, 3)
  expect(history.canBack.value).toBe(true)
})

it('浏览器前进刷新已有会话，弹窗前后退不刷新底层列表', async () => {
  const { router, history } = await setup()
  const original = history.current.value!
  await router.push({ query: { ...router.currentRoute.value.query, _modal: 'dialog' } })
  expect(history.current.value).toBe(original)
  await travel(router, -1)
  await travel(router, 1)
  expect(original.refresh.value).toBe(0)
  await router.push('/drive/42')
  const child = history.current.value!
  await travel(router, -1)
  expect(history.current.value).toBe(original)
  await travel(router, 1)
  expect(history.current.value).toBe(child)
  expect(child.refresh.value).toBe(1)
})

it('从视频返回原查询，新的导航分支只回收已经不可达的会话', async () => {
  const { router, history } = await setup()
  const original = history.current.value!
  await router.push('/drive/42')
  const child = history.current.value!
  await router.push('/video/file')
  expect(history.current.value).toBeUndefined()
  expect(history.entries.value).toContain(original)
  expect(history.entries.value).toContain(child)
  const completed = new Promise<void>((resolve) => {
    const remove = router.afterEach(() => {
      remove()
      resolve()
    })
  })
  expect(history.back()).toBe(true)
  await completed
  expect(history.current.value).toBe(child)
  await travel(router, -1)
  await router.push('/drive/99')
  expect(history.entries.value).toContain(original)
  expect(history.entries.value).not.toContain(child)
})

it('连续后退跨过未完成的导航时仍恢复原会话', async () => {
  const { router, history } = await setup()
  const original = history.current.value!
  await router.push('/drive/42')
  await router.push('/drive/99')
  let release!: () => void
  let started = false
  const remove = router.beforeEach(async (to) => {
    if (to.path === '/drive/42') {
      started = true
      await new Promise<void>((resolve) => {
        release = resolve
      })
    }
  })
  router.back()
  await vi.waitFor(() => expect(started).toBe(true))
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/drive/search/0'))
  release()
  await Promise.resolve()
  remove()
  expect(history.current.value).toBe(original)
  expect(original.refresh.value).toBe(0)
})

it('乱序卸载只移除自己的记录器，最终还原 history 方法', () => {
  const history = createMemoryHistory()
  const { push, replace } = history
  const outer = [1, 2]
  const inner = [1, 2]
  const first = trackHistoryPosition(history, 'outer', outer)
  const second = trackHistoryPosition(history, 'inner', inner)
  first.restore()
  history.push('/next')
  expect(outer).toEqual([1, 2])
  expect(inner).toEqual([1])
  second.restore()
  expect(history.push).toBe(push)
  expect(history.replace).toBe(replace)
})

it('常驻历史条目不超过上限，淘汰最久未访问页并保留后退重建与滚动恢复信息', async () => {
  const { router, history } = await setup()
  const first = history.current.value!
  history.saveScroll(first, 480)
  const visited = [first]
  for (let i = 1; i <= MAX_ACTIVE_DRIVE_ENTRIES + 2; i++) {
    await router.push(`/drive/${i}`)
    visited.push(history.current.value!)
    expect(history.entries.value.length).toBeLessThanOrEqual(MAX_ACTIVE_DRIVE_ENTRIES)
  }
  expect(history.entries.value).toHaveLength(MAX_ACTIVE_DRIVE_ENTRIES)
  expect(history.entries.value).not.toContain(first)
  expect(first.active.value).toBe(false)

  for (let i = 0; i < MAX_ACTIVE_DRIVE_ENTRIES + 2; i++) {
    expect(history.canBack.value).toBe(true)
    await travel(router, -1)
  }
  expect(history.canBack.value).toBe(false)
  const restored = history.current.value!
  expect(restored).not.toBe(first)
  expect(restored.route.value.fullPath).toBe('/drive/search/0?keyword=film&page=3')
  expect(restored.restoreScrollTop).toBe(480)
  expect(restored.refresh.value).toBe(0)
})

it('后退重访较早页面会提升 LRU 顺序，新增目录时优先淘汰更早未访问页', async () => {
  const { router, history } = await setup()
  const visited = [history.current.value!]
  for (let i = 1; i < MAX_ACTIVE_DRIVE_ENTRIES; i++) {
    await router.push(`/drive/${i}`)
    visited.push(history.current.value!)
  }
  expect(history.entries.value).toHaveLength(MAX_ACTIVE_DRIVE_ENTRIES)

  const backSteps = MAX_ACTIVE_DRIVE_ENTRIES - 1
  await travel(router, -backSteps)
  expect(history.current.value).toBe(visited[0])
  await travel(router, backSteps)
  expect(history.current.value).toBe(visited[visited.length - 1])

  await router.push('/drive/next')
  expect(history.entries.value).toHaveLength(MAX_ACTIVE_DRIVE_ENTRIES)
  expect(history.entries.value).toContain(visited[0])
  expect(history.entries.value).not.toContain(visited[1])
  for (const kept of visited.slice(2))
    expect(history.entries.value).toContain(kept)
})

it('重复通过链接访问相同路由时淘汰旧活实例，保留历史槽位与滚动快照', async () => {
  const { router, history } = await setup()
  await router.push('/drive/0')
  const firstRoot = history.current.value!
  history.saveScroll(firstRoot, 320)
  await router.push('/drive/recent')
  const firstRecent = history.current.value!
  history.saveScroll(firstRecent, 640)
  await router.push('/drive/0')
  const secondRoot = history.current.value!
  await router.push('/drive/recent')
  const secondRecent = history.current.value!

  expect(secondRoot).not.toBe(firstRoot)
  expect(secondRecent).not.toBe(firstRecent)
  expect(history.entries.value).not.toContain(firstRoot)
  expect(history.entries.value).not.toContain(firstRecent)
  expect(history.entries.value).toContain(secondRoot)
  expect(history.entries.value).toContain(secondRecent)

  await travel(router, -2)
  expect(history.current.value?.route.value.path).toBe('/drive/recent')
  expect(history.current.value).not.toBe(firstRecent)
  expect(history.current.value?.restoreScrollTop).toBe(640)

  await travel(router, -1)
  expect(history.current.value?.route.value.path).toBe('/drive/0')
  expect(history.current.value).not.toBe(firstRoot)
  expect(history.current.value?.restoreScrollTop).toBe(320)
})

it('离开 Space 进入视频页时裁剪后台隐藏页至上限，返回先复用热页再按需重建旧页', async () => {
  const { router, history } = await setup()
  const entries = [history.current.value!]
  history.saveScroll(entries[0]!, 150)
  for (let i = 1; i < MAX_ACTIVE_DRIVE_ENTRIES; i++) {
    await router.push(`/drive/${i}`)
    const entry = history.current.value!
    history.saveScroll(entry, i * 100)
    entries.push(entry)
  }
  expect(history.entries.value).toHaveLength(MAX_ACTIVE_DRIVE_ENTRIES)

  await router.push('/tags')
  expect(history.current.value).toBeUndefined()
  expect(history.entries.value).toHaveLength(MAX_ACTIVE_DRIVE_ENTRIES)

  await router.push('/video/mock-video')
  expect(history.current.value).toBeUndefined()
  expect(history.entries.value).toHaveLength(MAX_BACKGROUND_DRIVE_ENTRIES)
  const last = entries.length - 1
  expect(history.entries.value).toContain(entries[last])
  expect(history.entries.value).toContain(entries[last - 1])
  expect(history.entries.value).not.toContain(entries[last - 2])

  expect(history.canBack.value).toBe(true)
  const backDone = new Promise<void>((resolve) => {
    const remove = router.afterEach(() => {
      remove()
      resolve()
    })
  })
  expect(history.back()).toBe(true)
  await backDone
  expect(history.current.value).toBe(entries[last])
  expect(entries[last]!.refresh.value).toBe(0)

  await travel(router, -1)
  expect(history.current.value).toBe(entries[last - 1])
  await travel(router, -1)
  expect(history.current.value).not.toBe(entries[last - 2])
  expect(history.current.value?.route.value.path).toBe(`/drive/${last - 2}`)
  expect(history.current.value?.restoreScrollTop).toBe((last - 2) * 100)
})
