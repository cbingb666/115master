<template>
  <div
    aria-label="文件上传拖放区域"
    role="region"
    class="relative"
    @dragenter="enter"
    @dragover="over"
    @dragleave="leave"
    @drop="drop"
  >
    <slot />
    <div v-if="depth > 0" class="border-primary bg-base-100/90 pointer-events-none absolute inset-0 z-30 rounded-2xl border-2 border-dashed backdrop-blur-sm" role="status" aria-live="polite">
      <div class="sticky top-0 flex h-dvh max-h-full items-center justify-center p-6 text-center">
        <div class="flex max-w-lg flex-col items-center gap-4">
          <span class="bg-primary/10 text-primary flex size-20 items-center justify-center rounded-2xl">
            <Icon :name="I.FILE_UPLOAD" size="custom" class="size-10" aria-hidden="true" />
          </span>
          <p class="text-base-content text-xl font-semibold">
            松开以上传文件或文件夹
          </p>
          <p class="text-primary max-w-full break-words">
            {{ destination ? `上传到 ${destination}` : '松开后选择上传目录' }}
          </p>
          <p class="text-base-content/60 text-sm">
            支持多个文件和文件夹 · 同名文件保留两份
          </p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { ref } from 'vue'
import { I, Icon } from '@/icons'

defineProps<{ destination?: string }>()
const emit = defineEmits<{ files: [event: DragEvent] }>()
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
</script>
