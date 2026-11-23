import { Drawer, NavigationStack } from '@115master/ui'
import { defineComponent, nextTick, onScopeDispose, shallowRef, watch } from 'vue'
import MediaPanelHeader from '@/components/MediaPanelHeader'
import { EVENTS } from '@/components/XPlayer/events'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import VideoEnhanceSettings from './Controls/VideoEnhanceSettings'
import SubtitlePanel from './SubtitlePanel'
import './PlayerViewport.css'

export default defineComponent({
  setup(_, { slots }) {
    const { subtitles, videoEnhance, eventMitt, rootProps, rootPropsVm, modal, popupActive } = usePlayerContext()
    const colorPanelOpen = videoEnhance.panelOpen
    const viewport = shallowRef<HTMLDivElement | null>(null)
    let returnFocus: HTMLElement | undefined
    let outsideDismiss = false
    let pointer: { id: number, x: number, y: number, stationary: boolean } | undefined

    function rememberFocus() {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    }

    function openColorPanel() {
      colorPanelOpen.value = true
    }

    function closeColorPanel() {
      colorPanelOpen.value = false
    }

    eventMitt.on(EVENTS.OPEN_CURRENT_SUBTITLE_TIMELINE, rememberFocus)
    eventMitt.on(EVENTS.OPEN_VIDEO_ENHANCE_SETTINGS, openColorPanel)
    onScopeDispose(() => {
      eventMitt.off(EVENTS.OPEN_CURRENT_SUBTITLE_TIMELINE, rememberFocus)
      eventMitt.off(EVENTS.OPEN_VIDEO_ENHANCE_SETTINGS, openColorPanel)
    })
    watch(() => rootProps.sources.value, closeColorPanel, { flush: 'sync' })
    watch(subtitles.panelOpen, (open) => {
      if (open) {
        outsideDismiss = false
        rememberFocus()
        closeColorPanel()
        rootPropsVm.showPlaylist.value = false
      }
    }, { flush: 'sync' })
    watch(colorPanelOpen, (open) => {
      if (open) {
        outsideDismiss = false
        rememberFocus()
        if (subtitles.panelOpen.value)
          subtitles.closePanel()
        rootPropsVm.showPlaylist.value = false
      }
    }, { flush: 'sync' })
    watch(rootPropsVm.showPlaylist, (open) => {
      if (open) {
        if (subtitles.panelOpen.value)
          subtitles.closePanel()
        closeColorPanel()
      }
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
      if (subtitles.panelOpen.value || colorPanelOpen.value) {
        outsideDismiss = true
        if (subtitles.panelOpen.value)
          subtitles.closePanel()
        else
          closeColorPanel()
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
      if (subtitles.panelOpen.value || colorPanelOpen.value || rootPropsVm.showPlaylist.value)
        return
      if (!outsideDismiss && !modal.active.value && !popupActive.value && document.activeElement === document.body) {
        const trigger = returnFocus?.isConnected && returnFocus.getClientRects().length && !returnFocus.closest('[inert]')
          ? returnFocus
          : viewport.value?.querySelector<HTMLButtonElement>('[aria-label="更多"]')
        trigger?.focus({ preventScroll: true })
      }
      returnFocus = undefined
      outsideDismiss = false
    }
    return () => (
      <div class="x-player-viewport-layout min-h-0 min-w-0" {...{ onPointerdownCapture: pointerDown, onPointermoveCapture: pointerMove, onPointerupCapture: pointerUp, onPointercancelCapture: cancelPointer, onClickCapture: outsideClick }}>
        <div ref={viewport} class="x-player-viewport @container/player relative min-h-0 min-w-0" data-app-player-viewport="">{slots.default?.()}</div>
        <Drawer open={subtitles.panelOpen.value} modal={false} label="字幕" class="x-player-side-drawer" data-app-xplayer-shortcuts="" onUpdate:open={open => !open && subtitles.closePanel()} onClosed={restoreFallbackFocus}>
          <SubtitlePanel {...{ onKeydown: (event: KeyboardEvent) => event.stopPropagation(), onKeyup: (event: KeyboardEvent) => event.stopPropagation() }} />
        </Drawer>
        <Drawer open={colorPanelOpen.value} modal={false} label="视频色彩" class="x-player-side-drawer" data-app-xplayer-shortcuts="" onUpdate:open={open => !open && closeColorPanel()} onClosed={restoreFallbackFocus}>
          <div class="x-player-settings-surface flex h-full min-h-0 w-full flex-col overflow-hidden">
            <MediaPanelHeader title="视频色彩" closeLabel="关闭视频色彩面板" onClose={closeColorPanel} />
            <NavigationStack size="sm" fill showHeader={false} title="视频色彩" pageKey="color" closeLabel="关闭视频色彩面板" edgeFade>
              <VideoEnhanceSettings />
            </NavigationStack>
          </div>
        </Drawer>
        {slots.drawer?.()}
      </div>
    )
  },
})
