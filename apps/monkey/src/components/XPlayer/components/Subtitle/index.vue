<template>
  <div class="pointer-events-none absolute inset-0">
    <AssSubtitle v-if="loaded && ['ass', 'ssa'].includes(loaded.format)" :content="loaded.text" @error="reportAssError" />
    <SubtitleText
      v-else-if="currentSubtitle"
      :text="currentSubtitle.text.replace(/<[^>]*>?/g, '')"
      :appearance="rootProps.subtitleAppearance"
      :class="styles.content"
      :style="{
        fontSize,
        bottom: `${position}px`,
        transform: `translate(-50%, calc(0px - ${safeAreaBottom}))`,
      }"
    />
  </div>
</template>

<script setup lang="ts">
import { subtitle } from '@115master/utils'
import { useElementBounding } from '@vueuse/core'
import { computed, shallowRef, watch } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { clsx } from '@/utils/clsx'
import { convertToUtf8Blob } from '@/utils/encoding'
import AssSubtitle from './AssSubtitle.vue'
import SubtitleText from './SubtitleText.vue'

const styles = clsx({
  content: [
    'absolute left-1/2 mx-auto max-w-[80%] px-6',
    'text-center whitespace-pre-wrap text-white',
    'transition-transform duration-200 ease-[var(--ui-ease-move)]',
    'rounded-xl',
  ],
})

const { subtitles, cssVar, refs, playerCore, logger, rootProps } = usePlayerContext()
const safeAreaBottom = computed(() => cssVar.safeAreaBottom.value)
const playerElementBounding = useElementBounding(refs.playerElementRef)
const position = computed(() => rootProps.subtitleAppearance?.position ?? 24)
const fontSize = computed(() => `${playerElementBounding.height.value * 0.044 * (rootProps.subtitleAppearance?.size ?? 100) / 100}px`)
const loaded = shallowRef<{ id: string, format: string, text: string } | null>(null)

function reportAssError(error: unknown) {
  if (loaded.value)
    subtitles.reportRenderError?.(loaded.value.id, error)
}

function timeToSeconds(time: string) {
  return time.split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0)
}

const cues = computed(() => {
  if (!loaded.value || ['ass', 'ssa'].includes(loaded.value.format))
    return []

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

const currentSubtitle = computed(() => {
  const time = playerCore.value?.currentTime
  const subtitleTime = time === undefined ? undefined : time - subtitles.delay.value
  return subtitleTime === undefined ? undefined : cues.value.find(cue => cue.start <= subtitleTime && subtitleTime < cue.end)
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
      logger.error('加载字幕失败:', error)
      subtitles.reportRenderError?.(current.id, error)
    }
  }
}, { immediate: true })
</script>
