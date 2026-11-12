import type { ButtonProps, ResponsivePanelActions, ResponsivePanelTrigger } from '@115master/ui'
import type { PropType } from 'vue'
import { Button, ResponsivePanel, Tooltip } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import TagFilterOptions from './TagFilterOptions'

const TagFilterSelector = defineComponent({
  name: 'TagFilterSelector',
  props: {
    variant: {
      type: String as PropType<ButtonProps['variant']>,
      default: 'ghost',
    },
    value: {
      type: Array as PropType<readonly string[]>,
      required: true,
    },
    disabledReason: {
      type: String,
      default: '',
    },
    onApply: {
      type: Function as PropType<(ids: string[]) => void>,
      required: true,
    },
    onManage: {
      type: Function as PropType<() => void>,
      required: true,
    },
  },
  setup(props) {
    const label = computed(() => props.disabledReason
      ? `筛选标签，${props.disabledReason}`
      : props.value.length > 0
        ? `筛选标签，已选 ${props.value.length} 个`
        : '筛选标签，未选择')

    return () => (
      <ResponsivePanel title="标签筛选">
        {{
          target: (trigger: ResponsivePanelTrigger) => (
            <Tooltip content={label.value}>
              <Button
                {...{ ...trigger, onClick: () => !props.disabledReason && trigger.onClick() }}
                aria-label={label.value}
                aria-disabled={!!props.disabledReason}
                variant={props.variant}
                shape="circle"
                class="pointer-events-auto relative"
              >
                <Icon class="text-xl" name={I.TAG} />
                {props.value.length > 0 && (
                  <span class="bg-primary text-primary-content absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full text-[0.625rem] font-semibold">
                    {props.value.length > 9 ? '9+' : props.value.length}
                  </span>
                )}
              </Button>
            </Tooltip>
          ),
          default: ({ close }: ResponsivePanelActions) => (
            <TagFilterOptions
              value={props.value}
              onApply={(ids) => {
                props.onApply(ids)
                close()
              }}
              onCancel={close}
              onManage={() => {
                close()
                props.onManage()
              }}
            />
          ),
        }}
      </ResponsivePanel>
    )
  },
})

export default TagFilterSelector
