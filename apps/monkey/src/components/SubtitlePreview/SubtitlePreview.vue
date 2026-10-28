<template>
  <aside
    class="ui-surface-panel flex h-full min-h-0 w-full flex-col overflow-hidden rounded-[inherit]"
    aria-label="字幕预览"
    @keydown.esc.stop.prevent="$emit('close')"
    @keyup.esc.stop
  >
    <header class="flex min-h-11 shrink-0 items-center gap-3 border-b border-[var(--ui-surface-border)] px-4 py-1">
      <Button v-if="canReturn" size="sm" variant="ghost" shape="circle" aria-label="返回字幕列表" @click="$emit('back')">
        <Icon :name="I.LEFT" size="custom" class="size-[1.125rem]" aria-hidden="true" />
      </Button>
      <h2 class="min-w-0 flex-1 text-sm font-semibold">
        {{ canApply ? '查看台词' : '字幕预览' }}
      </h2>
      <Button ref="closeButton" size="sm" variant="ghost" shape="circle" :aria-label="canReturn ? '关闭台词面板' : '关闭字幕预览'" @click="$emit('close')">
        <Icon :name="I.CLOSE" size="custom" class="size-[1.125rem]" aria-hidden="true" />
      </Button>
    </header>

    <div class="flex shrink-0 flex-col gap-2 px-4 pt-3 pb-1">
      <label v-if="canApply" :for="`${id}-subtitle`" class="ui-text-muted text-xs">正在查看</label>
      <select :id="`${id}-subtitle`" class="app-field-soft select select-sm w-full appearance-none" aria-label="选择要预览的字幕" :title="item?.label" :value="previewId" @change="selectSubtitle">
        <option v-for="subtitle in items" :key="subtitle.id" :value="subtitle.id">
          {{ subtitle.label }}
        </option>
      </select>
      <div class="ui-text-muted flex min-h-4 items-center justify-between gap-3 text-xs">
        <p v-if="item" class="min-w-0 truncate">
          {{ item.format.toUpperCase() }}<template v-if="item.source">
            · {{ item.source }}
          </template>
        </p>
        <span v-if="cues.length" class="shrink-0 tabular-nums">共 {{ cues.length }} 段台词</span>
      </div>
      <p v-if="canApply" class="ui-text-muted text-xs break-words" role="status" aria-label="播放使用的字幕">
        播放使用：{{ currentLabel }}
      </p>
    </div>
    <div class="tabs tabs-border mx-4 shrink-0 flex-nowrap" role="tablist" aria-label="字幕显示方式">
      <button
        v-for="view in views"
        :id="`${id}-${view.value}`"
        :key="view.value"
        type="button"
        role="tab"
        class="tab flex-1 px-3 text-sm"
        :class="mode === view.value && 'tab-active'"
        :aria-selected="mode === view.value"
        :aria-controls="`${id}-content`"
        :tabindex="mode === view.value ? 0 : -1"
        :disabled="view.value === 'cues' && !cues.length"
        @click="mode = view.value"
        @keydown="navigateViews($event, view.value)"
      >
        {{ view.label }}
      </button>
    </div>

    <div :id="`${id}-content`" ref="content" :class="scrollbar('sm')" class="min-h-0 flex-1 overflow-auto overscroll-contain px-4 py-1" :aria-busy="loading" :aria-labelledby="`${id}-${mode}`" role="tabpanel" tabindex="0">
      <div v-if="loading" role="status" class="ui-text-muted flex h-full min-h-24 flex-col items-center justify-center gap-3 py-8 text-sm">
        <span class="loading loading-spinner loading-sm" aria-hidden="true" />
        字幕加载中…
      </div>
      <StatusFeedback v-else-if="error" status="error" :message="error" size="sm" class="h-full min-h-24 py-8" retry-label="重试" :on-retry="reload" />
      <Empty v-else-if="!text.trim()" description="字幕没有内容" size="sm" class="h-full min-h-24 py-8" role="status">
        <template #icon>
          <Icon :name="I.SUBTITLES" aria-hidden="true" />
        </template>
      </Empty>
      <ol v-else-if="mode === 'cues'" class="divide-base-content/10 -mx-2 divide-y">
        <li v-for="(cue, index) in cues" :key="index">
          <div
            class="block w-full space-y-1.5 rounded-lg px-2 py-3 text-left transition-colors duration-200 ease-[var(--ui-ease-standard)] motion-reduce:transition-none"
            :class="isCurrentCue(cue) && 'bg-primary/15'"
            :aria-current="!canSeek && isCurrentCue(cue) ? 'time' : undefined"
          >
            <div v-if="canSeek" class="app-font-time ui-text-muted flex items-center gap-2 text-xs">
              <button
                type="button"
                class="text-primary hover:bg-base-content/5 focus-visible:outline-primary -ml-1 inline-flex min-h-8 cursor-pointer items-center gap-1 rounded px-1 focus-visible:outline-2 focus-visible:-outline-offset-2 aria-disabled:cursor-default"
                :aria-label="`跳转到 ${cue.start}`"
                :aria-disabled="seekDisabled"
                :aria-current="isCurrentCue(cue) ? 'time' : undefined"
                :title="`跳转到 ${cue.start}`"
                @click="!seekDisabled && $emit('seek', cue.startSeconds)"
              >
                <Icon :name="I.PLAY" size="xs" aria-hidden="true" />{{ cue.start }}
              </button>
              <span>→ {{ cue.end }}</span>
            </div>
            <span v-else class="app-font-time ui-text-muted block text-xs">
              {{ cue.start }} → {{ cue.end }}
            </span>
            <span class="block text-sm leading-6 break-words whitespace-pre-wrap select-text">
              {{ cue.text }}
            </span>
          </div>
        </li>
      </ol>
      <pre v-else class="py-3 font-mono text-xs leading-6 break-all whitespace-pre-wrap select-text">{{ text }}</pre>
    </div>

    <p v-if="canSeek" class="ui-text-muted shrink-0 px-4 py-2 text-xs">
      点击时间跳转；查看台词不会切换字幕。
    </p>
    <p v-if="canApply && applyError" role="alert" class="text-error shrink-0 px-4 py-2 text-xs">
      {{ applyError }}
    </p>
    <footer class="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--ui-surface-border)] px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <Button size="sm" variant="solid" class="rounded-lg" :disabled="!blob || loading" @click="download">
        <Icon :name="I.DOWNLOAD" size="sm" aria-hidden="true" />下载
      </Button>
      <Button v-if="canApply" size="sm" color="primary" variant="solid" class="rounded-lg" :disabled="applyPending || currentId === previewId || !blob || loading || !!error || !text.trim()" @click="$emit('apply', previewId)">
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
import { I, Icon } from '@/icons'
import { parseSubtitlePreview } from './parseSubtitlePreview'
import { useSubtitlePreviewContent } from './useSubtitlePreviewContent'

const props = withDefaults(defineProps<{
  items: readonly SubtitlePreviewItem[]
  previewId: string
  currentId?: string | null
  currentTime?: number
  canApply?: boolean
  canSeek?: boolean
  canReturn?: boolean
  seekDisabled?: boolean
  applyPending?: boolean
  applyError?: string | null
  load: SubtitlePreviewLoader
}>(), { currentId: null, canApply: false, canSeek: false, canReturn: false, seekDisabled: false, applyPending: false, applyError: null })
const emit = defineEmits<{ 'update:previewId': [id: string], 'close': [], 'back': [], 'apply': [id: string], 'seek': [seconds: number] }>()
const item = computed(() => props.items.find(item => item.id === props.previewId))
const currentLabel = computed(() => props.items.find(item => item.id === props.currentId)?.label ?? (props.currentId ? '当前字幕' : '已关闭'))
const { text, blob, loading, error, reload } = useSubtitlePreviewContent(item, () => props.load)
const cues = computed(() => parseSubtitlePreview(text.value, item.value?.format || ''))
const views = [{ value: 'cues', label: '台词' }, { value: 'raw', label: '原文' }] as const
const mode = shallowRef<'cues' | 'raw'>('raw')
const id = useId()
const closeButton = useTemplateRef('closeButton')
const content = useTemplateRef('content')

watch(text, () => {
  mode.value = cues.value.length ? 'cues' : 'raw'
  if (content.value)
    content.value.scrollTop = 0
})
onMounted(async () => {
  await nextTick()
  closeButton.value?.$el.focus({ preventScroll: true })
})

function selectSubtitle(event: Event) {
  emit('update:previewId', (event.target as HTMLSelectElement).value)
}

function isCurrentCue(cue: SubtitlePreviewCue) {
  return props.currentTime !== undefined && props.currentTime >= cue.startSeconds && props.currentTime < cue.endSeconds
}

function navigateViews(event: KeyboardEvent, value: typeof mode.value) {
  const enabled = views.filter(view => view.value !== 'cues' || cues.value.length)
  const index = enabled.findIndex(view => view.value === value)
  const target = event.key === 'ArrowRight' ? (index + 1) % enabled.length : event.key === 'ArrowLeft' ? (index + enabled.length - 1) % enabled.length : event.key === 'Home' ? 0 : event.key === 'End' ? enabled.length - 1 : undefined
  if (target === undefined)
    return
  event.preventDefault()
  mode.value = enabled[target].value
  document.getElementById(`${id}-${mode.value}`)?.focus()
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
