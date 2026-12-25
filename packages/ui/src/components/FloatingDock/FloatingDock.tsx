import type {
  ExtractPublicPropTypes,
  PropType,
  SlotsType,
  VNodeChild,
} from 'vue'
import {
  computed,
  defineComponent,
  onBeforeUnmount,
  shallowRef,
  Transition,
  watch,
} from 'vue'
import { useReducedMotion } from '../../motion'
import { Pill } from '../Pill/Pill'

export type FloatingDockContentKey = string | number
export type FloatingDockVariant = 'plain' | 'floating' | 'overlay'

const props = {
  contentKey: {
    type: [String, Number] as PropType<FloatingDockContentKey | null>,
    default: null,
  },
  variant: {
    type: String as PropType<FloatingDockVariant>,
    default: 'floating',
  },
  interactive: {
    type: Boolean,
    default: true,
  },
  animateContent: {
    type: Boolean,
    default: true,
  },
} as const

export type FloatingDockProps = ExtractPublicPropTypes<typeof props>

/**
 * A continuous surface whose content can appear, disappear, or change size.
 * The caller owns placement and can choose the material and pointer behavior.
 */
export const FloatingDock = defineComponent({
  name: 'FloatingDock',

  props,

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { slots }) {
    const content = shallowRef<HTMLElement>()
    const size = shallowRef<{ height: number, width: number }>()
    const reducedMotion = useReducedMotion()
    let observer: ResizeObserver | undefined

    watch(content, (element) => {
      observer?.disconnect()
      observer = undefined

      if (!element || typeof ResizeObserver === 'undefined')
        return

      observer = new ResizeObserver(([entry]) => {
        const target = entry.target as HTMLElement
        size.value = {
          height: target.offsetHeight,
          width: target.offsetWidth,
        }
      })
      observer.observe(element)
    }, { flush: 'post' })

    onBeforeUnmount(() => observer?.disconnect())

    const style = computed(() => size.value
      ? {
          height: `${size.value.height}px`,
          width: `${size.value.width}px`,
        }
      : undefined)

    function finishAfterAnimation(el: Element, className: string, duration: number, done?: () => void) {
      el.classList.add(className)
      const finish = () => {
        el.classList.remove(className)
        done?.()
      }
      if (typeof (el as HTMLElement).animate !== 'function' || reducedMotion.value)
        requestAnimationFrame(finish)
      else
        setTimeout(finish, duration)
    }
    function enterSurface(el: Element) {
      finishAfterAnimation(el, 'ui-floating-dock-enter', 180)
    }
    function leaveSurface(el: Element, done: () => void) {
      finishAfterAnimation(el, 'ui-floating-dock-leave', 140, done)
    }
    function enterContent(el: Element) {
      finishAfterAnimation(el, 'ui-floating-dock-content-enter', 180)
    }
    function leaveContent(el: Element, done: () => void) {
      finishAfterAnimation(el, 'ui-floating-dock-content-leave', 140, done)
    }

    return () => (
      <Transition
        css={false}
        onEnter={enterSurface}
        onLeave={leaveSurface}
        onAfterLeave={() => { size.value = undefined }}
      >
        {props.contentKey !== null && (
          <Pill
            key="surface"
            as="div"
            variant={props.variant}
            size="md"
            class={[
              'ui-floating-dock box-content grid min-h-0 grid-cols-1 overflow-hidden p-0',
              props.interactive ? 'pointer-events-auto' : 'pointer-events-none',
            ]}
            style={style.value}
            data-ui-floating-dock=""
          >
            <Transition
              css={false}
              onEnter={props.animateContent ? enterContent : undefined}
              onLeave={props.animateContent ? leaveContent : undefined}
            >
              <div
                ref={content}
                key={props.contentKey}
                class="ui-floating-dock__content col-start-1 row-start-1 justify-self-center"
                data-ui-floating-dock-content=""
              >
                {slots.default?.()}
              </div>
            </Transition>
          </Pill>
        )}
      </Transition>
    )
  },
})
