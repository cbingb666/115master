// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import { afterEach, expect, it, vi } from 'vitest'
import { computed, createApp, h, nextTick, ref } from 'vue'
import { useHud } from '../../../hooks/useHud'
import { useSeekFeedback } from '../../../hooks/useSeekFeedback'
import { DEFAULT_ACTION_MAP } from '../../Shortcuts/shortcuts.actions'
import { DEFAULT_ACTION_KEY_BINDINGS } from '../../Shortcuts/shortcuts.const'
import { useRecordState, useShortcutsActionListener } from '../../Shortcuts/shortcuts.hooks'
import SeekAnimation from '../index.vue'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  vi.useRealTimers()
})

function mount() {
  vi.useFakeTimers()
  const host = document.createElement('div')
  const skip = vi.fn()
  app = createApp({
    setup() {
      const ctx = {
        rootPropsVm: { seekSeconds: ref(5), highSpeedSeekSeconds: ref(30), percentageSeek: ref(10) },
        playerCore: ref({ duration: 120, currentTime: 60, skip }),
        popupActive: ref(false),
        modal: { active: ref(false), element: ref(null) },
      } as unknown as PlayerContext
      ctx.hud = useHud(ctx)
      ctx.seekFeedback = useSeekFeedback()
      useShortcutsActionListener(ctx, useRecordState(), computed(() => DEFAULT_ACTION_MAP), computed(() => ({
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
  return { host, skip }
}

async function press(key: string) {
  window.dispatchEvent(new KeyboardEvent('keydown', { key }))
  await nextTick()
}

it('shows forward and backward seconds on the corresponding side without a seek HUD', async () => {
  const { host, skip } = mount()
  await press('ArrowRight')
  expect(skip).toHaveBeenLastCalledWith(5)
  expect(host.querySelector('[data-direction="forward"]')?.textContent).toContain('5 秒')
  expect(host.querySelector('output')).toBeNull()
  await press('ArrowLeft')
  expect(skip).toHaveBeenLastCalledWith(-5)
  expect(host.querySelector('[data-direction="backward"]')?.textContent).toContain('5 秒')
  expect(host.querySelector('[data-direction="forward"]')).toBeNull()
  expect(host.querySelector('output')).toBeNull()
})

it('accumulates consecutive seeks, restarts dismissal and resets after changing direction or expiring', async () => {
  const { host } = mount()
  await press('ArrowRight')
  await vi.advanceTimersByTimeAsync(400)
  await press('ArrowRight')
  expect(host.textContent).toContain('10 秒')
  await vi.advanceTimersByTimeAsync(400)
  expect(host.querySelector('[role="status"]')).not.toBeNull()
  await press('ArrowLeft')
  expect(host.textContent).toContain('5 秒')
  await vi.advanceTimersByTimeAsync(700)
  expect(host.querySelector('[role="status"]')).toBeNull()
  await press('ArrowLeft')
  expect(host.textContent).toContain('5 秒')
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
  expect(host.querySelector(`[data-direction="${direction}"]`)?.textContent).toContain(label)
  expect(host.querySelector('output')).toBeNull()
})

it('keeps the visible feedback mounted while consecutive presses update the seconds', async () => {
  const { host } = mount()
  await press('ArrowRight')
  await vi.advanceTimersByTimeAsync(400)
  const removed: Node[] = []
  const observer = new MutationObserver(records => records.forEach(record => removed.push(...record.removedNodes)))
  observer.observe(host, { childList: true, subtree: true })
  try {
    await press('ArrowRight')
    await vi.advanceTimersByTimeAsync(400)
    await press('ArrowRight')
    expect(host.textContent).toContain('15 秒')
    expect(removed.some(node => node instanceof Element && node.matches('[role="status"]'))).toBe(false)
    await vi.advanceTimersByTimeAsync(700)
    expect(host.querySelector('[role="status"]')).toBeNull()
  }
  finally {
    observer.disconnect()
  }
})
