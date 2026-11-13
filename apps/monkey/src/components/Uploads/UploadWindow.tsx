import type { SlotsType } from 'vue'
import { Dialog, Drawer, NavigationStack } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { defineComponent } from 'vue'
import './UploadWindow.css'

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
    const dismiss = () => emit('update:open', false)
    const update = (open: boolean) => emit('update:open', open)

    return () => desktop.value
      ? (
          <Drawer open={props.open} label="上传任务中心" placement="end" size="md" onUpdate:open={update}>
            <NavigationStack title="上传任务" pageKey="uploads" closeLabel="收起上传任务" fill immersive class="app-upload-window" style="--upload-panel-gutter: 1.25rem" onDismiss={dismiss}>
              {slots.default?.()}
            </NavigationStack>
          </Drawer>
        )
      : (
          <Dialog open={props.open} label="上传任务" size="lg" inset={false} onUpdate:open={update}>
            <NavigationStack title="上传任务" pageKey="uploads" closeLabel="收起上传任务" fill immersive class="app-upload-window h-144 max-h-[calc(100dvh-1rem)]" style="--upload-panel-gutter: 1.25rem" onDismiss={dismiss}>
              {slots.default?.()}
            </NavigationStack>
          </Dialog>
        )
  },
})

export default UploadWindow
