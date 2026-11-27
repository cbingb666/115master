import type {
  AnchorHTMLAttributes,
  ExtractPublicPropTypes,
  HTMLAttributes,
  SlotsType,
  VNodeChild,
} from 'vue'
import { Comment, defineComponent, Fragment, isVNode, Text } from 'vue'

const props = {
  label: {
    type: String,
    required: true,
  },
  description: {
    type: String,
    default: undefined,
  },
  href: {
    type: String,
    default: undefined,
  },
  disabled: {
    type: Boolean,
    default: false,
  },
  chevron: {
    type: Boolean,
    default: true,
  },
} as const

export type ActionRowProps = ExtractPublicPropTypes<typeof props>
  & Omit<HTMLAttributes, 'onClick'>
  & Pick<AnchorHTMLAttributes, 'download' | 'hreflang' | 'referrerpolicy' | 'rel' | 'target'>
  & {
    onClick?: (event: MouseEvent) => void
  }

function hasRenderableNode(value: VNodeChild): boolean {
  if (Array.isArray(value))
    return value.some(hasRenderableNode)
  if (typeof value === 'string')
    return value.trim().length > 0
  if (typeof value === 'number')
    return true
  if (!isVNode(value) || value.type === Comment)
    return false
  if (value.type === Fragment || value.type === Text) {
    const { children } = value
    return (Array.isArray(children) || typeof children === 'string') && hasRenderableNode(children)
  }
  return true
}

function ChevronIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="m9 18 6-6-6-6" />
    </svg>
  )
}

/** A full-width clickable row: a link when `href` is set, otherwise a button. */
export const ActionRow = defineComponent({
  name: 'ActionRow',
  inheritAttrs: false,
  props,
  __typeProps: {} as ActionRowProps,
  emits: {
    click: (_event: MouseEvent) => true,
  },
  slots: Object as SlotsType<{
    leading?: () => VNodeChild
    trailing?: () => VNodeChild
    chevronIcon?: () => VNodeChild
  }>,
  setup(props: ActionRowProps, { attrs, emit, slots }) {
    function handleClick(event: MouseEvent) {
      if (props.disabled) {
        event.preventDefault()
        return
      }
      emit('click', event)
    }

    return () => {
      const { class: className, ...native } = attrs
      const classes = ['ui-action-row', className]
      const leading = slots.leading?.()
      const trailing = slots.trailing?.()
      const content = [
        hasRenderableNode(leading) && <span class="ui-action-row__leading">{leading}</span>,
        <span class="ui-action-row__main">
          <span class="ui-action-row__content">
            <span class="ui-action-row__label">{props.label}</span>
            {props.description && (
              <span class="ui-action-row__description ui-text-muted text-xs leading-5">
                {props.description}
              </span>
            )}
          </span>
          {hasRenderableNode(trailing) && <span class="ui-action-row__trailing">{trailing}</span>}
          {props.chevron && (
            <span class="ui-action-row__chevron" aria-hidden="true">
              {slots.chevronIcon ? slots.chevronIcon() : <ChevronIcon />}
            </span>
          )}
        </span>,
      ]

      if (props.href !== undefined) {
        return (
          <a
            {...native}
            class={classes}
            href={props.disabled ? undefined : props.href}
            aria-disabled={props.disabled ? 'true' : undefined}
            tabindex={props.disabled ? -1 : (native.tabindex as number | string | undefined)}
            onClick={handleClick}
          >
            {content}
          </a>
        )
      }

      return (
        <button
          {...native}
          type="button"
          class={classes}
          disabled={props.disabled}
          onClick={handleClick}
        >
          {content}
        </button>
      )
    }
  },
})
