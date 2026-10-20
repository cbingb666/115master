<template>
  <div
    v-if="tags.length"
    data-app-video-tags
    data-theme="dark"
    role="group"
    aria-label="文件标签"
    class="col-span-full grid min-w-0 grid-cols-[var(--x-player-header-columns,minmax(1.25rem,max-content)_minmax(0,1fr))] items-start gap-x-3 bg-transparent text-[13px] leading-5"
  >
    <Icon :name="I.TAG" size="sm" class="mt-0.5 justify-self-center text-white/50" role="img" aria-label="标签" aria-hidden="false" />
    <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <FileTag
        v-for="tag in tags"
        :key="tag.id"
        :as="RouterLink"
        data-app-video-tag
        class="py-0! text-[13px] leading-5 text-white/65 hover:text-white/90"
        :color="tag.color"
        :to="{ name: 'drive', query: { tags: tag.id } }"
        :aria-label="`筛选标签：${tag.name}`"
      >
        {{ tag.name }}
      </FileTag>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { useDataFileInfo } from '@/pages/video/data/useDataFileInfo'
import type { useDataPlaylist } from '@/pages/video/data/useDataPlaylist'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { FileTag } from '@/components/FileTag'
import { I, Icon } from '@/icons'

const props = defineProps<{
  fileInfo: ReturnType<typeof useDataFileInfo>
  playlist: ReturnType<typeof useDataPlaylist>
}>()

const tags = computed(() => props.playlist.state?.data.find(
  item => item.pc === props.fileInfo.state?.pick_code,
)?.fl ?? [])
</script>
