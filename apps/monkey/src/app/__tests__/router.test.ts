// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { START_LOCATION } from 'vue-router'
import { router } from '@/app/router'

const EmptyPage = { render: () => null }
const scrollTo = vi.fn()

async function flushScroll() {
  await new Promise<void>(resolve => setTimeout(resolve, 0))
}

beforeEach(async () => {
  vi.stubGlobal('scrollTo', scrollTo)
  router.addRoute({ name: 'video', path: '/video/:pickCode', component: EmptyPage })
  router.addRoute({ name: 'tags', path: '/tags', component: EmptyPage })
  router.addRoute({ name: 'drive', path: '/drive/:area?/:cid?', component: EmptyPage })
  await router.push('/video/A')
  await router.isReady()
  await flushScroll()
  scrollTo.mockClear()
})

afterEach(() => {
  scrollTo.mockReset()
  vi.unstubAllGlobals()
})

describe('router scrollBehavior', () => {
  it('在播放页打开和关闭带历史记录的弹窗时保持当前滚动位置', async () => {
    await router.push({ query: { ...router.currentRoute.value.query, _modal: 'modal-1' } })
    await flushScroll()
    expect(scrollTo).not.toHaveBeenCalled()

    await router.push({ query: { ...router.currentRoute.value.query, fb_cid: '0' } })
    await flushScroll()
    expect(scrollTo).not.toHaveBeenCalled()

    await router.push({ query: { ...router.currentRoute.value.query, fb_cid: '42' } })
    await flushScroll()
    expect(scrollTo).not.toHaveBeenCalled()

    await router.push({ query: { _modal: 'modal-1' } })
    await flushScroll()
    expect(scrollTo).not.toHaveBeenCalled()

    await router.push({ query: {} })
    await flushScroll()
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('在非弹窗路由切换或变更普通查询参数时仍按默认规则滚动', async () => {
    await router.push({ query: { _modal: 'modal-1' } })
    await flushScroll()
    scrollTo.mockClear()

    await router.push('/video/B')
    await flushScroll()
    expect(scrollTo).toHaveBeenCalledTimes(1)
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 0 }))

    scrollTo.mockClear()
    await router.push('/tags')
    await flushScroll()
    expect(scrollTo).toHaveBeenCalledTimes(1)
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 0 }))

    scrollTo.mockClear()
    await router.push('/tags?filter=recent')
    await flushScroll()
    expect(scrollTo).toHaveBeenCalledTimes(1)
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 0 }))
  })

  it('后退到另一页面时保留 savedPosition，初始进入和网盘页规则保持不变', async () => {
    const scrollBehavior = router.options.scrollBehavior!
    const videoRoute = router.resolve('/video/A')
    const modalRoute = router.resolve('/video/A?_modal=stale')
    const tagsRoute = router.resolve('/tags')
    const driveRoute = router.resolve('/drive/0')

    expect(await scrollBehavior(videoRoute, tagsRoute, { left: 0, top: 640 })).toEqual({ left: 0, top: 640 })
    expect(await scrollBehavior(modalRoute, START_LOCATION, null)).toEqual({ top: 0 })
    expect(await scrollBehavior(driveRoute, videoRoute, null)).toBe(false)
  })
})
