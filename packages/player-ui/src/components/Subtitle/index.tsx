import { decodeSubtitleText, DEFAULT_SUBTITLE_APPEARANCE, normalizeAss, parseAssSubtitle, parseSubtitlePreview, splitAssSubtitleForPlayback } from '@115master/player-features'
import { time as timeUtils } from '@115master/utils'
import { computed, defineAsyncComponent, defineComponent, shallowRef, Teleport, watch } from 'vue'
import { EVENTS } from '../../events'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import SubtitleText from './SubtitleText'

const AssSubtitle = defineAsyncComponent(() => import('./AssSubtitle'))

export default defineComponent({
  setup() {
    const { subtitles, cssVar, transform, playerCore, logger, rootProps, eventMitt, progressBar, pictureInPicture } = usePlayerContext()
    const safeAreaBottom = computed(() => cssVar.safeAreaBottom.value)
    const appearance = computed(() => (rootProps.subtitleAppearance?.unifiedStyle ?? DEFAULT_SUBTITLE_APPEARANCE.unifiedStyle) ? (rootProps.subtitleAppearance ?? DEFAULT_SUBTITLE_APPEARANCE) : DEFAULT_SUBTITLE_APPEARANCE)
    const position = computed(() => appearance.value.position)
    const fontSize = computed(() => `${transform.mediaFrameSize.value.height * 0.044 * appearance.value.size / 100}px`)
    const loaded = shallowRef<{ id: string, format: string, text: string } | null>(null)

    function openTimeline() {
      const current = subtitles.current.value
      if (!current)
        return
      subtitles.openPreview(current)
      eventMitt.emit(EVENTS.OPEN_CURRENT_SUBTITLE_TIMELINE, undefined)
    }

    function reportAssError(error: unknown) {
      if (loaded.value)
        subtitles.reportRenderError?.(loaded.value.id, error)
    }

    const authoredFormat = computed(() => !!loaded.value && ['ass', 'ssa'].includes(loaded.value.format))
    const usesOriginalStyle = computed(() => authoredFormat.value && !(rootProps.subtitleAppearance?.unifiedStyle ?? DEFAULT_SUBTITLE_APPEARANCE.unifiedStyle))
    const subtitleHost = computed(() => pictureInPicture?.mode.value === 'document' ? pictureInPicture.subtitleHost.value : null)
    const splitAss = computed(() => loaded.value && authoredFormat.value ? splitAssSubtitleForPlayback(loaded.value.text) : null)
    const authoredContent = computed(() => {
      if (!loaded.value || !authoredFormat.value || subtitleHost.value)
        return null
      return usesOriginalStyle.value ? normalizeAss(loaded.value.text) : splitAss.value?.positioned
    })
    const pipFontSize = computed(() => {
      const { height, width } = transform.mediaFrameSize.value
      const ratio = pictureInPicture?.videoAspectRatio?.value
      const effectiveHeight = width > 0 && height > 0 && ratio
        ? Math.min(height, width / ratio)
        : width > 0 && height > 0
          ? Math.min(height, width * 0.65)
          : height
      return Math.min(24, Math.max(12, Math.round(effectiveHeight * 0.052 * appearance.value.size / 100)))
    })
    const cues = computed(() => {
      if (!loaded.value || (usesOriginalStyle.value && !subtitleHost.value))
        return []
      if (authoredFormat.value) {
        const seen = new Set<string>()
        const assCues = subtitleHost.value ? parseAssSubtitle(loaded.value.text) : splitAss.value?.cues ?? []
        return assCues.filter((cue) => {
          if (!cue.text)
            return false
          /** 只合并时间与正文完全相同的特效层，不删除不同时间的重复对白。 */
          const key = JSON.stringify([cue.start, cue.end, cue.text])
          if (seen.has(key))
            return false
          seen.add(key)
          return true
        })
      }

      return parseSubtitlePreview(loaded.value.text, loaded.value.format)
        .map(cue => ({ start: cue.startSeconds, end: cue.endSeconds, text: cue.text }))
    })

    const currentText = computed(() => {
      const time = playerCore.value?.currentTime
      if (time === undefined)
        return ''
      const subtitleTime = timeUtils.secondsToMilliseconds(time - subtitles.delay.value)
      if (!authoredFormat.value)
        return cues.value.find(cue => timeUtils.secondsToMilliseconds(cue.start) <= subtitleTime && subtitleTime < timeUtils.secondsToMilliseconds(cue.end))?.text ?? ''
      return cues.value.filter(cue => timeUtils.secondsToMilliseconds(cue.start) <= subtitleTime && subtitleTime < timeUtils.secondsToMilliseconds(cue.end)).map(cue => cue.text).join('\n')
    })

    watch([
      () => subtitles.current.value?.id,
      () => subtitles.current.value?.format,
      () => subtitles.current.value?.raw,
      () => subtitles.current.value?.url,
    ], async (_, _previous, onCleanup) => {
      const current = subtitles.current.value
      loaded.value = null
      if (!current)
        return

      const controller = new AbortController()
      onCleanup(() => controller.abort())

      try {
        const format = current.format.trim().toLowerCase()
        if (!['srt', 'vtt', 'ass', 'ssa'].includes(format))
          throw new Error('不支持这种字幕格式')

        let raw = current.raw
        if (!raw && current.url) {
          const response = await fetch(current.url, { signal: controller.signal })
          if (!response.ok)
            throw new Error(`字幕下载失败: HTTP ${response.status}`)
          raw = new Blob([await response.arrayBuffer()], { type: response.headers.get('content-type') ?? '' })
        }
        const text = raw ? await (subtitles.readText ?? rootProps?.decodeSubtitleText ?? decodeSubtitleText)(raw) : undefined
        if (!controller.signal.aborted && text)
          loaded.value = { id: current.id, format, text }
      }
      catch (error) {
        if (!controller.signal.aborted) {
          logger.error('加载字幕失败')
          subtitles.reportRenderError?.(current.id, error)
        }
      }
    }, { immediate: true })
    function renderDocumentSubtitle(host: HTMLDivElement) {
      return (
        <Teleport to={host}>
          {currentText.value && (
            <div
              class="absolute inset-x-0 mx-auto max-w-[92%] text-center whitespace-pre-wrap transition-[bottom] duration-200 ease-[var(--ui-ease-exit)] motion-reduce:transition-none [html:has([data-app-player-seek-hint])_&]:duration-0"
              style={{
                fontSize: `${pipFontSize.value}px`,
                bottom: 'calc(clamp(6px, 4%, 14px) + max(var(--x-player-pip-controls-offset, 0px), var(--x-player-pip-seek-hint-offset, 0px)))',
              }}
            >
              <SubtitleText text={currentText.value} appearance={appearance.value} class="inline-block rounded-lg px-[0.3em] py-[0.05em]" />
            </div>
          )}
        </Teleport>
      )
    }

    return () => subtitleHost.value
      ? renderDocumentSubtitle(subtitleHost.value)
      : (
          <div v-show={!progressBar.isDragging.value && !progressBar.isSeeking.value} class="pointer-events-none absolute inset-0">
            {authoredContent.value && <AssSubtitle content={authoredContent.value} onError={reportAssError} />}
            {currentText.value
              ? (
                  <button
                    type="button"
                    class="pointer-events-auto absolute left-1/2 mx-auto max-w-[80%] cursor-pointer rounded-xl px-6 text-center whitespace-pre-wrap text-white transition-transform duration-200 ease-[var(--ui-ease-move)] hover:underline focus-visible:outline-2 focus-visible:outline-white motion-reduce:transition-none"
                    style={{ fontSize: fontSize.value, bottom: `${position.value}px`, transform: `translate(-50%, calc(0px - ${safeAreaBottom.value}))` }}
                    aria-label="查看字幕时间轴"
                    title="查看字幕时间轴"
                    onClick={(event) => {
                      event.stopPropagation()
                      openTimeline()
                    }}
                    onDblclick={event => event.stopPropagation()}
                    onKeydown={event => event.stopPropagation()}
                    onKeyup={event => event.stopPropagation()}
                  >
                    <SubtitleText text={currentText.value} appearance={appearance.value} class="relative inline-block rounded-lg px-[0.3em] py-[0.05em]" />
                  </button>
                )
              : null}
          </div>
        )
  },
})
