<template>
  <div role="group" aria-label="字幕" class="w-full space-y-2">
    <div v-if="!subtitles.hasSubtitles.value" role="group" aria-label="字幕查找结果" class="flex flex-col items-center gap-4 py-12 text-center">
      <div v-if="searching" role="status" class="flex flex-col items-center gap-3">
        <Icon :name="I.LOADING" size="lg" class="ui-text-muted animate-spin" aria-hidden="true" />
        <p class="ui-text-muted text-sm font-medium">
          正在查找字幕…
        </p>
      </div>
      <StatusFeedback v-else-if="failedSources.length" status="error" message="暂时无法获取字幕" size="sm" :padded="false" />
      <Empty v-else description="未找到字幕" size="md" class="py-0" role="status">
        <template #icon>
          <Icon :name="I.SUBTITLES" aria-hidden="true" />
        </template>
      </Empty>
      <p class="ui-text-muted text-xs leading-5">
        {{ !searching && failedSources.length ? `${failedSources.join('、')}，可以重试查找。` : '添加字幕文件后即可使用' }}
      </p>
      <slot name="empty-actions" />
    </div>
    <p v-if="subtitles.hasSubtitles.value && searching" role="status" class="ui-text-muted py-2 text-sm">
      正在查找更多字幕，已有结果可以使用。
    </p>
    <p v-if="subtitles.hasSubtitles.value && failedSources.length" role="status" class="ui-text-muted py-2 text-sm">
      部分字幕暂时无法获取<span class="mt-1 block text-xs">{{ failedSources.join('、') }}，可以重试查找。</span>
    </p>
    <div v-if="subtitles.loadError.value" role="alert" class="text-error space-y-1 py-2 text-sm">
      <p>{{ subtitles.failedSubtitle.value?.label }}：{{ subtitles.loadError.value }}</p>
      <p v-if="subtitles.current.value" class="ui-text-muted text-xs">
        仍在使用 {{ subtitles.current.value.label }}
      </p>
      <Button size="sm" variant="soft" :aria-disabled="!!subtitles.pending.value" @click="!subtitles.pending.value && retrySelection()">
        重试启用
      </Button>
    </div>
    <ul ref="list" class="flex flex-col gap-1">
      <li
        v-for="(item, index) in subtitles.list.value"
        :key="item.id"
        class="x-player-subtitle-row flex items-center gap-1 rounded-lg transition-colors"
        :data-selected="subtitles.current.value?.id === item.id"
      >
        <Button
          variant="ghost"
          size="sm"
          class="x-player-subtitle-select h-auto min-h-14 min-w-0 flex-1 justify-start gap-2 rounded-lg border-0 px-2 py-3 text-left"
          :aria-label="item.label"
          :aria-pressed="subtitles.current.value?.id === item.id"
          :aria-busy="subtitles.pending.value?.id === item.id"
          :aria-disabled="subtitles.pending.value?.id === item.id"
          @click="subtitles.pending.value?.id !== item.id && select(item)"
        >
          <span aria-hidden="true" class="flex size-5 shrink-0 items-center justify-center">
            <span v-if="subtitles.pending.value?.id === item.id" class="loading loading-spinner text-primary size-4" />
            <Icon v-else-if="subtitles.current.value?.id === item.id" :name="I.CHECK" size="sm" class="text-primary" />
            <Icon v-else :name="I.SUBTITLES" size="sm" class="ui-text-muted" />
          </span>
          <SubtitleDisplay
            :label="item.label"
            :format="item.format"
            :source="item.source"
            :subtitle-index="index + 1"
            :total="subtitles.total.value"
            :selected="subtitles.current.value?.id === item.id"
            :pending="subtitles.pending.value?.id === item.id"
          />
        </Button>
        <Button variant="ghost" size="sm" class="mr-1 shrink-0 px-2 text-xs" :aria-label="`查看 ${item.label}`" :data-app-subtitle-preview="item.id" :disabled="!item.raw && !item.url" @click="view(item)">
          查看台词
        </Button>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import type { Subtitle } from '@/components/XPlayer/types'
import { Button, Empty, StatusFeedback } from '@115master/ui'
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

async function retrySelection() {
  if (await subtitles.retryChange())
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
