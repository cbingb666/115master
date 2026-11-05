import { afterEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createDriveHistory } from '@/app/driveHistory'
import { useQueryNav } from '../useQueryNav'
import { useStackNav } from '../useStackNav'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).reverse().forEach(cleanup => cleanup()))

async function setup(before?: (router: ReturnType<typeof createRouter>) => void) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { name: 'drive', path: '/drive/:cid', component: {} },
      { name: 'tags', path: '/tags', component: {} },
    ],
  })
  await router.push('/drive/42?page=3')
  const scope = effectScope()
  const history = scope.run(() => createDriveHistory(router))!
  cleanups.push(() => scope.stop())
  before?.(router)
  const exit = vi.fn()
  const nav = useQueryNav(router, { defaultCid: '0', onExit: exit })
  cleanups.push(nav.dispose)
  return { router, history, nav, exit }
}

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

it('弹窗后退恢复原访问、前进刷新已有访问，底层文件页始终保留原会话', async () => {
  const { router, history, nav } = await setup()
  const drive = history.current.value!
  const original = nav.current.value!
  expect(original.active.value).toBe(true)
  expect(original.cid.value).toBe('0')
  await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBe('0'))
  nav.push('99')
  await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBe('99'))
  const child = nav.current.value!
  expect(child).not.toBe(original)
  expect(original.active.value).toBe(false)

  await travel(router, -1)
  expect(nav.current.value).toBe(original)
  expect(original.active.value).toBe(true)
  expect(original.refresh.value).toBe(0)
  expect(child.active.value).toBe(false)
  expect(nav.canForward.value).toBe(true)

  await travel(router, 1)
  expect(nav.current.value).toBe(child)
  expect(child.refresh.value).toBe(1)
  expect(nav.entries.value).toHaveLength(2)
  expect(history.current.value).toBe(drive)
  expect(drive.refresh.value).toBe(0)
  expect(history.entries.value).toHaveLength(1)
})

it('同目录再次访问独立保存，后退后开新目录只裁剪前进分支', async () => {
  const { router, nav } = await setup()
  await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBe('0'))
  const original = nav.current.value!
  nav.push('0')
  await vi.waitFor(() => expect(nav.entries.value).toHaveLength(2))
  const repeated = nav.current.value!
  expect(repeated).not.toBe(original)
  expect(repeated.cid.value).toBe('0')
  await travel(router, -1)
  expect(nav.current.value).toBe(original)
  nav.push('77')
  await vi.waitFor(() => expect(nav.cid.value).toBe('77'))
  expect(nav.entries.value).toHaveLength(2)
  expect(nav.entries.value).toContain(original)
  expect(nav.entries.value).not.toContain(repeated)
  expect(nav.canForward.value).toBe(false)
})

it('子弹窗历史共享当前目录，返回与前进都不刷新目录', async () => {
  const { router, nav } = await setup()
  await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBe('0'))
  const original = nav.current.value!
  await router.push({ query: { ...router.currentRoute.value.query, _modal: 'tools' } })
  expect(nav.current.value).toBe(original)
  await travel(router, -1)
  await travel(router, 1)
  expect(nav.current.value).toBe(original)
  expect(original.refresh.value).toBe(0)
  expect(nav.entries.value).toHaveLength(1)
})

it('关闭多层目录后回到打开前的位置，底层文件页历史仍可正常导航', async () => {
  const { router, history, nav, exit } = await setup()
  const drive = history.current.value!
  await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBe('0'))
  nav.push('99')
  await vi.waitFor(() => expect(nav.cid.value).toBe('99'))
  nav.dispose()
  await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/drive/42?page=3'))
  expect(exit).not.toHaveBeenCalled()
  expect(history.current.value).toBe(drive)
  expect(drive.refresh.value).toBe(0)
  expect(nav.entries.value.every(entry => !entry.active.value)).toBe(true)
  await router.push('/drive/7')
  expect(history.current.value).not.toBe(drive)
  await travel(router, -1)
  expect(history.current.value).toBe(drive)
  expect(drive.refresh.value).toBe(0)
})

it('初始历史尚未进入就关闭，完成中的打开请求也不会留下弹窗地址', async () => {
  let release!: () => void
  let entered = false
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const { router, nav } = await setup((router) => {
    router.beforeEach(async (to) => {
      if (to.query.fb_cid === '0') {
        entered = true
        await pending
      }
    })
  })
  await vi.waitFor(() => expect(entered).toBe(true))
  const visited: string[] = []
  const remove = router.afterEach((to) => {
    visited.push(to.fullPath)
  })
  cleanups.push(remove)
  nav.dispose()
  release()
  await vi.waitFor(() => expect(visited).toEqual(['/drive/42?page=3&fb_cid=0', '/drive/42?page=3']))
  expect(router.currentRoute.value.fullPath).toBe('/drive/42?page=3')
  expect(nav.current.value).toBeUndefined()
})

it('首层后退退出一次，dispose 不会继续越过打开前的位置', async () => {
  const { router, nav, exit } = await setup()
  await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBe('0'))
  expect(nav.canBack.value).toBe(true)
  nav.back()
  await vi.waitFor(() => expect(exit).toHaveBeenCalledOnce())
  expect(router.currentRoute.value.fullPath).toBe('/drive/42?page=3')
  expect(nav.current.value).toBeUndefined()
  nav.dispose()
  expect(nav.canBack.value).toBe(false)
  expect(nav.canForward.value).toBe(false)
})

it('业务路由离开弹窗时关闭，不在 dispose 时拉回原页面', async () => {
  const { router, nav, exit } = await setup()
  await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBe('0'))
  await router.push('/tags')
  expect(exit).toHaveBeenCalledOnce()
  nav.dispose()
  expect(router.currentRoute.value.fullPath).toBe('/tags')
  expect(nav.current.value).toBeUndefined()
})

it('快速连续后退跨过尚未完成的导航，仍恢复最初目录且不刷新', async () => {
  const { router, nav } = await setup()
  await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBe('0'))
  const original = nav.current.value!
  nav.push('1')
  await vi.waitFor(() => expect(nav.cid.value).toBe('1'))
  nav.push('2')
  await vi.waitFor(() => expect(nav.cid.value).toBe('2'))
  let release!: () => void
  let entered = false
  const remove = router.beforeEach(async (to) => {
    if (to.query.fb_cid === '1') {
      entered = true
      await new Promise<void>((resolve) => {
        release = resolve
      })
    }
  })
  cleanups.push(remove)
  router.back()
  await vi.waitFor(() => expect(entered).toBe(true))
  router.back()
  await vi.waitFor(() => expect(nav.cid.value).toBe('0'))
  release()
  await Promise.resolve()
  expect(nav.current.value).toBe(original)
  expect(original.refresh.value).toBe(0)
  expect(original.active.value).toBe(true)
})

it('独立文件浏览器的内存栈也保留访问、前进刷新并裁剪不可达分支', () => {
  const nav = useStackNav('0')
  const original = nav.current.value!
  nav.push('1')
  const child = nav.current.value!
  nav.back()
  expect(nav.current.value).toBe(original)
  expect(original.refresh.value).toBe(0)
  expect(child.active.value).toBe(false)
  nav.forward()
  expect(nav.current.value).toBe(child)
  expect(child.refresh.value).toBe(1)
  nav.back()
  nav.push('0')
  expect(nav.current.value).not.toBe(original)
  expect(nav.entries.value).not.toContain(child)
  expect(nav.canForward.value).toBe(false)
})

it('返回指定上级跳过无关访问，恢复最近的缓存且不刷新', async () => {
  const { router, nav } = await setup()
  await vi.waitFor(() => expect(nav.cid.value).toBe('0'))
  nav.push('10')
  await vi.waitFor(() => expect(nav.cid.value).toBe('10'))
  const parent = nav.current.value!
  nav.push('20')
  await vi.waitFor(() => expect(nav.cid.value).toBe('20'))
  nav.push('11')
  await vi.waitFor(() => expect(nav.cid.value).toBe('11'))
  nav.returnTo('10')
  await vi.waitFor(() => expect(nav.current.value).toBe(parent))
  expect(parent.refresh.value).toBe(0)
  expect(router.currentRoute.value.query.fb_cid).toBe('10')
})

it('返回未访问的上级正常打开目录，返回自身不创建访问', async () => {
  const { router, nav, exit } = await setup()
  await vi.waitFor(() => expect(router.currentRoute.value.query.fb_cid).toBe('0'))
  nav.returnTo('10')
  await vi.waitFor(() => expect(nav.cid.value).toBe('10'))
  const parent = nav.current.value!
  nav.returnTo('10')
  await Promise.resolve()
  expect(nav.current.value).toBe(parent)
  expect(nav.entries.value).toHaveLength(2)
  expect(exit).not.toHaveBeenCalled()
})

it('内存导航返回上级复用最近访问，没有缓存才创建', () => {
  const nav = useStackNav('10')
  const first = nav.current.value!
  nav.push('10')
  const parent = nav.current.value!
  nav.push('20')
  nav.push('11')
  nav.returnTo('10')
  expect(nav.current.value).toBe(parent)
  expect(nav.current.value).not.toBe(first)
  expect(parent.refresh.value).toBe(0)
  nav.returnTo('0')
  expect(nav.cid.value).toBe('0')
  expect(nav.entries.value).toHaveLength(3)
  const root = nav.current.value!
  nav.returnTo('0')
  expect(nav.current.value).toBe(root)
  expect(nav.entries.value).toHaveLength(3)
})
