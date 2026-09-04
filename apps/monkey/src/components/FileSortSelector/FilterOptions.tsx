import type { PropType } from 'vue'
import { defineComponent } from 'vue'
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
  setup: props => () => (
    <li role="none" class="sm:w-80">
      <section class="p-1">
        <h3 class="text-base-content/65 px-1.5 pb-2 text-xs font-medium">筛选</h3>
        <div
          class="grid grid-cols-3 gap-2"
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
                  'flex min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 py-2.5 transition-colors ease-[var(--ui-ease-standard)]': true,
                  'bg-primary text-primary-content': active,
                  'bg-base-content/5 text-base-content/60 hover:bg-base-content/10': !active,
                }}
                onClick={() => props.onFilter(option.value)}
              >
                <Icon class="shrink-0 text-base" name={option.icon} />
                <span class="truncate text-sm">{option.name}</span>
              </button>
            )
          })}
        </div>
      </section>
    </li>
  ),
})

export default FilterOptions
