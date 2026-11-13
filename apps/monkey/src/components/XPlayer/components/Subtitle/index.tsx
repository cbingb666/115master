import { subtitle } from '@115master/utils'
import { useElementBounding } from '@vueuse/core'
import { computed, defineComponent, shallowRef, watch } from 'vue'
import { EVENTS } from '@/components/XPlayer/events'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { DEFAULT_SUBTITLE_APPEARANCE } from '@/components/XPlayer/subtitleAppearance'
import { parseAssSubtitle } from '@/utils/ass'
import { clsx } from '@/utils/clsx'
import { convertToUtf8Blob } from '@/utils/encoding'
import { toSubtitleMilliseconds } from '@/utils/subtitleTime'
import AssSubtitle from './AssSubtitle'
import SubtitleText from './SubtitleText'

export default defineComponent({
  setup() {
    const styles = clsx({
      content: [
        'pointer-events-auto absolute left-1/2 mx-auto max-w-[80%] cursor-pointer px-6',
        'text-center whitespace-pre-wrap text-white',
        'transition-transform duration-200 ease-[var(--ui-ease-move)] motion-reduce:transition-none',
        'rounded-xl hover:underline focus-visible:outline-2 focus-visible:outline-white',
      ],
    })

    const { subtitles, cssVar, refs, playerCore, logger, rootProps, eventMitt } = usePlayerContext()
    const safeAreaBottom = computed(() => cssVar.safeAreaBottom.value)
    const playerElementBounding = useElementBounding(refs.playerElementRef)
    const appearance = computed(() => (rootProps.subtitleAppearance?.unifiedStyle ?? DEFAULT_SUBTITLE_APPEARANCE.unifiedStyle) ? (rootProps.subtitleAppearance ?? DEFAULT_SUBTITLE_APPEARANCE) : DEFAULT_SUBTITLE_APPEARANCE)
    const position = computed(() => appearance.value.position)
    const fontSize = computed(() => `${playerElementBounding.height.value * 0.044 * appearance.value.size / 100}px`)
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

    function timeToSeconds(time: string) {
      return time.split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0)
    }

    const authoredFormat = computed(() => !!loaded.value && ['ass', 'ssa'].includes(loaded.value.format))
    const usesOriginalStyle = computed(() => authoredFormat.value && !(rootProps.subtitleAppearance?.unifiedStyle ?? DEFAULT_SUBTITLE_APPEARANCE.unifiedStyle))
    const cues = computed(() => {
      if (!loaded.value || usesOriginalStyle.value)
        return []
      if (authoredFormat.value) {
        const seen = new Set<string>()
        return parseAssSubtitle(loaded.value.text).filter((cue) => {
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

      const text = loaded.value.format === 'srt'
        ? subtitle.srtToVtt(loaded.value.text)
        : loaded.value.text

      return text.replace(/\r\n?/g, '\n').split(/\n\s*\n/).flatMap((block) => {
        const lines = block.trim().split('\n')
        if (/^(?:WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0]))
          return []
        const index = lines.findIndex(line => line.includes('-->'))
        if (index < 0)
          return []
        const match = lines[index].match(/^(\S+)\s+-->\s+(\S+)/)
        if (!match)
          return []
        const start = timeToSeconds(match[1])
        const end = timeToSeconds(match[2])
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
          return []
        return [{ start, end, text: lines.slice(index + 1).join('\n') }]
      })
    })

    const currentText = computed(() => {
      const time = playerCore.value?.currentTime
      if (time === undefined)
        return ''
      const subtitleTime = toSubtitleMilliseconds(time - subtitles.delay.value)
      if (!authoredFormat.value)
        return cues.value.find(cue => toSubtitleMilliseconds(cue.start) <= subtitleTime && subtitleTime < toSubtitleMilliseconds(cue.end))?.text.replace(/<[^>]*>?/g, '') ?? ''
      return cues.value.filter(cue => toSubtitleMilliseconds(cue.start) <= subtitleTime && subtitleTime < toSubtitleMilliseconds(cue.end)).map(cue => cue.text).join('\n')
    })

    watch(() => subtitles.current.value, async (current, _, onCleanup) => {
      loaded.value = null
      if (!current)
        return

      const controller = new AbortController()
      onCleanup(() => controller.abort())

      try {
        const format = current.format.trim().toLowerCase()
        if (!['srt', 'vtt', 'ass', 'ssa'].includes(format))
          throw new Error('暂不支持这份字幕的格式')

        let raw = current.raw
        if (!raw && current.url) {
          const response = await fetch(current.url, { signal: controller.signal })
          if (!response.ok)
            throw new Error(`字幕下载失败: HTTP ${response.status}`)
          raw = convertToUtf8Blob(await response.arrayBuffer(), response.headers.get('content-type') ?? '')
        }
        const text = await raw?.text()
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
    return () => (
      <div class="pointer-events-none absolute inset-0">
        {loaded.value && usesOriginalStyle.value
          ? <AssSubtitle content={loaded.value.text} onError={reportAssError} />
          : currentText.value
            ? (
                <button
                  type="button"
                  class={styles.content}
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
                  <SubtitleText text={currentText.value} appearance={appearance.value} class="inline-block rounded-lg px-[0.3em] py-[0.05em]" />
                </button>
              )
            : null}
      </div>
    )
  },
})
