import type { SlotsType, VNodeChild } from 'vue'
import { defineComponent } from 'vue'

export default defineComponent({
  name: 'LocationCapsule',
  props: {
    inert: Boolean,
  },
  slots: Object as SlotsType<{
    default?: () => VNodeChild
    actions?: () => VNodeChild
  }>,
  setup(props, { slots }) {
    return () => (
      <div
        inert={props.inert || undefined}
        aria-hidden={props.inert ? 'true' : undefined}
        class="bg-base-200 border-base-content/15 inline-flex max-w-full min-w-0 items-center gap-0.5 rounded-full border p-1 pointer-coarse:py-0.5 pointer-coarse:[&_button]:min-h-11 pointer-coarse:[&_button]:min-w-11 pointer-coarse:[&_button.btn:focus-visible]:-outline-offset-2 [&_button:focus-visible]:outline-offset-0"
        data-app-location-capsule
      >
        <div class="min-w-0">{slots.default?.()}</div>
        {slots.actions && <div class="flex shrink-0 items-center">{slots.actions()}</div>}
      </div>
    )
  },
})
