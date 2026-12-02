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
import { useElementSize } from '@vueuse/core'
import {
  computed,
  defineComponent,
  mergeProps,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  useId,
  watch,
} from 'vue'
import { vScrollFade } from '../../scrollFade'
import { filled } from '../content'
import { ModalRoot } from '../Modal/ModalRoot'
import { scrollbar } from '../Scrollbar/Scrollbar'
import { useSheetGesture } from '../Surface/useSheetGesture'

export type DialogSize = 'sm' | 'md' | 'lg' | 'xl' | 'full'
export type DialogMaterial = 'panel' | 'canvas'
export type DialogCloseReason
  = | 'confirm'
    | 'cancel'
    | ModalDismissReason
    | 'programmatic'
    | 'destroy'
    | 'close-all'
    | 'swipe'
export type DialogDismissReason = ModalDismissReason | 'swipe'

const sizes: Record<DialogSize, string> = {
  sm: 'ui-dialog--sm',
  md: 'ui-dialog--md',
  lg: 'ui-dialog--lg',
  xl: 'ui-dialog--xl',
  full: 'ui-dialog--full',
}

const props = {
  open: {
    type: Boolean,
    default: false,
  },
  keepPreviousVisible: Boolean,
  title: {
    type: String,
    default: undefined,
  },
  description: {
    type: String,
    default: undefined,
  },
  label: {
    type: String,
    default: undefined,
  },
  size: {
    type: String as PropType<DialogSize>,
    default: 'md',
  },
  material: {
    type: String as PropType<DialogMaterial>,
    default: 'panel',
  },
  /** Fade the fixed header and actions into the scrolling content, optionally through a translucent material. */
  immersive: {
    type: [Boolean, String] as PropType<boolean | 'translucent'>,
    default: true,
  },
  /** Reserve content space for the header and actions; disable for self-contained layouts. */
  inset: {
    type: Boolean,
    default: true,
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

export type DialogProps = ExtractPublicPropTypes<typeof props>

/** A controlled command surface with an opinionated content and action shell. */
export const Dialog = defineComponent({
  name: 'Dialog',

  directives: { 'scroll-fade': vScrollFade },

  inheritAttrs: false,

  props,

  emits: {
    'update:open': (_open: boolean) => true,
    'close': (_reason: DialogDismissReason) => true,
    'keydown': (_event: KeyboardEvent) => true,
    'opened': () => true,
    'closed': () => true,
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
    title?: () => VNodeChild
    headerActions?: () => VNodeChild
    description?: () => VNodeChild
    actions?: () => VNodeChild
  }>,

  setup(props, { attrs, emit, slots }) {
    const titleId = `ui-dialog-title-${useId()}`
    const descriptionId = `ui-dialog-description-${useId()}`
    const title = computed(() => {
      const nodes = slots.title?.()

      if (filled(nodes))
        return nodes
      return props.title?.trim() || undefined
    })
    const description = computed(() => {
      const nodes = slots.description?.()

      if (filled(nodes))
        return nodes
      return props.description?.trim() || undefined
    })
    const titled = computed(() => title.value !== undefined)
    const described = computed(() => description.value !== undefined)
    const desktop = shallowRef(globalThis.matchMedia?.('(min-width: 40rem)').matches ?? true)
    const placement = computed(() => desktop.value ? 'center' : 'bottom')
    const label = computed(() => {
      if (props.label?.trim())
        return props.label.trim()
      const value = attrs['aria-label']
      return typeof value === 'string' && value.trim() ? value.trim() : undefined
    })
    const panel = shallowRef<HTMLElement>()
    const header = shallowRef<HTMLElement>()
    const actions = shallowRef<HTMLElement>()
    const top = useElementSize(header, undefined, { box: 'border-box' })
    const bottom = useElementSize(actions, undefined, { box: 'border-box' })
    let media: MediaQueryList | undefined
    const gesture = useSheetGesture({
      dismiss: () => {
        emit('close', 'swipe')
        emit('update:open', false)
      },
      enabled: () => placement.value === 'bottom'
        && props.closeOnSwipe
        && props.size !== 'full',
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

    return () => (
      <ModalRoot
        kind="dialog"
        open={props.open}
        keepPreviousVisible={props.keepPreviousVisible}
        closeOnEscape={props.closeOnEscape}
        closeOnBackdrop={props.closeOnBackdrop}
        initialFocus={props.initialFocus}
        {...mergeProps(attrs, {
          'class': ['ui-dialog', sizes[props.size], props.immersive && 'ui-dialog--immersive', !props.inset && 'ui-dialog--flush'],
          'aria-label': titled.value ? undefined : label.value,
          'aria-labelledby': titled.value ? titleId : attrs['aria-labelledby'],
          'aria-describedby': described.value ? descriptionId : attrs['aria-describedby'],
          'data-ui-dialog-immersive': props.immersive || undefined,
          'data-ui-dialog-placement': placement.value,
          'data-ui-dialog-size': props.size,
          'onUpdate:open': (open: boolean) => emit('update:open', open),
          'onClose': (reason: ModalDismissReason) => emit('close', reason),
          'onKeydown': (event: KeyboardEvent) => emit('keydown', event),
          'onOpened': () => emit('opened'),
          'onClosed': () => emit('closed'),
        })}
      >
        {(options: { interactive: boolean }) => (
          <div
            ref={panel}
            class={['ui-dialog__panel', props.material === 'canvas' ? 'ui-surface-canvas' : 'ui-surface-panel']}
            style={props.immersive && props.inset
              ? {
                  '--ui-dialog-header-height': `${top.height.value}px`,
                  '--ui-dialog-actions-height': `${bottom.height.value}px`,
                }
              : undefined}
            data-ui-dialog-panel=""
          >
            <div
              class="ui-dialog__handle"
              aria-hidden="true"
              data-ui-dialog-drag-handle=""
              onPointerdown={event => gesture.down(event, options.interactive)}
              onPointermove={gesture.move}
              onPointerup={gesture.release}
              onPointercancel={gesture.cancel}
            />
            {(titled.value || described.value) && (
              <div ref={header} class="ui-dialog__top">
                {titled.value && (
                  <header class={['ui-dialog__header px-5 pt-5', !described.value && 'mb-2', slots.headerActions && 'flex flex-wrap items-center gap-x-3 gap-y-1']}>
                    <h2 id={titleId} class="ui-dialog__title m-0 text-lg leading-[1.4] font-semibold">
                      {title.value}
                    </h2>
                    {slots.headerActions?.()}
                  </header>
                )}

                {described.value && (
                  <div id={descriptionId} class="ui-dialog__description">
                    {description.value}
                  </div>
                )}
              </div>
            )}

            {(slots.default || (props.immersive && props.inset)) && (
              <div v-scroll-fade={!props.immersive} class={['ui-dialog__content', ...scrollbar()]}>{slots.default?.()}</div>
            )}

            {slots.actions && (
              <footer
                ref={actions}
                class="ui-dialog__actions pt-4 pe-[max(1.25rem,env(safe-area-inset-right))] pb-[max(1.25rem,env(safe-area-inset-bottom))] ps-[max(1.25rem,env(safe-area-inset-left))]"
              >
                {slots.actions()}
              </footer>
            )}
          </div>
        )}
      </ModalRoot>
    )
  },
})
