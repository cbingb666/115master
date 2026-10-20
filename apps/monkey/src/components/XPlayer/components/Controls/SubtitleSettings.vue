<template>
  <p v-if="subtitles.loading.value || !subtitles.ready.value" role="status" class="text-base-content/60 py-3 text-sm">
    字幕加载中…
  </p>
  <p v-else-if="!subtitles.hasSubtitles.value" role="status" class="text-base-content/60 py-3 text-sm">
    未找到字幕
  </p>
  <ul v-else ref="list" class="-mx-2 flex flex-col gap-0.5">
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
        @click="subtitles.change(item)"
      >
        <SubtitleDisplay
          :label="item.label"
          :format="item.format"
          :source="item.source"
          :subtitle-index="index + 1"
          :total="subtitles.total.value"
          :selected="subtitles.current.value?.id === item.id"
        />
      </Button>
      <div class="pointer-events-none absolute right-2 bottom-1.5 flex gap-1">
        <Button variant="ghost" size="xs" shape="circle" class="x-player-subtitle-action text-base-content/65 pointer-events-auto shrink-0" :aria-label="`查看 ${item.label}`" title="查看字幕" :disabled="!item.raw" @click="view(item)">
          <Icon :name="I.VIEW" size="sm" aria-hidden="true" />
        </Button>
        <Button variant="ghost" size="xs" shape="circle" class="x-player-subtitle-action text-base-content/65 pointer-events-auto shrink-0" :aria-label="`下载 ${item.label}`" title="下载字幕" :disabled="!item.raw" @click="download(item)">
          <Icon :name="I.DOWNLOAD" size="sm" aria-hidden="true" />
        </Button>
      </div>
    </li>
  </ul>
</template>

<script setup lang="ts">
import type { Subtitle } from '@/components/XPlayer/types'
import { Button } from '@115master/ui'
import { onMounted, useTemplateRef } from 'vue'
import SubtitleDisplay from '@/components/XPlayer/components/SubtitleDisplay.vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'

const { subtitles } = usePlayerContext()
const list = useTemplateRef('list')

onMounted(() => {
  const selected = list.value?.querySelector<HTMLElement>('[aria-pressed="true"]')

  /** 首次绘制前完成定位；只操作最近的滚动容器，避免连带滚动播放器或宿主页面。 */
  for (let container = list.value?.parentElement; container; container = container.parentElement) {
    if (!['auto', 'scroll'].includes(getComputedStyle(container).overflowY))
      continue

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
    break
  }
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
  link.download = `${subtitle.label}.${subtitle.format}`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(href)
}

function view(subtitle: Subtitle) {
  const href = url(subtitle)
  if (!window.open(href, '_blank'))
    window.location.href = href
}
</script>
