import type { SlotsType } from 'vue'
import { Button, Drawer, NavigationStack, Tooltip } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import './UploadWindow.css'

const UploadWindow = defineComponent({
  name: 'UploadWindow',
  props: {
    open: { type: Boolean, required: true },
  },
  emits: {
    'update:open': (_open: boolean) => true,
    'upload': () => true,
  },
  slots: Object as SlotsType<{
    default?: () => unknown
  }>,
  setup(props, { emit, slots }) {
    const desktop = useMediaQuery('(min-width: 640px)')
    const dismiss = () => emit('update:open', false)
    const update = (open: boolean) => emit('update:open', open)

    return () => (
      <Drawer open={props.open} label={desktop.value ? '上传任务中心' : '上传任务'} size="md" overlayHandle class="max-sm:[--ui-drawer-size:36rem]" onUpdate:open={update}>
        <div class="flex h-full min-h-0 flex-col">
          <NavigationStack title="上传任务" pageKey="uploads" closeLabel="收起上传任务" fill immersive class="app-upload-window h-full" style="--upload-panel-gutter: 1.25rem" onDismiss={dismiss}>
            {{
              default: slots.default,
              headerActions: () => (
                <Tooltip content="上传" placement="bottom">
                  <Button color="primary" variant="soft" shape="circle" size="md" aria-label="上传" onClick={() => emit('upload')}>
                    <Icon name={I.ADD_UPLOAD} size="custom" aria-hidden="true" />
                  </Button>
                </Tooltip>
              ),
            }}
          </NavigationStack>
        </div>
      </Drawer>
    )
  },
})

export default UploadWindow
