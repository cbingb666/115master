import type { PropType, SlotsType } from 'vue'
import { useEventListener } from '@vueuse/core'
import { defineComponent, ref } from 'vue'
import FileIcon from '@/components/FileIcon/FileIcon'
import { I, Icon } from '@/icons'

const UploadDropzone = defineComponent({
  name: 'UploadDropzone',
  props: {
    prompt: { type: String, default: '松开添加' },
    detail: { type: String, default: undefined },
    path: { type: Array as PropType<readonly string[]>, default: undefined },
  },
  emits: {
    files: (_event: DragEvent) => true,
  },
  slots: Object as SlotsType<{
    default?: () => unknown
  }>,
  setup(props, { emit, slots }) {
    const depth = ref(0)
    const reset = () => depth.value = 0
    const files = (event: DragEvent) => event.dataTransfer?.types.includes('Files')

    function enter(event: DragEvent) {
      if (!files(event))
        return
      event.preventDefault()
      depth.value++
    }

    function over(event: DragEvent) {
      if (!files(event))
        return
      event.preventDefault()
      event.dataTransfer!.dropEffect = 'copy'
      depth.value = Math.max(1, depth.value)
    }

    function leave() {
      depth.value = Math.max(0, depth.value - 1)
    }

    function drop(event: DragEvent) {
      reset()
      if (!files(event))
        return
      event.preventDefault()
      event.stopPropagation()
      emit('files', event)
    }

    useEventListener(window, 'dragend', reset)
    useEventListener(window, 'drop', reset)
    useEventListener(window, 'blur', reset)
    useEventListener(window, 'keydown', (event) => {
      if (event.key === 'Escape')
        reset()
    })

    return () => (
      <div
        aria-label="文件上传拖放区域"
        role="region"
        class="relative"
        onDragenter={enter}
        onDragover={over}
        onDragleave={leave}
        onDrop={drop}
      >
        {slots.default?.()}
        {depth.value > 0 && (
          <div class="border-primary bg-base-100 ui-z-raised pointer-events-none absolute inset-0 rounded-2xl border-2 border-dashed" role="status" aria-live="polite">
            <div class="sticky top-0 flex h-dvh max-h-full items-center justify-center p-6 text-center">
              <div class="flex max-w-lg min-w-0 flex-col items-center gap-3">
                <span class="bg-primary/10 text-primary flex size-20 items-center justify-center rounded-2xl">
                  <Icon name={I.FILE_UPLOAD} size="custom" class="size-10" aria-hidden="true" />
                </span>
                <p class="text-base-content max-w-full text-xl font-semibold wrap-anywhere">{props.prompt}</p>
                {props.path && props.path.length > 0 && (
                  <span class="ui-text-muted bg-base-200/80 inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full px-3 py-1 text-sm">
                    <FileIcon data={{ fc: 0 }} context="location" muted size="sm" class="text-primary/80 shrink-0" aria-hidden="true" />
                    <span class="min-w-0 truncate" dir="auto">{props.path.join(' / ')}</span>
                  </span>
                )}
                {props.detail && (
                  <p class="ui-text-muted max-w-full text-sm">{props.detail}</p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    )
  },
})

export default UploadDropzone
