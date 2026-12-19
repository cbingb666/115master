import type { SlotsType } from 'vue'
import { defineComponent, watch } from 'vue'
import { useDnd } from './useDnd'

const DndMonitor = defineComponent({
  name: 'DndMonitor',
  emits: ['change'],
  slots: Object as SlotsType<{
    default: (props: { active: boolean }) => void
  }>,
  setup: (_props, { slots, emit }) => {
    const dnd = useDnd()
    watch(dnd.active, active => emit('change', active), { flush: 'sync' })
    return () => slots.default?.({ active: dnd.active.value })
  },
})

export default DndMonitor
