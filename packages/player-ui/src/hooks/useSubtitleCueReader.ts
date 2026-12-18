import type { CaptureSubtitleSample, Subtitle, SubtitleAppearance } from '@115master/player-features'
import type { Ref } from 'vue'
import {
  decodeSubtitleText,
  DEFAULT_SUBTITLE_APPEARANCE,
  parseAssSubtitle,
  parseSubtitlePreview,
} from '@115master/player-features'
import { time as timeUtils } from '@115master/utils'
import { shallowRef, watch } from 'vue'

interface ParsedCue {
  readonly start: number
  readonly end: number
  readonly text: string
}

export interface SubtitleCueReaderOptions {
  readonly current: Readonly<Ref<Subtitle | null>>
  readonly delay: Readonly<Ref<number>>
  readonly readText?: (raw: Blob) => Promise<string>
  readonly decodeSubtitleText?: (raw: Blob) => Promise<string>
  readonly subtitleAppearance: () => SubtitleAppearance | undefined
}

/** 维护当前字幕的解析台词索引，供截图与 GIF 帧按时间点同步读取。 */
export function useSubtitleCueReader(options: SubtitleCueReaderOptions) {
  const cues = shallowRef<readonly ParsedCue[]>([])
  const authoredFormat = shallowRef(false)

  watch(
    [
      () => options.current.value?.id,
      () => options.current.value?.format,
      () => options.current.value?.raw,
      () => options.current.value?.url,
    ],
    async (_, _previous, onCleanup) => {
      cues.value = []
      authoredFormat.value = false
      const current = options.current.value
      if (!current)
        return

      const controller = new AbortController()
      onCleanup(() => controller.abort())

      try {
        const format = current.format.trim().toLowerCase()
        if (!['srt', 'vtt', 'ass', 'ssa'].includes(format))
          return
        let raw = current.raw
        if (!raw && current.url) {
          const response = await fetch(current.url, { signal: controller.signal })
          if (!response.ok)
            return
          raw = new Blob([await response.arrayBuffer()], { type: response.headers.get('content-type') ?? '' })
        }
        if (!raw || controller.signal.aborted)
          return
        const text = await (options.readText ?? options.decodeSubtitleText ?? decodeSubtitleText)(raw)
        if (controller.signal.aborted || !text)
          return

        const isAss = format === 'ass' || format === 'ssa'
        authoredFormat.value = isAss
        if (isAss) {
          const seen = new Set<string>()
          cues.value = parseAssSubtitle(text).filter((cue) => {
            if (!cue.text)
              return false
            const key = JSON.stringify([cue.start, cue.end, cue.text])
            if (seen.has(key))
              return false
            seen.add(key)
            return true
          })
        }
        else {
          cues.value = parseSubtitlePreview(text, format)
            .map(cue => ({ start: cue.startSeconds, end: cue.endSeconds, text: cue.text }))
        }
      }
      catch {}
    },
    { immediate: true },
  )

  function getSubtitleAtTime(time: number): CaptureSubtitleSample | null {
    if (!options.current.value || !cues.value.length || !Number.isFinite(time))
      return null

    const subtitleMs = timeUtils.secondsToMilliseconds(time - options.delay.value)
    const isAss = authoredFormat.value
    const unified = options.subtitleAppearance()?.unifiedStyle ?? DEFAULT_SUBTITLE_APPEARANCE.unifiedStyle
    const isOriginalAss = isAss && !unified

    if (!isAss) {
      const match = cues.value.find(cue =>
        timeUtils.secondsToMilliseconds(cue.start) <= subtitleMs
        && subtitleMs < timeUtils.secondsToMilliseconds(cue.end),
      )
      return match?.text ? { text: match.text, isOriginalAss: false } : null
    }

    const text = cues.value
      .filter(cue =>
        timeUtils.secondsToMilliseconds(cue.start) <= subtitleMs
        && subtitleMs < timeUtils.secondsToMilliseconds(cue.end),
      )
      .map(cue => cue.text)
      .join('\n')
      .trim()

    return text ? { text, isOriginalAss } : null
  }

  return {
    getSubtitleAtTime,
  }
}
