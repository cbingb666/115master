import type { SubtitlePreviewCue } from '@115master/player-features'
import type { CSSProperties } from 'vue'
import type { TimelinePreviewHandle } from './TimelinePreview'
import { decodeSubtitleText, parseSubtitlePreview } from '@115master/player-features'
import { time as timeUtils } from '@115master/utils'
import { computed, defineComponent, shallowRef, watch } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import { TimelinePreview, timelinePreviewPositionProps } from './TimelinePreview'

export default defineComponent({
  props: timelinePreviewPositionProps,
  setup(props, { expose }) {
    const { rootProps, source, refs, progressBar, subtitles, videoColor, transform, zoom, pictureInPicture } = usePlayerContext()
    const preview = shallowRef<TimelinePreviewHandle>()
    const root = refs.rootRef
    const zoomedPreview = computed(() => {
      if (!rootProps.onThumbnailRequest || pictureInPicture.isPip.value)
        return
      const { scale, x, y } = zoom.view.value
      const geometry = transform.geometry.value
      if (scale <= 1 || !geometry)
        return

      const { viewportWidth, viewportHeight, fittedWidth, fittedHeight } = geometry
      const rotation = transform.rotate.value
      const sideways = Math.abs(rotation) % 180 === 90
      const scaleX = transform.flipX.value ? -scale : scale
      const scaleY = transform.flipY.value ? -scale : scale
      const frameStyle: CSSProperties = {
        position: 'absolute',
        left: `${50 + x / viewportWidth * 100}%`,
        top: `${50 + y / viewportHeight * 100}%`,
        width: `${(sideways ? fittedHeight : fittedWidth) / viewportWidth * 100}%`,
        height: `${(sideways ? fittedWidth : fittedHeight) / viewportHeight * 100}%`,
        objectFit: 'fill',
        transform: `translate(-50%, -50%) rotate(${rotation}deg) scale(${scaleX}, ${scaleY})`,
      }
      return { frameStyle, viewportWidth, viewportHeight }
    })
    const subtitleCues = shallowRef<SubtitlePreviewCue[]>([])
    watch(() => subtitles.current.value, async (current, _, onCleanup) => {
      subtitleCues.value = []
      if (!current?.raw)
        return
      let cancelled = false
      onCleanup(() => cancelled = true)
      try {
        const text = await (rootProps?.decodeSubtitleText ?? decodeSubtitleText)(current.raw)
        if (!cancelled)
          subtitleCues.value = parseSubtitlePreview(text, current.format)
      }
      catch {}
    }, { immediate: true })
    function getSubtitleText(time: number) {
      const subtitleTime = timeUtils.secondsToMilliseconds(time - subtitles.delay.value)
      const matches = subtitleCues.value.filter(cue => timeUtils.secondsToMilliseconds(cue.startSeconds) <= subtitleTime && subtitleTime < timeUtils.secondsToMilliseconds(cue.endSeconds))
      const authoredFormat = ['ass', 'ssa'].includes(subtitles.current.value?.format.trim().toLowerCase() ?? '')
      return (authoredFormat ? matches : matches.slice(0, 1)).map(cue => cue.text).join(' ').replace(/\s+/g, ' ').trim()
    }

    expose({
      getCurrentFrameTime: () => preview.value?.getCurrentFrameTime() ?? null,
      get videoPreviewVisible() {
        return preview.value?.videoPreviewVisible ?? false
      },
    })

    return () => (
      <TimelinePreview
        {...props}
        ref={preview}
        progressBar={progressBar}
        viewport={root.value}
        previewHost={root.value?.querySelector<HTMLElement>('[data-app-player-scrub-preview-host]')}
        sources={source.list.value}
        request={rootProps.onThumbnailRequest}
        colorPreview={videoColor?.preview}
        zoomedPreview={zoomedPreview.value}
        getCaption={getSubtitleText}
      />
    )
  },
})
