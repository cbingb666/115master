import type { SkinMaskInput } from '../../engine/types'
import { describe, expect, it, vi } from 'vitest'
import {
  createSkinMaskState,
  INITIAL_MASK_MIN_LIFETIME_SEC,
  MASK_FADE_DURATION_SEC,
  MASK_LOSS_GRACE_SEC,
  SKIN_MASK_LIFETIME_SEC,
} from '../index'

function createFakeSkin(bounds: readonly [number, number, number, number] = [0.2, 0.1, 0.8, 0.9]) {
  const close = vi.fn()
  const skin: SkinMaskInput = {
    mask: { width: 128, height: 128, close } as unknown as ImageBitmap,
    bounds,
  }
  return { skin, close }
}

describe('skinMaskState', () => {
  it('closes replaced masks once when unretained and defers close while retained', () => {
    const state = createSkinMaskState()
    const first = createFakeSkin()
    const second = createFakeSkin()

    const r1 = state.install(first.skin, 1.0, 1.0, true, 1)
    expect(r1).toEqual({ accepted: true, changed: true, hasFace: true, version: 1 })
    const handle1 = state.getCurrent()
    expect(handle1?.source).toBe(first.skin)
    expect(handle1?.mediaTime).toBe(1.0)
    expect(handle1?.version).toBe(1)

    handle1!.retain()
    const r2 = state.install(second.skin, 1.2, 1.2, true, 2)
    expect(r2).toEqual({ accepted: true, changed: true, hasFace: true, version: 2 })
    expect(first.close).not.toHaveBeenCalled()
    expect(second.close).not.toHaveBeenCalled()

    handle1!.release()
    expect(first.close).toHaveBeenCalledTimes(1)

    handle1!.release()
    handle1!.release()
    expect(first.close).toHaveBeenCalledTimes(1)

    state.dispose()
    state.dispose()
    expect(second.close).toHaveBeenCalledTimes(1)
    expect(state.getCurrent()).toBeUndefined()
  })

  it('enforces revision and sequence monotonicity across invalidations', () => {
    const state = createSkinMaskState()
    const first = createFakeSkin()
    const stale = createFakeSkin()
    const expired = createFakeSkin()
    const afterSeek = createFakeSkin()

    expect(state.getRevision()).toBe(0)
    expect(state.getLastSequence()).toBe(-1)
    expect(state.accepts(0, 1)).toBe(true)
    expect(state.accepts(1, 1)).toBe(false)

    state.install(first.skin, 1.0, 1.0, true, 5)
    expect(state.getLastSequence()).toBe(5)
    expect(state.accepts(0, 5)).toBe(false)
    expect(state.accepts(0, 4)).toBe(false)
    expect(state.accepts(0, 6)).toBe(true)

    const dup = state.install(stale.skin, 1.0, 1.0, true, 5)
    expect(dup).toEqual({ accepted: false, changed: false, hasFace: true, version: 1 })
    expect(state.getCurrent()?.source).toBe(first.skin)
    expect(first.close).not.toHaveBeenCalled()
    expect(stale.close).not.toHaveBeenCalled()

    const tooOld = state.install(expired.skin, 1.0, 1.0 + SKIN_MASK_LIFETIME_SEC + 0.01, false, 6)
    expect(tooOld).toEqual({ accepted: false, changed: false, hasFace: true, version: 1 })
    expect(state.getLastSequence()).toBe(6)
    expect(state.getCurrent()?.source).toBe(first.skin)
    expect(expired.close).not.toHaveBeenCalled()

    const nextRevision = state.invalidate()
    expect(nextRevision).toBe(1)
    expect(state.getRevision()).toBe(1)
    expect(state.getLastSequence()).toBe(-1)
    expect(state.getCurrent()).toBeUndefined()
    expect(first.close).toHaveBeenCalledTimes(1)
    expect(state.accepts(0, 10)).toBe(false)
    expect(state.accepts(1, 1)).toBe(true)

    const installed = state.install(afterSeek.skin, 10.0, 10.0, true, 1)
    expect(installed).toEqual({ accepted: true, changed: true, hasFace: true, version: 2 })
    state.dispose()
    expect(afterSeek.close).toHaveBeenCalledTimes(1)
  })

  it('uses binary frame-exact gain while paused and evicts immediately on face loss', () => {
    const state = createSkinMaskState()
    const first = createFakeSkin()

    state.install(first.skin, 5.0, 5.0, true, 1)

    const exact = state.evaluate(5.0, true)
    expect(exact.gain).toBe(1)
    expect(exact.handle?.source).toBe(first.skin)

    expect(state.evaluate(5.0005, true).gain).toBe(1)
    expect(state.evaluate(4.9995, true).gain).toBe(1)

    const mismatchedFuture = state.evaluate(5.002, true)
    expect(mismatchedFuture).toEqual({ handle: undefined, gain: 0 })

    const mismatchedPast = state.evaluate(4.998, true)
    expect(mismatchedPast).toEqual({ handle: undefined, gain: 0 })

    const cleared = state.install(undefined, 5.0, 5.0, true, 2)
    expect(cleared).toEqual({ accepted: true, changed: true, hasFace: false, version: 0 })
    expect(first.close).toHaveBeenCalledTimes(1)
    expect(state.evaluate(5.0, true)).toEqual({ handle: undefined, gain: 0 })

    const repeatedEmpty = state.install(undefined, 5.0, 5.0, true, 3)
    expect(repeatedEmpty).toEqual({ accepted: true, changed: false, hasFace: false, version: 0 })
  })

  it('smoothly fades in on playback, preserves continuity across updates, and fades out at lifetime expiry', () => {
    const state = createSkinMaskState()
    const first = createFakeSkin()
    const second = createFakeSkin()

    state.install(first.skin, 1.0, 1.0, false, 1)

    const start = state.evaluate(1.0, false)
    expect(start).toEqual({ handle: undefined, gain: 0 })

    const halfFade = state.evaluate(1.0 + MASK_FADE_DURATION_SEC / 2, false)
    expect(halfFade.gain).toBeCloseTo(0.5, 6)
    expect(halfFade.handle?.source).toBe(first.skin)

    state.install(second.skin, 1.08, 1.08, false, 2)
    expect(first.close).toHaveBeenCalledTimes(1)

    const continued = state.evaluate(1.0 + MASK_FADE_DURATION_SEC, false)
    expect(continued.gain).toBeCloseTo(1, 6)
    expect(continued.handle?.source).toBe(second.skin)

    const expiryStartAge = SKIN_MASK_LIFETIME_SEC - MASK_FADE_DURATION_SEC
    expect(state.evaluate(1.08 + expiryStartAge, false).gain).toBeCloseTo(1, 6)
    expect(state.evaluate(1.08 + expiryStartAge + MASK_FADE_DURATION_SEC / 2, false).gain).toBeCloseTo(0.5, 6)

    const expired = state.evaluate(1.08 + SKIN_MASK_LIFETIME_SEC, false)
    expect(expired).toEqual({ handle: undefined, gain: 0 })
    state.dispose()
  })

  it('suppresses a late initial mask that arrives with less than minimum remaining lifetime', () => {
    const state = createSkinMaskState()
    const late = createFakeSkin()
    const lateAge = SKIN_MASK_LIFETIME_SEC - INITIAL_MASK_MIN_LIFETIME_SEC + 0.02

    state.install(late.skin, 2.0, 2.0 + lateAge, false, 1)
    expect(state.evaluate(2.0 + lateAge, false)).toEqual({ handle: undefined, gain: 0 })
    state.dispose()
  })

  it('applies loss grace on first miss, shortens grace on consecutive miss, and ramps back up on recovery', () => {
    const state = createSkinMaskState()
    const initial = createFakeSkin()
    const recovered = createFakeSkin()

    state.install(initial.skin, 1.0, 1.0, false, 1)
    state.evaluate(1.0, false)
    expect(state.evaluate(1.0 + MASK_FADE_DURATION_SEC, false).gain).toBeCloseTo(1, 6)

    const miss1 = state.install(undefined, 1.15, 1.15, false, 2)
    expect(miss1).toEqual({ accepted: true, changed: false, hasFace: false, version: 1 })
    expect(initial.close).not.toHaveBeenCalled()

    expect(state.evaluate(1.15 + MASK_LOSS_GRACE_SEC, false).gain).toBeCloseTo(1, 6)
    expect(state.evaluate(1.15 + MASK_LOSS_GRACE_SEC + MASK_FADE_DURATION_SEC / 2, false).gain).toBeCloseTo(0.5, 6)

    expect(state.evaluate(1.15, true)).toEqual({ handle: undefined, gain: 0 })

    const state2 = createSkinMaskState()
    const face2 = createFakeSkin()
    state2.install(face2.skin, 1.0, 1.0, false, 1)
    state2.evaluate(1.0, false)
    state2.evaluate(1.0 + MASK_FADE_DURATION_SEC, false)

    state2.install(undefined, 1.15, 1.15, false, 2)
    state2.install(undefined, 1.18, 1.18, false, 3)

    expect(state2.evaluate(1.18 + MASK_FADE_DURATION_SEC / 2, false).gain).toBeCloseTo(0.5, 6)
    expect(state2.evaluate(1.18 + MASK_FADE_DURATION_SEC, false)).toEqual({ handle: undefined, gain: 0 })

    const state3 = createSkinMaskState()
    const face3 = createFakeSkin()
    state3.install(face3.skin, 1.0, 1.0, false, 1)
    state3.evaluate(1.0, false)
    state3.evaluate(1.0 + MASK_FADE_DURATION_SEC, false)
    state3.install(undefined, 1.15, 1.15, false, 2)
    const faded = state3.evaluate(1.15 + MASK_LOSS_GRACE_SEC + MASK_FADE_DURATION_SEC / 2, false)
    expect(faded.gain).toBeCloseTo(0.5, 6)

    state3.install(recovered.skin, 1.3, 1.3, false, 3)
    expect(face3.close).toHaveBeenCalledTimes(1)
    expect(state3.evaluate(1.3, false).gain).toBeCloseTo(0.5, 6)
    expect(state3.evaluate(1.3 + MASK_FADE_DURATION_SEC / 2, false).gain).toBeCloseTo(0.75, 6)
    expect(state3.evaluate(1.3 + MASK_FADE_DURATION_SEC, false).gain).toBeCloseTo(1, 6)

    state.dispose()
    state2.dispose()
    state3.dispose()
  })

  it('returns zero gain without clobbering state when presentTime lags behind mask mediaTime', () => {
    const state = createSkinMaskState()
    const skin = createFakeSkin()

    state.install(skin.skin, 2.0, 1.9, false, 1)
    expect(state.evaluate(1.9, false)).toEqual({ handle: undefined, gain: 0 })
    expect(state.evaluate(2.0, false)).toEqual({ handle: undefined, gain: 0 })
    expect(state.evaluate(2.0 + MASK_FADE_DURATION_SEC, false).gain).toBeCloseTo(1, 6)
    state.dispose()
  })

  it('preserves playbackGain across non-exact paused evaluations for rapid play-pause toggles', () => {
    const state = createSkinMaskState()
    const first = createFakeSkin()
    const next = createFakeSkin()

    state.install(first.skin, 1.0, 1.0, false, 1)
    state.evaluate(1.0, false)
    expect(state.evaluate(1.0 + MASK_FADE_DURATION_SEC, false).gain).toBeCloseTo(1, 6)

    expect(state.evaluate(1.2, true)).toEqual({ handle: undefined, gain: 0 })
    expect(state.evaluate(1.22, false).gain).toBeCloseTo(1, 6)

    state.install(next.skin, 1.24, 1.24, false, 2)
    expect(state.evaluate(1.24, false).gain).toBeCloseTo(1, 6)
    state.dispose()
  })
})
