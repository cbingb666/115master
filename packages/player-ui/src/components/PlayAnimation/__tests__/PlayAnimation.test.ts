// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, provide, reactive, shallowRef } from 'vue'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import PlayAnimation from '../index'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  app = undefined
})

async function mount(canplay = false, paused = true) {
  const host = document.createElement('div')
  const manualStart = shallowRef<NonNullable<PlayerContext['playerCore']['value']>['manualStart']>('none')
  const core = reactive({ canplay, paused, isLoading: false, manualStart, togglePlay: vi.fn() })
  const player = shallowRef<PlayerContext['playerCore']['value']>(core as unknown as NonNullable<PlayerContext['playerCore']['value']>)
  const progressBar = { isDragging: shallowRef(false), isSeeking: shallowRef(false) }
  app = createApp({
    setup() {
      provide(PlayerSymbol, { playerCore: player, progressBar } as unknown as PlayerContext)
      return () => h(PlayAnimation)
    },
  })
  app.mount(host)
  await nextTick()
  return { host, core, player, progressBar }
}

it('拖动及松手交接时不显示暂停图标，恢复播放后不闪现', async () => {
  const { host, core, progressBar } = await mount(true, false)
  progressBar.isDragging.value = true
  core.paused = true
  await nextTick()
  expect(host.querySelector('svg')).toBeNull()
  progressBar.isSeeking.value = true
  progressBar.isDragging.value = false
  await nextTick()
  expect(host.querySelector('svg')).toBeNull()
  core.paused = false
  progressBar.isSeeking.value = false
  await nextTick()
  expect(host.querySelector('[data-app-player-playback]')?.getAttribute('data-paused')).toBe('false')
})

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

it('首帧就绪时中央播放按钮可操作，缓冲时隐藏', async () => {
  const { host, core } = await mount(true)
  const button = host.querySelector<HTMLButtonElement>('button[aria-label="播放"]')
  expect(button).not.toBeNull()
  button?.click()
  expect(core.togglePlay).toHaveBeenCalledOnce()

  core.isLoading = true
  await nextTick()
  expect(host.querySelector('button')).toBeNull()
})

it('等用户手动起播时，元数据就绪即可显示播放按钮', async () => {
  const { host, core } = await mount()
  core.manualStart = 'pending'
  core.isLoading = true
  await nextTick()
  expect(host.querySelector('button')).toBeNull()

  core.manualStart = 'ready'
  await nextTick()
  expect(host.querySelector('button[aria-label="播放"]')).not.toBeNull()
})

it('announces playback changes', async () => {
  const { host, core } = await mount(true)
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
