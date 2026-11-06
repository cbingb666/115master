<template>
  <aside
    class="ui-surface-panel flex h-full min-h-0 w-full flex-col overflow-hidden rounded-[inherit]"
    aria-label="字幕预览"
    @keydown.esc.stop.prevent="$emit('close')"
    @keyup.esc.stop
  >
    <SubtitlePanelHeader
      ref="header"
      :title="canApply ? '字幕内容' : '字幕预览'"
      :close-label="canReturn ? '关闭字幕内容面板' : '关闭字幕预览'"
      :can-return="canReturn"
      :back-label="backLabel"
      @back="$emit('back')"
      @close="$emit('close')"
    >
      <template #actions>
        <slot name="actions" />
      </template>
    </SubtitlePanelHeader>

    <div class="flex shrink-0 flex-col gap-1.5 px-4 pt-3 pb-1">
      <label v-if="canApply" :for="`${id}-subtitle`" class="sr-only">正在查看</label>
      <select :id="`${id}-subtitle`" class="app-field-soft select select-sm w-full appearance-none" aria-label="选择要预览的字幕" :title="item?.label" :value="previewId" @change="selectSubtitle">
        <option v-for="subtitle in items" :key="subtitle.id" :value="subtitle.id">
          {{ subtitle.label }}
        </option>
      </select>
      <div class="ui-text-muted flex min-h-4 items-center justify-between gap-3 text-xs">
        <p v-if="item" class="min-w-0 truncate">
          {{ item.format.toUpperCase() }}<template v-if="item.source">
            · {{ subtitleSourceLabel(item.source) }}
          </template>
        </p>
        <span v-if="cues.length" class="shrink-0 tabular-nums">共 {{ cues.length }} 段字幕</span>
      </div>
      <p v-if="canApply" class="ui-text-muted line-clamp-2 text-xs [overflow-wrap:anywhere]" role="status" aria-label="播放使用的字幕" :title="currentLabel">
        播放使用：{{ currentLabel }}
      </p>
    </div>
    <SubtitleTabs v-model="mode" :items="views" label="字幕显示方式" :id-prefix="id" />

    <div :id="`${id}-content`" ref="content" :class="scrollbar('sm')" class="min-h-0 flex-1 overflow-auto overscroll-contain px-4 py-1" :aria-busy="loading" :aria-labelledby="`${id}-${mode}-tab`" role="tabpanel" tabindex="0">
      <div v-if="loading" role="status" class="ui-text-muted flex h-full min-h-24 flex-col items-center justify-center gap-3 py-8 text-sm">
        <span class="loading loading-spinner loading-sm" aria-hidden="true" />
        字幕加载中…
      </div>
      <StatusFeedback v-else-if="error" status="error" :message="error" size="sm" class="h-full min-h-24 py-8 [overflow-wrap:anywhere]" retry-label="重试" :on-retry="reload" />
      <Empty v-else-if="!text.trim()" description="字幕没有内容" size="sm" class="h-full min-h-24 py-8" role="status">
        <template #icon>
          <Icon :name="I.SUBTITLES" aria-hidden="true" />
        </template>
      </Empty>
      <ol v-else-if="mode === 'cues'" class="divide-base-content/10 -mx-2 divide-y">
        <li v-for="(cue, index) in cues" :key="index" class="relative">
          <component
            :is="canSeek ? 'button' : 'div'"
            :type="canSeek ? 'button' : undefined"
            class="block w-full space-y-1.5 rounded-lg px-2 py-3 text-left transition-colors duration-200 ease-[var(--ui-ease-standard)] motion-reduce:transition-none"
            :class="[isCurrentCue(cue) ? 'bg-primary/15 hover:bg-primary/20' : canSeek && 'hover:bg-base-content/5', canSeek && 'focus-visible:outline-primary cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 aria-disabled:cursor-default']"
            :aria-label="seekLabel(cue.start)"
            :aria-disabled="canSeek ? seekDisabled : undefined"
            :aria-current="isCurrentCue(cue) ? 'time' : undefined"
            :title="seekLabel(cue.start)"
            @click="canSeek && !seekDisabled && $emit('seek', cue.startSeconds)"
          >
            <span class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span class="app-font-time min-w-0 text-xs [overflow-wrap:anywhere]" :class="isCurrentCue(cue) ? 'text-primary' : 'ui-text-muted'">{{ cue.start }} → {{ cue.end }}</span>
              <span v-if="canSeek || isCurrentCue(cue)" class="flex shrink-0 items-center gap-2 text-xs">
                <span v-if="isCurrentCue(cue)" class="text-primary font-medium">当前</span>
                <span v-if="canSeek" class="ui-text-muted">{{ seekAction }}</span>
              </span>
            </span>
            <span class="block text-sm leading-6 break-words whitespace-pre-wrap select-text">
              {{ cue.text }}
            </span>
          </component>
          <p v-if="gapAfterCue === cue" role="img" aria-label="播放位置，等待下一句" aria-current="time" class="pointer-events-none absolute right-2 bottom-0 left-2 z-10 flex h-1.5 translate-y-1/2 items-center">
            <span class="bg-primary size-1.5 shrink-0 rounded-full" aria-hidden="true" />
            <span class="bg-primary/50 h-px flex-1" aria-hidden="true" />
          </p>
        </li>
      </ol>
      <pre v-else class="py-3 font-mono text-xs leading-6 break-all whitespace-pre-wrap select-text">{{ text }}</pre>
    </div>

    <p v-if="canSeek && !seekDisabled && mode === 'cues'" class="ui-text-muted shrink-0 px-4 py-2 text-xs">
      {{ seekEnablesSubtitle ? '选择台词以使用此字幕并跳转到对应时间。' : '选择台词以跳转到对应时间。' }}
    </p>
    <p v-if="canApply && applyError" role="alert" class="text-error shrink-0 px-4 py-2 text-xs [overflow-wrap:anywhere]">
      {{ applyError }}
    </p>
    <footer class="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--ui-surface-border)] px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <Button v-if="canLocateCurrent" size="sm" variant="ghost" class="mr-auto rounded-lg" @click="locateCurrent">
        <Icon :name="I.LOCATION_ON" size="sm" aria-hidden="true" />定位当前
      </Button>
      <Button size="sm" :variant="canApply ? 'ghost' : 'solid'" class="rounded-lg" :disabled="!blob || loading" @click="download">
        <Icon :name="I.DOWNLOAD" size="sm" aria-hidden="true" />下载
      </Button>
      <Button v-if="canApply" size="sm" color="primary" variant="solid" class="rounded-lg" :disabled="!blob || loading || !!error || !text.trim()" :aria-disabled="applyPending || currentId === previewId" :aria-busy="applyPending" @click="apply">
        {{ applyPending ? '正在启用…' : currentId === previewId ? '使用中' : applyError ? '重试启用' : '使用此字幕' }}
      </Button>
    </footer>
  </aside>
</template>

<script setup lang="ts">
import type { SubtitlePreviewCue } from './parseSubtitlePreview'
import type { SubtitlePreviewItem, SubtitlePreviewLoader } from './types'
import { Button, Empty, scrollbar, StatusFeedback } from '@115master/ui'
import { computed, nextTick, onMounted, shallowRef, useId, useTemplateRef, watch } from 'vue'
import SubtitlePanelHeader from '@/components/SubtitlePanelHeader.vue'
import SubtitleTabs from '@/components/SubtitleTabs.vue'
import { I, Icon } from '@/icons'
import { parseSubtitlePreview } from './parseSubtitlePreview'
import { subtitleSourceLabel } from './subtitleSourceLabel'
import { useSubtitlePreviewContent } from './useSubtitlePreviewContent'

const props = withDefaults(defineProps<{
  items: readonly SubtitlePreviewItem[]
  previewId: string
  currentId?: string | null
  currentTime?: number
  canApply?: boolean
  canSeek?: boolean
  backLabel?: string
  canReturn?: boolean
  seekDisabled?: boolean
  applyPending?: boolean
  applyError?: string | null
  load: SubtitlePreviewLoader
  initialView?: { mode: 'cues' | 'raw', scrollTop: number }
}>(), { currentId: null, canApply: false, canSeek: false, canReturn: false, seekDisabled: false, applyPending: false, applyError: null })
const emit = defineEmits<{ 'update:previewId': [id: string], 'close': [], 'back': [], 'apply': [id: string], 'seek': [seconds: number] }>()
const item = computed(() => props.items.find(item => item.id === props.previewId))
const currentLabel = computed(() => props.items.find(item => item.id === props.currentId)?.label ?? (props.currentId ? '当前字幕' : '已关闭'))
const seekEnablesSubtitle = computed(() => props.canApply && props.currentId !== props.previewId)
const seekAction = computed(() => seekEnablesSubtitle.value ? '使用并跳转' : '跳转')
const { text, blob, loading, error, reload } = useSubtitlePreviewContent(item, () => props.load)
const cues = computed(() => parseSubtitlePreview(text.value, item.value?.format || ''))
const gapAfterCue = computed(() => {
  const time = props.currentTime
  if (props.currentId !== props.previewId || time === undefined || !Number.isFinite(time))
    return undefined

  let previous: SubtitlePreviewCue | undefined
  let hasNext = false
  for (const cue of cues.value) {
    if (cue.startSeconds <= time && time < cue.endSeconds)
      return undefined
    if (cue.startSeconds > time)
      hasNext = true
    if (cue.endSeconds <= time && (!previous || cue.endSeconds > previous.endSeconds))
      previous = cue
  }
  return hasNext ? previous : undefined
})
const preferredMode = shallowRef<'cues' | 'raw'>(props.initialView?.mode ?? 'cues')
let initialView = props.initialView
const mode = computed<'cues' | 'raw'>({
  get: () => preferredMode.value === 'cues' && cues.value.length ? 'cues' : 'raw',
  set: (value: 'cues' | 'raw') => preferredMode.value = value,
})
const canLocateCurrent = computed(() => mode.value === 'cues' && !loading.value && !error.value
  && (!!gapAfterCue.value || cues.value.some(isCurrentCue)))
const id = useId()
const views = computed(() => [
  { value: 'cues', label: '时间轴', controls: `${id}-content`, disabled: !cues.value.length },
  { value: 'raw', label: '原文', controls: `${id}-content` },
] as const)
const header = useTemplateRef('header')
const content = useTemplateRef('content')

watch(text, () => {
  if (content.value)
    content.value.scrollTop = 0
})
/** 进入时间轴或载入使用中的字幕后定位一次，不随播放进度反复抢回滚动位置。 */
watch([mode, text, () => props.currentId], () => {
  if (initialView) {
    if (!loading.value && content.value) {
      content.value.scrollTop = initialView.scrollTop
      initialView = undefined
    }
    return
  }
  locateCurrent()
}, { flush: 'post' })
onMounted(async () => {
  await nextTick()
  header.value?.focusClose()
})

function captureView() {
  return { mode: preferredMode.value, scrollTop: content.value?.scrollTop ?? 0 }
}

defineExpose({ captureView })

function selectSubtitle(event: Event) {
  initialView = undefined
  emit('update:previewId', (event.target as HTMLSelectElement).value)
}

function isCurrentCue(cue: SubtitlePreviewCue) {
  return props.currentId === props.previewId && props.currentTime !== undefined && props.currentTime >= cue.startSeconds && props.currentTime < cue.endSeconds
}

function seekLabel(time: string) {
  return props.canSeek ? `${seekAction.value}到 ${time}` : undefined
}

function locateCurrent() {
  const container = content.value
  const target = container?.querySelector<HTMLElement>('[aria-current="time"]')
  if (!canLocateCurrent.value || !container || !target)
    return

  const bounds = container.getBoundingClientRect()
  const scale = bounds.height / container.offsetHeight
  if (!scale)
    return
  // 只滚动台词容器，并消除播放器缩放对居中位置的影响。
  container.scrollTo({
    top: container.scrollTop + (target.getBoundingClientRect().top - bounds.top) / scale
      - container.clientTop - (container.clientHeight - target.offsetHeight) / 2,
    behavior: 'instant',
  })
}

function apply() {
  if (props.applyPending || props.currentId === props.previewId || !blob.value || loading.value || error.value || !text.value.trim())
    return
  emit('apply', props.previewId)
}

function download() {
  if (!blob.value || !item.value)
    return
  const href = URL.createObjectURL(blob.value)
  const link = document.createElement('a')
  link.href = href
  const extension = `.${item.value.format.toLowerCase()}`
  link.download = item.value.label.toLowerCase().endsWith(extension) ? item.value.label : `${item.value.label}${extension}`
  link.click()
  /** 下载任务读取 Blob URL 后再释放。 */
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}
</script>
