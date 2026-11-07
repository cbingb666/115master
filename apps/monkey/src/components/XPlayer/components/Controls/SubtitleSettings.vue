<template>
  <div role="group" aria-label="字幕" class="w-full space-y-2">
    <div v-if="!subtitles.hasSubtitles.value" role="group" aria-label="字幕查找结果" class="flex flex-col items-center gap-4 py-6 text-center">
      <div :role="!subtitles.pending.value && !searching && failedSources.length ? 'alert' : 'status'" class="flex flex-col items-center gap-3">
        <span v-if="subtitles.pending.value || searching" class="loading loading-spinner ui-text-muted size-6 shrink-0" aria-hidden="true" />
        <Icon
          v-else
          :name="I.SEARCH_EMPTY"
          size="custom"
          class="size-10 shrink-0"
          :class="failedSources.length ? 'text-error' : 'ui-text-muted'"
          aria-hidden="true"
        />
        <div class="min-w-0 space-y-1.5 [overflow-wrap:anywhere]">
          <p v-if="subtitles.pending.value || searching" class="text-base leading-6 font-medium">
            {{ subtitles.pending.value ? '正在准备字幕…' : '正在查找字幕…' }}
          </p>
          <template v-else-if="failedSources.length">
            <p class="text-base leading-6 font-medium">
              暂时无法获取字幕
            </p>
          </template>
          <p v-else class="text-base leading-6 font-medium">
            未找到字幕
          </p>
        </div>
      </div>
      <div v-if="$slots['empty-actions']">
        <slot name="empty-actions" />
      </div>
    </div>
    <ul ref="list" class="relative -mx-4" :style="{ height: `${virtualizer.getTotalSize()}px` }" @focusin="onFocusIn" @focusout="onFocusOut" @keydown="onKeydown">
      <li
        v-for="{ row, item } in visibleItems"
        :key="String(row.key)"
        :ref="measure"
        :data-index="row.index"
        :aria-posinset="row.index + 1"
        :aria-setsize="subtitles.list.value.length"
        :style="{ transform: `translateY(${row.start - margin}px)` }"
        class="x-player-subtitle-row absolute top-0 left-0 grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-1 pr-4"
        :class="[subtitles.current.value?.id === item.id ? 'bg-primary/15 hover:bg-primary/20' : 'hover:bg-base-content/5 dark:hover:bg-base-content/10', row.index % 2 === 1 && subtitles.current.value?.id !== item.id && 'bg-base-content/[0.03]']"
        :data-selected="subtitles.current.value?.id === item.id"
      >
        <SubtitleDisplay :label="item.label" :format="item.format" :source="item.source" :selected="subtitles.current.value?.id === item.id" :preview-disabled="!item.raw && !item.url" preview-type="list" :preview-id="item.id" @preview="view(item)">
          <template #meta-action>
            <SubtitleUnavailableWarning v-if="subtitles.unavailableReason(item)" :label="item.label" :message="subtitles.unavailableReason(item)!" />
          </template>
        </SubtitleDisplay>
        <Button v-if="!subtitles.unavailableReason(item)" size="sm" color="primary" variant="solid" class="x-player-subtitle-use shrink-0 rounded-full" :aria-label="`使用 ${item.label}`" :aria-pressed="subtitles.current.value?.id === item.id" :aria-busy="subtitles.pending.value?.id === item.id" :aria-disabled="subtitles.pending.value?.id === item.id || subtitles.current.value?.id === item.id" @click="subtitles.pending.value?.id !== item.id && subtitles.current.value?.id !== item.id && select(item)">
          {{ subtitles.current.value?.id === item.id ? '使用中' : '使用' }}
        </Button>
      </li>
    </ul>
    <span v-if="subtitles.hasSubtitles.value && searching" role="status" aria-label="正在查找更多字幕" class="sr-only" />
    <div v-if="subtitles.hasSubtitles.value" class="divider ui-text-muted text-xs">
      共 {{ subtitles.total.value }} 份字幕
    </div>
  </div>
</template>

<script setup lang="ts">
import type { Subtitle } from '@/components/XPlayer/types'
import { Button } from '@115master/ui'
import { computed, nextTick, onMounted, shallowRef, useTemplateRef, watch } from 'vue'
import SubtitleDisplay from '@/components/XPlayer/components/SubtitleDisplay.vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'
import SubtitleUnavailableWarning from './SubtitleUnavailableWarning.vue'
import { useSubtitleVirtualList } from './useSubtitleVirtualList'

const emit = defineEmits<{ preview: [subtitle: Subtitle, scrollTop: number], selected: [] }>()
const { subtitles, rootProps } = usePlayerContext()
const list = useTemplateRef('list')
const scroll = shallowRef<HTMLElement>()
const items = computed(() => subtitles.list.value)
const { virtualizer, margin, focused, measure, updateMargin, onFocusIn, onFocusOut, onKeydown } = useSubtitleVirtualList(items, scroll, list, item => item.id)
const visibleItems = computed(() => virtualizer.value.getVirtualItems().map(row => ({ row, item: items.value[row.index]! })))
let restored = false
const failedSources = computed(() => rootProps.subtitlesFailedSources?.value ?? [])
const searching = computed(() => subtitles.loading.value || !subtitles.ready.value)

async function select(subtitle: Subtitle | null) {
  if (await subtitles.change(subtitle)) {
    emit('selected')
  }
  else if (subtitle && subtitles.unavailableReason(subtitle)) {
    await nextTick()
    ;[...list.value?.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]') ?? []]
      .find(button => button.getAttribute('aria-label') === `查看 ${subtitle.label} 不可用原因`)
      ?.focus({ preventScroll: true })
  }
}

onMounted(async () => {
  scroll.value = scrollContainer()
  await nextTick()
  updateMargin()
})
let positioned = false
watch(() => virtualizer.value.scrollRect?.height, (height) => {
  if (!height || positioned)
    return
  positioned = true
  const index = items.value.findIndex(item => item.id === subtitles.current.value?.id)
  if (!restored && index >= 0)
    virtualizer.value.scrollToIndex(index, { align: 'center' })
}, { flush: 'post' })
watch([() => subtitles.loadError.value, () => items.value.length], () => void nextTick(updateMargin))

function view(subtitle: Subtitle) {
  emit('preview', subtitle, scrollContainer()?.scrollTop ?? 0)
}

function scrollContainer() {
  for (let container = list.value?.parentElement; container; container = container.parentElement) {
    if (['auto', 'scroll'].includes(getComputedStyle(container).overflowY))
      return container
  }
}

async function restore(state: { id: string, scrollTop: number }) {
  restored = true
  await nextTick()
  scroll.value = scrollContainer()
  updateMargin()
  const index = items.value.findIndex(item => item.id === state.id)
  if (index >= 0)
    focused.value = index
  for (let frame = 0; frame < 10; frame++) {
    await nextTick()
    if (scroll.value && virtualizer.value.scrollRect?.height && virtualizer.value.getTotalSize())
      break
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  }
  scroll.value?.scrollTo({ top: state.scrollTop, behavior: 'instant' })
  for (let frame = 0; frame < 10; frame++) {
    await nextTick()
    const trigger = [...list.value?.querySelectorAll<HTMLElement>('[data-app-subtitle-preview]') ?? []]
      .find(element => element.dataset.appSubtitlePreview === state.id)
    if (trigger) {
      trigger.focus({ preventScroll: true })
      return
    }
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  }
}

defineExpose({ restore })
</script>
