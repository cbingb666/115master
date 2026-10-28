<template>
  <div role="group" aria-label="添加字幕" class="space-y-4 py-1" :aria-busy="busy">
    <p class="ui-text-muted text-sm">
      支持 SRT、VTT 和 ASS，单个文件不超过 5 MB。
    </p>
    <div class="flex flex-col gap-2">
      <Button variant="ghost" size="md" block class="h-auto min-h-18 justify-start gap-3 rounded-lg px-4 py-3 text-left font-normal" aria-label="从本地选择" data-app-subtitle-local :disabled="busy || picking" @click="fileInput?.click()">
        <Icon :name="I.WINDOW" size="lg" class="ui-text-muted shrink-0" aria-hidden="true" />
        <span class="min-w-0 flex-1 space-y-1">
          <span class="block text-sm">从本地选择</span>
          <span class="ui-text-muted block text-xs">立即使用，不会上传到网盘</span>
        </span>
        <Icon :name="I.RIGHT" size="sm" class="ui-text-muted shrink-0" aria-hidden="true" />
      </Button>
      <input ref="fileInput" type="file" class="sr-only" tabindex="-1" accept=".srt,.vtt,.ass" aria-label="选择本地字幕文件" :disabled="busy || picking" @change="selectLocal">
      <Button v-if="canPick" variant="ghost" size="md" block class="h-auto min-h-18 justify-start gap-3 rounded-lg px-4 py-3 text-left font-normal" aria-label="从网盘选择" data-app-subtitle-pick :disabled="busy || picking" @click="$emit('pick')">
        <Icon :name="I.ALL_FILE" size="lg" class="ui-text-muted shrink-0" aria-hidden="true" />
        <span class="min-w-0 flex-1 space-y-1">
          <span class="block text-sm">从网盘选择</span>
          <span class="ui-text-muted block text-xs">使用 115 网盘中的字幕文件</span>
        </span>
        <Icon :name="I.RIGHT" size="sm" class="ui-text-muted shrink-0" aria-hidden="true" />
      </Button>
    </div>
    <p v-if="busy" role="status" class="ui-text-muted text-sm">
      正在添加字幕…
    </p>
    <p v-if="error" role="alert" class="text-error text-sm [overflow-wrap:anywhere]">
      {{ error }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { Button } from '@115master/ui'
import { useTemplateRef } from 'vue'
import { I, Icon } from '@/icons'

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
