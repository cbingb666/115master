import type { HTMLAttributes } from 'vue'
import { Popup } from '@115master/ui'
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, shallowRef, useId } from 'vue'

type QuotaPopupMode = 'closed' | 'hover' | 'activated'

const HOVER_CLOSE_DELAY = 180

const CloudDownloadQuota = defineComponent({
  name: 'CloudDownloadQuota',
  props: {
    surplus: Number,
    count: Number,
  },
  setup(props) {
    const trigger = shallowRef<HTMLButtonElement>()
    const purchaseLink = shallowRef<HTMLAnchorElement>()
    const popupId = useId()
    const mode = shallowRef<QuotaPopupMode>('closed')
    const percentage = computed(() => {
      const { surplus, count } = props
      if (surplus == null || count == null || !Number.isFinite(surplus) || !Number.isFinite(count) || count < 0)
        return undefined
      return count === 0 ? 0 : Math.round(Math.min(100, Math.max(0, surplus / count * 100)))
    })
    const percentageText = computed(() => percentage.value === undefined ? '—' : `${percentage.value}%`)
    let hoverCloseTimer: ReturnType<typeof setTimeout> | undefined

    function cancelHoverClose() {
      clearTimeout(hoverCloseTimer)
      hoverCloseTimer = undefined
    }

    function close(restoreFocus = false) {
      cancelHoverClose()
      mode.value = 'closed'
      if (restoreFocus)
        trigger.value?.focus({ preventScroll: true })
    }

    function openOnHover(event: PointerEvent) {
      if (event.pointerType === 'touch')
        return
      cancelHoverClose()
      if (mode.value === 'closed')
        mode.value = 'hover'
    }

    function scheduleHoverClose() {
      if (mode.value !== 'hover')
        return
      cancelHoverClose()
      hoverCloseTimer = setTimeout(close, HOVER_CLOSE_DELAY)
    }

    function keepOpenWhileFocused() {
      if (mode.value === 'hover') {
        cancelHoverClose()
        mode.value = 'activated'
      }
    }

    function toggleOnClick() {
      if (mode.value === 'activated') {
        close(true)
        return
      }
      cancelHoverClose()
      mode.value = 'activated'
      void nextTick(() => {
        if (mode.value === 'activated')
          purchaseLink.value?.focus({ preventScroll: true })
      })
    }

    function tabFromPurchase(event: KeyboardEvent) {
      if (event.key !== 'Tab')
        return
      close(true)
      if (event.shiftKey)
        event.preventDefault()
    }

    function closeOutside(event: MouseEvent) {
      if (mode.value === 'closed')
        return
      const path = event.composedPath()
      if (path.some(target => target === trigger.value || (target instanceof HTMLElement && target.id === popupId)))
        return
      close()
    }

    onMounted(() => document.addEventListener('click', closeOutside, true))
    onBeforeUnmount(() => {
      document.removeEventListener('click', closeOutside, true)
      cancelHoverClose()
    })

    const popupAttrs = {
      id: popupId,
      onPointerenter: cancelHoverClose,
      onPointerleave: scheduleHoverClose,
      onFocusin: keepOpenWhileFocused,
    } satisfies HTMLAttributes

    return () => (
      <>
        <div class="me-auto basis-full sm:basis-auto">
          <button
            ref={trigger}
            type="button"
            class="ui-text-muted hover:text-base-content rounded-field focus-visible:outline-primary inline-flex min-h-8 cursor-pointer items-center gap-2 text-xs tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 [@media(pointer:coarse)]:min-h-11"
            aria-label={`本月剩余配额 ${percentage.value === undefined ? '未知' : percentageText.value}`}
            aria-haspopup="dialog"
            aria-expanded={mode.value !== 'closed'}
            aria-controls={mode.value === 'closed' ? undefined : popupId}
            onPointerenter={openOnHover}
            onPointerleave={scheduleHoverClose}
            onClick={toggleOnClick}
          >
            <span>配额</span>
            <progress class="progress progress-primary h-1.5 w-16 sm:w-20" aria-hidden="true" max={100} value={percentage.value ?? 0} />
            <span class="min-w-8 text-right">{percentageText.value}</span>
          </button>
        </div>
        <Popup
          {...popupAttrs}
          aria-label="本月配额"
          anchor={trigger.value}
          open={mode.value !== 'closed'}
          placement="top-start"
          gap={0}
          manageFocus={false}
          closeOnOutside={false}
          class="flex flex-col items-start gap-1.5 px-3 py-2 text-xs sm:text-sm"
          onClose={() => close(document.activeElement === purchaseLink.value)}
        >
          <span>{`本月配额：剩 ${props.surplus ?? '—'} / 总 ${props.count ?? '—'} 个`}</span>
          <a ref={purchaseLink} class="link link-primary" href="https://vip.115.com/?c=601" target="_blank" rel="noopener noreferrer" onKeydown={tabFromPurchase}>购买配额</a>
        </Popup>
      </>
    )
  },
})

export default CloudDownloadQuota
