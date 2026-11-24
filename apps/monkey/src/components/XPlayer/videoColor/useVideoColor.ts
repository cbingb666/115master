import type { ComputedRef, Ref, ShallowRef } from 'vue'
import type { PlayerContext } from '../hooks/usePlayerProvide'
import type {
  BeautyDelegate,
  BeautyGanStatus,
  BeautySmoothingMode,
  BeautyStatus,
  RawSegmentation,
  SegmentationDebugInfo,
} from './beauty'
import type { ColorGradingKey, ColorGradingValues } from './engine'
import type { CoreSourceBinding, VideoFrameSource } from './frameSource'
import type { VideoColorStatus, VideoColorTelemetry } from './types'
import { computed, onScopeDispose, reactive, readonly, shallowRef, watch } from 'vue'
import { PlayerCoreType } from '../hooks/playerCore/types'
import {
  clampGradingValue,
  compileColorGrade,
  DEFAULT_COLOR_GRADING,
  isGradingModified,
} from './engine'
import { createVideoFrameSource, detectMacChromium } from './frameSource'
import { createVideoColorPipeline } from './pipeline'

const DEFAULT_BEAUTY_SMOOTHING = 0.5
const SEGMENTATION_OVERLAY_ALPHA = 0.46

export interface VideoColorBeautyHandle {
  readonly supported: ComputedRef<boolean>
  readonly enabled: Readonly<Ref<boolean>>
  readonly status: Readonly<Ref<BeautyStatus>>
  readonly mode: Readonly<Ref<BeautySmoothingMode>>
  readonly ganStatus: Readonly<Ref<BeautyGanStatus>>
  readonly smoothing: Readonly<Ref<number>>
  readonly delegate: Readonly<Ref<BeautyDelegate | undefined>>
  setEnabled: (enabled: boolean) => void
  setMode: (mode: BeautySmoothingMode) => void
  setSmoothing: (smoothing: number) => number
}

export interface VideoColorDebugHandle {
  readonly visible: Readonly<Ref<boolean>>
  readonly snapshot: Readonly<Ref<VideoColorTelemetry | undefined>>
  readonly segmentationCanvas: ShallowRef<HTMLCanvasElement | undefined>
  readonly segmentationInfo: Readonly<Ref<SegmentationDebugInfo | undefined>>
  setVisible: (visible: boolean) => void
}

export interface VideoColorContext {
  readonly panelOpen: Readonly<Ref<boolean>>
  openPanel: () => void
  closePanel: () => void
  readonly grading: ColorGradingValues
  setGrading: (key: ColorGradingKey, value: number) => number
  nudgeGrading: (key: ColorGradingKey, delta: number) => number
  readonly disabledHDR: Readonly<Ref<boolean>>
  setDisabledHDR: (enabled: boolean) => void
  toggleDisabledHDR: () => boolean
  readonly isModified: ComputedRef<boolean>
  readonly status: Readonly<Ref<VideoColorStatus>>
  reset: () => void
  readonly beauty: VideoColorBeautyHandle
  readonly debug: VideoColorDebugHandle
  prepareSeekFrame: (element: HTMLVideoElement, signal: AbortSignal) => Promise<void> | undefined
}

function clampSmoothing(value: number): number {
  if (!Number.isFinite(value))
    return DEFAULT_BEAUTY_SMOOTHING
  const clamped = Math.min(1, Math.max(0, value))
  return clamped === 0 ? 0 : clamped
}

export function useVideoColor(ctx: PlayerContext): VideoColorContext {
  const logger = ctx.logger.sub('videoColor')
  const isMacChromium = detectMacChromium()

  const panelOpen = shallowRef(false)
  const gradingState = reactive<Record<ColorGradingKey, number>>({ ...DEFAULT_COLOR_GRADING })
  const compiledGrade = computed(() => compileColorGrade(gradingState))
  const disabledHDR = ctx.rootPropsVm.disabledHDR
  const status = shallowRef<VideoColorStatus>({ kind: 'passthrough' })

  const beautyEnabled = shallowRef(false)
  const beautyStatus = shallowRef<BeautyStatus>('off')
  const beautyMode = shallowRef<BeautySmoothingMode>('guided')
  const beautyGanStatus = shallowRef<BeautyGanStatus>('idle')
  const beautySmoothing = shallowRef(DEFAULT_BEAUTY_SMOOTHING)
  const beautyDelegate = shallowRef<BeautyDelegate | undefined>(undefined)
  const beautySupported = computed(() => {
    const type = ctx.playerCore.value?.type
    return type === PlayerCoreType.Hls || type === PlayerCoreType.Mp4
  })

  const debugVisible = shallowRef(false)
  const debugSnapshot = shallowRef<VideoColorTelemetry | undefined>(undefined)
  const segmentationCanvas = shallowRef<HTMLCanvasElement | undefined>(undefined)
  const segmentationInfo = shallowRef<SegmentationDebugInfo | undefined>(undefined)

  const isModified = computed(() =>
    isGradingModified(gradingState)
    || disabledHDR.value
    || beautyEnabled.value
    || beautyMode.value !== 'guided'
    || beautySmoothing.value !== DEFAULT_BEAUTY_SMOOTHING,
  )

  function paintSegmentationPreview(segmentation: RawSegmentation, info: SegmentationDebugInfo) {
    const preview = segmentationCanvas.value
    const context = preview?.getContext('2d', { alpha: false })
    if (!preview || !context)
      return
    const { reference, mask } = segmentation
    if (preview.width !== reference.width || preview.height !== reference.height) {
      preview.width = reference.width
      preview.height = reference.height
    }
    context.drawImage(reference, 0, 0)
    context.globalAlpha = SEGMENTATION_OVERLAY_ALPHA
    context.drawImage(mask, 0, 0, preview.width, preview.height)
    context.globalAlpha = 1
    segmentationInfo.value = info
  }

  const pipeline = createVideoColorPipeline({
    onStatusChange(next) {
      status.value = next
    },
    onBeautyStatusChange(next) {
      beautyStatus.value = next
    },
    onGanStatusChange(next) {
      beautyGanStatus.value = next
    },
    onDelegateChange(next) {
      beautyDelegate.value = next
    },
    onTelemetry(stats) {
      debugSnapshot.value = stats
    },
    onSegmentationPreview: paintSegmentationPreview,
    logWarn(message, error) {
      logger.warn(message, error)
    },
  })

  watch(
    [compiledGrade, disabledHDR, panelOpen, beautyEnabled, beautyMode, beautySmoothing, debugVisible],
    ([colorGrade, hdrDisabled, isPanelOpen, isBeautyEnabled, mode, smoothing, isDebugVisible]) => {
      pipeline.reconcile({
        colorGrade,
        disabledHDR: hdrDisabled,
        panelOpen: isPanelOpen,
        beauty: {
          enabled: isBeautyEnabled,
          mode,
          smoothing,
        },
        debugVisible: isDebugVisible,
      })
    },
    { immediate: true },
  )

  let attachedCore: CoreSourceBinding | undefined
  let attachedElement: HTMLVideoElement | HTMLCanvasElement | undefined
  let attachedHost: HTMLElement | null = null
  let attachedSource: VideoFrameSource | undefined
  let mountObserver: MutationObserver | undefined

  function stopMountObserver() {
    if (!mountObserver)
      return
    mountObserver.disconnect()
    mountObserver = undefined
  }

  function clearAttached() {
    if (!attachedSource && !attachedHost && !attachedCore)
      return
    attachedCore = undefined
    attachedElement = undefined
    attachedHost = null
    attachedSource = undefined
    segmentationInfo.value = undefined
    pipeline.attach(undefined, null)
  }

  function resolveAndAttach() {
    const core = ctx.playerCore.value
    const host = ctx.refs.playerElementRef.value
    if (!core || !host) {
      stopMountObserver()
      clearAttached()
      return
    }

    const nextSource = createVideoFrameSource(core, ctx.eventMitt, isMacChromium)
    if (!nextSource) {
      clearAttached()
      // Observe host mutations only while a core exists and its render element has not mounted yet.
      if (!mountObserver && typeof MutationObserver !== 'undefined') {
        mountObserver = new MutationObserver(() => {
          resolveAndAttach()
        })
        mountObserver.observe(host, { childList: true, subtree: true })
      }
      return
    }

    stopMountObserver()
    if (attachedCore === core && attachedElement === nextSource.element && attachedHost === host)
      return

    attachedCore = core
    attachedElement = nextSource.element
    attachedHost = host
    attachedSource = nextSource
    segmentationInfo.value = undefined
    pipeline.attach(nextSource, host)
  }

  watch(
    [
      ctx.playerCore,
      () => ctx.playerCore.value?.loaded,
      () => ctx.playerCore.value?.canplay,
      ctx.refs.playerElementRef,
    ],
    resolveAndAttach,
    { immediate: true, flush: 'post' },
  )

  watch(
    () => ctx.source?.current.value?.url,
    () => {
      segmentationInfo.value = undefined
      pipeline.resetSource()
    },
  )

  onScopeDispose(() => {
    stopMountObserver()
    pipeline.dispose()
  })

  function setGrading(key: ColorGradingKey, value: number): number {
    const clamped = clampGradingValue(key, value)
    gradingState[key] = clamped
    return clamped
  }

  function nudgeGrading(key: ColorGradingKey, delta: number): number {
    return setGrading(key, gradingState[key] + delta)
  }

  function setDisabledHDR(enabled: boolean) {
    disabledHDR.value = enabled
  }

  function toggleDisabledHDR(): boolean {
    const next = !disabledHDR.value
    disabledHDR.value = next
    return next
  }

  function reset() {
    for (const key of Object.keys(DEFAULT_COLOR_GRADING) as ColorGradingKey[])
      gradingState[key] = DEFAULT_COLOR_GRADING[key]
    disabledHDR.value = false
    beautyEnabled.value = false
    beautyMode.value = 'guided'
    beautySmoothing.value = DEFAULT_BEAUTY_SMOOTHING
  }

  return {
    panelOpen: readonly(panelOpen),
    openPanel() {
      panelOpen.value = true
    },
    closePanel() {
      panelOpen.value = false
    },
    grading: readonly(gradingState),
    setGrading,
    nudgeGrading,
    disabledHDR: readonly(disabledHDR),
    setDisabledHDR,
    toggleDisabledHDR,
    isModified,
    status: readonly(status),
    reset,
    beauty: {
      supported: beautySupported,
      enabled: readonly(beautyEnabled),
      status: readonly(beautyStatus),
      mode: readonly(beautyMode),
      ganStatus: readonly(beautyGanStatus),
      smoothing: readonly(beautySmoothing),
      delegate: readonly(beautyDelegate),
      setEnabled(enabled: boolean) {
        beautyEnabled.value = enabled
      },
      setMode(mode: BeautySmoothingMode) {
        beautyMode.value = mode
      },
      setSmoothing(value: number) {
        const clamped = clampSmoothing(value)
        beautySmoothing.value = clamped
        return clamped
      },
    },
    debug: {
      visible: readonly(debugVisible),
      snapshot: readonly(debugSnapshot),
      segmentationCanvas,
      segmentationInfo: readonly(segmentationInfo),
      setVisible(visible: boolean) {
        debugVisible.value = visible
        if (!visible)
          segmentationInfo.value = undefined
      },
    },
    prepareSeekFrame: pipeline.prepareSeekFrame,
  }
}
