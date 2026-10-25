import type { Share } from '@115master/drive115'
import type { DndTargetBindings } from '@115master/ui'
import type { SlotsType } from 'vue'
import { DndTarget } from '@115master/ui'
import { defineComponent } from 'vue'
import { getFilesItemId } from '@/utils/filesItem'

/** 文件投放目标；指定目录时，拒绝把目录投放到自身。 */
const FileDndTarget = defineComponent({
  name: 'FileDndTarget',
  props: {
    cid: {
      type: String,
      default: undefined,
    },
    disabled: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['drop'] as const,
  slots: Object as SlotsType<{
    default: (props: { targetProps: DndTargetBindings, hovering: boolean }) => void
  }>,
  setup: (props, { emit, slots }) => {
    const accept = (payload: unknown) => {
      if (!Array.isArray(payload))
        return false
      const items = payload as Share.Entity.FilesItem[]
      return !items.some(item => getFilesItemId(item) === props.cid)
    }

    return () => (
      <DndTarget
        disabled={props.disabled}
        accept={accept}
        onDrop={payload => emit('drop', payload as Share.Entity.FilesItem[])}
      >
        {{
          default: ({ targetProps, hovering }: { targetProps: DndTargetBindings, hovering: boolean }) => slots.default?.({ targetProps, hovering }),
        }}
      </DndTarget>
    )
  },
})

export default FileDndTarget
