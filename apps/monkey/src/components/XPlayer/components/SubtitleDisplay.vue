<template>
  <div :class="styles.root">
    <div :class="styles.itemContent">
      <!-- 名称保留两行，状态留在下方，避免长名称挤压操作。 -->
      <div :class="styles.firstLine">
        <span :class="[styles.label, selected ? 'font-medium' : 'font-normal']" :title="label">{{ label }}</span>
      </div>
      <!-- 格式与来源不占用操作按钮的位置。 -->
      <div :class="styles.secondLine">
        <span v-if="format" class="shrink-0">
          {{ format.toUpperCase() }}
        </span>
        <span v-if="format && source" aria-hidden="true">·</span>
        <span v-if="source" class="min-w-0 truncate">
          {{ sourceLabel }}
        </span>
        <template v-if="pending || selected">
          <span aria-hidden="true">·</span>
          <span class="text-primary shrink-0" :role="pending ? 'status' : undefined">{{ pending ? '正在启用…' : '使用中' }}</span>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { subtitleSourceLabel } from '@/components/SubtitlePreview/subtitleSourceLabel'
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
const sourceLabel = computed(() => subtitleSourceLabel(props.source))

const styles = clsx({
  root: 'flex min-w-0 flex-1 items-start gap-2',
  index: 'text-base-content/50 mt-0.5 shrink-0 text-right text-xs leading-4 tabular-nums',
  itemContent: 'flex min-w-0 flex-1 flex-col gap-0.5',
  firstLine: 'flex items-center gap-1.5',
  secondLine: 'ui-text-muted flex min-w-0 items-center gap-1 text-xs font-normal',
  label: 'line-clamp-2 min-w-0 flex-1 text-sm leading-5 break-all',
})
</script>
