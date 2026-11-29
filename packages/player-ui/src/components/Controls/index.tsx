import type { SlotsType, VNodeChild } from 'vue'
import { defineComponent } from 'vue'

export default defineComponent({
  name: 'Controls',

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(_props, { slots }) {
    return () => (
      <div class="absolute inset-0 isolate flex flex-col">
        {slots.default?.()}
      </div>
    )
  },
})
