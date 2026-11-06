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
    <ul ref="list" class="-mx-4 flex flex-col">
      <li
        v-for="item in subtitles.list.value"
        :key="item.id"
        class="x-player-subtitle-row even:bg-base-content/[0.03] hover:bg-base-content/5 dark:hover:bg-base-content/10 relative grid grid-cols-[minmax(0,1fr)_2rem_2rem] items-center gap-1 pr-4"
        :data-selected="subtitles.current.value?.id === item.id"
      >
        <Button
          variant="ghost"
          size="sm"
          class="x-player-subtitle-select h-17 min-w-0 flex-1 justify-start gap-2 rounded-lg border-0 px-4 py-3 text-left"
          :aria-label="item.label"
          :aria-pressed="subtitles.current.value?.id === item.id"
          :aria-busy="subtitles.pending.value?.id === item.id"
          :aria-disabled="subtitles.pending.value?.id === item.id"
          @click="subtitles.pending.value?.id !== item.id && select(item)"
        >
          <SubtitleDisplay
            :label="item.label"
            :format="item.format"
            :source="item.source"
            :selected="subtitles.current.value?.id === item.id"
          />
        </Button>
        <span class="x-player-subtitle-current flex size-8 shrink-0 items-center justify-center" aria-hidden="true">
          <Icon v-if="subtitles.current.value?.id === item.id" :name="I.CHECK" size="sm" class="text-primary" />
        </span>
        <Button variant="ghost" size="sm" shape="square" class="x-player-subtitle-preview-action shrink-0" title="查看内容" :aria-label="`查看 ${item.label}`" :data-app-subtitle-preview="item.id" :disabled="!item.raw && !item.url" @click="view(item)">
          <Icon :name="I.VIEW" size="sm" aria-hidden="true" />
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
import { computed, onMounted, useTemplateRef } from 'vue'
import SubtitleDisplay from '@/components/XPlayer/components/SubtitleDisplay.vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'

const emit = defineEmits<{ preview: [subtitle: Subtitle, scrollTop: number], selected: [] }>()
const { subtitles, rootProps } = usePlayerContext()
const list = useTemplateRef('list')
const failedSources = computed(() => rootProps.subtitlesFailedSources?.value ?? [])
const searching = computed(() => subtitles.loading.value || !subtitles.ready.value)

async function select(subtitle: Subtitle | null) {
  if (await subtitles.change(subtitle))
    emit('selected')
}

onMounted(() => {
  const selected = list.value?.querySelector<HTMLElement>('[aria-pressed="true"]')
  const container = scrollContainer()
  if (!container)
    return

  /** 首次绘制前完成定位；只操作最近的滚动容器，避免连带滚动播放器或宿主页面。 */
  const bounds = container.getBoundingClientRect()
  /** 弹窗入场时可能整体缩放，先把屏幕坐标还原为滚动容器的布局坐标。 */
  const scale = bounds.height / container.offsetHeight
  container.scrollTo({
    top: selected
      ? container.scrollTop + (selected.getBoundingClientRect().top - bounds.top) / scale
      - container.clientTop - (container.clientHeight - selected.offsetHeight) / 2
      : 0,
    behavior: 'instant',
  })
})

function view(subtitle: Subtitle) {
  emit('preview', subtitle, scrollContainer()?.scrollTop ?? 0)
}

function scrollContainer() {
  for (let container = list.value?.parentElement; container; container = container.parentElement) {
    if (['auto', 'scroll'].includes(getComputedStyle(container).overflowY))
      return container
  }
}

function restore(state: { id: string, scrollTop: number }) {
  scrollContainer()?.scrollTo({ top: state.scrollTop, behavior: 'instant' })
  const trigger = [...list.value?.querySelectorAll<HTMLElement>('[data-app-subtitle-preview]') ?? []]
    .find(element => element.dataset.appSubtitlePreview === state.id)
  trigger?.focus({ preventScroll: true })
}

defineExpose({ restore })
</script>
