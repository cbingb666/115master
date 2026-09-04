import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { Button, ResponsiveMenu, Tooltip } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import { SORT_OPTIONS } from './config'
import SortFilterOptions from './SortFilterOptions'
import SortOptions from './SortOptions'

/**
 * 文件排序 / 筛选选择器（触发钮 + 下拉）。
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
      <ResponsiveMenu title={filterable.value ? '排序 / 筛选' : '请选择排序方式'}>
        {{
          target: (_props: object) => (
            <Tooltip content={`当前排序：${sortLabel.value}${props.fc_mix === 0 ? '（目录置顶）' : ''}`}>
              <Button
                {..._props}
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
          default: () => filterable.value
            ? (
                <SortFilterOptions
                  value={props.filter!}
                  order={props.order}
                  asc={props.asc}
                  fc_mix={props.fc_mix}
                  onFilter={props.onFilter!}
                  onSort={props.onSort}
                />
              )
            : (
                <SortOptions
                  order={props.order}
                  asc={props.asc}
                  fc_mix={props.fc_mix}
                  onSort={props.onSort}
                />
              ),
        }}
      </ResponsiveMenu>
    )
  },
})

export default FileSortSelector
