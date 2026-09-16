<template>
  <section v-if="desktop" v-show="open" class="ui-z-fab border-base-content/15 bg-base-100 fixed right-4 bottom-4 flex h-144 max-h-[calc(100dvh-2rem)] w-lg max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border shadow-2xl" aria-label="上传任务中心">
    <header class="upload-window-header absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-3 px-4 py-3">
      <h2 class="font-semibold">
        上传任务
      </h2>
      <Button variant="glass-floating" size="sm" aria-label="收起上传任务" @click="emit('update:open', false)">
        收起
      </Button>
    </header>
    <div role="region" aria-label="上传任务内容" class="min-h-0 flex-1 scroll-pt-18 overflow-y-auto overscroll-contain px-4 pt-18 pb-4">
      <slot />
    </div>
  </section>
  <Dialog v-else-if="!desktop" :open="open" title="上传任务" size="lg" :inset="false" @update:open="emit('update:open', $event)">
    <div role="region" aria-label="上传任务内容" class="h-144 max-h-[calc(100dvh-1rem)] scroll-pt-22 overflow-y-auto overscroll-contain px-5 pt-22 pb-5">
      <slot />
    </div>
  </Dialog>
</template>

<script setup lang="ts">
import { Button, Dialog } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'

defineProps<{ open: boolean }>()
const emit = defineEmits<{ 'update:open': [open: boolean] }>()
const desktop = useMediaQuery('(min-width: 640px)')
</script>

<style scoped>
.upload-window-header {
  isolation: isolate;
}

.upload-window-header::before {
  position: absolute;
  z-index: -1;
  inset: 0 0 -1rem;
  pointer-events: none;
  content: '';
  background: linear-gradient(
    to bottom,
    color-mix(in oklch, var(--color-base-100) 96%, transparent) 0%,
    color-mix(in oklch, var(--color-base-100) 84%, transparent) 55%,
    transparent 100%
  );
}
</style>
