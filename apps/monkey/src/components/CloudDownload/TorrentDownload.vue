<template>
  <div class="flex flex-col gap-4">
    <div class="flex flex-col gap-2">
      <label :for="id" class="font-medium">种子文件</label>
      <input :id="id" ref="picker" class="hidden" type="file" accept=".torrent,application/x-bittorrent" :disabled="disabled || state.phase === 'submitting'" @change="select" @cancel.stop>
      <div class="relative min-w-0">
        <button
          type="button"
          class="bg-base-content/10 hover:bg-base-content/15 rounded-field focus-visible:outline-primary flex w-full min-w-0 cursor-pointer items-center gap-3 border-0 p-3 text-left transition-colors ease-[var(--ui-ease-standard)] focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2"
          :aria-label="state.filename ? '更换种子文件' : '选择种子文件'"
          :disabled="disabled || state.phase === 'submitting'"
          @click="picker?.click()"
        >
          <span class="text-primary/80 flex size-10 shrink-0 items-center justify-center" aria-hidden="true">
            <Icon :name="state.filename ? I.DOCUMENT : I.FILE_UPLOAD" class="size-10 drop-shadow-md" size="custom" />
          </span>
          <span class="min-w-0 flex-1 truncate text-sm font-medium" :title="state.filename" aria-live="polite">
            {{ state.filename || '选择 .torrent 文件' }}
          </span>
          <span v-if="state.filename" class="size-8 shrink-0" aria-hidden="true" />
          <Icon class="text-base-content/40 shrink-0" :name="I.RIGHT" size="sm" />
        </button>
        <Button v-if="state.filename" class="absolute top-1/2 right-10 -translate-y-1/2" variant="ghost" size="sm" shape="circle" aria-label="移除种子" title="移除种子" :disabled="disabled || state.phase === 'submitting'" @click="emit('remove')">
          <Icon :name="I.CLOSE" size="sm" />
        </Button>
      </div>
    </div>
    <div v-if="state.phase === 'uploading' || state.phase === 'parsing'" class="text-primary flex justify-center py-2" role="status" aria-live="polite" :aria-label="state.phase === 'uploading' ? '正在上传种子' : '正在解析种子'">
      <span class="loading loading-spinner loading-sm" aria-hidden="true" />
    </div>
    <button v-else-if="state.filename && state.error && !state.files.length" type="button" class="btn btn-primary self-start" :disabled="disabled" @click="emit('prepare')">
      {{ state.uploaded ? '重新解析' : '重试上传' }}
    </button>
    <template v-if="state.files.length">
      <label class="flex flex-col gap-2">
        <span class="font-medium">下载文件夹名称</span>
        <input class="input input-ghost bg-base-content/10 rounded-field w-full border-0 px-3" :value="state.savepath" :disabled="disabled || state.phase === 'submitting'" @input="emit('name', ($event.target as HTMLInputElement).value)">
      </label>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span role="status" class="text-base-content/70 text-sm tabular-nums">已选 {{ state.selected.length }} / {{ state.files.length }} 个文件</span>
        <div class="flex gap-2">
          <Button variant="ghost" size="sm" :disabled="disabled || state.phase === 'submitting'" @click="emit('selection', state.files.map((_, index) => index))">
            全选
          </Button>
          <Button variant="ghost" size="sm" :disabled="disabled || state.phase === 'submitting'" @click="emit('selection', [])">
            清空
          </Button>
        </div>
      </div>
      <div class="border-base-content/10 max-h-72 overflow-y-auto rounded-lg border">
        <label v-for="(file, index) in files" :key="index" :class="appearance" class="cursor-pointer items-center! gap-3 px-3 py-2" data-view-type="list" :data-checked="state.selected.includes(index)" :data-stripe="index % 2 ? 'even' : 'odd'">
          <input type="checkbox" class="checkbox checkbox-sm checked:bg-primary checked:text-primary-content checked:border-primary shrink-0" :aria-label="`下载 ${file.path}`" :checked="state.selected.includes(index)" :disabled="disabled || state.phase === 'submitting'" @change="toggle(index)">
          <span class="pointer-events-none size-10 shrink-0" aria-hidden="true">
            <FileIcon :data="file.icon" fill />
          </span>
          <span class="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-4">
            <span class="min-w-0 flex-1 truncate text-sm" :title="file.path">{{ file.path }}</span>
            <span class="text-base-content/60 shrink-0 text-xs tabular-nums sm:text-sm">{{ format.fileSize(file.size) }}</span>
          </span>
        </label>
      </div>
    </template>
    <p v-if="state.error" role="alert" class="text-error text-sm">
      {{ state.error }}
    </p>
  </div>
</template>

<script setup lang="ts">
import type { TorrentDownloadState } from '@/hooks/useDriveAction/useTorrentDownload'
import { Button } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, useId, useTemplateRef } from 'vue'
import FileIcon from '@/components/FileIcon/FileIcon'
import { appearance } from '@/components/FileItem/appearance'
import { I, Icon } from '@/icons'

const props = defineProps<{ state: TorrentDownloadState, disabled?: boolean }>()
const emit = defineEmits<{
  select: [file: File]
  remove: []
  prepare: []
  selection: [indices: number[]]
  name: [value: string]
}>()
const id = useId()
const picker = useTemplateRef<HTMLInputElement>('picker')
const files = computed(() => props.state.files.map(file => ({
  ...file,
  icon: {
    fc: 1 as const,
    iv: /\.(?:mp4|mkv|avi|mov|wmv|flv|webm|m4v|mpg|mpeg|ts|m2ts|rmvb)$/i.test(file.path) ? 1 : 0,
    ico: file.path.match(/\.([^./\\]+)$/)?.[1]?.toLowerCase() ?? '',
  },
})))

function select(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file)
    emit('select', file)
  input.value = ''
}

function toggle(index: number) {
  emit('selection', props.state.selected.includes(index)
    ? props.state.selected.filter(value => value !== index)
    : [...props.state.selected, index].sort((a, b) => a - b))
}
</script>
