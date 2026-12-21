// @vitest-environment jsdom

import type { Ref } from 'vue'
import { queryObjects } from 'node:v8'
import { expect, it, vi } from 'vitest'
import { createApp, nextTick, ref, watch } from 'vue'
import { spaceReadyKey, useSpaceReady } from '../spaceReady'

function mountPage(firstScreen: Ref<boolean>, ready: (root: HTMLElement) => boolean) {
  const root = document.createElement('div')
  const app = createApp({
    setup() {
      useSpaceReady(() => ready(root))
    },
    render: () => '文件列表',
  })
  app.provide(spaceReadyKey, firstScreen)
  app.mount(root)
  return app
}

it('首屏立即就绪时在页面渲染后通知，之后挂载的页面不再等待', async () => {
  const first = ref(false)
  const ready = vi.fn((root: HTMLElement) => root.textContent === '文件列表')
  const page = mountPage(first, ready)
  expect(first.value).toBe(true)
  page.unmount()
  const next = mountPage(first, ready)
  await nextTick()
  expect(ready).toHaveBeenCalledOnce()
  next.unmount()
})

it('提前卸载的页面不能完成首屏，多个观察者只通知一次', async () => {
  const first = ref(false)
  const loading = ref(true)
  const abandoned = mountPage(first, () => !loading.value)
  loading.value = false
  abandoned.unmount()
  await nextTick()
  expect(first.value).toBe(false)

  const completed = vi.fn()
  const stop = watch(first, completed, { flush: 'sync' })
  loading.value = true
  const ready = vi.fn(() => !loading.value)
  const a = mountPage(first, ready)
  const b = mountPage(first, ready)
  loading.value = false
  expect(first.value).toBe(false)
  await nextTick()
  expect(first.value).toBe(true)
  expect(ready).toHaveBeenCalledTimes(3)
  loading.value = true
  await nextTick()
  expect(completed).toHaveBeenCalledOnce()
  expect(ready).toHaveBeenCalledTimes(3)
  stop()
  a.unmount()
  b.unmount()
})

it('异步就绪后首屏标志不保留已卸载的页面', async () => {
  const first = ref(false)
  class PageState {
    loaded = ref(false)
  }
  async function visit() {
    const state = new PageState()
    const page = mountPage(first, () => state.loaded.value)
    state.loaded.value = true
    await nextTick()
    page.unmount()
  }
  await visit()
  await nextTick()
  expect(queryObjects(PageState)).toBe(0)
  expect(first.value).toBe(true)
})
