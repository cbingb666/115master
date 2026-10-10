<template>
  <div v-if="fileInfo.error" :class="styles.container.error">
    <div class="flex items-center gap-2">
      <Icon :name="I.ERROR" class="text-error" />获取文件信息失败
    </div>
    <div>{{ fileInfo.error }}</div>
  </div>
  <div v-else-if="fileInfo.isLoading || (!fileInfo.isLoading && !fileInfo.isReady)" :class="styles.container.main" class="self-center">
    <div data-app-video-title-skeleton class="skeleton h-7 w-80 max-w-full rounded-lg" />
  </div>
  <div v-else :class="styles.container.main">
    <div :class="styles.fileInfo.container">
      <div :class="styles.fileInfo.file">
        <!-- 文件名 -->
        <span data-app-video-title :class="styles.fileInfo.name">
          <span
            v-if="position"
            data-app-video-position
            :class="styles.fileInfo.position"
          >{{ position }}</span>{{ position ? ' ' : '' }}
          <span>{{ name }}</span>
        </span>
        <!-- 文件大小 -->
        <span :class="styles.fileInfo.size">
          {{ format.fileSize(Number(fileInfo.state?.file_size)) }}
        </span>
      </div>
      <!-- 目录 -->
      <div :class="styles.fileInfo.path.container">
        <ul>
          <li v-for="item in path" :key="item.cid">
            <a
              :href="`#/drive/${item.cid}`"
            >
              {{ item.name }}
            </a>
          </li>
        </ul>
      </div>
      <!-- 标签 -->
      <div
        v-if="tags.length > 0"
        data-app-video-tags
        data-theme="dark"
        :class="styles.fileInfo.tags"
        aria-label="文件标签"
      >
        <FileTag
          v-for="tag in tags"
          :key="tag.id"
          :as="RouterLink"
          data-app-video-tag
          :color="tag.color"
          :to="{ name: 'drive', query: { tags: tag.id } }"
          :aria-label="`筛选标签：${tag.name}`"
        >
          {{ tag.name }}
        </FileTag>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { useDataFileInfo } from '@/pages/video/data/useDataFileInfo'
import type { useDataPlaylist } from '@/pages/video/data/useDataPlaylist'
import { format } from '@115master/utils'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { FileTag } from '@/components/FileTag'
import { I, Icon } from '@/icons'
import { clsx } from '@/utils/clsx'

const props = defineProps<{
  /** 文件信息 */
  fileInfo: ReturnType<typeof useDataFileInfo>
  /** 播放列表 */
  playlist: ReturnType<typeof useDataPlaylist>
}>()

const styles = clsx({
  /** 容器样式 */
  container: {
    main: 'mx-2 flex min-w-0 flex-1 items-start gap-4',
    error: 'text-error',
  },
  /** 文件信息样式 */
  fileInfo: {
    container: 'flex min-w-0 flex-1 flex-col',
    file: 'flex flex-wrap items-baseline gap-2 tracking-tight',
    name: 'app-text-shadow-dark line-clamp-2 text-xl font-semibold text-white',
    position: 'mr-2 inline-block rounded-md bg-white px-1.5 py-0.5 align-baseline text-sm font-medium tracking-normal whitespace-nowrap text-black/70',
    size: 'app-text-shadow-dark flex-shrink-0 text-xs font-medium tracking-wide whitespace-nowrap text-white',
    tags: 'mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 bg-transparent',
    path: {
      container: [
        'breadcrumbs',
        'text-xs font-medium text-white',
        'tracking-wide',
        'app-text-shadow-dark',
      ],
    },
  },
})

const path = computed(() => {
  return (props.playlist.state?.path ?? []).filter(
    item => Number(item.cid) !== 0,
  )
})

const name = computed(() => {
  return props.fileInfo.state?.file_name?.toUpperCase() ?? ''
})

const tags = computed(() => {
  return props.playlist.state?.data.find(
    item => item.pc === props.fileInfo.state?.pick_code,
  )?.fl ?? []
})

const position = computed(() => {
  const data = props.playlist.state?.data
  if (!data || data.length <= 1) {
    return
  }

  const index = data.findIndex(
    item => item.pc === props.fileInfo.state?.pick_code,
  )
  if (index < 0) {
    return
  }

  return `${index + 1}/${data.length}`
})
</script>
