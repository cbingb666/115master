import type { ThumbnailPreview, ThumbnailRequest } from '@115master/player-features'
import type { PlaybackCore, SeekResult, VideoSource } from '@115master/player-session'
import type { TimelinePreviewHandle } from '@115master/player-ui'
import type { EffectScope, PropType } from 'vue'
import { useProgressBar } from '@115master/player-features'
import { TimelinePreview } from '@115master/player-ui'
import { format } from '@115master/utils'
import { computed, defineComponent, effectScope, onBeforeUnmount, shallowRef, watch } from 'vue'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { useVideoThumbnails } from '@/hooks/videoThumbnails/useVideoThumbnails'

const THUMBNAIL_PROFILE = { maxWidth: 640, maxHeight: 360, cacheBytes: 8 * 1024 * 1024 }

interface ThumbnailSampler {
  scope: EffectScope
  thumbnails: ReturnType<typeof useVideoThumbnails>
  initialized: Promise<void>
  attempt: number
}

export default defineComponent({
  name: 'FileItemVideoPreviewTimeline',
  props: {
    pickCode: { type: String, required: true },
    filename: { type: String, required: true },
    viewport: { type: Object as PropType<HTMLElement>, required: true },
    previewHost: { type: Object as PropType<HTMLElement>, required: true },
    previewControls: { type: Object as PropType<HTMLElement>, required: true },
    core: { type: Object as PropType<PlaybackCore>, required: true },
    signal: { type: Object as PropType<AbortSignal>, required: true },
    sources: { type: Array as PropType<VideoSource[]>, required: true },
  },
  emits: {
    dragEnd: (_event: PointerEvent) => true,
    dragging: (_dragging: boolean) => true,
    positionChosen: () => true,
  },
  setup(props, { emit }) {
    const { signal, pickCode } = props
    const previewControls = Array.from(props.previewControls.querySelectorAll<HTMLButtonElement>(':scope > button'))
    const supportsFrames = typeof VideoDecoder === 'function' && typeof createImageBitmap === 'function'
      && props.sources.some(source => source.type === 'hls')
    const preferences = usePlayerPreferences()
    const time = computed(() => props.core.currentTime)
    const preview = shallowRef<TimelinePreviewHandle | null>(null)
    let observation: ThumbnailPreview = { kind: 'leave' }
    let previewAttempt = 0
    let sampler: ThumbnailSampler | undefined

    async function play() {
      if (!signal.aborted)
        await props.core.play()
    }

    function seek(seconds: number): Promise<SeekResult> {
      if (signal.aborted)
        return Promise.resolve('cancelled')

      emit('positionChosen')
      return props.core.seek(seconds)
    }

    function observe(next: ThumbnailPreview) {
      if (next.kind === 'observe' && observation.kind === 'leave')
        previewAttempt++
      observation = next
      sampler?.thumbnails.observePreview(pickCode, next)
    }

    function prepareSampler() {
      const scope = effectScope(true)
      return scope.run(() => {
        const thumbnails = useVideoThumbnails({ profile: THUMBNAIL_PROFILE, bufferConcurrency: 1, finishPrefetchOnMove: true })
        const initialized = thumbnails.initialize(pickCode, props.sources, preferences.value.thumbnailsSamplingInterval)
        thumbnails.observePreview(pickCode, observation)
        return { scope, thumbnails, attempt: previewAttempt, initialized }
      })
    }

    const request: ThumbnailRequest = async (options) => {
      if (options.signal?.aborted || signal.aborted)
        return
      if (options.type === 'Cache') {
        if (sampler?.thumbnails.isInited.value)
          return sampler.thumbnails.onThumbnailRequest({ ...options, id: pickCode })
        return
      }
      let active = sampler ??= prepareSampler()
      if (!active)
        return
      await active.initialized
      if (options.signal?.aborted || signal.aborted || sampler !== active)
        return
      if (!active.thumbnails.isInited.value && active.attempt !== previewAttempt) {
        active.scope.stop()
        active = sampler = prepareSampler()
        if (!active)
          return
        await active.initialized
      }
      return active.thumbnails.onThumbnailRequest({ ...options, id: pickCode })
    }

    function disposeSampler() {
      sampler?.scope.stop()
      sampler = undefined
    }

    const timeline = useProgressBar({
      playerCore: shallowRef({
        get currentTime() { return time.value },
        get duration() { return props.core.duration },
        get paused() { return props.core.paused },
        pause: () => props.core.pause(),
        play,
        seek,
        getRenderElement: () => signal.aborted ? null : props.core.getRenderElement(),
      }),
      getThumbnailPreview: () => supportsFrames ? observe : undefined,
      setDragging: (dragging) => {
        if (dragging)
          previewAttempt++
        emit('dragging', dragging)
      },
      onDragEnd: (event) => {
        if (!timeline.isInProgressBar.value || event.type !== 'pointerup')
          observe({ kind: 'leave' })
        emit('dragEnd', event)
      },
    })
    const displayedTime = computed(() => timeline.isDragging.value || timeline.isSeeking.value
      ? timeline.dragProgress.value / 100 * props.core.duration
      : time.value)

    watch(preview, timeline.setThumbnailRef, { flush: 'sync' })
    signal.addEventListener('abort', disposeSampler, { once: true })
    onBeforeUnmount(() => {
      signal.removeEventListener('abort', disposeSampler)
      disposeSampler()
    })

    function pointerDown(event: PointerEvent) {
      if (event.button !== 0 || !event.isPrimary || timeline.isDragging.value || !(event.currentTarget instanceof HTMLInputElement))
        return
      event.preventDefault()
      event.currentTarget.focus({ preventScroll: true })
      event.currentTarget.setPointerCapture(event.pointerId)
      timeline.handleBarWrapperPointerDown(event)
    }

    function keyboardSeek(event: Event) {
      if (!timeline.isDragging.value && event.currentTarget instanceof HTMLInputElement) {
        void seek(event.currentTarget.valueAsNumber).catch(() => {})
        void play().catch(() => {})
      }
    }

    return () => {
      const dragging = timeline.isDragging.value
      const previewVisible = timeline.isPreviewVisible.value || dragging
      const fraction = Math.min(1, displayedTime.value / props.core.duration)
      return (
        <span class="group/seek pointer-events-auto absolute inset-x-0 bottom-0 h-7 touch-none text-white pointer-coarse:h-9">
          <span aria-hidden="true" class="pointer-events-none absolute inset-0 bg-linear-to-t from-black/50" />
          <span
            aria-hidden="true"
            class={[
              'pointer-events-none absolute inset-x-0 rounded-full bg-white/35',
              previewVisible
                ? 'bottom-2 h-1'
                : 'bottom-0 h-0.5 group-has-[:focus-visible]/seek:bottom-2 group-has-[:focus-visible]/seek:h-1',
            ]}
          >
            <span class="bg-primary absolute inset-0 origin-left rounded-[inherit]" style={{ transform: `scaleX(${fraction})` }} />
            <span
              class={[
                'absolute top-1/2 size-2.5 -translate-1/2 rounded-full bg-current',
                'group-has-[:focus-visible]/seek:outline-2 group-has-[:focus-visible]/seek:outline-offset-1 group-has-[:focus-visible]/seek:outline-current',
                !previewVisible && 'invisible group-has-[:focus-visible]/seek:visible',
              ]}
              style={{ left: `clamp(0.5rem, ${fraction * 100}%, 100% - 0.5rem)` }}
            />
          </span>
          {!previewVisible && (
            <span aria-hidden="true" class="ui-surface-overlay rounded-field pointer-events-none absolute right-2 bottom-2 px-1.5 py-0.5 text-xs leading-tight tabular-nums">
              {format.durationFromSeconds(Math.ceil(Math.max(0, props.core.duration - time.value)))}
            </span>
          )}
          <input
            ref={timeline.progressBarWrapperRef}
            type="range"
            class="absolute inset-0 size-full cursor-pointer touch-none opacity-0"
            aria-label={`快览进度：${props.filename}`}
            aria-valuetext={`${format.durationFromSeconds(displayedTime.value)} / ${format.durationFromSeconds(props.core.duration)}`}
            min={0}
            max={props.core.duration}
            step="any"
            value={displayedTime.value}
            onInput={keyboardSeek}
            onPointerdown={pointerDown}
            onPointerenter={(event) => {
              if (!event.buttons || timeline.isDragging.value)
                timeline.handleBarWrapperPointerEnter(event)
            }}
            onPointermove={timeline.handleBarWrapperPointerMove}
            onPointerleave={timeline.handleBarWrapperPointerLeave}
            onLostpointercapture={timeline.cancelDrag}
          />
          <TimelinePreview
            ref={preview}
            compact
            avoid={previewControls}
            viewport={props.viewport}
            previewHost={props.previewHost}
            progressBar={timeline}
            visible={previewVisible}
            position={dragging ? timeline.dragProgress.value : timeline.previewProgress.value}
            time={timeline.previewTime.value}
            progressBarWidth={timeline.progressBarWidth.value}
            request={supportsFrames ? request : undefined}
          />
        </span>
      )
    }
  },
})
