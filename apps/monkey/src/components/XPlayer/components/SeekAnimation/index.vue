<template>
  <div class="pointer-events-none absolute inset-0 overflow-hidden" aria-live="polite" aria-atomic="true">
    <div
      v-if="feedback"
      :key="feedback.sequence"
      class="seek-feedback absolute top-1/2 flex h-1/2 w-[8%] min-w-14 -translate-y-1/2 items-center justify-center text-white transition-[opacity,transform] duration-200 motion-reduce:transition-none"
      :class="feedback.direction === 'forward' ? 'right-0' : 'left-0'"
      :style="{ opacity: feedback.fading ? 0 : 1 }"
      :data-direction="feedback.direction"
      :data-fading="feedback.fading"
      role="status"
      :aria-label="label"
    >
      <div class="flex flex-col items-center gap-1">
        <div class="seek-arrows flex gap-px" :class="feedback.direction === 'backward' ? 'rotate-180' : ''" aria-hidden="true">
          <svg
            v-for="index in 3"
            :key="index"
            class="seek-arrow"
            :style="{ animationDelay: `${(index - 1) * 100}ms` }"
            viewBox="0 0 13 16"
            focusable="false"
          >
            <path d="M 1.5 2 L 11.5 8 L 1.5 14 Z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
          </svg>
        </div>
        <span class="text-[13px] leading-4 font-medium tabular-nums">{{ value }} <span class="text-[11px]">{{ unit }}</span></span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { SeekFeedback } from '../../hooks/useSeekFeedback'
import { computed } from 'vue'

const props = defineProps<{ feedback: SeekFeedback | null }>()
const value = computed(() => props.feedback?.kind === 'rate'
  ? props.feedback.rate
  : Number((props.feedback?.seconds ?? 0).toFixed(1)))
const unit = computed(() => props.feedback?.kind === 'rate' ? '×' : '秒')
const label = computed(() => props.feedback?.kind === 'rate'
  ? `快速播放 ${value.value} 倍`
  : `${props.feedback?.direction === 'forward' ? '快进' : '快退'} ${value.value} 秒`)
</script>

<style scoped>
.seek-feedback {
  --seek-offset: -6px;
  --seek-arrow-offset: -1px;
  isolation: isolate;
  text-shadow: 0 1px 2px rgb(0 0 0 / 70%);
  transform: translateX(0);
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
  animation: seek-enter 240ms cubic-bezier(0.22, 1, 0.36, 1) backwards;
}

.seek-feedback[data-direction='forward'] {
  --seek-offset: 6px;
  --seek-arrow-offset: 1px;
}

.seek-feedback[data-fading='true'] {
  transition-timing-function: cubic-bezier(0.4, 0, 1, 1);
  transform: translateX(var(--seek-offset));
}

.seek-feedback::before {
  position: absolute;
  z-index: -1;
  top: 0;
  right: 0;
  height: 100%;
  aspect-ratio: 1;
  border-radius: 50%;
  background: radial-gradient(
    circle closest-side,
    rgb(0 0 0 / 36%) 0%,
    rgb(0 0 0 / 34%) 50%,
    rgb(0 0 0 / 24%) 72%,
    rgb(0 0 0 / 10%) 88%,
    transparent 100%
  );
  content: '';
}

.seek-feedback[data-direction='forward']::before {
  right: auto;
  left: 0;
}

.seek-arrows {
  translate: var(--seek-arrow-offset) 0;
  filter: drop-shadow(0 1px 1px rgb(0 0 0 / 55%));
}

.seek-arrow {
  width: 0.75rem;
  height: 1rem;
  animation: seek-arrow 600ms ease-in-out infinite both;
}

@keyframes seek-enter {
  from {
    opacity: 0;
    transform: translateX(var(--seek-offset));
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}

@keyframes seek-arrow {
  0%,
  100% {
    opacity: 0.78;
  }
  50% {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .seek-feedback,
  .seek-feedback::before,
  .seek-arrow {
    animation: none;
  }

  .seek-feedback[data-direction] {
    --seek-offset: 0px;
  }
}
</style>
