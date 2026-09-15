<template>
  <section aria-label="上传任务" class="flex flex-col gap-4">
    <div class="flex flex-wrap items-center gap-2">
      <Button color="primary" :disabled="busy" @click="emit('files')">
        <Icon :name="I.FILE_UPLOAD" aria-hidden="true" />
        上传文件
      </Button>
      <Button :disabled="busy" @click="emit('folder')">
        上传文件夹
      </Button>
      <span class="text-base-content/60 ml-auto text-sm">{{ count }} 个文件已完成</span>
    </div>
    <p class="text-base-content/60 text-sm">
      支持拖入文件和文件夹。同名文件保留两份；刷新后可重新选择原文件继续上传。
    </p>
    <p v-if="error" role="alert" class="text-error text-sm break-words">
      {{ error }}
    </p>
    <div v-if="tasks.length" class="flex flex-wrap gap-2" role="group" aria-label="批量上传操作">
      <Button size="sm" :disabled="busy || !tasks.some(active)" @click="emit('pause')">
        全部暂停
      </Button>
      <Button size="sm" :disabled="busy || !tasks.some(resumable)" @click="emit('resume')">
        全部继续 / 重试
      </Button>
      <Button size="sm" :disabled="busy || !tasks.some(task => !['completed', 'cancelled'].includes(task.status))" @click="emit('cancel')">
        取消未完成
      </Button>
    </div>
    <p v-if="!tasks.length" class="text-base-content/50 py-12 text-center">
      选择文件或拖入此处，开始上传
    </p>
    <ul v-else class="divide-base-content/10 divide-y" aria-label="上传文件列表">
      <li v-for="task in tasks.slice(0, limit)" :key="task.id" class="flex gap-3 py-4">
        <Icon :name="task.directory ? I.FILE_FOLDER : I.FILE_UPLOAD" class="text-base-content/50 mt-1 shrink-0 text-xl" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <span class="min-w-0 font-medium break-all">{{ task.name }}</span>
            <span :class="task.status === 'failed' ? 'text-error' : 'text-base-content/60'" class="shrink-0 text-sm">{{ labels[task.status] }}</span>
          </div>
          <p class="text-base-content/50 mt-1 text-xs break-all">
            {{ task.path }}
          </p>
          <progress v-if="['hashing', 'uploading'].includes(task.status)" class="progress progress-primary mt-3 w-full" :aria-label="`${labels[task.status]} ${task.name}`" :value="task.completed" :max="Math.max(1, task.size)" />
          <div class="text-base-content/60 mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
            <span v-if="!task.directory">{{ format.fileSize(task.size) }}</span>
            <span v-if="task.status === 'uploading' && task.speed > 0">{{ format.fileSize(task.speed) }}/s</span>
            <button v-if="task.cid" type="button" class="hover:text-primary underline underline-offset-2" :aria-label="`打开 ${task.name} 的目标目录`" @click="emit('open', task.cid)">
              目标目录
            </button>
          </div>
          <p v-if="task.error" class="text-error mt-2 text-sm break-words">
            {{ task.error }}
          </p>
          <div v-if="!['completed', 'cancelled'].includes(task.status)" class="mt-3 flex flex-wrap gap-2">
            <Button v-if="active(task)" size="sm" :disabled="busy" :aria-label="`暂停 ${task.name}`" @click="emit('pause', task.id)">
              暂停
            </Button>
            <Button v-if="resumable(task)" size="sm" :disabled="busy" :aria-label="`继续 ${task.name}`" @click="emit('resume', task.id)">
              {{ task.status === 'failed' ? '重试' : '继续' }}
            </Button>
            <Button v-if="task.status === 'needs-file'" size="sm" :disabled="busy" :aria-label="`重新选择 ${task.path}`" @click="emit('reselect', task.batch)">
              重新选择原文件 / 文件夹
            </Button>
            <Button size="sm" :disabled="busy" :aria-label="`取消 ${task.name}`" @click="emit('cancel', task.id)">
              取消
            </Button>
          </div>
        </div>
      </li>
    </ul>
    <Button v-if="tasks.length > limit" @click="limit += 100">
      显示更多任务
    </Button>
  </section>
</template>

<script setup lang="ts">
import type { TaskStatus, UploadTask } from '@/uploads/queue'
import { Button } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, ref } from 'vue'
import { I, Icon } from '@/icons'

const props = withDefaults(defineProps<{ tasks: readonly UploadTask[], busy?: boolean, error?: string }>(), { busy: false, error: '' })
const emit = defineEmits<{
  pause: [id?: string]
  resume: [id?: string]
  cancel: [id?: string]
  reselect: [batch: string]
  open: [cid: string]
  files: []
  folder: []
}>()
const labels: Record<TaskStatus, string> = { 'queued': '排队中', 'preparing': '准备目录', 'hashing': '计算摘要', 'uploading': '上传中', 'registering': '网盘处理中', 'paused': '已暂停', 'needs-file': '等待重新选择', 'failed': '失败', 'completed': '已完成', 'cancelled': '已取消' }
const limit = ref(100)
const active = (task: UploadTask) => ['queued', 'preparing', 'hashing', 'uploading', 'registering'].includes(task.status)
const resumable = (task: UploadTask) => ['paused', 'failed'].includes(task.status)
const count = computed(() => props.tasks.filter(task => !task.directory && task.status === 'completed').length)
</script>
