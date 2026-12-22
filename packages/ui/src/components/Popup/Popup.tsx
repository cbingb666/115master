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
import { useReducedMotion } from '../../motion'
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
type PopupPhase = 'closed' | 'open' | 'leaving'

const materials: Record<PopupMaterial, string> = {
  floating: 'ui-surface-floating',
  overlay: 'ui-surface-overlay',
  panel: 'ui-surface-panel',
  none: '',
}

const defaultTransitionProps = {
  enterActiveClass: 'transition-[opacity,scale] duration-100 ease-[var(--ui-ease-enter)] motion-reduce:transition-none',
  enterFromClass: 'opacity-0 scale-95 motion-reduce:scale-100',
  enterToClass: 'opacity-100 scale-100',
  leaveActiveClass: 'transition-[opacity,scale] duration-150 ease-[var(--ui-ease-exit)] motion-reduce:transition-none',
  leaveFromClass: 'opacity-100 scale-100',
  leaveToClass: 'opacity-0 scale-95 motion-reduce:scale-100',
} as const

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
  overlap: {
    type: Boolean,
    default: false,
  },
  transition: {
    type: String,
    default: undefined,
  },
  material: {
    type: String as PropType<PopupMaterial>,
    default: 'floating',
  },
  role: {
    type: String as PropType<PopupRole>,
    default: 'dialog',
  },
  manageFocus: {
    type: Boolean,
    default: true,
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

function splitCustomProperties(style: unknown): {
  vars: Record<string, string> | undefined
  rest: unknown
} {
  if (!style || typeof style !== 'object' || Array.isArray(style))
    return { vars: undefined, rest: style }
  let vars: Record<string, string> | undefined
  let rest: Record<string, unknown> | undefined
  for (const [key, value] of Object.entries(style as Record<string, unknown>)) {
    if (key.startsWith('--')) {
      if (value != null) {
        vars ??= {}
        vars[key] = String(value)
      }
    }
    else {
      rest ??= {}
      rest[key] = value
    }
  }
  return { vars, rest }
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
    'afterLeave': () => true,
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { attrs, emit, slots }) {
    const isComposing = useImeComposition()
    const reducedMotion = useReducedMotion()
    const host = usePopupHost('Popup')
    const modal = inject(modalHostKey, null)
    const anchor = computed(() => resolve(props.anchor))
    const reference = computed<HTMLElement | VirtualElement | undefined>(() => {
      if (anchor.value)
        return anchor.value
      if (!props.point)
        return undefined
      const { x, y } = props.point
      return {
        contextElement: document.documentElement,
        getBoundingClientRect: () => new DOMRect(x, y, 0, 0),
      }
    })
    const popup = shallowRef<HTMLElement>()
    const positioner = shallowRef<HTMLElement>()
    const phase = shallowRef<PopupPhase>(props.open ? 'open' : 'closed')
    const id = Symbol('ui-popup')
    const liveTarget = computed(() => {
      if (props.to)
        return props.to
      return anchor.value?.closest<HTMLElement>('[data-ui-modal-root]') ?? host.target.value
    })
    const target = shallowRef<PopupTarget | undefined>(liveTarget.value)
    const liveMiddleware = computed(() => props.overlap
      ? [
          offset(({ rects, placement }) =>
            placement.startsWith('left') || placement.startsWith('right')
              ? -rects.reference.width
              : -rects.reference.height,
          ),
          shift({ padding: { top: 0, right: 10, bottom: 10, left: 10 }, crossAxis: true }),
        ]
      : [
          offset(Math.max(0, props.gap)),
          flip({ padding: 10 }),
          shift({ padding: 10 }),
        ])
    const activeReference = shallowRef<HTMLElement | VirtualElement | undefined>(
      props.open ? reference.value : undefined,
    )
    const activePlacement = shallowRef<PopupPlacement>(props.placement)
    const activeMiddleware = shallowRef(liveMiddleware.value)
    const { floatingStyles, placement } = useFloating(activeReference, positioner, {
      open: computed(() => phase.value === 'open'),
      placement: activePlacement,
      strategy: 'fixed',
      middleware: activeMiddleware,
      whileElementsMounted: autoUpdate,
    })
    let mounted = false
    let leavingElement: Element | undefined

    function finishLeave() {
      leavingElement = undefined
      phase.value = 'closed'
      target.value = liveTarget.value
      emit('afterLeave')
    }

    function resolvePreviousFocus() {
      const active = document.activeElement
      if (active instanceof HTMLElement && (!positioner.value || !positioner.value.contains(active)))
        return active
      return anchor.value
    }

    function handleBeforeLeave(el: Element) {
      leavingElement = el
    }

    function handleAfterLeave(el: Element) {
      if (leavingElement && el !== leavingElement)
        return
      leavingElement = undefined
      if (phase.value !== 'leaving')
        return
      finishLeave()
    }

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

    watch([() => props.open, reference, () => props.placement, liveMiddleware], ([open, nextReference, nextPlacement, nextMiddleware]) => {
      if (!open) {
        activeReference.value = undefined
        return
      }
      activeReference.value = nextReference
      activePlacement.value = nextPlacement
      activeMiddleware.value = nextMiddleware
    })

    watch(() => props.open, (open) => {
      if (open) {
        target.value = liveTarget.value
        phase.value = 'open'
        return
      }
      if (mounted && host.settle(id))
        emit('closed')
      if (phase.value === 'open') {
        if (!target.value || !popup.value || reducedMotion.value)
          finishLeave()
        else
          phase.value = 'leaving'
      }
    })

    watch(reducedMotion, (reduced) => {
      if (reduced && phase.value === 'leaving')
        finishLeave()
    })

    function activate(open: boolean) {
      if (!mounted || !open)
        return
      if (!reference.value)
        throw new Error('Popup requires an anchor or point while open.')
      host.activate({
        id,
        previous: props.manageFocus ? resolvePreviousFocus() : undefined,
      })
      void nextTick(() => {
        if (!mounted || !props.open)
          return
        if (props.manageFocus)
          popup.value?.focus({ preventScroll: true })
        emit('opened')
      })
    }
    watch(() => props.open, activate, { flush: 'post' })

    watch(liveTarget, (value) => {
      if (phase.value !== 'leaving') {
        target.value = value
        return
      }
      if (!value || (target.value instanceof HTMLElement && !target.value.isConnected))
        finishLeave()
    })

    let shadowRoot: ShadowRoot | undefined

    function documentKeydown(event: KeyboardEvent) {
      if (shadowRoot && event.composedPath().includes(shadowRoot.host))
        return
      keydown(event)
    }

    function documentOutside(event: Event) {
      if (shadowRoot && event.composedPath().includes(shadowRoot.host))
        return
      outside(event)
    }

    onMounted(() => {
      mounted = true
      const root = host.target.value?.getRootNode()
      if (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot) {
        shadowRoot = root
        shadowRoot.addEventListener('keydown', keydown as EventListener, true)
        shadowRoot.addEventListener('pointerdown', outside, true)
        shadowRoot.addEventListener('pointerup', outside, true)
        shadowRoot.addEventListener('click', outside, true)
        document.addEventListener('keydown', documentKeydown, true)
        document.addEventListener('pointerdown', documentOutside, true)
        document.addEventListener('pointerup', documentOutside, true)
        document.addEventListener('click', documentOutside, true)
      }
      else {
        document.addEventListener('keydown', keydown, true)
        document.addEventListener('pointerdown', outside, true)
        document.addEventListener('pointerup', outside, true)
        document.addEventListener('click', outside, true)
      }
      activate(props.open)
    })
    onBeforeUnmount(() => {
      mounted = false
      if (shadowRoot) {
        shadowRoot.removeEventListener('keydown', keydown as EventListener, true)
        shadowRoot.removeEventListener('pointerdown', outside, true)
        shadowRoot.removeEventListener('pointerup', outside, true)
        shadowRoot.removeEventListener('click', outside, true)
        document.removeEventListener('keydown', documentKeydown, true)
        document.removeEventListener('pointerdown', documentOutside, true)
        document.removeEventListener('pointerup', documentOutside, true)
        document.removeEventListener('click', documentOutside, true)
        shadowRoot = undefined
      }
      else {
        document.removeEventListener('keydown', keydown, true)
        document.removeEventListener('pointerdown', outside, true)
        document.removeEventListener('pointerup', outside, true)
        document.removeEventListener('click', outside, true)
      }
      host.settle(id)
    })

    return () => {
      if (phase.value === 'closed' || !target.value)
        return null
      const { style: attrStyle, ...restAttrs } = attrs
      const { vars, rest: popupStyle } = splitCustomProperties(attrStyle)
      return (
        <Teleport to={target.value}>
          <div
            ref={positioner}
            class={['ui-popup__positioner ui-z-menu fixed', phase.value === 'leaving' && 'pointer-events-none']}
            inert={phase.value === 'leaving' || undefined}
            data-ui-popup-positioner=""
            style={vars ? [floatingStyles.value, vars] : floatingStyles.value}
          >
            <Transition
              appear={!reducedMotion.value}
              css={!reducedMotion.value}
              {...(props.transition ? { name: props.transition } : defaultTransitionProps)}
              onBeforeLeave={handleBeforeLeave}
              onAfterLeave={handleAfterLeave}
            >
              {props.open && (
                <div
                  {...mergeProps(restAttrs, {
                    'ref': popup,
                    'role': props.role,
                    'tabindex': attrs.tabindex ?? -1,
                    'class': ['ui-popup', materials[props.material], 'outline-none'],
                    'style': popupStyle,
                    'data-ui-popup': '',
                    'data-ui-popup-placement': placement.value,
                  })}
                >
                  {slots.default?.()}
                </div>
              )}
            </Transition>
          </div>
        </Teleport>
      )
    }
  },
})
