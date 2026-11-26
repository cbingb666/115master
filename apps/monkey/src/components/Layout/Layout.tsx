import type { SlotsType } from 'vue'
import { defineComponent } from 'vue'

const Layout = defineComponent({
  name: 'Layout',
  slots: Object as SlotsType<{
    default: () => void
  }>,
  setup: (_, { slots }) => {
    return () => (
      <div
        class="app-sider-space min-h-screen"
      >
        {slots.default?.()}
      </div>
    )
  },
})

export default Layout
