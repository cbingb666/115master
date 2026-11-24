import type { SkinMaskInput } from '../engine/types'
import { SKIN_MASK_LIFETIME_SEC } from './types'

export const MASK_FADE_DURATION_SEC = 0.12
export const MASK_LOSS_GRACE_SEC = 0.08
export const INITIAL_MASK_MIN_LIFETIME_SEC = 0.16

export interface SkinHandle {
  readonly source: SkinMaskInput
  readonly mediaTime: number
  readonly version: number
  retain: () => void
  release: () => void
}

export interface SkinInstallResult {
  readonly accepted: boolean
  readonly changed: boolean
  readonly hasFace: boolean
  readonly version: number
}

export interface SkinEvaluation {
  readonly handle?: SkinHandle
  readonly gain: number
}

export interface SkinMaskState {
  getRevision: () => number
  getLastSequence: () => number
  getCurrent: () => SkinHandle | undefined
  accepts: (id: number, sequence: number) => boolean
  install: (
    skin: SkinMaskInput | undefined,
    mediaTime: number,
    presentTime: number,
    paused: boolean,
    sequence: number,
  ) => SkinInstallResult
  evaluate: (presentTime: number, paused: boolean) => SkinEvaluation
  invalidate: () => number
  dispose: () => void
}

interface ActiveSkin {
  readonly handle: SkinHandle
  gain: number
  lossFadeAt?: number
  appearance?: { from: number, start?: number }
}

function maskFade(progress: number) {
  const t = Math.max(0, Math.min(1, progress))
  return t * t * (3 - 2 * t)
}

function createSkinHandle(source: SkinMaskInput, mediaTime: number, version: number): SkinHandle {
  let refCount = 1
  return {
    source,
    mediaTime,
    version,
    retain() {
      if (refCount <= 0)
        return
      refCount += 1
    },
    release() {
      if (refCount <= 0)
        return
      refCount -= 1
      if (refCount === 0)
        source.mask.close()
    },
  }
}

export function createSkinMaskState(): SkinMaskState {
  let revision = 0
  let lastSequence = -1
  let nextVersion = 0
  let active: ActiveSkin | undefined

  function releaseActive() {
    const previous = active
    active = undefined
    previous?.handle.release()
  }

  function install(
    skin: SkinMaskInput | undefined,
    mediaTime: number,
    presentTime: number,
    paused: boolean,
    sequence: number,
  ): SkinInstallResult {
    if (sequence <= lastSequence) {
      return {
        accepted: false,
        changed: false,
        hasFace: active !== undefined,
        version: active?.handle.version ?? 0,
      }
    }
    lastSequence = sequence
    if (presentTime - mediaTime > SKIN_MASK_LIFETIME_SEC) {
      return {
        accepted: false,
        changed: false,
        hasFace: active !== undefined,
        version: active?.handle.version ?? 0,
      }
    }
    if (!skin) {
      if (!paused && active) {
        active.lossFadeAt = active.lossFadeAt === undefined
          ? presentTime + MASK_LOSS_GRACE_SEC
          : Math.min(presentTime, active.lossFadeAt)
        return {
          accepted: true,
          changed: false,
          hasFace: false,
          version: active.handle.version,
        }
      }
      const hadActive = active !== undefined
      releaseActive()
      return {
        accepted: true,
        changed: hadActive,
        hasFace: false,
        version: 0,
      }
    }

    const previous = active && mediaTime - active.handle.mediaTime <= SKIN_MASK_LIFETIME_SEC ? active : undefined
    const gain = paused ? 1 : previous?.gain ?? 0
    const preservedAppearance = previous
      && previous.lossFadeAt === undefined
      && presentTime - previous.handle.mediaTime <= SKIN_MASK_LIFETIME_SEC - MASK_FADE_DURATION_SEC
      ? previous.appearance
      : undefined
    const appearance = gain === 1
      ? undefined
      : preservedAppearance
        ? { ...preservedAppearance }
        : { from: gain }

    const version = ++nextVersion
    const handle = createSkinHandle(skin, mediaTime, version)
    releaseActive()
    active = { handle, gain, appearance }
    return {
      accepted: true,
      changed: true,
      hasFace: true,
      version,
    }
  }

  function evaluate(presentTime: number, paused: boolean): SkinEvaluation {
    if (!active)
      return { gain: 0 }
    const age = presentTime - active.handle.mediaTime
    if (age < -0.001)
      return { gain: 0 }
    if (paused) {
      const gain = age <= 0.001 && active.lossFadeAt === undefined ? 1 : 0
      active.gain = gain
      if (gain > 0)
        active.appearance = undefined
      return { handle: gain > 0 ? active.handle : undefined, gain }
    }

    const untilLoss = active.lossFadeAt === undefined
      ? MASK_FADE_DURATION_SEC
      : active.lossFadeAt + MASK_FADE_DURATION_SEC - presentTime
    const remaining = maskFade(Math.min(SKIN_MASK_LIFETIME_SEC - age, untilLoss) / MASK_FADE_DURATION_SEC)
    const appearance = active.appearance
    if (
      !remaining
      || (appearance?.from === 0 && appearance.start === undefined && age > SKIN_MASK_LIFETIME_SEC - INITIAL_MASK_MIN_LIFETIME_SEC)
    ) {
      active.gain = 0
      return { gain: 0 }
    }
    let gain = 1
    if (appearance) {
      appearance.start ??= presentTime
      gain = appearance.from + (1 - appearance.from) * maskFade((presentTime - appearance.start) / MASK_FADE_DURATION_SEC)
      if (gain === 1)
        active.appearance = undefined
    }
    active.gain = remaining * gain
    return { handle: active.gain > 0 ? active.handle : undefined, gain: active.gain }
  }

  function invalidate() {
    revision += 1
    lastSequence = -1
    releaseActive()
    return revision
  }

  function dispose() {
    releaseActive()
  }

  return {
    getRevision: () => revision,
    getLastSequence: () => lastSequence,
    getCurrent: () => active?.handle,
    accepts: (id, sequence) => id === revision && sequence > lastSequence,
    install,
    evaluate,
    invalidate,
    dispose,
  }
}
