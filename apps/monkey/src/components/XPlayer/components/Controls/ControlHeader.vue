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
      :class="[styles.root]"
    >
      <div :class="styles.bg" />
      <div
        :class="[
          styles.content.root,
        ]"
      >
        <div v-if="$slots.leading" class="shrink-0">
          <slot name="leading" />
        </div>
        <div :class="styles.content.body">
          <slot name="left" />
          <div class="col-span-full grid min-w-0 grid-cols-subgrid gap-x-3 gap-y-1 empty:hidden">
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

const { controls } = usePlayerContext()

const styles = clsx({
  root: [
    'relative',
    'transform-gpu',
  ],
  content: {
    root: 'relative flex items-start gap-4 px-5 py-6 sm:px-6',
    /** 所有信息行共享序号的内在列宽，长序号与图标不再各自计算内容起点。 */
    body: 'grid min-w-0 flex-1 grid-cols-[minmax(1.25rem,max-content)_minmax(0,1fr)] gap-x-3 gap-y-1 [--x-player-header-columns:subgrid] [&>*]:col-span-full',
  },
  bg: [
    'absolute inset-0 bottom-[-200%]',
    'bg-[linear-gradient(to_bottom,rgba(0,0,0,0.45)_0%,rgba(0,0,0,0.32)_22%,rgba(0,0,0,0.26)_32%,rgba(0,0,0,0.20)_42%,rgba(0,0,0,0.14)_52%,rgba(0,0,0,0.08)_62%,rgba(0,0,0,0.03)_72%,rgba(0,0,0,0)_100%)]',
    'pointer-events-none',
  ],
})

const controlHeaderRef = shallowRef<HTMLDivElement | null>(null)

useControlsMouseDetection(controlHeaderRef)

/** 显示/隐藏控制栏 */
const show = computed(() => {
  return controls.visible.value
})
</script>
