import type { Share } from '@115master/drive115'
import type { PropType, SlotsType, VNodeChild } from 'vue'
import type { Sort } from './FileSortSelector.types'
import type { DriveListOrder } from '@/hooks/useDriveList/queryCore'
import { Switch } from '@115master/ui'
import { defineComponent, useId } from 'vue'
import { Icon } from '@/icons'
import { getSortOptions } from './config'

interface SortChoice extends Pick<Sort, 'name' | 'typeIcon'> {
  value: string
  checked: boolean
  select: () => void
}

export const SortChoices = defineComponent({
  name: 'SortChoices',
  props: {
    options: { type: Array as PropType<SortChoice[]>, required: true },
  },
  slots: Object as SlotsType<{ default?: () => VNodeChild }>,
  setup(props, { slots }) {
    const id = useId()
    const name = `file-sort-${id}`
    const label = `file-sort-label-${id}`

    return () => (
      <section class="w-full px-4 py-3 sm:w-96" aria-labelledby={label}>
        <header class="mb-1 flex min-h-10 items-center justify-between">
          <h3 id={label} class="ui-text-muted text-[0.9375rem] font-semibold">排序</h3>
          {slots.default?.()}
        </header>
        <div
          class="grid grid-cols-2 gap-x-3 gap-y-1"
          role="radiogroup"
          aria-label="排序方式"
        >
          {props.options.map((option) => {
            const on = option.checked

            return (
              <label
                key={option.value}
                class={{
                  'flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-transparent px-2 py-1.5 transition-colors ease-[var(--ui-ease-standard)]': true,
                  'bg-primary/10 hover:bg-primary/15 text-primary font-medium': on,
                  'hover:bg-base-content/5': !on,
                }}
              >
                <Icon class={['w-5 shrink-0 text-base', !on && 'ui-text-muted']} name={option.typeIcon} />
                <span class="mr-auto text-sm whitespace-nowrap">{option.name}</span>
                <input
                  class="radio radio-primary size-[1.125rem] shrink-0"
                  type="radio"
                  name={name}
                  value={option.value}
                  checked={on}
                  aria-label={option.name}
                  onChange={option.select}
                />
              </label>
            )
          })}
        </div>
      </section>
    )
  },
})

/**
 * 排序选项列表（含目录置顶）。
 * 既作 FileSortSelector 面板内容，也在 Header 紧凑入口里复用。
 */
const SortOptions = defineComponent({
  name: 'SortOptions',
  props: {
    favorites: Boolean,
    order: {
      type: String as PropType<DriveListOrder>,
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
      type: Function as PropType<(order: DriveListOrder, asc: Share.Base.Sorter['asc'], fc_mix: Share.Base.Sorter['fc_mix']) => void>,
      required: true,
    },
  },
  setup: (props) => {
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
      <SortChoices
        options={getSortOptions(props.favorites).map(option => ({
          ...option,
          value: `${option.order}-${option.asc}`,
          checked: active(option),
          select: () => handleSort(option),
        }))}
      >
        {props.order !== 'star_time' && (
          <label class="hover:bg-base-content/5 flex cursor-pointer items-center gap-2 rounded-lg px-1 py-1 transition-colors ease-[var(--ui-ease-standard)]">
            <span class="text-sm">目录置顶</span>
            <Switch
              size="sm"
              modelValue={props.fc_mix === 0}
              tabindex="0"
              onUpdate:modelValue={handleFcMix}
            />
          </label>
        )}
      </SortChoices>
    )
  },
})

export default SortOptions
