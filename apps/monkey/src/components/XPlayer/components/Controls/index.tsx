import type { SlotsType, VNodeChild } from 'vue'
import { defineComponent, Transition } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { clsx } from '@/utils/clsx'

export default defineComponent({
  name: 'Controls',

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(_props, { slots }) {
    const styles = clsx({
      root: [
        'absolute inset-0 isolate flex flex-col',
        'transition-all duration-500 ease-[var(--ui-ease-standard)]',
        'data-[mask="true"]:bg-black/50',
      ],
      shade: 'absolute inset-x-0 h-[max(46%,14rem)] bg-[linear-gradient(to_bottom,rgb(0_0_0/0.78)_0%,rgb(0_0_0/0.62)_35%,rgb(0_0_0/0.3)_65%,transparent_100%)]',
    })

    const { controls, progressBar } = usePlayerContext()

    return () => (
      <div class={styles.root} data-mask={progressBar.isLongPressDragging.value}>
        <Transition
          enterActiveClass="transition-opacity duration-300 ease-[var(--ui-ease-enter)]"
          leaveActiveClass="transition-opacity duration-300 ease-[var(--ui-ease-exit)]"
          enterFromClass="opacity-0"
          leaveToClass="opacity-0"
        >
          {controls.visible.value && (
            <div aria-hidden="true" class="pointer-events-none absolute inset-0" data-app-player-control-backdrop="">
              <div class={[styles.shade, 'top-0']} />
              <div class={[styles.shade, 'bottom-0 rotate-180']} />
            </div>
          )}
        </Transition>
        {slots.default?.()}
      </div>
    )
  },
})
