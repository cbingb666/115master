import type { ExtractPublicPropTypes, PropType } from 'vue'
import { defineComponent, nextTick, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'

const props = {
  active: {
    type: Boolean,
    default: true,
  },
  placement: {
    type: String as PropType<'viewport' | 'container'>,
    default: 'viewport',
  },
} as const

export type ProgressProps = ExtractPublicPropTypes<typeof props>

/**
 * An indeterminate loading indicator that keeps moving while active, including
 * with reduced motion. Callers expose the busy state semantically.
 */
export const Progress = defineComponent({
  name: 'Progress',

  props,

  setup(props) {
    const bar = shallowRef<HTMLElement>()
    const frame = shallowRef(0)
    const base = shallowRef(0)
    const timer = shallowRef(0)
    const show = shallowRef(props.active)
    const finishDuration = 320

    function run(ts: number) {
      if (!base.value)
        base.value = ts

      const span = 1400
      const p = ((ts - base.value) % span) / span
      const x = -35 + p * 170

      if (bar.value)
        bar.value.style.transform = `translate3d(${x}%, 0, 0)`

      frame.value = requestAnimationFrame(run)
    }

    function stop() {
      cancelAnimationFrame(frame.value)
      frame.value = 0
    }

    function start() {
      stop()
      clearTimeout(timer.value)
      base.value = 0
      if (bar.value) {
        bar.value.style.opacity = '1'
        bar.value.style.transition = 'none'
        bar.value.style.transform = 'translate3d(-35%, 0, 0)'
      }
      frame.value = requestAnimationFrame(run)
    }

    function finish() {
      if (props.active)
        return
      clearTimeout(timer.value)
      show.value = false
    }

    function leave() {
      stop()
      clearTimeout(timer.value)
      if (bar.value) {
        if (base.value === 0)
          bar.value.getBoundingClientRect()
        bar.value.style.transition = `transform ${finishDuration}ms var(--ui-ease-settle)`
        bar.value.style.transform = 'translate3d(300%, 0, 0)'
      }
      timer.value = window.setTimeout(finish, finishDuration * 2)
    }

    onMounted(() => {
      if (props.active)
        start()
    })

    watch(() => props.active, (value) => {
      if (value) {
        show.value = true
        void nextTick(() => {
          if (props.active && bar.value)
            start()
        })
        return
      }
      leave()
    })

    onBeforeUnmount(() => {
      stop()
      clearTimeout(timer.value)
    })

    return () => {
      if (!show.value)
        return null

      return (
        <div
          aria-hidden="true"
          class={['bg-base-300/35 ui-z-progress pointer-events-none inset-x-0 top-0 h-0.5 overflow-hidden', props.placement === 'container' ? 'absolute' : 'fixed']}
          data-ui-progress=""
        >
          <div
            ref={bar}
            onTransitionend={(event) => {
              if (event.propertyName === 'transform')
                finish()
            }}
            class="h-full w-1/3 rounded-full will-change-transform"
            data-ui-progress-bar=""
            style="transform: translate3d(-35%, 0, 0); background: var(--color-primary); box-shadow: 0 0 10px color-mix(in oklab, var(--color-primary) 60%, transparent);"
          />
        </div>
      )
    }
  },
})
