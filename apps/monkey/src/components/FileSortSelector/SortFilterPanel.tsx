import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { defineComponent } from 'vue'
import FilterOptions from './FilterOptions'
import SortOptions from './SortOptions'
import TagFilterOptions from './TagFilterOptions'

/** 同一复合面板内组合文件类别筛选与排序选项。 */
const SortFilterPanel = defineComponent({
  name: 'SortFilterPanel',
  props: {
    value: {
      type: String,
      required: true,
    },
    tags: {
      type: Array as PropType<readonly string[]>,
      default: undefined,
    },
    order: {
      type: String as PropType<Share.Base.Sorter['o']>,
      required: true,
    },
    asc: {
      type: Number as PropType<Share.Base.Sorter['asc']>,
      required: true,
    },
    fc_mix: {
      type: Number as PropType<Share.Base.Sorter['fc_mix']>,
      required: true,
    },
    onFilter: {
      type: Function as PropType<(value: string) => void>,
      required: true,
    },
    onTags: {
      type: Function as PropType<(ids: string[]) => void>,
      default: undefined,
    },
    onCancelTags: {
      type: Function as PropType<() => void>,
      default: undefined,
    },
    onManageTags: {
      type: Function as PropType<() => void>,
      default: undefined,
    },
    onSort: {
      type: Function as PropType<(order: Share.Base.Sorter['o'], asc: Share.Base.Sorter['asc'], fc_mix: Share.Base.Sorter['fc_mix']) => void>,
      required: true,
    },
  },
  setup: props => () => (
    <div class="w-full sm:w-96">
      <FilterOptions value={props.value} onFilter={props.onFilter} />
      {props.tags !== undefined && props.onTags && (
        <>
          <div aria-hidden="true" class="border-base-content/10 mx-4 my-1 border-t" />
          <TagFilterOptions
            value={props.tags}
            onApply={props.onTags}
            onCancel={props.onCancelTags}
            onManage={props.onManageTags}
          />
        </>
      )}
      <div aria-hidden="true" class="border-base-content/10 mx-4 my-1 border-t" />
      <SortOptions
        order={props.order}
        asc={props.asc}
        fc_mix={props.fc_mix}
        onSort={props.onSort}
      />
    </div>
  ),
})

export default SortFilterPanel
