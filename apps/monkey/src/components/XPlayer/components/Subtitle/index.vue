<template>
  <div class="pointer-events-none absolute inset-0">
    <AssSubtitle v-if="loaded?.format === 'ass'" :content="loaded.text" />
    <div
      v-else-if="currentSubtitle"
      :class="styles.content"
      :style="{
        fontSize,
        transform: `translate(-50%, calc(0px - ${safeAreaBottom}))`,
      }"
    >
      {{ currentSubtitle.text.replace(/<[^>]*>?/g, '') }}
    </div>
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

const styles = clsx({
  content: [
    'absolute bottom-[3%] left-1/2 mx-auto max-w-[80%] px-6',
    'bg-black/60 text-center whitespace-pre-wrap text-white',
    'transition-transform duration-200 ease-[var(--ui-ease-move)]',
    'rounded-xl',
  ],
})

const { subtitles, cssVar, refs, playerCore, logger } = usePlayerContext()
const safeAreaBottom = computed(() => cssVar.safeAreaBottom.value)
const playerElementBounding = useElementBounding(refs.playerElementRef)
const fontSize = computed(() => `${playerElementBounding.height.value * 0.044}px`)
const loaded = shallowRef<{ format: string, text: string } | null>(null)

function timeToSeconds(time: string) {
  return time.split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0)
}

const cues = computed(() => {
  if (!loaded.value || loaded.value.format === 'ass')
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
  return time === undefined ? undefined : cues.value.find(cue => cue.start <= time && time < cue.end)
})

watch(() => subtitles.current.value, async (current, _, onCleanup) => {
  loaded.value = null
  if (!current)
    return

  const controller = new AbortController()
  onCleanup(() => controller.abort())

  try {
    const format = current.format.trim().toLowerCase()
    if (!['srt', 'vtt', 'ass'].includes(format)) {
      logger.warn('不支持的字幕格式:', current.format)
      return
    }

    let raw = current.raw
    if (!raw && current.url) {
      const response = await fetch(current.url, { signal: controller.signal })
      if (!response.ok)
        throw new Error(`字幕下载失败: HTTP ${response.status}`)
      raw = convertToUtf8Blob(await response.arrayBuffer(), response.headers.get('content-type') ?? '')
    }
    const text = await raw?.text()
    if (!controller.signal.aborted && text)
      loaded.value = { format, text }
  }
  catch (error) {
    if (!controller.signal.aborted)
      logger.error('加载字幕失败:', error)
  }
}, { immediate: true })
</script>
