import type { PlayerContext } from './usePlayerProvide'
import { PlayerCoreType } from '@115master/player-session'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { EVENTS } from '../events'

export type LoadingReason = 'none' | 'initial' | 'switching' | 'seek' | 'stall'

export const LOADING_DELAY_MS = {
  initial: 0,
  switching: 0,
  seek: 300,
  stall: 150,
} as const satisfies Record<Exclude<LoadingReason, 'none'>, number>

type DelayedLoadingContext = Pick<PlayerContext, 'playerCore' | 'pictureInPicture' | 'progressBar' | 'source' | 'eventMitt'> & {
  rootProps?: Pick<PlayerContext['rootProps'], 'mediaId'>
}

function isCorePlayable(core: PlayerContext['playerCore']['value']): boolean {
  if (!core)
    return false
  return Boolean(core.canplay || (core.type === PlayerCoreType.AvPlayer && core.loaded))
}

/** 展示层缓冲延迟控制：保护内核 core.isLoading 瞬时语义，按首播/切核/寻址/卡顿差异化显隐。 */
export function useDelayedLoading(ctx: DelayedLoadingContext) {
  const hasBeenPlayable = shallowRef(isCorePlayable(ctx.playerCore.value))
  const seekingActive = shallowRef(false)
  const visible = shallowRef(false)
  const reason = shallowRef<LoadingReason>('none')
  const delayed = shallowRef(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  function clearTimer() {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  function hide() {
    clearTimer()
    visible.value = false
    reason.value = 'none'
    delayed.value = false
  }

  const recoverySwitching = computed(() => ctx.source.recovery.value?.kind === 'switching')
  const coreSwitching = computed(() => Boolean(ctx.source.isSwitching?.value))
  const buffering = computed(() => {
    const core = ctx.playerCore.value
    const host = ctx.pictureInPicture.overlayHost.value
    return Boolean(
      core?.isLoading
      && core.manualStart !== 'ready'
      && (Boolean(host) || !ctx.progressBar.isVideoPreviewVisible.value),
    )
  })

  const rawReason = computed<LoadingReason>(() => {
    if (recoverySwitching.value || coreSwitching.value)
      return 'switching'
    if (!buffering.value)
      return 'none'
    if (!hasBeenPlayable.value)
      return 'initial'
    if (seekingActive.value || ctx.progressBar.isSeeking?.value)
      return 'seek'
    return 'stall'
  })

  function scheduleShow(target: Exclude<LoadingReason, 'none'>, delayMs: number) {
    clearTimer()
    if (delayMs <= 0) {
      visible.value = true
      reason.value = target
      delayed.value = false
      return
    }
    timer = setTimeout(() => {
      timer = undefined
      if (rawReason.value === 'none')
        return
      visible.value = true
      reason.value = rawReason.value
      delayed.value = true
    }, delayMs)
  }

  function reconcile(next: LoadingReason) {
    if (next === 'none') {
      if (!ctx.playerCore.value?.isLoading)
        seekingActive.value = false
      hide()
      return
    }

    const delayMs = LOADING_DELAY_MS[next]
    if (delayMs === 0) {
      scheduleShow(next, 0)
      return
    }

    if (visible.value) {
      clearTimer()
      reason.value = next
      return
    }

    scheduleShow(next, delayMs)
  }

  function handleSeeking() {
    seekingActive.value = true
    // 连续快进尚未达到显示阈值时重置 300ms 计时，避免连按找片段期间中心闪烁。
    if (!visible.value && rawReason.value === 'seek')
      scheduleShow('seek', LOADING_DELAY_MS.seek)
  }

  ctx.eventMitt?.on(EVENTS.SEEKING, handleSeeking)

  watch(
    [ctx.playerCore, () => ctx.rootProps?.mediaId],
    ([core]) => {
      seekingActive.value = false
      hasBeenPlayable.value = isCorePlayable(core)
      clearTimer()
      if (rawReason.value === 'none')
        hide()
      else
        reconcile(rawReason.value)
    },
    { flush: 'sync' },
  )

  watch(
    () => isCorePlayable(ctx.playerCore.value),
    (playable) => {
      if (playable)
        hasBeenPlayable.value = true
    },
    { flush: 'sync', immediate: true },
  )

  watch(rawReason, reconcile, { immediate: true })

  onScopeDispose(() => {
    ctx.eventMitt?.off(EVENTS.SEEKING, handleSeeking)
    clearTimer()
  })

  return {
    visible,
    reason,
    delayed,
    switching: recoverySwitching,
  }
}
