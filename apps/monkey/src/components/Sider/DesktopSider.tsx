import type { SlotsType } from 'vue'
import { defineComponent } from 'vue'
import SiderFooter from './SiderFooter'

const DesktopSider = defineComponent({
  name: 'DesktopSider',
  slots: Object as SlotsType<{
    default: () => void
    left: () => void
    right: () => void
  }>,
  setup(_, { slots }) {
    return () => (
      <div
        data-app-sider=""
        class="
          bg-base-200
          border-base-content/10
          ui-z-header
          app-sider-collapsed:hidden
          fixed top-2
          bottom-2 left-2
          flex
          w-[calc(var(--sider-width)-var(--spacing)*2)]
          flex-col
          rounded-2xl
          border
          px-3
          pb-3
        "
      >
        {slots.default?.()}
        <div class="mt-auto flex flex-col gap-4">
          {slots.left?.()}
          <SiderFooter />
        </div>
      </div>
    )
  },
})

export default DesktopSider
