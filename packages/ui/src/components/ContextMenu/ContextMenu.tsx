import type {
  ExtractPublicPropTypes,
  PropType,
  SlotsType,
  VNodeChild,
} from 'vue'
import type {
  PopupAnchor,
  PopupCloseReason,
  PopupPlacement,
  PopupTarget,
} from '../Popup/Popup'
import {
  defineComponent,
  mergeProps,
  onBeforeUnmount,
  onMounted,
  watch,
} from 'vue'
import { navigateMenu } from '../menuKeyboard'
import { Popup } from '../Popup/Popup'

export interface ContextMenuPosition {
  x: number
  y: number
}

export type ContextMenuMaterial = 'floating' | 'overlay'
export type ContextMenuTarget = PopupTarget
export type ContextMenuCloseReason = PopupCloseReason

const itemSelector
  = ':is([role^="menuitem"], li > a, li > button):not(:disabled):not([aria-disabled="true"])'

const props = {
  open: {
    type: Boolean,
    default: false,
  },
  position: {
    type: Object as PropType<ContextMenuPosition>,
    default: () => ({ x: 0, y: 0 }),
  },
  anchor: {
    type: [String, Object] as PropType<PopupAnchor>,
    default: undefined,
  },
  placement: {
    type: String as PropType<PopupPlacement>,
    default: 'bottom-start',
  },
  material: {
    type: String as PropType<ContextMenuMaterial>,
    default: 'floating',
  },
  to: {
    type: [String, Object] as PropType<ContextMenuTarget>,
    default: undefined,
  },
} as const

export type ContextMenuProps = ExtractPublicPropTypes<typeof props>

function scrollParent(x: number, y: number) {
  const element = document.elementFromPoint(x, y)

  if (!element)
    return document.documentElement

  let current = element as HTMLElement | null
  while (current && current !== document.documentElement) {
    const style = getComputedStyle(current)

    if (/auto|scroll/.test(style.overflowY) && current.scrollHeight > current.clientHeight)
      return current
    current = current.parentElement
  }
  return document.documentElement
}

/** A Popup with context-menu focus and keyboard semantics. */
export const ContextMenu = defineComponent({
  name: 'ContextMenu',

  inheritAttrs: false,

  props,

  emits: {
    'update:open': (_open: boolean) => true,
    'close': (_reason: ContextMenuCloseReason) => true,
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { attrs, emit, slots }) {
    let locked: HTMLElement | undefined
    let left = 0
    let top = 0

    function prevent(event: Event) {
      event.preventDefault()
    }

    function reset() {
      if (!locked)
        return
      locked.scrollLeft = left
      locked.scrollTop = top
    }

    function unlock() {
      if (!locked)
        return
      window.removeEventListener('wheel', prevent, true)
      window.removeEventListener('touchmove', prevent, true)
      locked.removeEventListener('scroll', reset)
      locked = undefined
    }

    function activate() {
      locked = scrollParent(props.position.x, props.position.y)
      left = locked.scrollLeft
      top = locked.scrollTop
      window.addEventListener('wheel', prevent, { capture: true, passive: false })
      window.addEventListener('touchmove', prevent, { capture: true, passive: false })
      locked.addEventListener('scroll', reset)
    }

    function keydown(event: KeyboardEvent) {
      if (!(event.currentTarget instanceof HTMLElement))
        return
      navigateMenu({ event, root: event.currentTarget, itemSelector })
    }

    onMounted(() => {
      watch(() => props.open, (open) => {
        if (open && !props.anchor) {
          activate()
          return
        }
        unlock()
      }, { immediate: true })
    })
    onBeforeUnmount(unlock)

    return () => (
      <Popup
        {...mergeProps(attrs, {
          'open': props.open,
          'point': props.position,
          'anchor': props.anchor,
          'placement': props.placement,
          'gap': props.anchor ? 8 : 0,
          'material': props.material,
          'to': props.to,
          'role': 'menu',
          'class': [
            'ui-context-menu',
            'ui-menu',
            'menu',
            '[--menu-active-fg:currentColor]',
            '[--menu-active-bg:color-mix(in_oklab,var(--color-base-content)_14%,transparent)]',
            'min-w-44',
            'p-1.5',
          ],
          'data-ui-context-menu': '',
          'onUpdate:open': (open: boolean) => emit('update:open', open),
          'onClose': (reason: PopupCloseReason) => emit('close', reason),
          'onKeydown': keydown,
        })}
      >
        {slots.default?.()}
      </Popup>
    )
  },
})
