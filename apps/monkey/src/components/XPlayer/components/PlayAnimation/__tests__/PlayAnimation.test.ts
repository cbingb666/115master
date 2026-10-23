// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import { afterEach, expect, it } from 'vitest'
import { createApp, h, nextTick, provide, reactive, shallowRef } from 'vue'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import PlayAnimation from '../index.vue'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  app = undefined
})

async function mount(canplay = false, paused = true) {
  const host = document.createElement('div')
  const core = reactive({ canplay, paused })
  const player = shallowRef<PlayerContext['playerCore']['value']>(core as unknown as NonNullable<PlayerContext['playerCore']['value']>)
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

it('has no playback announcement or graphic until the media is ready', async () => {
  const { host } = await mount()
  expect(status(host).textContent).toBe('')
  expect(host.querySelector('svg')).toBeNull()
})

it('announces paused media and keeps its playback graphic available', async () => {
  const { host } = await mount(true)
  expect(status(host).textContent).toBe('已暂停')
  expect(host.querySelector('svg')).not.toBeNull()
})

it('announces already playing media without a stale paused announcement', async () => {
  const { host } = await mount(true, false)
  expect(status(host).textContent).toBe('正在播放')
})

it('announces playback changes while retaining one graphic for continuous interpolation', async () => {
  const { host, core } = await mount(true)
  const icon = host.querySelector('svg')
  core.paused = false
  await nextTick()
  expect(status(host).textContent).toBe('正在播放')
  expect(host.querySelector('svg')).toBe(icon)
  core.paused = true
  await nextTick()
  expect(status(host).textContent).toBe('已暂停')
  expect(host.querySelector('svg')).toBe(icon)
})

it('follows the latest state after rapid reversals', async () => {
  const { host, core } = await mount(true)
  core.paused = false
  await nextTick()
  core.paused = true
  await nextTick()
  core.paused = false
  await nextTick()
  expect(status(host).textContent).toBe('正在播放')
  core.paused = true
  await nextTick()
  expect(status(host).textContent).toBe('已暂停')
})

it('removes unavailable media feedback and follows its state when ready again', async () => {
  const { host, core } = await mount(true)
  core.canplay = false
  await nextTick()
  expect(status(host).textContent).toBe('')
  expect(host.querySelector('svg')).toBeNull()
  core.paused = false
  core.canplay = true
  await nextTick()
  expect(status(host).textContent).toBe('正在播放')
})

it('clears the previous media state when the core is removed or replaced', async () => {
  const { host, player } = await mount(true)
  player.value = undefined
  await nextTick()
  expect(status(host).textContent).toBe('')
  expect(host.querySelector('svg')).toBeNull()
  player.value = reactive({ canplay: true, paused: false }) as unknown as NonNullable<PlayerContext['playerCore']['value']>
  await nextTick()
  expect(status(host).textContent).toBe('正在播放')
})
