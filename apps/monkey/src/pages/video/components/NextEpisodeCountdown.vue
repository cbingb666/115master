<template>
  <div class="countdown-backdrop ui-z-elevated pointer-events-none absolute inset-0 flex items-center justify-center text-white">
    <div ref="content" class="pointer-events-auto flex max-h-full cursor-auto flex-col items-center gap-2 overflow-y-auto p-2 sm:gap-5 sm:p-4" @keydown.esc.prevent.stop="$emit('cancel')" @keydown.stop @keyup.stop>
      <div class="relative grid size-16 shrink-0 place-items-center sm:size-32" role="progressbar" :aria-valuenow="remaining" :aria-valuemax="duration" aria-label="自动播放下一集倒计时">
        <svg class="absolute inset-0 size-full -rotate-90" viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="45" fill="none" stroke="currentColor" stroke-opacity="0.2" stroke-width="7" />
          <circle class="countdown-ring text-primary" cx="50" cy="50" r="45" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" pathLength="100" :style="{ '--duration': `${duration}s`, '--remaining': remaining / duration * 100 }" />
        </svg>
        <span class="text-4xl tabular-nums sm:text-5xl">{{ remaining }}</span>
      </div>
      <p class="text-xl font-medium sm:text-2xl" role="status">
        即将播放下一集
      </p>
      <div class="flex gap-3">
        <Button color="neutral" variant="solid" class="min-w-28 rounded-full border-0" @click="$emit('cancel')">
          取消
        </Button>
        <Button color="primary" variant="solid" class="min-w-28 rounded-full" @click="$emit('next')">
          下一集
        </Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Button } from '@115master/ui'
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue'

const props = defineProps<{ remaining: number, duration: number, autofocus?: boolean }>()
defineEmits<{ cancel: [], next: [] }>()

const content = useTemplateRef('content')
let previousFocus: HTMLElement | null = null

onMounted(() => {
  if (!props.autofocus)
    return
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  content.value?.querySelector('button')?.focus({ preventScroll: true })
})

onBeforeUnmount(() => {
  if (content.value?.contains(document.activeElement) && previousFocus?.isConnected)
    previousFocus.focus({ preventScroll: true })
})
</script>

<style scoped>
.countdown-backdrop {
  background: radial-gradient(
    ellipse 48% 70% at center,
    rgb(0 0 0 / 96%) 0%,
    rgb(0 0 0 / 85%) 28%,
    rgb(0 0 0 / 48%) 72%,
    rgb(0 0 0 / 35%) 100%
  );
}

.countdown-ring {
  stroke-dasharray: 100;
  stroke-dashoffset: calc(100 - var(--remaining));
  animation: countdown var(--duration) var(--ui-ease-linear) forwards;
}

@keyframes countdown {
  from {
    stroke-dashoffset: 0;
  }
  to {
    stroke-dashoffset: 100;
  }
}

@media (prefers-reduced-motion: reduce) {
  .countdown-ring {
    animation: none;
  }
}
</style>
