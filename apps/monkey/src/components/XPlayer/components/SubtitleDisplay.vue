<template>
  <div :class="styles.root">
    <div :class="styles.itemContent">
      <!-- 第一行：字幕名称 + 选中标记 -->
      <div :class="styles.firstLine">
        <span :class="styles.label" :title="label">{{ label }}</span>
        <span v-if="pending || selected" class="text-primary shrink-0 text-xs" :role="pending ? 'status' : undefined">{{ pending ? '正在启用…' : '使用中' }}</span>
      </div>
      <!-- 第二行：格式 + 来源 + 操作按钮 -->
      <div :class="styles.secondLine">
        <span v-if="format" class="shrink-0">
          {{ format.toUpperCase() }}
        </span>
        <span v-if="format && source" aria-hidden="true">·</span>
        <span v-if="source" class="min-w-0 truncate">
          {{ sourceLabel }}
        </span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { clsx } from '@/utils/clsx'

interface Props {
  label: string
  format?: string
  source?: string
  subtitleIndex: number | null
  total: number
  selected?: boolean
  pending?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  selected: false,
  pending: false,
})
const sourceLabel = computed(() => ({ 'Built-in': '115 提供', 'Upload': '网盘字幕', 'Thunder': '迅雷' }[props.source ?? ''] ?? props.source))

const styles = clsx({
  root: 'flex w-full items-start gap-2',
  index: 'text-base-content/50 mt-0.5 shrink-0 text-right text-xs leading-4 tabular-nums',
  itemContent: 'flex min-w-0 flex-1 flex-col gap-0.5',
  firstLine: 'flex items-center gap-1.5',
  secondLine: 'x-player-subtitle-details text-base-content/55 flex min-w-0 items-center gap-1 text-xs font-normal',
  label: 'line-clamp-2 min-w-0 flex-1 text-sm leading-5 font-medium break-all',
})
</script>
