<template>
  <component :is="player ? PlayerControlSurface : Pill" v-bind="player ? {} : { as: 'div', variant: 'floating', size: 'lg' }" class="inline-flex" :class="{ 'p-0': !player }">
    <Tooltip :content="summary" :placement="player ? 'bottom' : 'left'">
      <Button variant="ghost" :size="player ? 'md' : 'lg'" shape="circle" class="relative" aria-label="打开上传任务" @click="emit('open')">
        <Icon :name="I.FILE_UPLOAD" :class="player ? controlStyles.btn.icon : 'text-xl'" aria-hidden="true" />
        <span v-if="count || scanning" aria-hidden="true" class="badge badge-sm absolute -top-1 -right-1 min-w-5 border-0 px-1" :class="totals.issues ? 'badge-warning' : player ? 'bg-base-content/15 text-base-content' : 'badge-primary'">{{ scanning && !count ? '…' : count > 99 ? '99+' : count }}</span>
      </Button>
    </Tooltip>
  </component>
</template>

<script setup lang="ts">
import type { UploadTask } from '@/uploads/queue'
import { Button, Pill, Tooltip } from '@115master/ui'
import { computed } from 'vue'
import PlayerControlSurface from '@/components/XPlayer/components/Controls/PlayerControlSurface'
import { controlStyles } from '@/components/XPlayer/styles/common'
import { I, Icon } from '@/icons'
import { current, finished, summarize } from '@/uploads/presentation'

const props = defineProps<{ tasks: readonly UploadTask[], player?: boolean, scanning?: { files: number, folders: number } | null }>()
const emit = defineEmits<{ open: [] }>()
const totals = computed(() => summarize(props.tasks))
const count = computed(() => props.tasks.filter(task => !finished(task)).length)
const summary = computed(() => {
  if (props.scanning)
    return `正在读取 · ${props.scanning.files} 个文件 · ${props.scanning.folders} 个文件夹`
  if (!props.tasks.length)
    return '上传文件与管理任务'
  return [
    totals.value.pending && `进行中 ${totals.value.pending} · ${summarize(current(props.tasks)).percent}%`,
    props.tasks.some(task => task.status === 'paused') && `已暂停 ${props.tasks.filter(task => task.status === 'paused').length}`,
    totals.value.issues && `待处理 ${totals.value.issues}`,
    `已完成 ${totals.value.completed}`,
  ].filter(Boolean).join(' · ')
})
</script>
