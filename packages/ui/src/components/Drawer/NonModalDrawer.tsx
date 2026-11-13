import type { PropType, SlotsType, VNodeChild } from 'vue'
import type { ModalInitialFocus } from '../Modal/ModalRoot'
import { defineComponent, inject, mergeProps, nextTick, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { modalHostKey } from '../Modal/context'
import { useImeComposition } from '../useImeComposition'

/** Non-blocking drawer lifecycle; outside dismissal belongs to the caller. */
export const NonModalDrawer = defineComponent({
  name: 'NonModalDrawer',
  inheritAttrs: false,
  props: {
    open: Boolean,
    kind: String,
    closeOnEscape: Boolean,
    closeOnBackdrop: Boolean,
    initialFocus: [String, Object, Function] as PropType<ModalInitialFocus>,
  },
  emits: ['update:open', 'close', 'opened', 'closed'],
  slots: Object as SlotsType<{ default?: (options: { interactive: boolean }) => VNodeChild }>,
  setup(props, { attrs, emit, slots }) {
    const isComposing = useImeComposition()
    const root = shallowRef<HTMLElement>()
    const state = shallowRef<'closed' | 'opening' | 'open' | 'closing'>('closed')
    const host = inject(modalHostKey, null)
    let previous: HTMLElement | undefined
    let restore = true
    let frame = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let mounted = false

    function clear() {
      cancelAnimationFrame(frame)
      if (timer !== undefined)
        clearTimeout(timer)
      timer = undefined
    }
    function delay(done: () => void) {
      const style = root.value && getComputedStyle(root.value)
      const duration = style?.transitionDuration.split(',').map((value) => {
        const number = Number.parseFloat(value) || 0
        return value.trim().endsWith('ms') ? number : number * 1000
      }) ?? [0]
      timer = setTimeout(done, Math.max(...duration))
    }
    function outsidePointer(event: PointerEvent) {
      if (root.value)
        restore = event.composedPath().includes(root.value)
    }
    function keydown(event: KeyboardEvent) {
      if (!props.open || !props.closeOnEscape || event.key !== 'Escape' || event.defaultPrevented || host?.active.value || isComposing(event))
        return
      restore = true
      event.preventDefault()
      event.stopPropagation()
      emit('close', 'escape')
      emit('update:open', false)
    }
    async function show() {
      clear()
      if (!(typeof attrs['aria-label'] === 'string' && attrs['aria-label'].trim())
        && !(typeof attrs['aria-labelledby'] === 'string' && attrs['aria-labelledby'].trim())) {
        throw new Error('Drawer requires an accessible label.')
      }
      const initial = state.value === 'closed'
      if (initial) {
        previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
        restore = true
      }
      state.value = 'opening'
      await nextTick()
      if (!props.open)
        return
      const candidate = typeof props.initialFocus === 'function' ? props.initialFocus() : props.initialFocus
      const target = (typeof candidate === 'string' ? root.value?.querySelector<HTMLElement>(candidate) : candidate)
        ?? (initial ? root.value?.querySelector<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])') : undefined)
      if (target instanceof HTMLElement && root.value?.contains(target))
        target.focus({ preventScroll: true })
      frame = requestAnimationFrame(() => {
        if (!props.open)
          return
        state.value = 'open'
        void nextTick(() => delay(() => props.open && emit('opened')))
      })
    }
    function hide() {
      clear()
      if (state.value === 'closed')
        return
      state.value = 'closing'
      void nextTick(() => !props.open && delay(() => {
        if (props.open)
          return
        const focusInside = root.value?.contains(document.activeElement)
        state.value = 'closed'
        if (restore && focusInside && previous?.isConnected && !previous.closest('[inert]'))
          previous.focus({ preventScroll: true })
        emit('closed')
      }))
    }
    watch(() => props.open, open => mounted && (open ? show() : hide()), { flush: 'post' })
    onMounted(() => {
      mounted = true
      document.addEventListener('pointerdown', outsidePointer, true)
      document.addEventListener('keydown', keydown)
      if (props.open)
        void show()
    })
    onBeforeUnmount(() => {
      clear()
      document.removeEventListener('pointerdown', outsidePointer, true)
      document.removeEventListener('keydown', keydown)
    })

    return () => (
      <dialog
        {...mergeProps(attrs, {
          'ref': root,
          'open': state.value !== 'closed' || undefined,
          'role': 'dialog',
          'aria-modal': 'false',
          'data-ui-drawer-modal': 'false',
          'data-ui-drawer-state': state.value,
          'inert': state.value === 'closing' || undefined,
          'onFocusin': () => { restore = true },
          'onKeydownCapture': (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !host?.active.value)
              restore = true
          },
        })}
      >
        {state.value !== 'closed' ? slots.default?.({ interactive: state.value !== 'closing' }) : undefined}
      </dialog>
    )
  },
})
