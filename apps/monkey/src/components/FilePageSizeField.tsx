import { defineComponent } from 'vue'
import { PAGINATION_LABELS, PAGINATION_PAGE_SIZE_OPTIONS } from '@/constants'

export default defineComponent({
  name: 'FilePageSizeField',
  props: {
    value: { type: Number, required: true },
  },
  emits: {
    change: (_value: number) => true,
  },
  setup(props, { emit }) {
    return () => (
      <label class="bg-base-content/5 flex min-h-14 items-center justify-between gap-3 rounded-xl px-3 text-sm">
        <span>{PAGINATION_LABELS.pageSize}</span>
        <select
          class="select select-sm app-field-soft w-auto pointer-coarse:min-h-11"
          value={props.value}
          onChange={event => emit('change', Number((event.currentTarget as HTMLSelectElement).value))}
        >
          {PAGINATION_PAGE_SIZE_OPTIONS.map(size => (
            <option key={size} value={size}>{PAGINATION_LABELS.pageSizeOption(size)}</option>
          ))}
        </select>
      </label>
    )
  },
})
