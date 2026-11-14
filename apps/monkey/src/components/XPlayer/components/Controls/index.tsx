import type { SlotsType, VNodeChild } from 'vue'
import { defineComponent } from 'vue'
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
    })

    const { progressBar } = usePlayerContext()

    return () => (
      <div class={styles.root} data-mask={progressBar.isLongPressDragging.value}>
        {slots.default?.()}
      </div>
    )
  },
})
