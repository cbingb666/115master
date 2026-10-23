// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, provide, reactive, shallowRef } from 'vue'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import PlayAnimation from '../index.vue'

let app: ReturnType<typeof createApp> | undefined
let preference: EventTarget & { matches: boolean, media: string }
const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')

function animation() {
  return { cancel: vi.fn(), onfinish: null as Animation['onfinish'] }
}

const animations: ReturnType<typeof animation>[] = []
const animate = vi.fn(() => {
  const result = animation()
  animations.push(result)
  return result as unknown as Animation
})

beforeEach(() => {
  vi.useFakeTimers()
  preference = Object.assign(new EventTarget(), {
    matches: false,
    media: '(prefers-reduced-motion: reduce)',
  })
  vi.stubGlobal('matchMedia', () => preference)
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate })
})

afterEach(() => {
  app?.unmount()
  app = undefined
  animations.splice(0)
  animate.mockClear()
  if (descriptor)
    Object.defineProperty(HTMLElement.prototype, 'animate', descriptor)
  else
    Reflect.deleteProperty(HTMLElement.prototype, 'animate')
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function mount(canplay = false, paused = true) {
  const host = document.createElement('div')
  const core = reactive({ canplay, paused })
  const player = shallowRef(core as unknown as NonNullable<PlayerContext['playerCore']['value']>)
  app = createApp({
    setup() {
      provide(PlayerSymbol, { playerCore: player } as PlayerContext)
      return () => h(PlayAnimation)
    },
  })
  app.mount(host)
  await nextTick()
  return { host, core, player }
}

function status(host: HTMLElement) {
  const element = host.querySelector('[role="status"]')
  expect(element).not.toBeNull()
  return element!
}

function finish(current: ReturnType<typeof animation>) {
  current.onfinish?.call(current as unknown as Animation, new Event('finish') as AnimationPlaybackEvent)
}

it('shows the waiting play indicator when mounted with a ready paused core', async () => {
  const { host } = await mount(true)
  expect(status(host).getAttribute('aria-label')).toBe('等待播放')
  expect(status(host).getAttribute('aria-hidden')).toBe('false')
  expect(host.querySelector('svg')).not.toBeNull()
  await vi.advanceTimersByTimeAsync(1000)
  expect(status(host).getAttribute('aria-hidden')).toBe('false')
  expect(animate).not.toHaveBeenCalled()
})

it('keeps the SVG mounted before the core becomes ready and shows the waiting indicator on readiness', async () => {
  const { host, core } = await mount()
  const icon = host.querySelector('svg')
  expect(icon).not.toBeNull()
  expect(status(host).getAttribute('aria-hidden')).toBe('true')
  core.canplay = true
  await nextTick()
  expect(status(host).getAttribute('aria-label')).toBe('等待播放')
  expect(status(host).getAttribute('aria-hidden')).toBe('false')
  expect(host.querySelector('svg')).toBe(icon)
  expect(animate).not.toHaveBeenCalled()
})

it('does not show feedback when mounted with an already playing core', async () => {
  const { host } = await mount(true, false)
  expect(status(host).getAttribute('aria-hidden')).toBe('true')
  expect(animate).not.toHaveBeenCalled()
})

it('announces play and pause feedback and keeps the same SVG after dismissal', async () => {
  const { host, core } = await mount(true)
  const icon = host.querySelector('svg')
  core.paused = false
  await nextTick()
  expect(status(host).getAttribute('aria-label')).toBe('正在播放')
  expect(status(host).getAttribute('aria-hidden')).toBe('false')
  expect(animate).toHaveBeenCalledTimes(1)
  finish(animations[0])
  await nextTick()
  expect(status(host).getAttribute('aria-hidden')).toBe('true')
  expect(host.querySelector('svg')).toBe(icon)
  core.paused = true
  await nextTick()
  expect(status(host).getAttribute('aria-label')).toBe('已暂停')
  expect(status(host).getAttribute('aria-hidden')).toBe('false')
  expect(animate).toHaveBeenCalledTimes(2)
  expect(host.querySelector('svg')).toBe(icon)
})

it('cancels previous feedback and ignores its finish callback after a quick reversal', async () => {
  const { host, core } = await mount(true)
  core.paused = false
  await nextTick()
  const previous = animations[0]
  expect(previous).toBeDefined()
  const stale = previous.onfinish
  core.paused = true
  await nextTick()
  expect(previous.cancel).toHaveBeenCalledOnce()
  expect(status(host).getAttribute('aria-label')).toBe('已暂停')
  stale?.call(previous as unknown as Animation, new Event('finish') as AnimationPlaybackEvent)
  await nextTick()
  expect(status(host).getAttribute('aria-hidden')).toBe('false')
  finish(animations[1])
  await nextTick()
  expect(status(host).getAttribute('aria-hidden')).toBe('true')
})

it('cancels feedback when playback becomes unavailable and restores the waiting indicator safely', async () => {
  const { host, core } = await mount(true)
  core.paused = false
  await nextTick()
  const previous = animations[0]
  expect(previous).toBeDefined()
  const stale = previous.onfinish
  core.canplay = false
  core.paused = true
  await nextTick()
  expect(previous.cancel).toHaveBeenCalledOnce()
  expect(status(host).getAttribute('aria-hidden')).toBe('true')
  core.canplay = true
  await nextTick()
  expect(status(host).getAttribute('aria-label')).toBe('等待播放')
  stale?.call(previous as unknown as Animation, new Event('finish') as AnimationPlaybackEvent)
  await nextTick()
  expect(status(host).getAttribute('aria-hidden')).toBe('false')
  expect(animate).toHaveBeenCalledTimes(1)
})

it('cancels feedback when the media core is replaced', async () => {
  const { host, core, player } = await mount(true)
  core.paused = false
  await nextTick()
  const previous = animations[0]
  expect(previous).toBeDefined()
  const stale = previous.onfinish
  player.value = reactive({ canplay: true, paused: true }) as unknown as NonNullable<PlayerContext['playerCore']['value']>
  await nextTick()
  expect(previous.cancel).toHaveBeenCalledOnce()
  expect(status(host).getAttribute('aria-label')).toBe('等待播放')
  stale?.call(previous as unknown as Animation, new Event('finish') as AnimationPlaybackEvent)
  await nextTick()
  expect(status(host).getAttribute('aria-hidden')).toBe('false')
  expect(animate).toHaveBeenCalledTimes(1)
})

it('cancels the active animation on unmount', async () => {
  const { core } = await mount(true)
  core.paused = false
  await nextTick()
  const previous = animations[0]
  expect(previous).toBeDefined()
  app?.unmount()
  app = undefined
  expect(previous.cancel).toHaveBeenCalledOnce()
})

it('cancels visible feedback when the reduced motion preference changes', async () => {
  const { host, core } = await mount(true)
  core.paused = false
  await nextTick()
  const previous = animations[0]
  expect(previous).toBeDefined()
  const stale = previous.onfinish
  preference.matches = true
  preference.dispatchEvent(Object.assign(new Event('change'), { matches: true, media: preference.media }))
  await nextTick()
  expect(previous.cancel).toHaveBeenCalledOnce()
  expect(status(host).getAttribute('aria-hidden')).toBe('true')
  stale?.call(previous as unknown as Animation, new Event('finish') as AnimationPlaybackEvent)
  await nextTick()
  expect(status(host).getAttribute('aria-hidden')).toBe('true')
})
