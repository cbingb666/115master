<template>
  <div role="group" aria-label="添加字幕" class="space-y-4 py-1" :aria-busy="busy">
    <p class="ui-text-muted text-sm">
      选择 SRT、VTT 或 ASS 字幕，文件不超过 5 MB。
    </p>
    <div class="flex flex-col gap-2">
      <Button variant="soft" size="sm" block :disabled="busy || picking" @click="fileInput?.click()">
        从本地选择
      </Button>
      <input ref="fileInput" type="file" class="sr-only" tabindex="-1" accept=".srt,.vtt,.ass" aria-label="选择本地字幕文件" :disabled="busy || picking" @change="selectLocal">
      <Button v-if="canPick" variant="soft" size="sm" block data-app-subtitle-pick :disabled="busy || picking" @click="$emit('pick')">
        从网盘选择
      </Button>
    </div>
    <p v-if="busy" role="status" class="ui-text-muted text-sm">
      正在添加字幕…
    </p>
    <p v-if="error" role="alert" class="text-error text-sm">
      {{ error }}
    </p>
    <p class="ui-text-muted text-xs">
      添加后立即使用。本地文件不会上传。
    </p>
  </div>
</template>

<script setup lang="ts">
import { Button } from '@115master/ui'
import { useTemplateRef } from 'vue'

defineProps<{ busy: boolean, picking: boolean, error: string | null, canPick: boolean }>()
const emit = defineEmits<{ local: [file: File], pick: [] }>()
const fileInput = useTemplateRef('fileInput')

function selectLocal(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file)
    emit('local', file)
}
</script>
