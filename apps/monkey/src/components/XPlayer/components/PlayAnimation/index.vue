<template>
  <div data-app-player-play-animation class="pointer-events-none absolute inset-0 m-auto size-20">
    <span class="sr-only" role="status" aria-label="播放状态" aria-atomic="true">{{ label }}</span>
    <div
      v-if="ready"
      data-app-player-playback
      class="playback flex size-full items-center justify-center rounded-full bg-black/30 text-white drop-shadow-xs/60"
      :data-paused="paused"
      aria-hidden="true"
    >
      <PlayIcon :paused="paused" class="size-[61.8%]" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import PlayIcon from '../PlayIcon.vue'

const { playerCore } = usePlayerContext()
const ready = computed(() => !!playerCore.value?.canplay)
const paused = computed(() => playerCore.value?.paused ?? true)
const label = computed(() => ready.value ? paused.value ? '已暂停' : '正在播放' : '')
</script>

<style scoped>
.playback {
  opacity: 0;
  transition: opacity 200ms var(--ui-ease-exit);
}

.playback[data-paused='true'] {
  opacity: 1;
  transition-timing-function: var(--ui-ease-enter);
}

@media (prefers-reduced-motion: reduce) {
  .playback {
    transition: none;
  }
}
</style>
