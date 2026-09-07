<template>
  <li
    class="bg-base-content/[0.03] hover:bg-base-content/5 data-[selected=true]:border-primary/40 data-[selected=true]:bg-primary/10 relative min-w-0 cursor-pointer rounded-xl border border-transparent p-4 transition-colors max-sm:select-none max-sm:[-webkit-touch-callout:none]"
    :class="view === 'card' ? 'flex flex-col gap-3' : 'flex items-center gap-3'"
    :data-selected="selected"
    :aria-disabled="item.status !== '0'"
  >
    <input
      type="checkbox"
      class="checkbox checkbox-sm checkbox-primary shrink-0"
      :class="view === 'card' ? 'absolute top-3 left-3' : ''"
      :aria-label="`选择 ${item.file_name}`"
      :checked="selected"
      :disabled="item.status !== '0'"
      @change="emit('toggle', ($event.target as HTMLInputElement).checked)"
    >
    <div :class="view === 'card' ? 'bg-base-content/5 flex h-24 items-center justify-center rounded-lg' : 'shrink-0'">
      <Icon :name="item.type === '2' ? I.FILE_FOLDER : I.DOCUMENT" :class="view === 'card' ? 'text-5xl' : 'text-2xl'" />
    </div>
    <div class="min-w-0 flex-1">
      <div class="truncate text-sm font-medium" :title="item.file_name">
        {{ item.file_name }}
      </div>
      <div class="text-base-content/60 mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <span>{{ format.fileSize(Number(item.file_size)) }}</span>
        <span class="max-w-full truncate" :title="`原目录：${item.parent_name}`">{{ item.parent_name }}</span>
        <time>{{ format.dateTime(item.dtime) }}</time>
      </div>
      <div v-if="item.status === '-1'" class="text-info mt-2 text-xs" role="status">
        还原中
      </div>
    </div>
  </li>
</template>

<script setup lang="ts">
import type { Share } from '@115master/drive115'
import { format } from '@115master/utils'
import { I, Icon } from '@/icons'

withDefaults(defineProps<{
  item: Share.Entity.RbItem
  selected?: boolean
  view?: 'list' | 'card'
}>(), {
  selected: false,
  view: 'list',
})

const emit = defineEmits<{
  toggle: [checked: boolean]
}>()
</script>
