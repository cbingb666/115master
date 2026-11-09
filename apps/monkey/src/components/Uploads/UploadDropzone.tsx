import type { SlotsType } from 'vue'
import { useEventListener } from '@vueuse/core'
import { defineComponent, ref } from 'vue'
import { I, Icon } from '@/icons'

const UploadDropzone = defineComponent({
  name: 'UploadDropzone',
  props: {
    destination: String,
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
          <div class="border-primary bg-base-100 pointer-events-none absolute inset-0 z-30 rounded-2xl border-2 border-dashed" role="status" aria-live="polite">
            <div class="sticky top-0 flex h-dvh max-h-full items-center justify-center p-6 text-center">
              <div class="flex max-w-lg flex-col items-center gap-4">
                <span class="bg-primary/10 text-primary flex size-20 items-center justify-center rounded-2xl">
                  <Icon name={I.FILE_UPLOAD} size="custom" class="size-10" aria-hidden="true" />
                </span>
                <p class="text-base-content text-xl font-semibold">松开以上传文件或文件夹</p>
                <p class="text-primary max-w-full break-words">
                  {props.destination ? `上传到 ${props.destination}` : '松开后选择上传目录'}
                </p>
                <p class="text-base-content/60 text-sm">支持多个文件和文件夹</p>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  },
})

export default UploadDropzone
