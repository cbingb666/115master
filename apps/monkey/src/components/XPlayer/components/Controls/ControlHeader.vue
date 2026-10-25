<template>
  <transition
    enter-active-class="transition-all duration-300 ease-[var(--ui-ease-enter)]"
    leave-active-class="transition-all duration-300 ease-[var(--ui-ease-exit)]"
    enter-from-class="opacity-0"
    leave-to-class="opacity-0"
  >
    <div
      v-if="show"
      ref="controlHeaderRef"
      :class="[styles.root, subtitles.previewed.value && 'max-sm:hidden @max-[24rem]/player:hidden']"
    >
      <div
        :class="[
          styles.content.root,
        ]"
      >
        <div v-if="$slots.leading" class="shrink-0">
          <slot name="leading" />
        </div>
        <div data-theme="dark" :class="styles.content.body">
          <slot name="left" />
          <div class="col-span-full grid min-w-0 grid-cols-subgrid gap-x-2 gap-y-0.5 empty:hidden">
            <slot name="details" />
            <SubtitleInfo />
          </div>
        </div>
        <div class="shrink-0">
          <slot name="right" />
        </div>
      </div>
    </div>
  </transition>
</template>

<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { useControlsMouseDetection } from '@/components/XPlayer/hooks/useControlsMouseDetection'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { clsx } from '@/utils/clsx'
import SubtitleInfo from './SubtitleInfo.vue'

/** 插槽 */
defineSlots<{
  /** 独立的返回入口 */
  leading?: () => void
  /** 头部左侧插槽 */
  left: () => void
  /** 与当前字幕同组的辅助信息 */
  details?: () => void
  /** 头部右侧插槽 */
  right: () => void
}>()

const { controls, subtitles } = usePlayerContext()

const styles = clsx({
  root: [
    'relative',
    'transform-gpu',
  ],
  content: {
    root: 'relative flex items-start gap-3 px-4 py-5 sm:px-6',
    /** 辅助信息使用固定图标列，序号只参与标题行布局。 */
    body: 'grid min-w-0 flex-1 grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 gap-y-0.5 bg-transparent drop-shadow-[0_1px_1px_rgb(0_0_0/0.8)] [--x-player-header-columns:subgrid] [&>*]:col-span-full',
  },
})

const controlHeaderRef = shallowRef<HTMLDivElement | null>(null)

useControlsMouseDetection(controlHeaderRef)

/** 显示/隐藏控制栏 */
const show = computed(() => {
  return controls.visible.value
})
</script>
