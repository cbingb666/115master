import type { ButtonProps, ResponsivePanelActions, ResponsivePanelTrigger } from '@115master/ui'
import type { PropType } from 'vue'
import { Button, ResponsivePanel, Tooltip } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { Icon } from '@/icons'
import { getFileFilterPresentation } from './config'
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
    recent: Boolean,
    showStar: Boolean,
    star: Boolean,
    starDisabled: Boolean,
    onStar: Function as PropType<(enabled: boolean) => void>,
    onFilter: {
      type: Function as PropType<(value: string) => void>,
      required: true,
    },
  },
  setup(props) {
    const filter = computed(() => getFileFilterPresentation({ type: props.value, favoriteOnly: props.star, recent: props.recent }))
    const label = computed(() => `筛选，当前${filter.value.summary}`)

    return () => (
      <ResponsivePanel title="筛选">
        {{
          target: (trigger: ResponsivePanelTrigger) => (
            <Tooltip content="筛选">
              <Button
                {...trigger}
                aria-label={label.value}
                data-app-filter-icon={filter.value.icon}
                variant={props.star ? 'soft' : props.variant}
                color={props.value || props.star ? 'primary' : 'default'}
                active={!!props.value && !props.star}
                shape="circle"
              >
                <Icon class="text-xl" name={filter.value.icon} />
              </Button>
            </Tooltip>
          ),
          default: ({ close }: ResponsivePanelActions) => (
            <FilterOptions
              value={props.value}
              recent={props.recent}
              showStar={props.showStar}
              star={props.star}
              starDisabled={props.starDisabled}
              onStar={props.onStar}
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
