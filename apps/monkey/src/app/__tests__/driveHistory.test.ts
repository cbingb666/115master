import { afterEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createDriveHistory } from '../driveHistory'
import { trackHistoryPosition } from '../historyPosition'

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))

async function setup() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { name: 'drive', path: '/drive/:area?/:cid?', component: {} },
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
