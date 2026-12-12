// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import { DEFAULT_ACTION_KEY_BINDINGS, DEFAULT_SHORTCUT_HANDLERS, useRecordState } from '@115master/player-features'
import { afterEach, expect, it, vi } from 'vitest'
import { computed, createApp, h, nextTick, ref } from 'vue'
import { useHud } from '../../../hooks/useHud'
import { usePlaybackRate } from '../../../hooks/usePlaybackRate'
import { useSeekFeedback } from '../../../hooks/useSeekFeedback'
import { useShortcutsActionListener } from '../../Shortcuts/shortcuts.hooks'
import SeekAnimation from '../index'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function mount() {
  vi.useFakeTimers()
  const host = document.createElement('div')
  const skip = vi.fn()
  const rate = ref(1.5)
  const effectiveRate = ref(rate.value)
  const mediaId = ref('episode-1')
  app = createApp({
    setup() {
      const ctx = {
        rootProps: { get mediaId() { return mediaId.value } },
        source: { setTemporaryPlaybackRate: (value?: number) => effectiveRate.value = value ?? rate.value },
        rootPropsVm: { seekSeconds: ref(5), highSpeedSeekSeconds: ref(30), percentageSeek: ref(10), playbackRate: rate, longPressPlaybackRate: ref(3) },
        playerCore: ref({ duration: 120, currentTime: 60, skip, paused: false, setPlaybackRate: (value: number) => { rate.value = value } }),
        popupActive: ref(false),
        modal: { active: ref(false), element: ref(null) },
      } as unknown as PlayerContext
      ctx.hud = useHud(ctx)
      ctx.playbackRate = usePlaybackRate(ctx)
      ctx.seekFeedback = useSeekFeedback(() => mediaId.value)
      useShortcutsActionListener(ctx, useRecordState(), computed(() => DEFAULT_SHORTCUT_HANDLERS), computed(() => ({
        ...DEFAULT_ACTION_KEY_BINDINGS,
        percentageFastForward: ['e'],
        percentageFastBackward: ['q'],
      })))
      return () => h('div', [
        h(SeekAnimation, { feedback: ctx.seekFeedback.message.value }),
        ...ctx.hud.messages.value.map(message => h('output', String(message.title))),
      ])
    },
  })
  app.mount(host)
  return { host, skip, rate, effectiveRate, mediaId }
}

async function press(key: string, repeat = false) {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, repeat }))
  await nextTick()
}

it('accepts empty feedback on mount and after dismissal without Vue warnings', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { host } = mount()
  expect(host.querySelector('[role="status"]')).toBeNull()
  await press('ArrowRight')
  expect(host.querySelector('[role="status"]')).not.toBeNull()
  await vi.advanceTimersByTimeAsync(700)
  expect(host.querySelector('[role="status"]')).toBeNull()
  expect(warn).not.toHaveBeenCalled()
})

it('shows forward and backward seconds on the corresponding side without a seek HUD', async () => {
  const { host, skip } = mount()
  await press('ArrowRight')
  expect(skip).toHaveBeenLastCalledWith(5)
  expect(host.querySelector('[data-direction="forward"]')?.getAttribute('aria-label')).toContain('5 秒')
  expect(host.querySelector('output')).toBeNull()
  await press('ArrowLeft')
  expect(skip).toHaveBeenLastCalledWith(-5)
  expect(host.querySelector('[data-direction="backward"]')?.getAttribute('aria-label')).toContain('5 秒')
  expect(host.querySelector('[data-direction="forward"]')).toBeNull()
  expect(host.querySelector('output')).toBeNull()
})

it('accumulates consecutive seeks, restarts dismissal and resets after changing direction or expiring', async () => {
  const { host } = mount()
  await press('ArrowRight')
  await vi.advanceTimersByTimeAsync(400)
  await press('ArrowRight')
  expect(host.querySelector('[role="status"]')?.getAttribute('aria-label')).toContain('10 秒')
  await vi.advanceTimersByTimeAsync(400)
  expect(host.querySelector('[role="status"]')).not.toBeNull()
  await press('ArrowLeft')
  expect(host.querySelector('[role="status"]')?.getAttribute('aria-label')).toContain('5 秒')
  await vi.advanceTimersByTimeAsync(700)
  expect(host.querySelector('[role="status"]')).toBeNull()
  await press('ArrowLeft')
  expect(host.querySelector('[role="status"]')?.getAttribute('aria-label')).toContain('5 秒')
  app?.unmount()
  app = undefined
  expect(vi.getTimerCount()).toBe(0)
})

it.each([
  ['ArrowUp', 30, 'forward', '30 秒'],
  ['ArrowDown', -30, 'backward', '30 秒'],
  ['e', 12, 'forward', '12 秒'],
  ['q', -12, 'backward', '12 秒'],
] as const)('shows seconds for the %s shortcut without a HUD', async (key, seconds, direction, label) => {
  const { host, skip } = mount()
  await press(key)
  expect(skip).toHaveBeenLastCalledWith(seconds)
  expect(host.querySelector(`[data-direction="${direction}"]`)?.getAttribute('aria-label')).toContain(label)
  expect(host.querySelector('output')).toBeNull()
})

it('shows the held playback rate in the side feedback until release and restores the previous rate', async () => {
  const { host, rate, effectiveRate } = mount()
  await press('ArrowRight')
  await press('ArrowRight', true)
  expect(effectiveRate.value).toBe(3)
  expect(rate.value).toBe(1.5)
  expect(host.querySelector('[data-direction="forward"]')?.getAttribute('aria-label')).toBe('快速播放 3 倍')
  expect(host.querySelector('output')).toBeNull()
  await vi.advanceTimersByTimeAsync(2000)
  expect(host.querySelector('[role="status"]')?.getAttribute('data-fading')).toBe('false')
  await press('ArrowRight', true)
  expect(host.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('快速播放 3 倍')
  window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight' }))
  await nextTick()
  expect(effectiveRate.value).toBe(1.5)
  expect(host.querySelector('[role="status"]')?.getAttribute('data-fading')).toBe('true')
  await vi.advanceTimersByTimeAsync(200)
  expect(host.querySelector('[role="status"]')).toBeNull()
})

it('切集时恢复倍速并清除长按快进提示', async () => {
  const { host, mediaId, effectiveRate } = mount()
  await press('ArrowRight', true)
  expect(host.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('快速播放 3 倍')

  mediaId.value = 'episode-2'
  await nextTick()
  window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight' }))
  await vi.runAllTimersAsync()

  expect(effectiveRate.value).toBe(1.5)
  expect(host.querySelector('[role="status"]')).toBeNull()
})

it('长按快进期间窗口失焦，恢复原速并收起提示', async () => {
  const { host, effectiveRate } = mount()
  await press('ArrowRight', true)
  expect(effectiveRate.value).toBe(3)
  window.dispatchEvent(new Event('blur'))
  expect(effectiveRate.value).toBe(1.5)
  await vi.advanceTimersByTimeAsync(200)
  expect(host.querySelector('[role="status"]')).toBeNull()
})
