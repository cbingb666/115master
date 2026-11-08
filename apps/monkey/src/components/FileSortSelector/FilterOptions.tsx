import type { PropType } from 'vue'
import { defineComponent, useId } from 'vue'
import { Icon } from '@/icons'
import { FILTER_OPTIONS } from './config'

/** 文件类别筛选选项。 */
const FilterOptions = defineComponent({
  name: 'FilterOptions',
  props: {
    value: {
      type: String,
      required: true,
    },
    onFilter: {
      type: Function as PropType<(value: string) => void>,
      required: true,
    },
  },
  setup: (props) => {
    const label = `file-filter-label-${useId()}`

    return () => (
      <section class="w-full px-4 py-3 sm:w-96" aria-labelledby={label}>
        <h3 id={label} class="ui-text-muted pb-2 text-[0.9375rem] font-semibold">筛选</h3>
        <div
          class="grid grid-cols-4 gap-2"
          role="radiogroup"
          aria-label="文件类型"
        >
          {FILTER_OPTIONS.map((option) => {
            const active = props.value === option.value

            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={option.name}
                class={{
                  'flex min-h-11 min-w-0 cursor-pointer items-center justify-center gap-1 rounded-xl px-1.5 py-1.5 transition-colors ease-[var(--ui-ease-standard)] sm:rounded-lg': true,
                  'bg-primary/10 hover:bg-primary/15 text-primary': active,
                  'bg-base-content/5 text-base-content hover:bg-base-content/10': !active,
                }}
                onClick={() => props.onFilter(option.value)}
              >
                <Icon class="w-4 shrink-0 text-base" name={option.icon} />
                <span class="truncate text-sm">{option.name}</span>
              </button>
            )
          })}
        </div>
      </section>
    )
  },
})

export default FilterOptions
