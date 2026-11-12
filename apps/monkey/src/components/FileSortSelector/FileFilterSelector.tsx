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
      default: 'ghost',
    },
    value: {
      type: String,
      required: true,
    },
    showStar: Boolean,
    star: Boolean,
    includeSubdirectories: Boolean,
    starDisabled: Boolean,
    onStar: Function as PropType<(enabled: boolean) => void>,
    onIncludeSubdirectories: Function as PropType<(enabled: boolean) => void>,
    onFilter: {
      type: Function as PropType<(value: string) => void>,
      required: true,
    },
  },
  setup(props) {
    const current = computed(() => FILTER_OPTIONS.find(option => option.value === props.value) ?? FILTER_OPTIONS[0]!)
    const icon = computed(() => props.star ? I.STAR : props.value ? current.value.icon : I.FILTER)
    const label = computed(() => `筛选，当前${props.value ? current.value.name : '全部类型'}${props.star ? `、仅星标${props.includeSubdirectories ? '（含子目录）' : ''}` : ''}`)

    return () => (
      <ResponsivePanel title="筛选">
        {{
          target: (trigger: ResponsivePanelTrigger) => (
            <Tooltip content={label.value}>
              <Button
                {...trigger}
                aria-label={label.value}
                data-app-filter-icon={icon.value}
                variant={props.variant}
                color={props.value || props.star ? 'primary' : 'default'}
                active={!!props.value || props.star}
                shape="circle"
              >
                <Icon class="text-xl" name={icon.value} />
              </Button>
            </Tooltip>
          ),
          default: ({ close }: ResponsivePanelActions) => (
            <FilterOptions
              value={props.value}
              showStar={props.showStar}
              star={props.star}
              includeSubdirectories={props.includeSubdirectories}
              starDisabled={props.starDisabled}
              onStar={props.onStar}
              onIncludeSubdirectories={props.onIncludeSubdirectories}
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
