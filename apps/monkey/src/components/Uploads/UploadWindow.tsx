import type { SlotsType } from 'vue'
import { Drawer } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { defineComponent } from 'vue'

const UploadWindow = defineComponent({
  name: 'UploadWindow',
  props: {
    open: { type: Boolean, required: true },
  },
  emits: {
    'update:open': (_open: boolean) => true,
  },
  slots: Object as SlotsType<{
    default?: () => unknown
  }>,
  setup(props, { emit, slots }) {
    const desktop = useMediaQuery('(min-width: 640px)')
    const update = (open: boolean) => emit('update:open', open)

    return () => (
      <Drawer open={props.open} label={desktop.value ? '上传任务中心' : '上传任务'} size="md" overlayHandle class="[--ui-drawer-size:28rem] max-sm:[--ui-drawer-size:36rem]" onUpdate:open={update}>
        {slots.default?.()}
      </Drawer>
    )
  },
})

export default UploadWindow
