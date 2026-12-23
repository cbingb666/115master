// @vitest-environment jsdom

import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, expect, it, vi } from 'vitest'
import { computed, effectScope, ref, shallowRef } from 'vue'
import { usePlaybackRate } from '../usePlaybackRate'

let scope: ReturnType<typeof effectScope> | undefined

afterEach(() => {
  scope?.stop()
  scope = undefined
  vi.restoreAllMocks()
})

function setup(initialRate: number) {
  const rate = ref(initialRate)
  const temporaryRate = shallowRef<number>()
  const effectiveRate = computed(() => temporaryRate.value ?? rate.value)
  const setPlaybackRate = vi.fn((value: number) => {
    rate.value = value
  })
  const setTemporaryPlaybackRate = vi.fn((value?: number) => {
    temporaryRate.value = value
  })
  const ctx = {
    playerCore: shallowRef({ paused: false, setPlaybackRate }),
    source: { setTemporaryPlaybackRate },
    rootPropsVm: {
      playbackRate: rate,
      longPressPlaybackRate: ref(3),
    },
    rootProps: { mediaId: ref('episode-1') },
    seekFeedback: { release: vi.fn() },
  } as unknown as PlayerContext
  scope = effectScope()
  const playbackRate = scope.run(() => usePlaybackRate(ctx))!
  return { playbackRate, rate, effectiveRate, setPlaybackRate, setTemporaryPlaybackRate }
}

it.each([0.3, 0.5, 1.5, 15])('从 %s 倍速重置到 1×', (initialRate) => {
  const { playbackRate, rate, setPlaybackRate } = setup(initialRate)

  playbackRate.reset()

  expect(setPlaybackRate).toHaveBeenCalledExactlyOnceWith(1)
  expect(rate.value).toBe(1)
})

it('已在 1× 时重置保持幂等，不重复写倍速', () => {
  const { playbackRate, setPlaybackRate } = setup(1)

  playbackRate.reset()

  expect(setPlaybackRate).not.toHaveBeenCalled()
})

it('长按临时倍速期间重置只改基础倍速，松手后回到 1×', () => {
  const { playbackRate, rate, effectiveRate, setPlaybackRate, setTemporaryPlaybackRate } = setup(2)

  playbackRate.startLongPressFastForward()
  expect(playbackRate.fastForward.value).toBe(true)
  expect(effectiveRate.value).toBe(3)
  expect(setTemporaryPlaybackRate).toHaveBeenLastCalledWith(3)

  playbackRate.reset()

  expect(setPlaybackRate).toHaveBeenCalledExactlyOnceWith(1)
  expect(rate.value).toBe(1)
  expect(setTemporaryPlaybackRate).not.toHaveBeenCalledWith(undefined)
  expect(setTemporaryPlaybackRate).toHaveBeenLastCalledWith(3)
  expect(effectiveRate.value).toBe(3)

  playbackRate.stopLongPressFastForward()

  expect(playbackRate.fastForward.value).toBe(false)
  expect(setTemporaryPlaybackRate).toHaveBeenLastCalledWith()
  expect(effectiveRate.value).toBe(1)
})
