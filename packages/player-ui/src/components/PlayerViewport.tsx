import { Button, Drawer, DrawerCloseButton, DrawerHeader, DrawerHeaderStart, DrawerTitle, NavigationStack, Tooltip } from '@115master/ui'
import { defineComponent, nextTick, onScopeDispose, shallowRef, watch } from 'vue'
import { EVENTS } from '../events'
import { usePlayerContext } from '../hooks/usePlayerProvide'
import { I, Icon } from '../icons'
import VideoColorSettings from './Controls/VideoColorSettings'
import SubtitlePanel from './SubtitlePanel'
import './PlayerViewport.css'

const VIDEO_COLOR_CLOSE_LABEL = '关闭视频色彩面板'

export default defineComponent({
  setup(_, { slots }) {
    const { subtitles, videoColor, eventMitt, rootProps, rootPropsVm, modal, popupActive } = usePlayerContext()
    const colorPanelOpen = videoColor.panelOpen
    const viewport = shallowRef<HTMLDivElement | null>(null)
    let returnFocus: HTMLElement | undefined
    let outsideDismiss = false
    let pointer: { id: number, x: number, y: number, stationary: boolean } | undefined

    function rememberFocus() {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    }

    eventMitt.on(EVENTS.OPEN_CURRENT_SUBTITLE_TIMELINE, rememberFocus)
    eventMitt.on(EVENTS.OPEN_VIDEO_COLOR_SETTINGS, videoColor.openPanel)
    onScopeDispose(() => {
      eventMitt.off(EVENTS.OPEN_CURRENT_SUBTITLE_TIMELINE, rememberFocus)
      eventMitt.off(EVENTS.OPEN_VIDEO_COLOR_SETTINGS, videoColor.openPanel)
    })
    watch(() => rootProps.sources.value, videoColor.closePanel, { flush: 'sync' })
    watch(subtitles.panelOpen, (open) => {
      if (open) {
        outsideDismiss = false
        rememberFocus()
        videoColor.closePanel()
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
        videoColor.closePanel()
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
          videoColor.closePanel()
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
        <div ref={viewport} class="x-player-viewport @container/player relative size-full min-h-0 min-w-0" data-app-player-viewport="">{slots.default?.()}</div>
        <Drawer open={subtitles.panelOpen.value} modal={false} label="字幕" class="x-player-side-drawer" data-app-xplayer-shortcuts="" onUpdate:open={open => !open && subtitles.closePanel()} onClosed={restoreFallbackFocus}>
          <SubtitlePanel {...{ onKeydown: (event: KeyboardEvent) => event.stopPropagation(), onKeyup: (event: KeyboardEvent) => event.stopPropagation() }} />
        </Drawer>
        <Drawer
          open={colorPanelOpen.value}
          modal={false}
          label="视频色彩"
          initialFocus={`[aria-label="${VIDEO_COLOR_CLOSE_LABEL}"]`}
          class="x-player-side-drawer"
          data-app-xplayer-shortcuts=""
          onUpdate:open={open => !open && videoColor.closePanel()}
          onClosed={restoreFallbackFocus}
        >
          <div class="flex h-full min-h-0 w-full flex-col overflow-hidden">
            <DrawerHeader separator="divider">
              <DrawerHeaderStart>
                <DrawerTitle title="视频色彩">视频色彩</DrawerTitle>
                <Tooltip content="全部重置" placement="bottom">
                  <Button
                    size="sm"
                    shape="circle"
                    variant="ghost"
                    class="pointer-events-auto shrink-0 focus-visible:-outline-offset-2 aria-disabled:cursor-default aria-disabled:translate-none"
                    aria-label="全部重置"
                    aria-disabled={!videoColor.isModified.value || undefined}
                    onClick={() => {
                      if (videoColor.isModified.value)
                        videoColor.reset()
                    }}
                  >
                    <Icon name={I.RESET} size="sm" aria-hidden="true" />
                  </Button>
                </Tooltip>
              </DrawerHeaderStart>
              <DrawerCloseButton label={VIDEO_COLOR_CLOSE_LABEL} onClick={videoColor.closePanel} />
            </DrawerHeader>
            <NavigationStack size="sm" fill showHeader={false} title="视频色彩" pageKey="color" closeLabel={VIDEO_COLOR_CLOSE_LABEL} edgeFade>
              <VideoColorSettings />
            </NavigationStack>
          </div>
        </Drawer>
        {slots.drawer?.()}
      </div>
    )
  },
})
