<template>
  <div role="group" aria-label="字幕" class="space-y-2">
    <Button
      variant="ghost"
      size="sm"
      class="w-full justify-start gap-2"
      aria-label="关闭字幕"
      :aria-pressed="!subtitles.current.value"
      :aria-disabled="!subtitles.current.value && !subtitles.pending.value"
      @click="(subtitles.current.value || subtitles.pending.value) && select(null)"
    >
      <Icon :name="I.SUBTITLES_OFF" size="sm" aria-hidden="true" />
      <span class="flex-1 text-left">关闭字幕</span>
      <kbd v-if="shortcut" class="ui-text-muted text-xs">{{ shortcut }}</kbd>
    </Button>
    <p v-if="subtitles.loading.value || !subtitles.ready.value" role="status" class="ui-text-muted py-2 text-sm">
      {{ subtitles.hasSubtitles.value ? '正在查找更多字幕，已有结果可以使用。' : '正在查找字幕…' }}
    </p>
    <p v-if="failedSources.length" :role="subtitles.hasSubtitles.value ? 'status' : 'alert'" class="ui-text-muted py-2 text-sm">
      {{ subtitles.hasSubtitles.value ? '部分字幕暂时无法获取' : '暂时无法获取字幕' }}<span class="mt-1 block text-xs">{{ failedSources.join('、') }}，可以重试查找。</span>
    </p>
    <p v-else-if="subtitles.ready.value && !subtitles.loading.value && !subtitles.hasSubtitles.value" role="status" class="ui-text-muted py-4 text-sm">
      未找到字幕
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
    <ul ref="list" class="-mx-2 flex flex-col gap-0.5">
      <li
        v-for="(item, index) in subtitles.list.value"
        :key="item.id"
        class="x-player-subtitle-row relative flex flex-col rounded-lg transition-colors"
        :data-selected="subtitles.current.value?.id === item.id"
      >
        <Button
          variant="ghost"
          size="sm"
          class="x-player-subtitle-select h-auto min-h-9 w-full min-w-0 justify-start rounded-lg border-0 px-2 py-1.5 text-left"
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
            :subtitle-index="index + 1"
            :total="subtitles.total.value"
            :selected="subtitles.current.value?.id === item.id"
            :pending="subtitles.pending.value?.id === item.id"
          />
        </Button>
        <div class="pointer-events-none absolute right-2 bottom-1.5 flex gap-1">
          <Button variant="ghost" size="xs" class="x-player-subtitle-action pointer-events-auto shrink-0" :aria-label="`查看 ${item.label}`" :data-app-subtitle-preview="item.id" :disabled="!item.raw && !item.url" @click="view(item)">
            查看台词
          </Button>
          <Button variant="ghost" size="xs" shape="circle" class="x-player-subtitle-action ui-text-muted pointer-events-auto shrink-0" :aria-label="`下载 ${item.label}`" title="下载字幕" :disabled="!item.raw" @click="download(item)">
            <Icon :name="I.DOWNLOAD" size="sm" aria-hidden="true" />
          </Button>
        </div>
      </li>
    </ul>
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
const { subtitles, rootProps, shortcuts } = usePlayerContext()
const list = useTemplateRef('list')
const failedSources = computed(() => rootProps.subtitlesFailedSources?.value ?? [])
const shortcut = computed(() => shortcuts.getShortcutsTip('toggleSubtitle'))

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

function url(subtitle: Subtitle) {
  if (!subtitle.raw)
    throw new Error('无法创建字幕文件: 原始字幕数据不存在')
  return URL.createObjectURL(new Blob([subtitle.raw], { type: 'text/plain;charset=utf-8' }))
}

function download(subtitle: Subtitle) {
  const href = url(subtitle)
  const link = document.createElement('a')
  link.href = href
  const extension = `.${subtitle.format.toLowerCase()}`
  link.download = subtitle.label.toLowerCase().endsWith(extension) ? subtitle.label : `${subtitle.label}${extension}`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(href)
}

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
