import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { defineComponent } from 'vue'
import FilterOptions from './FilterOptions'
import SortOptions from './SortOptions'

/** 同一表面内组合文件类别筛选与排序选项。 */
const SortFilterOptions = defineComponent({
  name: 'SortFilterOptions',
  props: {
    value: {
      type: String,
      required: true,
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
    onSort: {
      type: Function as PropType<(order: Share.Base.Sorter['o'], asc: Share.Base.Sorter['asc'], fc_mix: Share.Base.Sorter['fc_mix']) => void>,
      required: true,
    },
  },
  setup: props => () => (
    <>
      <FilterOptions value={props.value} onFilter={props.onFilter} />
      <li role="none" class="border-base-content mx-2 my-1 border-t" />
      <li role="none" class="text-base-content/65 px-3 pt-1 text-xs font-medium">排序</li>
      <SortOptions
        order={props.order}
        asc={props.asc}
        fc_mix={props.fc_mix}
        onSort={props.onSort}
      />
    </>
  ),
})

export default SortFilterOptions
