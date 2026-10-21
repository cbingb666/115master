<template>
  <div v-if="fileInfo.error" :class="styles.container.error">
    <div class="flex items-center gap-2">
      <Icon :name="I.ERROR" class="text-error" />获取文件信息失败
    </div>
    <div>{{ fileInfo.error }}</div>
  </div>
  <div v-else-if="fileInfo.isLoading || (!fileInfo.isLoading && !fileInfo.isReady)" :class="styles.container.main" class="min-h-11 items-center">
    <div data-app-video-title-skeleton class="skeleton col-span-full h-7 w-80 max-w-full rounded-lg" />
  </div>
  <div v-else :class="styles.container.main">
    <div :class="styles.fileInfo.container">
      <div :class="styles.fileInfo.title">
        <span v-if="position" data-app-video-position :class="styles.fileInfo.position">{{ position }}</span>
        <div class="flex min-w-0 items-baseline gap-2">
          <h2 data-app-video-title :class="styles.fileInfo.name" :title="name">
            {{ name }}
          </h2>
          <span aria-hidden="true" class="shrink-0 text-xs text-white/25">·</span>
          <span :class="styles.fileInfo.size">
            {{ format.fileSize(Number(fileInfo.state?.file_size)) }}
          </span>
        </div>
      </div>
      <div v-if="path.length" class="col-span-full grid min-w-0 grid-cols-subgrid items-start gap-x-2 text-[13px] leading-5">
        <Icon :name="I.PATH" size="sm" class="mt-0.5 justify-self-start text-white/65" role="img" aria-label="目录" aria-hidden="false" />
        <nav aria-label="目录" :class="styles.fileInfo.path.container">
          <ul class="min-w-0">
            <li v-for="item in path" :key="item.cid" class="min-w-0 before:shrink-0">
              <a :href="`#/drive/${item.cid}`" :title="item.name" class="min-w-0">
                <span class="truncate">{{ item.name }}</span>
              </a>
            </li>
          </ul>
        </nav>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { useDataFileInfo } from '@/pages/video/data/useDataFileInfo'
import type { useDataPlaylist } from '@/pages/video/data/useDataPlaylist'
import { format } from '@115master/utils'
import { computed } from 'vue'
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
    main: 'col-span-full grid min-w-0 flex-1 grid-cols-[var(--x-player-header-columns,1.25rem_minmax(0,1fr))] gap-x-2',
    error: 'text-error col-span-full',
  },
  /** 文件信息样式 */
  fileInfo: {
    container: 'col-span-full grid min-w-0 grid-cols-subgrid gap-x-2 gap-y-2',
    title: 'col-span-full flex min-w-0 items-center gap-2.5',
    name: 'min-w-0 truncate text-lg leading-7 font-semibold text-white sm:text-xl',
    position: 'inline-flex shrink-0 items-center justify-center rounded-md bg-white/10 px-1.5 py-0.5 text-[11px] leading-4 font-medium whitespace-nowrap text-white/80 tabular-nums',
    size: 'shrink-0 text-xs leading-5 whitespace-nowrap text-white/65',
    path: {
      container: [
        'breadcrumbs',
        'min-w-0 p-0 text-[13px] leading-5 text-white/85 [&_a]:rounded-sm [&_a]:outline-none [&_a]:hover:text-white [&_a]:focus-visible:ring-2 [&_a]:focus-visible:ring-white/60',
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
