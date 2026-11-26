// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { setMotionPreference } from '../../../motion'
import { Progress } from '../Progress'

const apps: ReturnType<typeof createApp>[] = []
let scheduled: Map<number, FrameRequestCallback>
let nextFrame = 0

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  scheduled = new Map()
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: false }))
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    scheduled.set(++nextFrame, callback)
    return nextFrame
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => scheduled.delete(id))
  setMotionPreference('standard')
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  setMotionPreference('system')
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function advanceFrame(timestamp: number) {
  const callbacks = [...scheduled.values()]
  scheduled.clear()
  callbacks.forEach(callback => callback(timestamp))
}

it('keeps loading moving across motion preferences without resetting its position and releases frames on unmount', async () => {
  const container = document.createElement('div')
  document.body.append(container)
  const app = createApp({ render: () => h(Progress) })
  apps.push(app)
  app.mount(container)
  expect(scheduled.size).toBe(1)
  const bar = container.querySelector<HTMLElement>('[data-ui-progress-bar]')
  advanceFrame(100)
  advanceFrame(300)
  const standardPosition = bar?.style.transform

  setMotionPreference('reduce')
  await nextTick()
  expect(scheduled.size).toBe(1)
  expect(bar?.style.opacity).toBe('1')
  expect(bar?.style.transform).toBe(standardPosition)
  advanceFrame(500)
  expect(bar?.style.transform).not.toBe(standardPosition)
  const reducedPosition = bar?.style.transform

  setMotionPreference('standard')
  await nextTick()
  expect(scheduled.size).toBe(1)
  expect(bar?.style.transform).toBe(reducedPosition)
  advanceFrame(700)
  expect(bar?.style.transform).not.toBe(reducedPosition)
  apps.pop()?.unmount()
  expect(scheduled.size).toBe(0)
})

it.each(['standard', 'reduce'] as const)('finishes the loading sweep before hiding in %s mode', async (preference) => {
  setMotionPreference(preference)
  const active = ref(true)
  const container = document.createElement('div')
  document.body.append(container)
  const app = createApp({ render: () => h(Progress, { active: active.value }) })
  apps.push(app)
  app.mount(container)
  const bar = container.querySelector<HTMLElement>('[data-ui-progress-bar]')!
  advanceFrame(100)
  advanceFrame(300)

  active.value = false
  await nextTick()
  expect(container.querySelector('[data-ui-progress-bar]')).toBe(bar)
  expect(bar.style.opacity).toBe('1')
  expect(bar.style.transform).toBe('translate3d(300%, 0, 0)')
  expect(scheduled.size).toBe(0)
  await vi.advanceTimersByTimeAsync(319)
  expect(container.querySelector('[data-ui-progress-bar]')).toBe(bar)

  bar.dispatchEvent(Object.assign(new Event('transitionend', { bubbles: true }), { propertyName: 'transform' }))
  await nextTick()
  expect(container.querySelector('[data-ui-progress]')).toBeNull()
  expect(vi.getTimerCount()).toBe(0)
})

it('preserves the finishing sweep across preference changes and cancels it when loading restarts', async () => {
  const active = ref(true)
  const container = document.createElement('div')
  document.body.append(container)
  const app = createApp({ render: () => h(Progress, { active: active.value }) })
  apps.push(app)
  app.mount(container)
  const bar = container.querySelector<HTMLElement>('[data-ui-progress-bar]')!

  active.value = false
  await nextTick()
  setMotionPreference('reduce')
  await nextTick()
  expect(container.querySelector('[data-ui-progress-bar]')).toBe(bar)
  expect(bar.style.opacity).toBe('1')
  expect(bar.style.transform).toBe('translate3d(300%, 0, 0)')

  active.value = true
  await nextTick()
  await nextTick()
  bar.dispatchEvent(Object.assign(new Event('transitionend', { bubbles: true }), { propertyName: 'transform' }))
  await nextTick()
  expect(container.querySelector('[data-ui-progress-bar]')).toBe(bar)
  await vi.advanceTimersByTimeAsync(1000)
  expect(container.querySelector('[data-ui-progress-bar]')).toBe(bar)
  expect(scheduled.size).toBe(1)
  advanceFrame(100)
  const initial = bar.style.transform
  advanceFrame(300)
  expect(bar.style.transform).not.toBe(initial)

  active.value = false
  await nextTick()
  apps.pop()?.unmount()
  expect(scheduled.size).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})

it('skips forced reflow on leave after an animation frame has painted', async () => {
  const active = ref(true)
  const container = document.createElement('div')
  document.body.append(container)
  const app = createApp({ render: () => h(Progress, { active: active.value }) })
  apps.push(app)
  app.mount(container)
  const bar = container.querySelector<HTMLElement>('[data-ui-progress-bar]')!
  const reflow = vi.spyOn(bar, 'getBoundingClientRect')

  advanceFrame(100)
  active.value = false
  await nextTick()
  expect(reflow).not.toHaveBeenCalled()
  expect(bar.style.transform).toBe('translate3d(300%, 0, 0)')

  active.value = true
  await nextTick()
  await nextTick()
  active.value = false
  await nextTick()
  expect(reflow).toHaveBeenCalledTimes(1)
  expect(bar.style.transform).toBe('translate3d(300%, 0, 0)')
})
