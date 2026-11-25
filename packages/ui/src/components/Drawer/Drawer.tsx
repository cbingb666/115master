import type {
  ExtractPublicPropTypes,
  PropType,
  SlotsType,
  VNodeChild,
} from 'vue'
import type {
  ModalDismissReason,
  ModalInitialFocus,
} from '../Modal/ModalRoot'
import {
  computed,
  defineComponent,
  mergeProps,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  watch,
} from 'vue'
import { ModalRoot } from '../Modal/ModalRoot'
import { useSheetGesture } from '../Surface/useSheetGesture'
import { NonModalDrawer } from './NonModalDrawer'

export type DrawerPlacement = 'auto' | 'start' | 'end' | 'bottom'
export type DrawerSize = 'sm' | 'md' | 'lg' | 'full'
export type DrawerCloseReason = ModalDismissReason | 'swipe'

const placements: Record<Exclude<DrawerPlacement, 'auto'>, string> = {
  start: 'ui-drawer--start',
  end: 'ui-drawer--end',
  bottom: 'ui-drawer--bottom',
}

const sizes: Record<DrawerSize, string> = {
  sm: 'ui-drawer--sm',
  md: 'ui-drawer--md',
  lg: 'ui-drawer--lg',
  full: 'ui-drawer--full',
}

const props = {
  open: {
    type: Boolean,
    default: false,
  },
  keepPreviousVisible: Boolean,
  modal: {
    type: Boolean,
    default: true,
  },
  label: {
    type: String,
    default: undefined,
  },
  placement: {
    type: String as PropType<DrawerPlacement>,
    default: 'auto',
  },
  size: {
    type: String as PropType<DrawerSize>,
    default: 'md',
  },
  overlayHandle: {
    type: Boolean,
    default: false,
  },
  closeOnEscape: {
    type: Boolean,
    default: true,
  },
  closeOnBackdrop: {
    type: Boolean,
    default: true,
  },
  closeOnSwipe: {
    type: Boolean,
    default: true,
  },
  initialFocus: {
    type: [String, Object, Function] as PropType<ModalInitialFocus>,
    default: undefined,
  },
} as const

export type DrawerProps = ExtractPublicPropTypes<typeof props>

/** A controlled native modal panel without business content structure. */
export const Drawer = defineComponent({
  name: 'Drawer',

  inheritAttrs: false,

  props,

  emits: {
    'update:open': (_open: boolean) => true,
    'close': (_reason: DrawerCloseReason) => true,
    'opened': () => true,
    'closed': () => true,
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { attrs, emit, slots }) {
    const panel = shallowRef<HTMLElement>()
    const desktop = shallowRef(globalThis.matchMedia?.('(min-width: 40rem)').matches ?? true)
    const placement = computed<Exclude<DrawerPlacement, 'auto'>>(() => {
      if (props.placement !== 'auto')
        return props.placement
      return desktop.value ? 'end' : 'bottom'
    })
    let media: MediaQueryList | undefined
    const gesture = useSheetGesture({
      dismiss: () => {
        emit('close', 'swipe')
        emit('update:open', false)
      },
      enabled: () => placement.value === 'bottom' && props.closeOnSwipe,
      open: () => props.open,
      panel,
    })

    watch(() => props.open, (open) => {
      if (open)
        gesture.reset()
    })
    onMounted(() => {
      media = globalThis.matchMedia?.('(min-width: 40rem)')
      if (!media)
        return
      desktop.value = media.matches
      media.addEventListener('change', mode)
    })
    onBeforeUnmount(() => {
      media?.removeEventListener('change', mode)
      media = undefined
    })

    function mode(event: MediaQueryListEvent) {
      desktop.value = event.matches
      gesture.reset()
    }

    return () => {
      const label = props.label?.trim()
        || (typeof attrs['aria-label'] === 'string' ? attrs['aria-label'].trim() : undefined)

      const Root = props.modal ? ModalRoot : NonModalDrawer
      return (
        <Root
          kind="drawer"
          open={props.open}
          keepPreviousVisible={props.modal ? props.keepPreviousVisible : undefined}
          closeOnEscape={props.closeOnEscape}
          closeOnBackdrop={props.closeOnBackdrop}
          initialFocus={props.initialFocus}
          {...mergeProps(attrs, {
            'class': [
              'ui-drawer',
              placements[placement.value],
              sizes[props.size],
              props.overlayHandle && 'ui-drawer--overlay-handle',
            ],
            'aria-label': label || undefined,
            'data-ui-drawer-placement': placement.value,
            'data-ui-drawer-requested-placement': props.placement,
            'data-ui-drawer-size': props.size,
            'data-ui-drawer-overlay-handle': props.overlayHandle ? '' : undefined,
            'onUpdate:open': (open: boolean) => emit('update:open', open),
            'onClose': (reason: ModalDismissReason) => emit('close', reason),
            'onOpened': () => emit('opened'),
            'onClosed': () => emit('closed'),
          })}
        >
          {(options: { interactive: boolean }) => (
            <div ref={panel} class="ui-drawer__panel ui-surface-panel" data-ui-drawer-panel="">
              {placement.value === 'bottom' && (
                <div
                  class="ui-drawer__handle"
                  aria-hidden="true"
                  data-ui-drawer-drag-handle=""
                  onPointerdown={event => gesture.down(event, options.interactive)}
                  onPointermove={gesture.move}
                  onPointerup={gesture.release}
                  onPointercancel={gesture.cancel}
                />
              )}
              {slots.default?.()}
            </div>
          )}
        </Root>
      )
    }
  },
})
