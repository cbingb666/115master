import type { VirtualElement } from '@floating-ui/vue'
import type {
  ComponentPublicInstance,
  ExtractPublicPropTypes,
  PropType,
  SlotsType,
  VNodeChild,
} from 'vue'
import { autoUpdate, flip, offset, shift, useFloating } from '@floating-ui/vue'
import {
  computed,
  defineComponent,
  inject,
  mergeProps,
  nextTick,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  Teleport,
  Transition,
  watch,
} from 'vue'
import { modalHostKey } from '../Modal/context'
import { useImeComposition } from '../useImeComposition'
import { usePopupHost } from './context'

export type PopupPlacement
  = | 'top'
    | 'top-start'
    | 'top-end'
    | 'right'
    | 'right-start'
    | 'right-end'
    | 'bottom'
    | 'bottom-start'
    | 'bottom-end'
    | 'left'
    | 'left-start'
    | 'left-end'
export type PopupAnchor = ComponentPublicInstance | HTMLElement | string
export type PopupTarget = HTMLElement | string
export type PopupMaterial = 'floating' | 'overlay' | 'panel' | 'none'
export interface PopupPoint {
  x: number
  y: number
}
export type PopupCloseReason = 'escape' | 'outside'
export type PopupRole = 'dialog' | 'menu' | 'listbox' | 'presentation'

const materials: Record<PopupMaterial, string> = {
  floating: 'ui-surface-floating',
  overlay: 'ui-surface-overlay',
  panel: 'ui-surface-panel',
  none: '',
}

const props = {
  open: {
    type: Boolean,
    default: false,
  },
  anchor: {
    type: [String, Object] as PropType<PopupAnchor>,
    default: undefined,
  },
  point: {
    type: Object as PropType<PopupPoint>,
    default: undefined,
  },
  placement: {
    type: String as PropType<PopupPlacement>,
    default: 'bottom-start',
  },
  gap: {
    type: Number,
    default: 8,
  },
  material: {
    type: String as PropType<PopupMaterial>,
    default: 'floating',
  },
  role: {
    type: String as PropType<PopupRole>,
    default: 'dialog',
  },
  closeOnEscape: {
    type: Boolean,
    default: true,
  },
  closeOnOutside: {
    type: Boolean,
    default: true,
  },
  to: {
    type: [String, Object] as PropType<PopupTarget>,
    default: undefined,
  },
} as const

export type PopupProps = ExtractPublicPropTypes<typeof props>

function resolve(value: PopupAnchor | undefined) {
  if (!value)
    return undefined
  if (typeof value === 'string')
    return document.querySelector<HTMLElement>(value) ?? undefined
  if (value instanceof HTMLElement)
    return value
  return value.$el instanceof HTMLElement ? value.$el : undefined
}

/** A controlled non-modal interactive surface anchored to one element. */
export const Popup = defineComponent({
  name: 'Popup',

  inheritAttrs: false,

  props,

  emits: {
    'update:open': (_open: boolean) => true,
    'close': (_reason: PopupCloseReason) => true,
    'opened': () => true,
    'closed': () => true,
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { attrs, emit, slots }) {
    const isComposing = useImeComposition()
    const host = usePopupHost('Popup')
    const modal = inject(modalHostKey, null)
    const anchor = computed(() => resolve(props.anchor))
    const reference = computed<HTMLElement | VirtualElement | undefined>(() => {
      if (anchor.value)
        return anchor.value
      if (!props.point)
        return undefined
      return {
        contextElement: document.documentElement,
        getBoundingClientRect: () => new DOMRect(props.point!.x, props.point!.y, 0, 0),
      }
    })
    const popup = shallowRef<HTMLElement>()
    const positioner = shallowRef<HTMLElement>()
    const id = Symbol('ui-popup')
    const target = computed(() => {
      if (props.to)
        return props.to
      return anchor.value?.closest<HTMLElement>('[data-ui-modal-root]') ?? host.target.value
    })
    const middleware = computed(() => [
      offset(Math.max(0, props.gap)),
      flip({ padding: 10 }),
      shift({ padding: 10 }),
    ])
    const { floatingStyles, placement } = useFloating(reference, positioner, {
      open: computed(() => props.open),
      placement: computed(() => props.placement),
      strategy: 'fixed',
      middleware,
      whileElementsMounted: autoUpdate,
    })
    let mounted = false

    function close(reason: PopupCloseReason) {
      if (!props.open || !host.top(id))
        return
      emit('close', reason)
      emit('update:open', false)
    }

    function deferredToModal() {
      const active = modal?.element.value
      return !!active && (!popup.value || !active.contains(popup.value))
    }

    function keydown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !props.closeOnEscape || !props.open || !host.top(id) || deferredToModal() || isComposing(event))
        return
      event.preventDefault()
      event.stopPropagation()
      close('escape')
    }

    function outside(event: Event) {
      if (!props.closeOnOutside || !props.open || !host.top(id) || deferredToModal())
        return
      const path = event.composedPath()

      if (popup.value && path.includes(popup.value))
        return
      if (anchor.value && path.includes(anchor.value))
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      // Keep the surface until click so the entire gesture is consumed before dismissal.
      if (event.type === 'click')
        close('outside')
    }

    watch(() => props.open, (open) => {
      if (!mounted)
        return
      if (open) {
        if (!reference.value)
          throw new Error('Popup requires an anchor or point while open.')
        host.activate({
          id,
          previous: document.activeElement instanceof HTMLElement
            ? document.activeElement
            : anchor.value,
        })
        void nextTick(() => {
          popup.value?.focus({ preventScroll: true })
          emit('opened')
        })
        return
      }
      if (host.settle(id))
        emit('closed')
    }, { flush: 'post' })

    onMounted(() => {
      mounted = true
      document.addEventListener('keydown', keydown, true)
      document.addEventListener('pointerdown', outside, true)
      document.addEventListener('pointerup', outside, true)
      document.addEventListener('click', outside, true)
      if (props.open) {
        if (!reference.value)
          throw new Error('Popup requires an anchor or point while open.')
        host.activate({
          id,
          previous: document.activeElement instanceof HTMLElement
            ? document.activeElement
            : anchor.value,
        })
        void nextTick(() => popup.value?.focus({ preventScroll: true }))
      }
    })
    onBeforeUnmount(() => {
      document.removeEventListener('keydown', keydown, true)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('pointerup', outside, true)
      document.removeEventListener('click', outside, true)
      host.settle(id)
    })

    return () => props.open && target.value && (
      <Teleport to={target.value}>
        <div
          ref={positioner}
          class="ui-popup__positioner ui-z-menu fixed"
          data-ui-popup-positioner=""
          style={floatingStyles.value}
        >
          <Transition
            appear
            enterActiveClass="transition-[opacity,scale] duration-100 ease-[var(--ui-ease-enter)]"
            enterFromClass="opacity-0 scale-95 motion-reduce:scale-100"
            enterToClass="opacity-100 scale-100"
            leaveActiveClass="transition-[opacity,scale] duration-150 ease-[var(--ui-ease-exit)]"
            leaveFromClass="opacity-100 scale-100"
            leaveToClass="opacity-0 scale-95 motion-reduce:scale-100"
          >
            <div
              {...mergeProps(attrs, {
                'ref': popup,
                'role': props.role,
                'tabindex': attrs.tabindex ?? -1,
                'class': ['ui-popup', materials[props.material], 'outline-none'],
                'data-ui-popup': '',
                'data-ui-popup-placement': placement.value,
              })}
            >
              {slots.default?.()}
            </div>
          </Transition>
        </div>
      </Teleport>
    )
  },
})
