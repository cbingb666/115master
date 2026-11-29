import type { VideoSource } from '@115master/player-session'
import type { ComputedRef, Ref, ShallowRef } from 'vue'
import type {
  BeautyDelegate,
  BeautyStatus,
  RawSegmentation,
  SegmentationDebugInfo,
} from './beauty/index.js'
import type { ColorGradingKey, ColorGradingValues } from './engine/index.js'
import type { CoreSourceBinding, MediaEventBus, VideoFrameSource } from './frameSource.js'
import type { VideoColorStatus, VideoColorTelemetry } from './types.js'
import { PlayerCoreType, xPlayerLogger } from '@115master/player-session'
import { computed, onScopeDispose, reactive, readonly, shallowRef, watch } from 'vue'
import {
  clampGradingValue,
  COLOR_GRADING_SPECS,
  compileColorGrade,
  DEFAULT_COLOR_GRADING,
  PICTURE_GRADING_KEYS,
} from './engine/index.js'
import { createVideoFrameSource, detectMacChromium } from './frameSource.js'
import { createVideoColorPipeline } from './pipeline.js'
import { createPreviewStylizer } from './previewStylizer.js'

export type VideoColorGroup = 'picture' | 'portrait' | 'display'

const DEFAULT_BEAUTY_SMOOTHING = 0
const SEGMENTATION_OVERLAY_ALPHA = 0.46

export interface VideoColorBeautyHandle {
  readonly supported: ComputedRef<boolean>
  readonly status: Readonly<Ref<BeautyStatus>>
  readonly smoothing: Readonly<Ref<number>>
  readonly delegate: Readonly<Ref<BeautyDelegate | undefined>>
  setSmoothing: (smoothing: number) => number
  resetSmoothing: () => void
}

export interface VideoColorDebugHandle {
  readonly visible: Readonly<Ref<boolean>>
  readonly snapshot: Readonly<Ref<VideoColorTelemetry | undefined>>
  readonly segmentationCanvas: ShallowRef<HTMLCanvasElement | undefined>
  readonly segmentationInfo: Readonly<Ref<SegmentationDebugInfo | undefined>>
  setVisible: (visible: boolean) => void
}

export interface VideoColorPreviewHandle {
  readonly revision: Readonly<Ref<number>>
  renderSource: (image: ImageBitmap) => CanvasImageSource
}

export interface VideoColorContext {
  readonly panelOpen: Readonly<Ref<boolean>>
  openPanel: () => void
  closePanel: () => void
  readonly grading: ColorGradingValues
  setGrading: (key: ColorGradingKey, value: number) => number
  nudgeGrading: (key: ColorGradingKey, delta: number) => number
  resetGrading: (key: ColorGradingKey) => void
  readonly disabledHDR: Readonly<Ref<boolean>>
  setDisabledHDR: (enabled: boolean) => void
  toggleDisabledHDR: () => boolean
  readonly groupModified: ComputedRef<Readonly<Record<VideoColorGroup, boolean>>>
  readonly isModified: ComputedRef<boolean>
  readonly status: Readonly<Ref<VideoColorStatus>>
  resetGroup: (group: VideoColorGroup) => void
  reset: () => void
  readonly beauty: VideoColorBeautyHandle
  readonly debug: VideoColorDebugHandle
  readonly preview: VideoColorPreviewHandle
  holdSeekPresentation: () => void
}

function clampSmoothing(value: number): number {
  if (!Number.isFinite(value))
    return DEFAULT_BEAUTY_SMOOTHING
  const clamped = Math.min(1, Math.max(0, value))
  return clamped === 0 ? 0 : clamped
}

export interface VideoColorOptions {
  playerCore: Readonly<Ref<CoreSourceBinding | undefined>>
  eventMitt: MediaEventBus
  playerElementRef: Readonly<Ref<HTMLDivElement | null>>
  disabledHDR: Ref<boolean>
  getCurrentSource: () => VideoSource | null | undefined
  logger?: Pick<typeof xPlayerLogger, 'sub'>
}

export function useVideoColor({ playerCore, playerElementRef, eventMitt, disabledHDR, getCurrentSource, logger: parentLogger = xPlayerLogger }: VideoColorOptions): VideoColorContext {
  const logger = parentLogger.sub('videoColor')
  const isMacChromium = detectMacChromium()

  const panelOpen = shallowRef(false)
  const gradingState = reactive<Record<ColorGradingKey, number>>({ ...DEFAULT_COLOR_GRADING })
  const compiledGrade = computed(() => compileColorGrade(gradingState))
  const status = shallowRef<VideoColorStatus>({ kind: 'passthrough' })

  const beautyStatus = shallowRef<BeautyStatus>('off')
  const beautySmoothing = shallowRef(DEFAULT_BEAUTY_SMOOTHING)
  const beautyDelegate = shallowRef<BeautyDelegate | undefined>(undefined)
  const attachedSource = shallowRef<VideoFrameSource>()
  const beautySupported = computed(() => attachedSource.value?.capabilities.portraitBeauty ?? false)

  const debugVisible = shallowRef(false)
  const debugSnapshot = shallowRef<VideoColorTelemetry | undefined>(undefined)
  const segmentationCanvas = shallowRef<HTMLCanvasElement | undefined>(undefined)
  const segmentationInfo = shallowRef<SegmentationDebugInfo | undefined>(undefined)
  const previewRevision = shallowRef(0)

  const groupModified = computed<Readonly<Record<VideoColorGroup, boolean>>>(() => ({
    picture: PICTURE_GRADING_KEYS.some(key => gradingState[key] !== COLOR_GRADING_SPECS[key].defaultValue),
    portrait: gradingState.skinWhitening !== DEFAULT_COLOR_GRADING.skinWhitening
      || beautySmoothing.value !== DEFAULT_BEAUTY_SMOOTHING,
    display: disabledHDR.value || debugVisible.value,
  }))

  const isModified = computed(() =>
    groupModified.value.picture
    || groupModified.value.portrait
    || groupModified.value.display,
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

  const previewStylizer = createPreviewStylizer({
    onInvalidate() {
      previewRevision.value += 1
    },
    logWarn(message, error) {
      logger.warn(message, error)
    },
  })

  watch(
    [compiledGrade, disabledHDR, panelOpen, beautySmoothing, debugVisible, beautySupported],
    ([colorGrade, hdrDisabled, isPanelOpen, smoothing, isDebugVisible, isBeautySupported]) => {
      pipeline.reconcile({
        colorGrade,
        disabledHDR: hdrDisabled,
        panelOpen: isPanelOpen,
        beauty: {
          smoothing,
        },
        debugVisible: isDebugVisible,
      })
      previewStylizer.reconcile({
        colorGrade,
        disabledHDR: hdrDisabled,
        panelOpen: isPanelOpen,
        beauty: {
          supported: isBeautySupported,
          smoothing,
        },
      })
    },
    { immediate: true },
  )

  let attachedCore: CoreSourceBinding | undefined
  let attachedHost: HTMLElement | null = null

  function resolveAndAttach(core: CoreSourceBinding | undefined, host: HTMLElement | null) {
    const nextSource = core && host ? createVideoFrameSource(core, eventMitt, isMacChromium) : undefined
    if (!nextSource) {
      if (!attachedSource.value)
        return
      attachedCore = undefined
      attachedHost = null
      attachedSource.value = undefined
      segmentationInfo.value = undefined
      pipeline.attach(undefined, null)
      return
    }

    if (attachedCore === core && attachedSource.value?.element === nextSource.element && attachedHost === host)
      return

    attachedCore = core
    attachedHost = host
    attachedSource.value = nextSource
    segmentationInfo.value = undefined
    pipeline.attach(nextSource, host)
  }

  watch(
    [
      playerCore,
      () => playerCore.value?.loaded,
      () => playerCore.value?.canplay,
      playerElementRef,
    ],
    ([core, , , host], _previous, onCleanup) => {
      resolveAndAttach(core, host)
      if (!core || !host || typeof MutationObserver === 'undefined')
        return

      const mayReplaceRenderElement = core.type === PlayerCoreType.AvPlayer
      if (attachedSource.value && !mayReplaceRenderElement)
        return

      const observer = new MutationObserver(() => {
        resolveAndAttach(core, host)
        if (attachedSource.value && !mayReplaceRenderElement)
          observer.disconnect()
      })
      observer.observe(host, { childList: true, subtree: true })
      onCleanup(() => observer.disconnect())
    },
    { immediate: true, flush: 'post' },
  )

  watch(
    () => getCurrentSource()?.url,
    () => {
      segmentationInfo.value = undefined
      pipeline.resetSource()
      previewStylizer.resetCache()
    },
  )

  onScopeDispose(() => {
    pipeline.dispose()
    previewStylizer.dispose()
  })

  function setGrading(key: ColorGradingKey, value: number): number {
    const clamped = clampGradingValue(key, value)
    gradingState[key] = clamped
    return clamped
  }

  function nudgeGrading(key: ColorGradingKey, delta: number): number {
    return setGrading(key, gradingState[key] + delta)
  }

  function resetGrading(key: ColorGradingKey) {
    gradingState[key] = DEFAULT_COLOR_GRADING[key]
  }

  function setDisabledHDR(enabled: boolean) {
    disabledHDR.value = enabled
  }

  function toggleDisabledHDR(): boolean {
    const next = !disabledHDR.value
    disabledHDR.value = next
    return next
  }

  function setDebugVisible(visible: boolean) {
    debugVisible.value = visible
    if (!visible)
      segmentationInfo.value = undefined
  }

  function resetSmoothing() {
    beautySmoothing.value = DEFAULT_BEAUTY_SMOOTHING
  }

  function resetGroup(group: VideoColorGroup) {
    if (group === 'picture') {
      for (const key of PICTURE_GRADING_KEYS)
        gradingState[key] = DEFAULT_COLOR_GRADING[key]
      return
    }
    if (group === 'portrait') {
      gradingState.skinWhitening = DEFAULT_COLOR_GRADING.skinWhitening
      beautySmoothing.value = DEFAULT_BEAUTY_SMOOTHING
      return
    }
    disabledHDR.value = false
    setDebugVisible(false)
  }

  function reset() {
    resetGroup('picture')
    resetGroup('portrait')
    resetGroup('display')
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
    resetGrading,
    disabledHDR: readonly(disabledHDR),
    setDisabledHDR,
    toggleDisabledHDR,
    groupModified,
    isModified,
    status: readonly(status),
    resetGroup,
    reset,
    beauty: {
      supported: beautySupported,
      status: readonly(beautyStatus),
      smoothing: readonly(beautySmoothing),
      delegate: readonly(beautyDelegate),
      setSmoothing(value: number) {
        const clamped = clampSmoothing(value)
        beautySmoothing.value = clamped
        return clamped
      },
      resetSmoothing,
    },
    debug: {
      visible: readonly(debugVisible),
      snapshot: readonly(debugSnapshot),
      segmentationCanvas,
      segmentationInfo: readonly(segmentationInfo),
      setVisible: setDebugVisible,
    },
    preview: {
      revision: readonly(previewRevision),
      renderSource: previewStylizer.renderSource,
    },
    holdSeekPresentation: pipeline.holdSeekPresentation,
  }
}
