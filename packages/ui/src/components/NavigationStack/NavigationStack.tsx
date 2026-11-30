import type {
  ExtractPublicPropTypes,
  PropType,
  SlotsType,
  VNodeChild,
} from 'vue'
import { useResizeObserver } from '@vueuse/core'
import {
  defineComponent,
  onBeforeUnmount,
  onMounted,
  onUpdated,
  shallowRef,
  Transition,
  watch,
} from 'vue'
import { Button } from '../Button/Button'
import { filled } from '../content'
import { scrollbar } from '../Scrollbar/Scrollbar'

export type NavigationStackPageKey = string | number
export type NavigationStackDirection = 'forward' | 'back' | 'replace'

const props = {
  title: {
    type: String,
    required: true,
  },
  pageKey: {
    type: [String, Number] as PropType<NavigationStackPageKey>,
    required: true,
  },
  depth: {
    type: Number,
    default: 0,
    validator: (value: number) => Number.isInteger(value) && value >= 0,
  },
  canGoBack: {
    type: Boolean,
    default: false,
  },
  showHeader: {
    type: Boolean,
    default: true,
  },
  edgeFade: {
    type: Boolean,
    default: false,
  },
  contentLayout: {
    type: String as PropType<'scroll' | 'page'>,
    default: 'scroll',
  },
  size: {
    type: String as PropType<'sm' | 'md'>,
    default: 'md',
  },
  fill: {
    type: Boolean,
    default: false,
  },
  immersive: {
    type: Boolean,
    default: false,
  },
  backLabel: {
    type: String,
    default: undefined,
  },
  closeLabel: {
    type: String,
    required: true,
  },
} as const

export type NavigationStackProps = ExtractPublicPropTypes<typeof props>

function BackIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="m15 18-6-6 6-6" />
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  )
}

/** Controlled content navigation that can fill either a Dialog or a Drawer. */
export const NavigationStack = defineComponent({
  name: 'NavigationStack',

  props,

  emits: {
    back: () => true,
    dismiss: () => true,
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
    titleActions?: () => VNodeChild
    headerActions?: () => VNodeChild
    actions?: () => VNodeChild
  }>,

  setup(props, { emit, slots }) {
    const direction = shallowRef<NavigationStackDirection>('replace')
    const content = shallowRef<HTMLElement>()
    const page = shallowRef<HTMLElement>()
    let height: number | undefined
    let frame: number | undefined

    function measure() {
      const element = content.value
      if (!element || !props.edgeFade || props.contentLayout !== 'scroll')
        return

      /** 直接同步遮罩端点，首次定位及滚动边界变化无需等待额外渲染帧。 */
      element.style.setProperty('--ui-navigation-stack-content-edge-top', element.scrollTop > 1 ? 'transparent' : '#000')
      element.style.setProperty('--ui-navigation-stack-content-edge-bottom', element.scrollHeight - element.clientHeight - element.scrollTop > 1 ? 'transparent' : '#000')
    }

    useResizeObserver([content, page], measure)
    onMounted(measure)
    onUpdated(measure)

    function bottom() {
      return props.contentLayout === 'scroll' && !!content.value?.closest(
        '[data-ui-drawer-placement="bottom"], [data-ui-dialog-placement="bottom"]',
      )
    }

    function resized() {
      if (frame !== undefined) {
        cancelAnimationFrame(frame)
        frame = undefined
      }
      content.value?.style.removeProperty('height')
      height = undefined
      measure()
    }

    function resize(element: Element) {
      const container = content.value

      if (!container || height === undefined || !bottom())
        return

      container.style.height = `${Math.ceil(height)}px`
      container.getBoundingClientRect()
      frame = requestAnimationFrame(() => {
        frame = undefined

        if (content.value !== container)
          return
        container.style.height = `${Math.ceil((element as HTMLElement).scrollHeight)}px`
      })
    }

    watch(
      () => [props.pageKey, props.depth] as const,
      ([pageKey, depth], [previousPageKey, previousDepth]) => {
        if (Object.is(pageKey, previousPageKey) && depth === previousDepth)
          return

        height = bottom() ? content.value?.getBoundingClientRect().height : undefined
        direction.value = depth > previousDepth
          ? 'forward'
          : depth < previousDepth
            ? 'back'
            : 'replace'
      },
      { flush: 'sync' },
    )

    onBeforeUnmount(resized)
    watch(() => props.contentLayout, resized, { flush: 'sync' })

    return () => {
      const title = props.title.trim()
      const close = props.closeLabel.trim()
      const back = props.backLabel?.trim()
      const titleActions = props.showHeader ? slots.titleActions?.() : undefined
      const hasTitleActions = filled(titleActions)

      if (!title)
        throw new Error('NavigationStack requires a non-empty title.')
      if (!close)
        throw new Error('NavigationStack requires a non-empty closeLabel.')
      if (props.canGoBack && !back)
        throw new Error('NavigationStack requires backLabel when canGoBack is true.')

      return (
        <div
          class={[
            'ui-navigation-stack',
            props.size === 'sm' && 'ui-navigation-stack--sm',
            props.contentLayout === 'page' && 'ui-navigation-stack--page',
            props.edgeFade && props.contentLayout === 'scroll' && 'ui-navigation-stack--edge-fade',
            props.fill && 'ui-navigation-stack--fill',
            props.immersive && props.showHeader && 'ui-navigation-stack--immersive',
          ]}
          data-ui-navigation-stack=""
          data-ui-navigation-direction={direction.value}
        >
          {props.showHeader && (
            <header class="ui-navigation-stack__header">
              <div class="ui-navigation-stack__leading">
                <Transition name="ui-navigation-stack-back">
                  {props.canGoBack && (
                    <Button
                      key="back"
                      variant="ghost"
                      shape={props.immersive ? 'circle' : 'square'}
                      size={props.size === 'sm' ? 'sm' : 'md'}
                      class={props.size === 'sm' && !props.immersive && 'rounded-xl border-4 border-transparent bg-clip-padding'}
                      aria-label={back}
                      title={back}
                      onClick={() => emit('back')}
                    >
                      <BackIcon />
                    </Button>
                  )}
                </Transition>
              </div>

              <div class="flex min-w-0 items-center gap-1">
                <div class={['ui-navigation-stack__titles', !hasTitleActions && 'flex-1']}>
                  <Transition name={`ui-navigation-stack-title-${direction.value}`}>
                    <h2 key={props.pageKey} class="ui-navigation-stack__title">{title}</h2>
                  </Transition>
                </div>
                {hasTitleActions && (
                  <div class="flex shrink-0 items-center gap-1">
                    {titleActions}
                  </div>
                )}
              </div>

              <div class="flex items-center justify-end gap-1">
                {slots.headerActions?.()}
                <Button
                  variant="ghost"
                  shape={props.immersive ? 'circle' : 'square'}
                  size={props.size === 'sm' ? 'sm' : 'md'}
                  class={props.size === 'sm' && !props.immersive && 'rounded-xl border-4 border-transparent bg-clip-padding'}
                  aria-label={close}
                  title={close}
                  onClick={() => emit('dismiss')}
                >
                  <CloseIcon />
                </Button>
              </div>
            </header>
          )}

          {slots.default && (
            <div ref={content} class={['ui-navigation-stack__content', props.contentLayout === 'scroll' && scrollbar()]} onScroll={measure}>
              <Transition
                name={`ui-navigation-stack-page-${direction.value}`}
                onBeforeEnter={resize}
                onAfterEnter={resized}
                onEnterCancelled={resized}
                onAfterLeave={measure}
              >
                <div key={props.pageKey} ref={page} class="ui-navigation-stack__page">
                  {slots.default()}
                </div>
              </Transition>
            </div>
          )}

          {slots.actions && (
            <footer class="ui-navigation-stack__actions">
              {slots.actions()}
            </footer>
          )}
        </div>
      )
    }
  },
})
