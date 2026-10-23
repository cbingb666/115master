import type { Share } from '@115master/drive115'
import type { ButtonProps, ResponsivePanelActions, ResponsivePanelTrigger } from '@115master/ui'
import type { PropType } from 'vue'
import { Button, ResponsivePanel, Tooltip } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import { SORT_OPTIONS } from './config'
import SortOptions from './SortOptions'

/** 文件排序选择器（触发钮 + 响应式面板）。 */
const FileSortSelector = defineComponent({
  name: 'FileSortSelector',
  props: {
    variant: {
      type: String as PropType<ButtonProps['variant']>,
      default: 'glass-floating',
    },
    /**
     * 排序方式
     */
    order: {
      type: String as PropType<Share.Base.Sorter['o']>,
      required: true,
    },
    /**
     * 升序
     */
    asc: {
      type: Number as PropType<Share.Base.Sorter['asc']>,
      required: true,
    },
    /**
     * 目录置顶
     */
    fc_mix: {
      type: Number as PropType<Share.Base.Sorter['fc_mix']>,
      required: true,
    },
    /**
     * 切换排序
     */
    onSort: {
      type: Function as PropType<(order: Share.Base.Sorter['o'], asc: Share.Base.Sorter['asc'], fc_mix: Share.Base.Sorter['fc_mix']) => void>,
      required: true,
    },
  },
  setup: (props) => {
    const current = computed(() => {
      return SORT_OPTIONS.find(option => option.order === props.order && option.asc === props.asc)
    })

    const sortLabel = computed(() => {
      if (!current.value)
        return '排序'
      return current.value.name
    })

    const sortField = computed(() => {
      return current.value?.icon ?? I.SORT
    })

    return () => (
      <ResponsivePanel title="请选择排序方式">
        {{
          target: (trigger: ResponsivePanelTrigger) => (
            <Tooltip content={`当前排序：${sortLabel.value}${props.fc_mix === 0 ? '（目录置顶）' : ''}`}>
              <Button
                {...trigger}
                variant={props.variant}
                shape="circle"
                aria-label={`当前排序：${sortLabel.value}`}
                tabindex="0"
              >
                <span class="relative inline-flex items-center">
                  {
                    props.fc_mix === 0
                    && <div class="bg-primary absolute top-0 -left-1 size-1.5 -translate-y-1/2 rounded-full" />
                  }
                  <Icon class="text-xl" name={sortField.value} />
                </span>
              </Button>
            </Tooltip>
          ),
          default: ({ close }: ResponsivePanelActions) => {
            const sort = (...args: Parameters<typeof props.onSort>) => {
              props.onSort(...args)
              close()
            }
            return (
              <SortOptions
                order={props.order}
                asc={props.asc}
                fc_mix={props.fc_mix}
                onSort={sort}
              />
            )
          },
        }}
      </ResponsivePanel>
    )
  },
})

export default FileSortSelector
