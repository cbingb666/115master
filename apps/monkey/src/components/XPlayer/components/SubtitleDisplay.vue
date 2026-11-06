<template>
  <div :class="styles.root" class="h-17 px-4 py-3">
    <div :class="styles.itemContent">
      <!-- 名称保持单行，完整名称可通过提示查看。 -->
      <div :class="styles.firstLine">
        <button type="button" :class="[styles.label, selected && 'text-primary']" class="x-player-subtitle-select x-player-subtitle-label text-left" :title="label" :aria-label="`查看 ${label}`" :disabled="previewDisabled" :data-app-subtitle-preview="previewType === 'list' ? previewId : undefined" :data-app-search-preview="previewType === 'search' ? previewId : undefined" @click="$emit('preview')">
          {{ label }}
        </button>
      </div>
      <!-- 格式与来源不占用操作按钮的位置。 -->
      <div :class="styles.secondLine">
        <span v-if="format" class="badge badge-sm bg-base-content/20 text-base-content shrink-0 border-0">
          {{ format.toUpperCase() }}
        </span>
        <span v-if="source" class="badge badge-sm bg-base-content/20 text-base-content min-w-0 truncate border-0">
          {{ sourceLabel }}
        </span>
        <slot name="meta-action" />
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
  selected?: boolean
  previewDisabled?: boolean
  previewType: 'list' | 'search'
  previewId: string
}

const props = defineProps<Props>()
defineEmits<{ preview: [] }>()
const sourceLabel = computed(() => subtitleSourceLabel(props.source))

const styles = clsx({
  root: 'flex min-w-0 flex-1 items-start gap-2',
  itemContent: 'flex min-w-0 flex-1 flex-col gap-0.5',
  firstLine: 'flex items-center gap-1.5',
  secondLine: 'ui-text-muted flex min-w-0 items-center gap-1 text-xs font-normal',
  label: 'focus-visible:outline-primary max-w-full min-w-0 truncate text-sm leading-5 font-normal focus-visible:outline-2',
})
</script>
