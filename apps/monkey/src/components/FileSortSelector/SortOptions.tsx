import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import type { Sort } from './FileSortSelector.types'
import { defineComponent, useId } from 'vue'
import { Icon } from '@/icons'
import { SORT_OPTIONS } from './config'

/**
 * 排序选项列表（含目录置顶）。
 * 既作 FileSortSelector 面板内容，也在 Header 紧凑入口里复用。
 */
const SortOptions = defineComponent({
  name: 'SortOptions',
  props: {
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
    onSort: {
      type: Function as PropType<(order: Share.Base.Sorter['o'], asc: Share.Base.Sorter['asc'], fc_mix: Share.Base.Sorter['fc_mix']) => void>,
      required: true,
    },
  },
  setup: (props) => {
    const id = useId()
    const name = `file-sort-${id}`
    const label = `file-sort-label-${id}`

    const close = () => {
      (document.activeElement as HTMLElement)?.blur()
    }

    const handleSort = (option: Sort) => {
      close()
      props.onSort(option.order, option.asc, props.fc_mix)
    }

    const handleFcMix = () => {
      close()
      props.onSort(props.order, props.asc, props.fc_mix === 1 ? 0 : 1)
    }

    const active = (option: Sort) => {
      return props.order === option.order && props.asc === option.asc
    }

    return () => (
      <section class="w-full p-2 sm:w-96" aria-labelledby={label}>
        <header class="flex items-center justify-between px-1 pb-2">
          <h3 id={label} class="text-base-content/65 text-sm font-semibold">排序</h3>
          <label class="hover:bg-base-content/5 flex cursor-pointer items-center gap-2 rounded-lg px-1 py-1 transition-colors ease-[var(--ui-ease-standard)]">
            <span class="text-sm">目录置顶</span>
            <input
              class="toggle toggle-sm toggle-primary"
              checked={props.fc_mix === 0}
              tabindex="0"
              type="checkbox"
              onChange={handleFcMix}
            />
          </label>
        </header>
        <div
          class="grid grid-cols-2 gap-x-2 gap-y-1"
          role="radiogroup"
          aria-label="排序方式"
        >
          {SORT_OPTIONS.map((option) => {
            const on = active(option)

            return (
              <label
                key={`${option.order}-${option.asc}`}
                class={{
                  'flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors ease-[var(--ui-ease-standard)]': true,
                  'border-primary/20 bg-primary/5 text-primary': on,
                  'hover:bg-base-content/5 border-transparent': !on,
                }}
              >
                <Icon class="w-5 shrink-0 text-lg" name={option.typeIcon} />
                <span class="mr-auto text-sm whitespace-nowrap">{option.name}</span>
                <input
                  class="radio radio-xs radio-primary shrink-0"
                  type="radio"
                  name={name}
                  value={`${option.order}-${option.asc}`}
                  checked={on}
                  aria-label={option.name}
                  onChange={() => handleSort(option)}
                />
              </label>
            )
          })}
        </div>
      </section>
    )
  },
})

export default SortOptions
