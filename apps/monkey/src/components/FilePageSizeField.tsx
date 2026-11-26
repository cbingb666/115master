import type { FieldRowSlotProps } from '@115master/ui'
import { FieldGroup, FieldRow, Select } from '@115master/ui'
import { defineComponent } from 'vue'
import { PAGINATION_LABELS, PAGINATION_PAGE_SIZE_OPTIONS } from '@/constants'

const PAGE_SIZE_OPTIONS = PAGINATION_PAGE_SIZE_OPTIONS.map(size => ({
  value: size,
  label: PAGINATION_LABELS.pageSizeOption(size),
}))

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
      <FieldGroup>
        <FieldRow label={PAGINATION_LABELS.pageSize}>
          {{
            default: ({ id }: FieldRowSlotProps) => (
              <Select<number>
                id={id}
                size="sm"
                class="w-auto shrink-0 pointer-coarse:min-h-11"
                options={PAGE_SIZE_OPTIONS}
                modelValue={props.value}
                onUpdate:modelValue={size => emit('change', size)}
              />
            ),
          }}
        </FieldRow>
      </FieldGroup>
    )
  },
})
