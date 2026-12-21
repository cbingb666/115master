import type { ThumbnailPreview, ThumbnailRequest } from '@115master/player-features'
import type { PlaybackCore, SeekResult, VideoSource } from '@115master/player-session'
import type { TimelinePreviewHandle } from '@115master/player-ui'
import type { EffectScope, PropType } from 'vue'
import { useProgressBar } from '@115master/player-features'
import { ProgressTrack, TimelinePreview, TimelineSlider } from '@115master/player-ui'
import { format } from '@115master/utils'
import { useEventListener } from '@vueuse/core'
import { computed, defineComponent, effectScope, onBeforeUnmount, shallowRef, watch } from 'vue'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { usePlaybackThumbnails } from '@/hooks/videoThumbnails/usePlaybackThumbnails'
import { loadVideoThumbnailSources } from '@/pages/video/data/useVideoSource'
import { appLogger } from '@/utils/logger'

interface ThumbnailSampler {
  scope: EffectScope
  controller: AbortController
  thumbnails: ReturnType<typeof usePlaybackThumbnails>
  initialized: Promise<void>
}

export default defineComponent({
  name: 'FileItemVideoPreviewTimeline',
  props: {
    gallery: Boolean,
    pickCode: { type: String, required: true },
    filename: { type: String, required: true },
    previewHost: Object as PropType<HTMLElement>,
    duration: { type: Number, required: true },
    core: Object as PropType<PlaybackCore>,
    sources: Array as PropType<VideoSource[]>,
    entryPointer: Object as PropType<PointerEvent>,
    onSeek: { type: Function as PropType<(seconds: number) => Promise<SeekResult>>, required: true },
  },
  emits: {
    dragEnd: (_event: PointerEvent) => true,
    positionPendingChange: (_pending: boolean) => true,
  },
  setup(props, { emit }) {
    const supportsFrames = typeof VideoDecoder === 'function' && typeof createImageBitmap === 'function'
    const preferences = usePlayerPreferences()
    const preview = shallowRef<TimelinePreviewHandle | null>(null)
    let observation: ThumbnailPreview = { kind: 'leave' }
    let sampler: ThumbnailSampler | undefined

    function disposeSampler() {
      sampler?.controller.abort()
      sampler?.scope.stop()
      sampler = undefined
    }

    function observe(next: ThumbnailPreview) {
      observation = next
      if (next.kind === 'leave' && !sampler?.thumbnails.isInited.value)
        disposeSampler()
      else
        sampler?.thumbnails.observePreview(props.pickCode, next)
    }

    function prepareSampler() {
      const scope = effectScope(true)
      const controller = new AbortController()
      return scope.run(() => {
        const { pickCode } = props
        const thumbnails = usePlaybackThumbnails()
        const initialized = (async () => {
          const readySources = props.sources?.filter(source => source.type === 'hls')
          const sources = readySources?.length ? readySources : await loadVideoThumbnailSources(pickCode, controller.signal)
          if (controller.signal.aborted || !sources.length)
            return
          const pending = thumbnails.initialize(pickCode, sources)
          thumbnails.observePreview(pickCode, observation)
          await pending
        })()
        return { scope, controller, thumbnails, initialized }
      })
    }

    const request: ThumbnailRequest = async (options) => {
      if (options.signal?.aborted || observation.kind === 'leave')
        return
      if (options.type === 'Cache' && sampler?.thumbnails.isInited.value)
        return sampler?.thumbnails.onThumbnailRequest({ ...options, id: props.pickCode })
      if (options.type === 'Cache')
        return
      const active = sampler ??= prepareSampler()
      if (!active)
        return
      await active.initialized
      if (options.signal?.aborted || sampler !== active)
        return
      return active.thumbnails.onThumbnailRequest({ ...options, id: props.pickCode })
    }

    const timeline = useProgressBar({
      playerCore: shallowRef({
        get currentTime() { return props.core?.currentTime ?? 0 },
        get duration() { return props.duration },
        get paused() { return props.core?.paused ?? true },
        pause: () => props.core?.pause() ?? Promise.resolve(),
        play: () => props.core?.play() ?? Promise.resolve(),
        seek: seconds => props.onSeek(seconds),
        getRenderElement: () => props.core?.getRenderElement() ?? null,
      }),
      getThumbnailPreview: () => supportsFrames ? observe : undefined,
      onDragEnd: event => emit('dragEnd', event),
    })
    const previewVisible = computed(() => timeline.isPreviewVisible.value || timeline.isDragging.value)
    const previewPosition = computed(() => timeline.isDragging.value ? timeline.dragProgress.value : timeline.previewProgress.value)
    const hoverPreview = computed(() => previewVisible.value && !timeline.isPositionPending.value)
    const fraction = computed(() => Math.min(1, (hoverPreview.value ? previewPosition.value : timeline.displayedProgress.value) / 100))

    useEventListener(timeline.progressBarWrapperRef, 'touchmove', (event) => {
      if (timeline.isDragging.value && event.touches.length === 1 && event.cancelable)
        event.preventDefault()
    }, { passive: false })
    watch(preview, timeline.setThumbnailRef, { flush: 'sync' })
    watch(timeline.isPositionPending, pending => emit('positionPendingChange', pending), { flush: 'sync' })
    watch([() => props.entryPointer, timeline.progressBarWrapperRef], ([entry, element]) => {
      if (entry && element && !timeline.isInProgressBar.value)
        timeline.handleBarWrapperPointerEnter(entry)
    }, { flush: 'post', immediate: true })
    onBeforeUnmount(disposeSampler)

    function keyboardSeek(seconds: number) {
      timeline.handleBarWrapperPointerLeave()
      void props.onSeek(seconds).catch(error => appLogger.warn('视频快览跳转失败', error))
      void props.core?.play().catch(error => appLogger.warn('恢复视频快览失败', error))
    }

    return () => (
      <>
        <span aria-hidden="true" class="pointer-events-none absolute inset-0 bg-linear-to-t from-black/50" />
        <TimelineSlider
          class="absolute inset-0 size-full outline-none"
          progressBar={timeline}
          label={`快览进度：${props.filename}`}
          enabled
          capturePointer
          seekSeconds={preferences.value.seekSeconds}
          valueText={(elapsed, duration) => `${format.durationFromSeconds(elapsed)} / ${format.durationFromSeconds(duration)}`}
          onSeek={keyboardSeek}
        >
          <span
            aria-hidden="true"
            class={[
              'pointer-events-none absolute inset-x-0 group-has-[:focus-visible]/seek:outline-2 group-has-[:focus-visible]/seek:outline-offset-1 group-has-[:focus-visible]/seek:outline-current',
              previewVisible.value ? 'h-1' : 'h-0.5 group-has-[:focus-visible]/seek:h-1',
              props.gallery
                ? 'bottom-(--gallery-cover-radius)'
                : ['rounded-full', previewVisible.value ? 'bottom-2' : 'bottom-0 group-has-[:focus-visible]/seek:bottom-2'],
            ]}
          >
            <ProgressTrack layout={props.gallery ? 'gallery' : 'card'} fraction={fraction.value} pending={timeline.isPositionPending.value || hoverPreview.value} />
          </span>
        </TimelineSlider>
        {!previewVisible.value && (
          <span
            aria-hidden="true"
            class={[
              'ui-surface-overlay rounded-field pointer-events-none absolute right-2 px-1.5 py-0.5 text-xs leading-tight tabular-nums',
              props.gallery ? 'bottom-[calc(var(--gallery-cover-radius)+0.5rem)]' : 'bottom-2',
            ]}
          >
            {format.durationFromSeconds(Math.ceil(Math.max(0, props.duration - (props.core?.currentTime ?? 0))))}
          </span>
        )}
        {(previewVisible.value || timeline.isSeeking.value) && (
          <TimelinePreview
            ref={preview}
            hoverInViewport
            previewHost={props.previewHost}
            progressBar={timeline}
            visible={previewVisible.value}
            position={previewPosition.value}
            time={timeline.previewTime.value}
            progressBarWidth={timeline.progressBarWidth.value}
            request={supportsFrames ? request : undefined}
          />
        )}
      </>
    )
  },
})
