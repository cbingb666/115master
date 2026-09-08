<template>
  <div class="space-y-4">
    <p class="text-base-content/70 text-sm">
      下载进度请在浏览器的下载列表中查看。关闭窗口将停止尚未发起的下载。
    </p>
    <p v-if="skipped" class="text-base-content/70 text-sm">
      已跳过 {{ skipped }} 个文件夹，暂不支持文件夹下载。
    </p>
    <ul class="divide-base-content/10 divide-y" aria-label="下载文件" :aria-busy="busy">
      <li v-for="row in rows" :key="row.item.fid" class="flex items-center gap-3 py-3">
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium break-all">
            {{ row.item.n }}
          </p>
          <p role="status" class="text-base-content/70 mt-1 text-sm">
            {{ row.message }}
          </p>
        </div>
        <Button
          v-if="row.failed"
          size="sm"
          variant="glass-floating"
          :aria-label="`重试下载 ${row.item.n}`"
          :disabled="busy"
          @click="run([row])"
        >
          重试
        </Button>
      </li>
    </ul>
    <Button
      v-if="rows.some(row => row.failed)"
      size="sm"
      variant="glass-floating"
      :disabled="busy"
      @click="run(rows.filter(row => row.failed))"
    >
      重试未完成项
    </Button>
  </div>
</template>

<script setup lang="ts">
import type { Share } from '@115master/drive115'
import { Core } from '@115master/drive115'
import { Button } from '@115master/ui'
import { onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps<{
  items: readonly Share.Entity.FileItem[]
  skipped?: number
  signal?: AbortSignal
  download: (item: Share.Entity.FileItem, signal: AbortSignal) => Promise<void>
}>()

const controller = new AbortController()
const rows = ref(props.items.map(item => ({ item, message: '等待获取下载链接', failed: false })))
const busy = ref(false)

function stopped() {
  return controller.signal.aborted || props.signal?.aborted
}

async function run(items: typeof rows.value) {
  if (busy.value || stopped())
    return
  busy.value = true
  try {
    for (const row of items) {
      if (stopped())
        return
      row.failed = false
      row.message = '正在获取下载链接'
      try {
        await props.download(row.item, controller.signal)
        if (stopped())
          return
        row.message = '已交给浏览器'
      }
      catch (error) {
        if (stopped())
          return
        row.failed = true
        row.message = error instanceof Error ? error.message : '下载失败，请重试'
        const action = error instanceof Core.Drive115Error ? error.action : 'none'
        if (action === 'verify' || action === 'relogin') {
          row.message = action === 'verify' ? '请完成安全验证后重试' : '请重新登录后重试'
          items.slice(items.indexOf(row) + 1).forEach((waiting) => {
            waiting.failed = true
            waiting.message = row.message
          })
          return
        }
      }
    }
  }
  finally {
    busy.value = false
  }
}

onMounted(() => run(rows.value))
onBeforeUnmount(() => controller.abort())
</script>
