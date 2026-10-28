<template>
  <div class="flex min-h-0 min-w-0 flex-col sm:flex-row">
    <div ref="viewport" class="@container/player relative min-h-0 min-w-0 flex-1" data-app-player-viewport>
      <slot />
    </div>
    <div
      v-if="subtitles.panelOpen.value"
      class="h-[65%] min-h-0 w-full shrink-0 cursor-auto sm:h-full sm:w-96 sm:max-w-[45%]"
      @keydown.stop
      @keyup.stop
    >
      <SubtitlePanel />
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, useTemplateRef, watch } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import SubtitlePanel from './SubtitlePanel.vue'

const { subtitles } = usePlayerContext()
const viewport = useTemplateRef('viewport')
let returnFocus: HTMLElement | undefined

watch(subtitles.panelOpen, async (open) => {
  if (open) {
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    return
  }
  await nextTick()
  if (subtitles.panelOpen.value)
    return
  const target = returnFocus?.isConnected && returnFocus.getClientRects().length
    ? returnFocus
    : viewport.value?.querySelector<HTMLButtonElement>('[aria-label="更多"]')
  target?.focus({ preventScroll: true })
  returnFocus = undefined
}, { flush: 'sync' })
</script>
