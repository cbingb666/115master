<template>
  <div ref="actions" role="group" aria-label="添加字幕" class="@container space-y-2" :aria-busy="busy || picking">
    <div class="grid grid-cols-2 gap-2" :class="{ '@min-[18rem]:grid-cols-3': canSearch }">
      <Button v-if="canSearch" color="primary" variant="solid" size="sm" class="x-player-subtitle-import col-span-2 min-w-0 rounded-full px-2 whitespace-nowrap @min-[18rem]:col-span-1" data-app-subtitle-search :disabled="busy || picking" @click="$emit('search')">
        在线搜索
      </Button>
      <Button color="neutral" variant="solid" size="sm" class="x-player-subtitle-import min-w-0 rounded-full px-2 whitespace-nowrap" aria-label="从本地选择" title="支持 SRT、VTT、ASS、SSA，最大 5 MB" data-app-subtitle-local :disabled="busy || picking" @click="fileInput?.click()">
        本地文件
      </Button>
      <input ref="fileInput" type="file" class="sr-only" tabindex="-1" accept=".srt,.vtt,.ass,.ssa" aria-label="选择本地字幕文件" :disabled="busy || picking" @change="selectLocal">
      <Button v-if="canPick" color="neutral" variant="solid" size="sm" class="x-player-subtitle-import min-w-0 rounded-full px-2 whitespace-nowrap" aria-label="从网盘选择" data-app-subtitle-drive :disabled="busy || picking" @click="$emit('pick')">
        网盘文件
      </Button>
    </div>
    <p v-if="busy" role="status" class="ui-text-muted text-xs">
      正在添加字幕…
    </p>
    <p v-if="error" role="alert" class="text-error text-xs [overflow-wrap:anywhere]">
      {{ error }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { Button } from '@115master/ui'
import { useTemplateRef } from 'vue'

defineProps<{ busy: boolean, picking: boolean, error: string | null, canPick: boolean, canSearch?: boolean }>()
const emit = defineEmits<{ local: [file: File], pick: [], search: [] }>()
const fileInput = useTemplateRef('fileInput')
const actions = useTemplateRef('actions')

function selectLocal(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file)
    emit('local', file)
}

function focus(action: 'search' | 'local' | 'drive') {
  actions.value?.querySelector<HTMLButtonElement>(`[data-app-subtitle-${action}]:not(:disabled)`)?.focus({ preventScroll: true })
}

defineExpose({ focus })
</script>
