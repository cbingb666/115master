import type { ButtonProps, ResponsivePanelActions, ResponsivePanelTrigger } from '@115master/ui'
import type { PropType } from 'vue'
import { Button, ResponsivePanel, Tooltip } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import { FILTER_OPTIONS } from './config'
import FilterOptions from './FilterOptions'

const FileFilterSelector = defineComponent({
  name: 'FileFilterSelector',
  props: {
    variant: {
      type: String as PropType<ButtonProps['variant']>,
      default: 'glass-floating',
    },
    value: {
      type: String,
      required: true,
    },
    onFilter: {
      type: Function as PropType<(value: string) => void>,
      required: true,
    },
  },
  setup(props) {
    const current = computed(() => FILTER_OPTIONS.find(option => option.value === props.value) ?? FILTER_OPTIONS[0]!)
    const icon = computed(() => props.value ? current.value.icon : I.FILTER)
    const label = computed(() => `筛选文件类型，当前${current.value.name}`)

    return () => (
      <ResponsivePanel title="文件类型筛选">
        {{
          target: (trigger: ResponsivePanelTrigger) => (
            <Tooltip content={label.value}>
              <Button
                {...trigger}
                aria-label={label.value}
                data-app-filter-icon={icon.value}
                variant={props.variant}
                shape="circle"
              >
                <Icon class="text-xl" name={icon.value} />
              </Button>
            </Tooltip>
          ),
          default: ({ close }: ResponsivePanelActions) => (
            <FilterOptions
              value={props.value}
              onFilter={(value) => {
                props.onFilter(value)
                close()
              }}
            />
          ),
        }}
      </ResponsivePanel>
    )
  },
})

export default FileFilterSelector
