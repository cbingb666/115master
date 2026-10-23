<template>
  <svg class="volume-icon" :data-muted="muted" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <defs>
      <mask :id="id" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <rect width="24" height="24" fill="#fff" />
        <path class="slash" d="M4.5 3.5 L20.5 20.5" fill="none" stroke="#000" stroke-width="4.8" stroke-linecap="round" pathLength="1" />
      </mask>
    </defs>
    <path :mask="`url(#${id})`" d="M3 9 L7 9 L12 5 L12 19 L7 15 L3 15 Z" fill="currentColor" stroke="currentColor" stroke-width="0.5" stroke-linejoin="round" />
    <g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
      <path class="wave" :class="{ visible: !muted && volume > 0 }" d="M15 8.5 C17.5 10.3 17.5 13.7 15 15.5" pathLength="1" />
      <path class="wave" :class="{ visible: !muted && volume >= 50 }" d="M18 5.5 C22.5 9 22.5 15 18 18.5" pathLength="1" />
      <path class="slash" d="M4.5 3.5 L20.5 20.5" pathLength="1" />
    </g>
  </svg>
</template>

<script setup lang="ts">
import { useId } from 'vue'

defineProps<{ volume: number, muted: boolean }>()

const id = useId()
</script>

<style scoped>
.wave {
  opacity: 0;
  transform: scale(0.75);
  transform-box: view-box;
  transform-origin: center;
  stroke-dasharray: 1;
  stroke-dashoffset: 0.4;
  transition:
    opacity 200ms var(--ui-ease-standard),
    transform 200ms var(--ui-ease-move),
    stroke-dashoffset 200ms var(--ui-ease-move);
}

.wave.visible {
  opacity: 1;
  transform: scale(1);
  stroke-dashoffset: 0;
}

.slash {
  opacity: 0;
  stroke-dasharray: 1;
  stroke-dashoffset: 1;
  transition:
    opacity 200ms var(--ui-ease-standard),
    stroke-dashoffset 200ms var(--ui-ease-move);
}

.volume-icon[data-muted='true'] .slash {
  opacity: 1;
  stroke-dashoffset: 0;
}

@media (prefers-reduced-motion: reduce) {
  .wave,
  .slash {
    transition: none;
  }
}
</style>
