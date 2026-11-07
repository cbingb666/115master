<template>
  <div class="x-player-viewport-layout min-h-0 min-w-0" @pointerdown.capture="pointerDown" @pointermove.capture="pointerMove" @pointerup.capture="pointerUp" @pointercancel.capture="cancelPointer" @click.capture="outsideClick">
    <div ref="viewport" class="x-player-viewport @container/player relative min-h-0 min-w-0" data-app-player-viewport>
      <slot />
    </div>
    <Drawer
      :open="subtitles.panelOpen.value"
      :modal="false"
      label="字幕"
      class="x-player-side-drawer"
      data-app-xplayer-shortcuts
      @update:open="open => !open && subtitles.closePanel()"
      @closed="restoreFallbackFocus"
    >
      <SubtitlePanel @keydown.stop @keyup.stop />
    </Drawer>
    <slot name="drawer" />
  </div>
</template>

<script setup lang="ts">
import { Drawer } from '@115master/ui'
import { nextTick, onScopeDispose, useTemplateRef, watch } from 'vue'
import { EVENTS } from '@/components/XPlayer/events'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import SubtitlePanel from './SubtitlePanel.vue'

const { subtitles, eventMitt, rootPropsVm, modal, popupActive } = usePlayerContext()
const viewport = useTemplateRef('viewport')
let returnFocus: HTMLElement | undefined
let outsideDismiss = false
let pointer: { id: number, x: number, y: number, stationary: boolean } | undefined

function rememberFocus() {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
}

eventMitt.on(EVENTS.OPEN_CURRENT_SUBTITLE_TIMELINE, rememberFocus)
onScopeDispose(() => eventMitt.off(EVENTS.OPEN_CURRENT_SUBTITLE_TIMELINE, rememberFocus))
watch(subtitles.panelOpen, (open) => {
  if (open) {
    outsideDismiss = false
    rememberFocus()
    rootPropsVm.showPlaylist.value = false
  }
}, { flush: 'sync' })
watch(rootPropsVm.showPlaylist, (open) => {
  if (open && subtitles.panelOpen.value)
    subtitles.closePanel()
}, { flush: 'sync' })

function pointerDown(event: PointerEvent) {
  pointer = event.isPrimary && event.button === 0
    ? { id: event.pointerId, x: event.clientX, y: event.clientY, stationary: true }
    : undefined
}

function pointerMove(event: PointerEvent) {
  if (pointer?.id === event.pointerId)
    pointer.stationary &&= Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 8
}

const pointerUp = pointerMove

function cancelPointer() {
  pointer = undefined
}

function outsideClick(event: MouseEvent) {
  const stationary = pointer?.stationary
  pointer = undefined
  if (!stationary || event.button !== 0 || modal.active.value || popupActive.value)
    return
  const target = event.target
  if (!(target instanceof Element))
    return
  if (target.closest('[data-ui-drawer-panel], [data-ui-popup], [data-ui-popup-positioner], button, a, input, select, textarea, summary, [contenteditable], [role="button"], [role="slider"], [role="menu"], [role="menuitem"], [data-app-player-progress-track]'))
    return
  const playArea = target.matches('[data-app-player-play-area]')
  if (subtitles.panelOpen.value) {
    outsideDismiss = true
    subtitles.closePanel()
    if (playArea)
      event.stopPropagation()
  }
  else if (rootPropsVm.showPlaylist.value) {
    rootPropsVm.showPlaylist.value = false
    if (playArea)
      event.stopPropagation()
  }
}

async function restoreFallbackFocus() {
  await nextTick()
  if (!outsideDismiss && !subtitles.panelOpen.value && (!returnFocus?.isConnected || !returnFocus.getClientRects().length))
    viewport.value?.querySelector<HTMLButtonElement>('[aria-label="更多"]')?.focus({ preventScroll: true })
  returnFocus = undefined
  outsideDismiss = false
}
</script>

<style>
.x-player-viewport-layout {
  --x-player-drawer-duration: 300ms;
  --x-player-drawer-width: min(32rem, 45vw);
  --x-player-drawer-height: min(32rem, 60dvh);
}

.x-player-viewport {
  width: 100%;
  height: 100%;
  transition:
    width var(--x-player-drawer-duration) var(--ui-ease-exit),
    height var(--x-player-drawer-duration) var(--ui-ease-exit);
}

.x-player-viewport-layout:has(.x-player-side-drawer[data-ui-drawer-state='open']) .x-player-viewport {
  height: max(0px, calc(100% - var(--x-player-drawer-height)));
  transition-timing-function: var(--ui-ease-enter);
}

.x-player-side-drawer {
  --ui-drawer-duration: var(--x-player-drawer-duration);
  --ui-drawer-size: var(--x-player-drawer-height);
}

/* Use reversible transitions so a close interrupted by reopening does not jump. */
.x-player-side-drawer .ui-drawer__panel {
  animation: none;
}

@media (min-width: 40rem) {
  .x-player-side-drawer {
    --ui-drawer-size: var(--x-player-drawer-width);
  }

  .x-player-viewport-layout:has(.x-player-side-drawer[data-ui-drawer-state='open']) .x-player-viewport {
    width: max(0px, calc(100% - var(--x-player-drawer-width)));
    height: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .x-player-viewport-layout {
    --x-player-drawer-duration: 0ms;
  }
}
</style>
