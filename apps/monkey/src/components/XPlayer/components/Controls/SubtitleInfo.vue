<template>
  <transition
    enter-active-class="transition-all duration-200 ease-[var(--ui-ease-enter)]"
    leave-active-class="transition-all duration-200 ease-[var(--ui-ease-exit)]"
    enter-from-class="opacity-0 translate-y-2"
    enter-to-class="opacity-100 translate-y-0"
    leave-from-class="opacity-100 translate-y-0"
    leave-to-class="opacity-0 translate-y-2"
  >
    <div
      v-if="currentSubtitle"
      :class="[styles.root]"
    >
      <div :class="styles.heading">
        <Icon :name="I.SUBTITLES" :class="styles.icon" />
        <span :class="styles.label" :title="currentSubtitle.label">
          {{ currentSubtitle.label }}
        </span>
      </div>
      <div :class="styles.details">
        {{ details }}
      </div>
    </div>
  </transition>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'
import { clsx } from '@/utils/clsx'

const { subtitles, controls, progressBar } = usePlayerContext()

const styles = clsx({
  root: [
    'absolute right-6 bottom-20 left-9 z-10',
    'flex max-w-xl items-center gap-3 py-1',
    'text-sm leading-5 drop-shadow-sm',
    'pointer-events-none',
  ],
  heading: 'flex min-w-0 items-center gap-2',
  icon: 'size-4.5 shrink-0 text-white/60',
  label: 'truncate font-normal text-white/75',
  details: 'shrink-0 border-l border-white/20 pl-3 text-xs leading-4 text-white/55',
})

/** 当前字幕 */
const currentSubtitle = computed(() => {
  if (!subtitles.current.value) {
    return null
  }
  if (!controls.visible.value
    || progressBar.isHovering.value
  ) {
    return null
  }
  return subtitles.current.value
})

const details = computed(() => [
  subtitles.currentIndex.value !== null ? `No.${subtitles.currentIndex.value}` : null,
  currentSubtitle.value?.format?.toUpperCase(),
  currentSubtitle.value?.source,
].filter(Boolean).join(' · '))
</script>
