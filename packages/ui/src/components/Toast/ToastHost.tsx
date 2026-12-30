import type { ExtractPublicPropTypes, PropType, SlotsType, VNodeChild } from 'vue'
import type { ToastEntry, ToastService, ToastSurface } from './types'
import { computed, defineComponent, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, Teleport, watch } from 'vue'
import { modalHostKey } from '../Modal/context'
import { getDefaultToastService, provideToastService } from './service'
import { ToastItem } from './ToastItem'

const PIP_COMPACT_BREAKPOINT = 360

function supportsPopoverApi(element: HTMLElement | null | undefined): boolean {
  return Boolean(element && typeof element.showPopover === 'function' && typeof element.hidePopover === 'function')
}

function isPopoverOpen(element: HTMLElement): boolean {
  try {
    return element.matches(':popover-open')
  }
  catch {
    return false
  }
}

function getAnnouncementText(entry: ToastEntry | undefined): string {
  if (!entry)
    return ''
  const parts: string[] = []
  if (entry.title)
    parts.push(entry.title)
  if (typeof entry.content === 'string' && entry.content)
    parts.push(entry.content)
  if (entry.description)
    parts.push(entry.description)
  const text = parts.join('：')
  if (!text)
    return ''
  return entry.count > 1 ? `${text}（${entry.count}次）` : text
}

function topmostOpenDialog(doc: Document): Element | null {
  const dialogs = doc.querySelectorAll('dialog[open]')
  return dialogs.length > 0 ? dialogs[dialogs.length - 1]! : null
}

function resolveFullscreenPortal(doc: Document | undefined): HTMLElement | null {
  if (!doc)
    return null
  const fs = doc.fullscreenElement
  if (fs instanceof HTMLElement && fs !== doc.documentElement)
    return fs
  return null
}

const props = {
  service: {
    type: Object as PropType<ToastService>,
    default: undefined,
  },
  surface: {
    type: String as PropType<ToastSurface>,
    default: undefined,
  },
  hostIsolated: {
    type: Boolean,
    default: false,
  },
  topOffset: {
    type: String,
    default: undefined,
  },
} as const

export type ToastHostProps = ExtractPublicPropTypes<typeof props>

export const ToastHost = defineComponent({
  name: 'ToastHost',

  props,

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { slots }) {
    const service = props.service ?? getDefaultToastService()
    provideToastService(service)
    const modalHost = inject(modalHostKey, null)

    const viewportRef = shallowRef<HTMLElement | null>(null)
    const expanded = ref(false)
    const hovered = ref(false)
    const focused = ref(false)
    const dragging = ref(false)
    const topLayerActive = ref(false)
    const fullscreenPortal = shallowRef<HTMLElement | null>(null)
    const pipCompact = ref(false)

    const entries = computed(() => service.entries.value)
    const activeEntries = computed(() => entries.value.filter(item => item.phase !== 'leaving'))
    const hasEntries = computed(() => entries.value.length > 0)
    const effectiveSurface = computed<ToastSurface>(() => service.context.value.surface ?? props.surface ?? 'floating')
    const effectiveHostIsolated = computed(() => Boolean(service.context.value.hostIsolated || props.hostIsolated))
    const effectiveTopOffset = computed(() => service.context.value.topOffset ?? props.topOffset)
    const stopActivationKeys = computed(() => Boolean(service.context.value.stopActivationKeys))
    const modalPortal = computed<HTMLElement | null>(() => {
      if (effectiveHostIsolated.value)
        return null
      const candidate = modalHost?.element.value
      if (typeof HTMLDialogElement !== 'undefined' && candidate instanceof HTMLDialogElement && candidate.isConnected)
        return candidate
      return null
    })
    const portalTarget = computed(() => service.context.value.portalTarget ?? fullscreenPortal.value ?? modalPortal.value)
    const pipMirror = computed(() => service.pipMirror.value)

    const collapsed = computed(() => !expanded.value && !hovered.value && !focused.value && !dragging.value && entries.value.length > 1)
    const hiddenCount = computed(() => Math.max(0, activeEntries.value.length - 1))

    const latestPolite = computed(() => activeEntries.value.find(item => item.type !== 'error'))
    const latestAssertive = computed(() => activeEntries.value.find(item => item.type === 'error'))
    const politeAnnouncement = computed(() => getAnnouncementText(latestPolite.value))
    const assertiveAnnouncement = computed(() => getAnnouncementText(latestAssertive.value))

    let raiseFrame: number | undefined
    let lastRaisedDialog: WeakSet<Element> | undefined
    let needsRaise = false
    let openingOverlays = new WeakSet<Element>()

    function rememberRaisedDialog(doc: Document): void {
      const dialog = topmostOpenDialog(doc)
      lastRaisedDialog = dialog ? new WeakSet([dialog]) : undefined
    }

    function hasOpeningOverlay(doc: Document): boolean {
      try {
        return Array.from(doc.querySelectorAll(':modal, :popover-open')).some(target => openingOverlays.has(target))
      }
      catch {
        return false
      }
    }

    function resetRaise(): void {
      if (raiseFrame !== undefined)
        cancelAnimationFrame(raiseFrame)
      raiseFrame = undefined
      openingOverlays = new WeakSet()
      needsRaise = false
      lastRaisedDialog = undefined
    }

    function syncTopLayer(forceRaise = false): void {
      const el = viewportRef.value
      if (!el?.isConnected) {
        topLayerActive.value = false
        return
      }
      if (!supportsPopoverApi(el)) {
        topLayerActive.value = false
        return
      }
      if (!hasEntries.value) {
        if (isPopoverOpen(el)) {
          try {
            el.hidePopover()
          }
          catch {}
        }
        topLayerActive.value = false
        return
      }

      const open = isPopoverOpen(el)
      if (!open) {
        try {
          el.showPopover()
          topLayerActive.value = true
          rememberRaisedDialog(el.ownerDocument)
        }
        catch {
          topLayerActive.value = false
        }
        return
      }

      topLayerActive.value = true
      if (!forceRaise)
        return

      const root = el.getRootNode()
      const focusedEl = root instanceof ShadowRoot || root instanceof Document ? root.activeElement : null
      try {
        el.hidePopover()
        el.showPopover()
        topLayerActive.value = true
        rememberRaisedDialog(el.ownerDocument)
        if (focusedEl instanceof HTMLElement && el.contains(focusedEl))
          focusedEl.focus({ preventScroll: true })
      }
      catch {
        topLayerActive.value = isPopoverOpen(el)
      }
    }

    function queueRaise(): void {
      if (raiseFrame !== undefined || !hasEntries.value)
        return
      raiseFrame = requestAnimationFrame(() => {
        raiseFrame = undefined
        try {
          const el = viewportRef.value
          if (!el?.isConnected || !hasEntries.value || !supportsPopoverApi(el))
            return
          const currentDialog = topmostOpenDialog(el.ownerDocument)
          const dialogChanged = currentDialog !== null && !lastRaisedDialog?.has(currentDialog)
          if (needsRaise || dialogChanged || hasOpeningOverlay(el.ownerDocument))
            syncTopLayer(true)
        }
        finally {
          openingOverlays = new WeakSet()
          needsRaise = false
        }
      })
    }

    function handleBeforeToggle(event: Event): void {
      const toggleEvent = event as ToggleEvent
      const target = toggleEvent.target
      if (!hasEntries.value || toggleEvent.newState !== 'open' || !(target instanceof HTMLElement) || target === viewportRef.value)
        return
      if (target instanceof HTMLDialogElement || target.hasAttribute('popover')) {
        openingOverlays.add(target)
        queueRaise()
      }
    }

    function handlePageFocus(event: FocusEvent): void {
      const el = viewportRef.value
      if (!el || !hasEntries.value)
        return
      if (event.composedPath().includes(el))
        return
      const currentDialog = topmostOpenDialog(el.ownerDocument)
      if (currentDialog && !lastRaisedDialog?.has(currentDialog)) {
        needsRaise = true
        queueRaise()
      }
    }

    function handleFullscreenChange(): void {
      if (typeof document === 'undefined')
        return
      fullscreenPortal.value = resolveFullscreenPortal(document)
      void nextTick(() => syncTopLayer(true))
    }

    function handleVisibilityChange(): void {
      if (typeof document === 'undefined')
        return
      if (document.visibilityState === 'hidden')
        service.pause('visibility')
      else
        service.resume('visibility')
    }

    watch(hasEntries, (active) => {
      if (!active) {
        resetRaise()
        expanded.value = false
        hovered.value = false
        focused.value = false
        dragging.value = false
        service.resume('hover')
        service.resume('focus')
        service.resume('drag')
      }
      void nextTick(() => syncTopLayer(false))
    }, { immediate: true })

    watch(portalTarget, () => {
      void nextTick(() => syncTopLayer(true))
    })

    watch(() => activeEntries.value.length, (count) => {
      if (count <= 1)
        expanded.value = false
    })

    // 监测 PiP 窗口宽度，小于 360px 自动切换极简微胶囊态
    watch(pipMirror, (mirror, _, onCleanup) => {
      if (!mirror) {
        pipCompact.value = false
        return
      }
      const updatePipSize = () => {
        const winWidth = mirror.window?.innerWidth
        const rectWidth = mirror.container.getBoundingClientRect().width
        const width = (typeof winWidth === 'number' && winWidth > 0) ? winWidth : rectWidth
        pipCompact.value = width > 0 && width < PIP_COMPACT_BREAKPOINT
      }
      updatePipSize()

      const win = mirror.window
      if (win)
        win.addEventListener('resize', updatePipSize)
      let observer: ResizeObserver | undefined
      if (typeof ResizeObserver === 'function') {
        observer = new ResizeObserver(updatePipSize)
        observer.observe(mirror.container)
      }
      onCleanup(() => {
        if (win)
          win.removeEventListener('resize', updatePipSize)
        observer?.disconnect()
      })
    }, { immediate: true })

    function setHover(active: boolean): void {
      hovered.value = active
      if (active)
        service.pause('hover')
      else
        service.resume('hover')
    }

    function setFocus(active: boolean): void {
      focused.value = active
      if (active)
        service.pause('focus')
      else
        service.resume('focus')
    }

    function setDrag(active: boolean): void {
      dragging.value = active
      if (active)
        service.pause('drag')
      else
        service.resume('drag')
    }

    function handleFocusOut(event: FocusEvent): void {
      const container = event.currentTarget
      if (container instanceof HTMLElement && event.relatedTarget instanceof Node && container.contains(event.relatedTarget))
        return
      setFocus(false)
    }

    onMounted(() => {
      if (typeof document !== 'undefined') {
        fullscreenPortal.value = resolveFullscreenPortal(document)
        document.addEventListener('beforetoggle', handleBeforeToggle, true)
        document.addEventListener('focusin', handlePageFocus, true)
        document.addEventListener('fullscreenchange', handleFullscreenChange)
        document.addEventListener('visibilitychange', handleVisibilityChange)
        if (document.visibilityState === 'hidden')
          service.pause('visibility')
      }
      void nextTick(() => syncTopLayer(false))
    })

    onBeforeUnmount(() => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('beforetoggle', handleBeforeToggle, true)
        document.removeEventListener('focusin', handlePageFocus, true)
        document.removeEventListener('fullscreenchange', handleFullscreenChange)
        document.removeEventListener('visibilitychange', handleVisibilityChange)
      }
      resetRaise()
      service.resume('hover')
      service.resume('focus')
      service.resume('drag')
      service.resume('visibility')
      const el = viewportRef.value
      if (el && supportsPopoverApi(el) && isPopoverOpen(el)) {
        try {
          el.hidePopover()
        }
        catch {}
      }
    })

    function renderMainViewport() {
      const style = effectiveTopOffset.value
        ? { '--ui-toast-top': effectiveTopOffset.value }
        : undefined
      const supportsPop = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function'

      const viewportNode = (
        <div
          ref={viewportRef}
          class={['ui-toast-viewport', !topLayerActive.value && 'ui-z-toast']}
          style={style}
          {...(supportsPop ? { popover: 'manual' } : {})}
          data-ui-toast-host=""
          data-ui-toast-surface={effectiveSurface.value}
          data-ui-toast-host-isolated={effectiveHostIsolated.value ? 'true' : 'false'}
          data-ui-toast-top-layer={topLayerActive.value ? 'true' : 'false'}
          role="region"
          aria-label="通知"
          onMouseenter={() => setHover(true)}
          onMouseleave={() => setHover(false)}
          onFocusin={() => setFocus(true)}
          onFocusout={handleFocusOut}
        >
          <div class="sr-only" aria-live="polite" aria-atomic="true" data-ui-toast-live-polite="">
            {effectiveHostIsolated.value ? <span aria-label={politeAnnouncement.value} role="status" /> : politeAnnouncement.value}
          </div>
          <div class="sr-only" aria-live="assertive" aria-atomic="true" data-ui-toast-live-assertive="">
            {effectiveHostIsolated.value ? <span aria-label={assertiveAnnouncement.value} role="status" /> : assertiveAnnouncement.value}
          </div>

          {hasEntries.value && (
            <div
              class={['ui-toast-stack', collapsed.value ? 'ui-toast-stack--collapsed' : 'ui-toast-stack--expanded']}
              data-ui-toast-stack={collapsed.value ? 'collapsed' : 'expanded'}
            >
              {entries.value.map((entry, index) => (
                <ToastItem
                  key={entry.id}
                  entry={entry}
                  isolated={effectiveHostIsolated.value}
                  index={index}
                  paused={service.paused.value}
                  collapsed={collapsed.value}
                  stopActivationKeys={stopActivationKeys.value}
                  onDismiss={id => service.dismiss(id)}
                  onAction={id => void service.runAction(id)}
                  onExpand={() => { expanded.value = true }}
                  onDragChange={setDrag}
                />
              ))}

              {collapsed.value && hiddenCount.value > 0 && (
                <button
                  type="button"
                  class="ui-toast-stack__hint ui-font-time"
                  data-ui-toast-expand=""
                  onClick={() => { expanded.value = true }}
                >
                  还有
                  {' '}
                  {hiddenCount.value}
                  {' '}
                  条通知
                </button>
              )}
            </div>
          )}
        </div>
      )

      if (portalTarget.value) {
        return (
          <Teleport to={portalTarget.value}>
            {viewportNode}
          </Teleport>
        )
      }
      return viewportNode
    }

    function renderPipMirror() {
      const mirror = pipMirror.value
      const topEntry = entries.value[0]
      if (!mirror || !topEntry)
        return null

      return (
        <Teleport to={mirror.container}>
          <div
            class="ui-toast-pip-viewport"
            data-ui-toast-pip=""
            data-ui-toast-surface="overlay"
            data-ui-toast-pip-compact={pipCompact.value ? 'true' : 'false'}
            role="region"
            aria-label="画中画通知"
            onMouseenter={() => setHover(true)}
            onMouseleave={() => setHover(false)}
            onFocusin={() => setFocus(true)}
            onFocusout={handleFocusOut}
          >
            <ToastItem
              key={topEntry.id}
              entry={topEntry}
              isolated={effectiveHostIsolated.value}
              index={0}
              paused={service.paused.value}
              pip
              pipCompact={pipCompact.value}
              stopActivationKeys
              onDismiss={id => service.dismiss(id)}
              onAction={id => void service.runAction(id)}
              onDragChange={setDrag}
            />
          </div>
        </Teleport>
      )
    }

    return () => (
      <>
        {slots.default?.()}
        {renderMainViewport()}
        {renderPipMirror()}
      </>
    )
  },
})
