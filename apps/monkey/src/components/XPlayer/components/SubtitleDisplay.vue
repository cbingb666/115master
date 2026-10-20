<template>
  <div :class="styles.root">
    <span
      v-if="subtitleIndex !== null"
      :class="styles.index"
      :style="{ width: `${Math.max(2, String(total).length)}ch` }"
    >
      {{ subtitleIndex }}
    </span>
    <div :class="styles.itemContent">
      <!-- 第一行：字幕名称 + 选中标记 -->
      <div :class="styles.firstLine">
        <span :class="styles.label">{{ label }}</span>
        <span class="text-primary flex w-6 shrink-0 justify-center" :class="!selected && 'invisible'" aria-hidden="true">
          <Icon :name="I.CHECK" size="xs" />
        </span>
      </div>
      <!-- 第二行：格式 + 来源 + 操作按钮 -->
      <div :class="styles.secondLine">
        <span v-if="format" class="shrink-0">
          {{ format.toUpperCase() }}
        </span>
        <span v-if="format && source" aria-hidden="true">·</span>
        <span v-if="source" class="min-w-0 truncate">
          {{ source }}
        </span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { I, Icon } from '@/icons'
import { clsx } from '@/utils/clsx'

interface Props {
  label: string
  format?: string
  source?: string
  subtitleIndex: number | null
  total: number
  selected?: boolean
}

withDefaults(defineProps<Props>(), {
  selected: false,
})

const styles = clsx({
  root: 'flex w-full items-start gap-2',
  index: 'text-base-content/50 mt-0.5 shrink-0 text-right text-xs leading-4 tabular-nums',
  itemContent: 'flex min-w-0 flex-1 flex-col gap-0.5',
  firstLine: 'flex items-center gap-1.5',
  secondLine: 'x-player-subtitle-details text-base-content/55 flex min-w-0 items-center gap-1 text-xs font-normal',
  label: 'min-w-0 flex-1 truncate text-sm leading-5 font-medium',
})
</script>
