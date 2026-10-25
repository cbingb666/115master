<template>
  <svg class="play-icon" :data-paused="paused" viewBox="2 2 20 20" fill="currentColor" aria-hidden="true" focusable="false">
    <rect class="left" width="24" height="24" />
    <rect class="right" width="24" height="24" />
  </svg>
</template>

<script setup lang="ts">
defineProps<{ paused: boolean }>()
</script>

<style scoped>
.play-icon rect {
  transition: clip-path 200ms var(--ui-ease-move);
}

/* 播放态两片略微重叠，避免缩放后的接缝透底。 */
.left {
  clip-path: polygon(33.333% 20.833%, 55.208% 34.754%, 55.208% 65.246%, 33.333% 79.167%);
}

.right {
  clip-path: polygon(53.125% 33.428%, 79.167% 50%, 79.167% 50%, 53.125% 66.572%);
}

.play-icon[data-paused='false'] .left {
  clip-path: polygon(29.167% 20.833%, 41.667% 20.833%, 41.667% 79.167%, 29.167% 79.167%);
}

.play-icon[data-paused='false'] .right {
  clip-path: polygon(58.333% 20.833%, 70.833% 20.833%, 70.833% 79.167%, 58.333% 79.167%);
}

@media (prefers-reduced-motion: reduce) {
  .play-icon rect {
    transition: none;
  }
}
</style>
