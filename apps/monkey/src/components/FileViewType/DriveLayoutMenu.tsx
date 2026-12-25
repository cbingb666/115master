import type { PropType } from 'vue'
import type { DriveView } from '@/components/FileViewType/driveViews'
import { ActionMenu, Button, Tooltip } from '@115master/ui'
import { computed, defineComponent, shallowRef, watch } from 'vue'
import { DRIVE_VIEWS } from '@/components/FileViewType/driveViews'
import { Icon } from '@/icons'
import { actionIcon } from '@/utils/action'

export default defineComponent({
  props: {
    active: Boolean,
    value: { type: String as PropType<DriveView>, required: true },
    onUpdateValue: { type: Function as PropType<(view: DriveView) => void>, required: true },
    onOpenChange: Function as PropType<(open: boolean) => void>,
  },
  setup(props) {
    const layoutAnchor = shallowRef<HTMLElement>()
    const currentView = computed(() => DRIVE_VIEWS.find(option => option.value === props.value)!)
    watch(() => props.active, (active) => {
      if (!active)
        layoutAnchor.value = undefined
    })
    watch(layoutAnchor, anchor => props.onOpenChange?.(!!anchor))
    return () => (
      <>
        <Tooltip content="切换视图">
          <Button variant="ghost" shape="circle" aria-label={`切换视图，当前${currentView.value.label}`} aria-haspopup="menu" aria-expanded={!!layoutAnchor.value} onClick={event => layoutAnchor.value = event.currentTarget as HTMLElement}>
            <Icon class="text-xl" name={currentView.value.icon} />
          </Button>
        </Tooltip>
        <ActionMenu
          aria-label="切换视图"
          anchor={layoutAnchor.value}
          placement="bottom-end"
          open={!!layoutAnchor.value}
          groups={[DRIVE_VIEWS.map(option => ({
            id: option.value,
            label: option.label,
            leading: actionIcon(option.icon),
            hint: option.value === props.value ? '✓' : undefined,
            onSelect: () => { props.onUpdateValue(option.value) },
          }))]}
          onUpdate:open={(open) => {
            if (!open)
              layoutAnchor.value = undefined
          }}
        />
      </>
    )
  },
})
