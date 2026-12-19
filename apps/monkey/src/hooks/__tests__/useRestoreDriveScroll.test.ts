// @vitest-environment jsdom

import type { DriveEntry } from '@/app/driveHistory'
import { afterEach, expect, it } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { useRestoreDriveScroll } from '../useRestoreDriveScroll'

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))

function createEntry(restoreScrollTop?: number): DriveEntry {
  return {
    id: 1,
    route: shallowRef({} as DriveEntry['route']['value']),
    active: shallowRef(true),
    refresh: shallowRef(0),
    restoreScrollTop,
  }
}

it('加载就绪后恢复已淘汰历史页的滚动位置并消费快照', async () => {
  const entry = createEntry(360)
  const ready = ref(false)
  const el = document.createElement('div')
  const scope = effectScope()
  scopes.push(scope)
  scope.run(() => useRestoreDriveScroll({
    entry: () => entry,
    active: () => entry.active.value,
    ready: () => ready.value,
    scroll: () => el,
  }))

  expect(el.scrollTop).toBe(0)
  ready.value = true
  await nextTick()
  await nextTick()
  await nextTick()
  expect(el.scrollTop).toBe(360)
  expect(entry.restoreScrollTop).toBeUndefined()
})

it('用户在加载完成前主动滚动时取消自动恢复，避免抢占滚动位置', async () => {
  const entry = createEntry(360)
  const ready = ref(false)
  const el = document.createElement('div')
  const scope = effectScope()
  scopes.push(scope)
  scope.run(() => useRestoreDriveScroll({
    entry: () => entry,
    active: () => entry.active.value,
    ready: () => ready.value,
    scroll: () => el,
  }))

  el.dispatchEvent(new Event('wheel'))
  ready.value = true
  await nextTick()
  await nextTick()
  await nextTick()
  expect(el.scrollTop).toBe(0)
  expect(entry.restoreScrollTop).toBeUndefined()
})

it('禁用条件命中（如 locate 定位）时跳过自动恢复', async () => {
  const entry = createEntry(360)
  const ready = ref(true)
  const el = document.createElement('div')
  const scope = effectScope()
  scopes.push(scope)
  scope.run(() => useRestoreDriveScroll({
    entry: () => entry,
    active: () => entry.active.value,
    ready: () => ready.value,
    scroll: () => el,
    disabled: () => true,
  }))

  await nextTick()
  await nextTick()
  await nextTick()
  expect(el.scrollTop).toBe(0)
  expect(entry.restoreScrollTop).toBeUndefined()
})
