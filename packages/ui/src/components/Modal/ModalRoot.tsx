import type {
  PropType,
  SlotsType,
  VNodeChild,
} from 'vue'
import {
  computed,
  defineComponent,
  mergeProps,
  nextTick,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  watch,
} from 'vue'
import { useModalHost } from './context'

export type ModalInitialFocus
  = | HTMLElement
    | string
    | (() => HTMLElement | null | undefined)
export type ModalDismissReason = 'escape' | 'backdrop'

type ModalKind = 'dialog' | 'drawer' | 'modal'
type ModalState
  = | 'closed'
    | 'waiting'
    | 'opening'
    | 'open'
    | 'suspending'
    | 'suspended'
    | 'closing'

const props = {
  open: {
    type: Boolean,
    default: false,
  },
  keepPreviousVisible: Boolean,
  kind: {
    type: String as PropType<ModalKind>,
    required: true,
  },
  closeOnEscape: {
    type: Boolean,
    default: true,
  },
  closeOnBackdrop: {
    type: Boolean,
    default: true,
  },
  initialFocus: {
    type: [String, Object, Function] as PropType<ModalInitialFocus>,
    default: undefined,
  },
} as const

function milliseconds(value: string) {
  const number = Number.parseFloat(value)

  if (Number.isNaN(number))
    return 0
  return value.trim().endsWith('ms') ? number : number * 1000
}

function duration(element: HTMLElement) {
  const style = getComputedStyle(element)
  const durations = style.transitionDuration.split(',').map(milliseconds)
  const delays = style.transitionDelay.split(',').map(milliseconds)

  return Math.max(0, ...durations.map((value, index) => value + (delays[index % delays.length] ?? 0)))
}

/** Private lifecycle implementation shared by Dialog and Drawer. */
export const ModalRoot = defineComponent({
  name: 'ModalRoot',

  inheritAttrs: false,

  props,

  emits: {
    'update:open': (_open: boolean) => true,
    'close': (_reason: ModalDismissReason) => true,
    'keydown': (_event: KeyboardEvent) => true,
    'opened': () => true,
    'closed': () => true,
  },

  slots: Object as SlotsType<{
    default?: (options: { interactive: boolean }) => VNodeChild
  }>,

  setup(props, { attrs, emit, slots }) {
    const name = props.kind === 'dialog' ? 'Dialog' : props.kind === 'drawer' ? 'Drawer' : 'Modal'
    const host = useModalHost(name)
    const element = shallowRef<HTMLDialogElement>()
    const state = shallowRef<ModalState>('closed')
    const id = Symbol(`ui-${props.kind}`)
    const top = computed(() => host.top(id))
    let timer: ReturnType<typeof setTimeout> | undefined
    let frame: number | undefined
    let listener: ((event: TransitionEvent) => void) | undefined
    let watched: HTMLDialogElement | undefined
    let completion: (() => void) | undefined
    let requested = false
    let internal = 0
    let active = false
    let announced = false
    let current: HTMLElement | undefined
    let mounted = false
    let disposed = false
    let outside = false
    let composing = false
    let composingKey = false

    function clear(complete = true) {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      if (frame !== undefined) {
        cancelAnimationFrame(frame)
        frame = undefined
      }
      if (watched && listener) {
        watched.removeEventListener('transitionend', listener)
        watched.removeEventListener('transitioncancel', listener)
      }
      watched = undefined
      listener = undefined
      const finish = completion

      completion = undefined
      if (complete)
        finish?.()
    }

    function wait(done: () => void) {
      const target = element.value

      if (!target) {
        done()
        return
      }

      const timeout = duration(target)

      if (timeout === 0) {
        done()
        return
      }

      const finish = () => {
        clear(false)
        done()
      }

      completion = finish
      listener = (event) => {
        if (event.target !== target)
          return
        finish()
      }
      watched = target
      target.addEventListener('transitionend', listener)
      target.addEventListener('transitioncancel', listener)
      timer = setTimeout(finish, timeout)
    }

    function named() {
      const label = attrs['aria-label']
      const labelledby = attrs['aria-labelledby']

      return (typeof label === 'string' && !!label.trim())
        || (typeof labelledby === 'string' && !!labelledby.trim())
    }

    function target() {
      const root = element.value
      const value = typeof props.initialFocus === 'function'
        ? props.initialFocus()
        : props.initialFocus

      if (!root || !value)
        return undefined
      if (typeof value === 'string')
        return root.querySelector<HTMLElement>(value) ?? undefined
      if (value instanceof HTMLElement && root.contains(value))
        return value
      return undefined
    }

    function focus() {
      const root = element.value
      const destination = target()
        ?? root?.querySelector<HTMLElement>(
          '[autofocus], button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        )
        ?? root

      current = destination
      destination?.focus({ preventScroll: true })
    }

    function remember(event: FocusEvent) {
      if (top.value && event.target instanceof HTMLElement)
        current = event.target
    }

    function settle() {
      if (!active)
        return false
      active = false
      return host.settle(id)
    }

    function completeOpen(target: HTMLDialogElement) {
      if (!props.open || state.value !== 'open' || element.value !== target || !target.open)
        return
      if (!announced) {
        announced = true
        emit('opened')
      }
    }

    function promote(target: HTMLDialogElement) {
      if (!props.open || element.value !== target || !target.open)
        return

      const open = () => {
        if (!props.open || element.value !== target || !target.open)
          return
        state.value = 'open'
        void nextTick(() => wait(() => completeOpen(target)))
      }

      if (duration(target) === 0) {
        open()
        return
      }

      frame = requestAnimationFrame(() => {
        frame = undefined
        open()
      })
    }

    function completeClose(target: HTMLDialogElement) {
      if (props.open || state.value !== 'closing' || element.value !== target)
        return

      if (target.open) {
        internal += 1
        target.close()
      }
      state.value = 'closed'
      announced = false
      settle()
      emit('closed')
    }

    async function enter(initial: boolean) {
      clear()

      const target = element.value

      if (disposed || !props.open || !target)
        return
      if (!target.open)
        target.showModal()
      state.value = 'opening'
      await nextTick()
      if (disposed || !props.open || element.value !== target || !target.open)
        return
      if (initial)
        focus()
      promote(target)
    }

    async function present() {
      await enter(true)
    }

    async function suspend() {
      clear()

      const target = element.value

      if (disposed || !target?.open)
        return
      state.value = 'suspending'
      await nextTick()
      if (disposed || state.value !== 'suspending' || element.value !== target)
        return
      await new Promise<void>(resolve => wait(resolve))
      if (disposed || state.value !== 'suspending' || element.value !== target)
        return
      internal += 1
      target.close()
      state.value = 'suspended'
    }

    async function resume() {
      if (element.value?.open && (state.value === 'opening' || state.value === 'open'))
        return
      await enter(false)
    }

    function show() {
      clear()

      const target = element.value

      if (!target)
        return
      if (!named())
        throw new Error(`${name} requires an accessible label.`)
      if (active)
        return

      active = true
      state.value = 'waiting'
      host.activate({
        kind: 'native',
        id,
        element: target,
        keepPreviousVisible: props.keepPreviousVisible,
        previous: document.activeElement instanceof HTMLElement
          ? document.activeElement
          : undefined,
        current: () => current,
        focus,
        present,
        suspend,
        resume,
      })
    }

    function hide() {
      clear()

      const target = element.value

      if (!target?.open) {
        const wasActive = settle()
        state.value = 'closed'
        announced = false
        if (wasActive)
          emit('closed')
        return
      }
      state.value = 'closing'

      void nextTick(() => {
        if (props.open || state.value !== 'closing' || element.value !== target)
          return
        wait(() => completeClose(target))
      })
    }

    function request(reason: ModalDismissReason) {
      if (!top.value || requested || state.value === 'closing')
        return
      requested = true
      emit('close', reason)
      emit('update:open', false)
      void nextTick(() => {
        if (props.open)
          requested = false
      })
    }

    function cancel(event: Event) {
      event.preventDefault()

      if (props.closeOnEscape && !composing && !composingKey)
        request('escape')
    }

    function captureKeydown(event: KeyboardEvent) {
      if (!top.value)
        return
      // Keep the IME key marked through compositionend and its native cancel.
      composingKey = composing || event.isComposing || event.keyCode === 229 || (event.repeat && composingKey)
    }

    function keydown(event: KeyboardEvent) {
      if (!top.value)
        return
      if (event.key === 'Escape' && composingKey) {
        event.stopPropagation()
        return
      }
      emit('keydown', event)

      if (event.key !== 'Escape')
        return
      event.preventDefault()
      event.stopPropagation()

      if (props.closeOnEscape)
        request('escape')
    }

    function backdrop(event: MouseEvent) {
      const dismiss = outside
      outside = false

      // A drag across the panel can produce a click targeting the dialog root.
      if (!dismiss || event.target !== event.currentTarget || !props.closeOnBackdrop)
        return
      request('backdrop')
    }

    function closed() {
      if (internal > 0) {
        internal -= 1
        return
      }
      if (disposed || state.value === 'closing')
        return
      clear()
      const wasOpen = state.value !== 'closed'
      state.value = 'closed'
      announced = false
      settle()

      if (props.open)
        emit('update:open', false)
      if (wasOpen)
        emit('closed')
    }

    watch(() => props.open, (open) => {
      requested = false
      outside = false
      composing = false
      composingKey = false

      if (!mounted)
        return
      if (open) {
        host.cancel(id)
        if (active) {
          if (state.value === 'closing')
            void enter(false)
          return
        }
        show()
        return
      }
      host.request(id, hide)
    }, { flush: 'post' })

    onMounted(() => {
      mounted = true

      if (props.open)
        show()
    })
    onBeforeUnmount(() => {
      disposed = true
      clear()

      if (element.value?.open)
        element.value.close()
      settle()
    })

    return () => (
      <dialog
        {...mergeProps(attrs, {
          'ref': element,
          'role': 'dialog',
          'aria-modal': 'true',
          'inert': !top.value || state.value === 'closing' || undefined,
          'data-ui-modal-root': '',
          'data-ui-modal-state': state.value,
          'data-ui-modal-top': top.value ? '' : undefined,
          'data-ui-modal-obscured': host.obscured(id) ? '' : undefined,
          'data-ui-modal-backdrop': top.value ? 'true' : 'false',
          [`data-ui-${props.kind}-state`]: state.value,
          'onCancel': cancel,
          'onClose': closed,
          'onPointerdownCapture': (event: PointerEvent) => {
            outside = top.value && event.button === 0 && event.target === event.currentTarget
          },
          'onPointerupCapture': (event: PointerEvent) => {
            outside = outside && event.target === event.currentTarget
          },
          'onPointercancelCapture': () => {
            outside = false
          },
          'onClick': backdrop,
          'onFocusin': remember,
          'onCompositionstartCapture': () => { composing = top.value },
          'onCompositionendCapture': () => { composing = false },
          'onKeydownCapture': captureKeydown,
          'onKeydown': keydown,
          'onKeyupCapture': () => { composingKey = false },
        })}
      >
        {state.value !== 'closed'
          ? slots.default?.({ interactive: top.value && state.value !== 'closing' })
          : undefined}
      </dialog>
    )
  },
})
