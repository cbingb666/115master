import type { Share } from '@115master/drive115'
import type { ResponsivePanelActions, ResponsivePanelTrigger } from '@115master/ui'
import type { PropType } from 'vue'
import { Button, ResponsivePanel, Tooltip } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import { SORT_OPTIONS } from './config'
import SortFilterPanel from './SortFilterPanel'
import SortOptions from './SortOptions'

/**
 * 文件排序 / 筛选选择器（触发钮 + 响应式复合面板）。
 * 未传筛选属性时保持纯排序模式，供文件夹选择器复用。
 */
const FileSortSelector = defineComponent({
  name: 'FileSortSelector',
  props: {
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
    /** 当前文件类别；传入后启用筛选区。 */
    filter: {
      type: String,
      required: false,
    },
    /** 当前标签筛选；传入后在复合面板启用多标签筛选区。 */
    tags: {
      type: Array as PropType<readonly string[]>,
      default: undefined,
    },
    /**
     * 切换排序
     */
    onSort: {
      type: Function as PropType<(order: Share.Base.Sorter['o'], asc: Share.Base.Sorter['asc'], fc_mix: Share.Base.Sorter['fc_mix']) => void>,
      required: true,
    },
    /** 切换文件类别。 */
    onFilter: {
      type: Function as PropType<(value: string) => void>,
      required: false,
    },
    onTags: {
      type: Function as PropType<(ids: string[]) => void>,
      default: undefined,
    },
    onManageTags: {
      type: Function as PropType<() => void>,
      default: undefined,
    },
  },
  setup: (props) => {
    const filterable = computed(() => props.filter !== undefined && props.onFilter !== undefined)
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
      <ResponsivePanel title={filterable.value ? '排序 / 筛选' : '请选择排序方式'}>
        {{
          target: (trigger: ResponsivePanelTrigger) => (
            <Tooltip content={`当前排序：${sortLabel.value}${props.fc_mix === 0 ? '（目录置顶）' : ''}`}>
              <Button
                {...trigger}
                variant="glass-floating"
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
            const filter = (value: string) => {
              props.onFilter!(value)
              close()
            }
            const tags = (ids: string[]) => {
              props.onTags?.(ids)
              close()
            }

            return filterable.value
              ? (
                  <SortFilterPanel
                    value={props.filter!}
                    tags={props.tags}
                    order={props.order}
                    asc={props.asc}
                    fc_mix={props.fc_mix}
                    onFilter={filter}
                    onTags={props.onTags ? tags : undefined}
                    onCancelTags={close}
                    onManageTags={props.onManageTags}
                    onSort={sort}
                  />
                )
              : (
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
