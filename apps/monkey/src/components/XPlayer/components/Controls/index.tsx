import type { SlotsType, VNodeChild } from 'vue'
import { defineComponent } from 'vue'
import { clsx } from '@/utils/clsx'

export default defineComponent({
  name: 'Controls',

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(_props, { slots }) {
    const styles = clsx({
      root: 'absolute inset-0 isolate flex flex-col',
    })

    return () => (
      <div class={styles.root}>
        {slots.default?.()}
      </div>
    )
  },
})
