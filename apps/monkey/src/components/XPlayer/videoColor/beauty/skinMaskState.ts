import type { SkinMaskInput } from '../engine/types'
import { SKIN_MASK_LIFETIME_SEC } from './types'

export const MASK_FADE_DURATION_SEC = 0.12
export const MASK_LOSS_GRACE_SEC = 0.08
export const INITIAL_MASK_MIN_LIFETIME_SEC = 0.16
const FRAME_TIME_TOLERANCE_SEC = 0.001

export interface SkinHandle {
  readonly source: SkinMaskInput
  readonly mediaTime: number
  readonly version: number
  readonly sourceWidth?: number
  readonly sourceHeight?: number
  retain: () => void
  release: () => void
}

export interface SkinSourceSize {
  readonly width: number
  readonly height: number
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
    maskPresentationTime?: number,
    sourceSize?: SkinSourceSize,
  ) => SkinInstallResult
  evaluate: (presentTime: number, paused: boolean, continueSmoothing?: boolean) => SkinEvaluation
  invalidate: () => number
  dispose: () => void
}

interface ActiveSkin {
  readonly handle: SkinHandle
  readonly maskPresentationTime?: number
  playbackGain: number
  lossFadeAt?: number
  appearance?: { from: number, start?: number }
}

function getSampleTime(active: ActiveSkin) {
  return active.maskPresentationTime ?? active.handle.mediaTime
}

function maskFade(progress: number) {
  const t = Math.max(0, Math.min(1, progress))
  return t * t * (3 - 2 * t)
}

function createSkinHandle(
  source: SkinMaskInput,
  mediaTime: number,
  version: number,
  sourceSize?: SkinSourceSize,
): SkinHandle {
  let refCount = 1
  return {
    source,
    mediaTime,
    version,
    sourceWidth: sourceSize?.width,
    sourceHeight: sourceSize?.height,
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
    maskPresentationTime?: number,
    sourceSize?: SkinSourceSize,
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
    const sampleTime = maskPresentationTime ?? mediaTime
    const age = presentTime - sampleTime
    if (age > SKIN_MASK_LIFETIME_SEC
      || (maskPresentationTime !== undefined && paused && Math.abs(age) > FRAME_TIME_TOLERANCE_SEC)) {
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

    const previous = active && sampleTime - getSampleTime(active) <= SKIN_MASK_LIFETIME_SEC ? active : undefined
    const playbackGain = paused ? 1 : previous?.playbackGain ?? 0
    const preservedAppearance = previous
      && previous.lossFadeAt === undefined
      && presentTime - getSampleTime(previous) <= SKIN_MASK_LIFETIME_SEC - MASK_FADE_DURATION_SEC
      ? previous.appearance
      : undefined
    const appearance = playbackGain === 1
      ? undefined
      : preservedAppearance
        ? { ...preservedAppearance }
        : { from: playbackGain }

    const version = ++nextVersion
    const handle = createSkinHandle(skin, mediaTime, version, sourceSize)
    releaseActive()
    active = { handle, maskPresentationTime, playbackGain, appearance }
    return {
      accepted: true,
      changed: true,
      hasFace: true,
      version,
    }
  }

  function evaluate(presentTime: number, paused: boolean, continueSmoothing = false): SkinEvaluation {
    if (!active)
      return { gain: 0 }
    const age = presentTime - getSampleTime(active)
    if (age < -FRAME_TIME_TOLERANCE_SEC)
      return { gain: 0 }
    if (paused) {
      const gain = age <= FRAME_TIME_TOLERANCE_SEC && active.lossFadeAt === undefined ? 1 : 0
      if (gain > 0 || active.maskPresentationTime === undefined)
        active.playbackGain = gain
      if (gain > 0)
        active.appearance = undefined
      return { handle: gain > 0 ? active.handle : undefined, gain }
    }

    const untilLoss = active.lossFadeAt === undefined
      ? MASK_FADE_DURATION_SEC
      : active.lossFadeAt + MASK_FADE_DURATION_SEC - presentTime
    const remaining = maskFade(Math.min(SKIN_MASK_LIFETIME_SEC - age, untilLoss) / MASK_FADE_DURATION_SEC)
    if (continueSmoothing) {
      if (remaining < 1)
        return { gain: 0 }
      active.playbackGain = 1
      active.appearance = undefined
      return { handle: active.handle, gain: 1 }
    }

    const appearance = active.appearance
    if (
      !remaining
      || (appearance?.from === 0 && appearance.start === undefined && age > SKIN_MASK_LIFETIME_SEC - INITIAL_MASK_MIN_LIFETIME_SEC)
    ) {
      active.playbackGain = 0
      return { gain: 0 }
    }
    let gain = 1
    if (appearance) {
      appearance.start ??= presentTime
      gain = appearance.from + (1 - appearance.from) * maskFade((presentTime - appearance.start) / MASK_FADE_DURATION_SEC)
      if (gain === 1)
        active.appearance = undefined
    }
    active.playbackGain = remaining * gain
    return { handle: active.playbackGain > 0 ? active.handle : undefined, gain: active.playbackGain }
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
