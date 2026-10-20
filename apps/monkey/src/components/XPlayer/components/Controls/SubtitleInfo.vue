<template>
  <transition
    enter-active-class="transition-all duration-200 ease-[var(--ui-ease-enter)]"
    leave-active-class="transition-all duration-200 ease-[var(--ui-ease-exit)]"
    enter-from-class="opacity-0 -translate-y-1"
    enter-to-class="opacity-100 translate-y-0"
    leave-from-class="opacity-100 translate-y-0"
    leave-to-class="opacity-0 -translate-y-1"
  >
    <div
      v-if="currentSubtitle"
      role="group"
      aria-label="当前字幕"
      :class="[styles.root]"
    >
      <button
        type="button"
        :class="styles.button"
        :aria-label="`选择字幕：${currentSubtitle.label}`"
        aria-haspopup="dialog"
        @click="eventMitt.emit(EVENTS.OPEN_SUBTITLE_SETTINGS, undefined)"
      >
        <Icon :name="I.SUBTITLES" size="sm" :class="styles.icon" role="img" aria-label="字幕" aria-hidden="false" />
        <span :class="styles.label" :title="currentSubtitle.label">
          {{ currentSubtitle.label }}
        </span>
      </button>
    </div>
  </transition>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { EVENTS } from '@/components/XPlayer/events'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'
import { clsx } from '@/utils/clsx'

const { subtitles, controls, eventMitt } = usePlayerContext()

const styles = clsx({
  root: [
    'col-span-full grid min-w-0 grid-cols-[var(--x-player-header-columns,minmax(1.25rem,max-content)_minmax(0,1fr))] items-start gap-x-3',
    'text-[13px] leading-5 drop-shadow-sm',
  ],
  button: 'group col-span-full grid min-w-0 cursor-pointer grid-cols-subgrid items-start gap-x-3 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-white/60',
  icon: 'mt-0.5 justify-self-center text-white/50 transition-colors group-hover:text-white/80 group-focus-visible:text-white/80',
  label: 'min-w-0 truncate font-normal text-white/65 transition-colors group-hover:text-white group-focus-visible:text-white',
})

/** 当前字幕 */
const currentSubtitle = computed(() => {
  if (!subtitles.current.value) {
    return null
  }
  if (!controls.visible.value) {
    return null
  }
  return subtitles.current.value
})
</script>
