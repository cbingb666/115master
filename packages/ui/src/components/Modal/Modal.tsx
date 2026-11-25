import type { ExtractPublicPropTypes, PropType, SlotsType, VNodeChild } from 'vue'
import type { ModalDismissReason, ModalInitialFocus } from './ModalRoot'
import { defineComponent, mergeProps } from 'vue'
import { ModalRoot } from './ModalRoot'

const props = {
  open: {
    type: Boolean,
    default: false,
  },
  keepPreviousVisible: Boolean,
  label: {
    type: String,
    default: undefined,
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

export type ModalProps = ExtractPublicPropTypes<typeof props>

/** A controlled blocking behavior container without a prescribed surface. */
export const Modal = defineComponent({
  name: 'Modal',

  inheritAttrs: false,

  props,

  emits: {
    'update:open': (_open: boolean) => true,
    'close': (_reason: ModalDismissReason) => true,
    'opened': () => true,
    'closed': () => true,
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { attrs, emit, slots }) {
    return () => (
      <ModalRoot
        kind="modal"
        open={props.open}
        keepPreviousVisible={props.keepPreviousVisible}
        closeOnEscape={props.closeOnEscape}
        closeOnBackdrop={props.closeOnBackdrop}
        initialFocus={props.initialFocus}
        {...mergeProps(attrs, {
          'class': 'ui-modal',
          'aria-label': props.label?.trim() || attrs['aria-label'],
          'data-ui-modal-kind': 'modal',
          'onUpdate:open': (open: boolean) => emit('update:open', open),
          'onClose': (reason: ModalDismissReason) => emit('close', reason),
          'onOpened': () => emit('opened'),
          'onClosed': () => emit('closed'),
        })}
      >
        {slots.default?.()}
      </ModalRoot>
    )
  },
})
