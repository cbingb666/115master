<template>
  <section aria-label="上传任务" class="flex flex-col gap-4">
    <div class="border-base-content/20 bg-base-200/30 flex flex-col items-center gap-3 rounded-xl border border-dashed p-6 text-center">
      <Icon :name="I.FILE_UPLOAD" class="text-primary" aria-hidden="true" />
      <p class="font-medium">
        拖入文件或文件夹
      </p>
      <p class="text-base-content/60 text-xs">
        自动识别并保留目录结构 · 支持混合拖入多项
      </p>
      <Button :disabled="busy" @click="emit('files')">
        选择文件
      </Button>
    </div>
    <div class="text-base-content/60 flex flex-wrap items-center gap-2 text-xs">
      <span class="break-all">新增文件上传到：{{ destination }}</span>
      <button type="button" class="text-primary underline" :disabled="busy" @click="emit('target')">
        更改
      </button>
      <span v-if="customTarget" class="text-base-content">已指定位置</span>
      <button v-if="customTarget" type="button" class="text-primary underline" :disabled="busy" @click="emit('follow')">
        跟随当前目录
      </button>
    </div>
    <p v-if="scanning" role="status" class="text-primary text-sm">
      正在读取文件夹，已发现 {{ scanning.files }} 个文件、{{ scanning.folders }} 个文件夹…
    </p>
    <p v-if="error" role="alert" class="text-error text-sm break-words">
      {{ error }} <button v-if="!ready" type="button" class="underline" @click="emit('check')">
        重新检查
      </button>
    </p>
    <p v-if="notice" role="status" class="text-success text-sm">
      {{ notice }}
    </p>
    <div v-if="current(tasks).length" class="bg-base-200/60 rounded-xl p-3">
      <p class="mb-2 text-sm font-medium">
        当前任务
      </p>
      <div class="flex justify-between gap-2 text-sm">
        <span>{{ totals.completed }} / {{ totals.count }} 个文件已完成</span><span>{{ transferred ? totals.issues ? '待处理' : '等待完成' : `${totals.percent}%` }}</span>
      </div>
      <progress class="progress mt-2 w-full" :class="totals.issues ? 'progress-warning' : 'progress-primary'" aria-label="数据传输进度" :value="totals.percent" :max="100" />
      <div class="text-base-content/60 mt-1 flex flex-wrap gap-x-3 text-xs">
        <span>数据传输：{{ size(totals.bytes) }} / {{ size(totals.total) }}</span>
        <span v-if="totals.speed > 0">{{ size(totals.speed) }}/s</span>
        <span v-if="totals.seconds">预计剩余 {{ Math.max(1, Math.ceil(totals.seconds / 60)) }} 分钟</span>
      </div>
      <p v-if="transferred" class="text-warning mt-2 text-xs">
        数据已传输，仍有任务未保存到网盘。
      </p>
    </div>
    <div class="tabs tabs-border" role="tablist" aria-label="任务状态">
      <button v-for="(option, index) in tabs" :id="`${id}-${option.id}`" :key="option.id" type="button" role="tab" :aria-selected="tab === option.id" :aria-controls="`${id}-panel`" :tabindex="tab === option.id ? 0 : -1" class="tab flex-1 px-2" :class="[tab === option.id && 'tab-active']" @keydown="navigate($event, index)" @click="tab = option.id; limit = 50">
        {{ option.label }} {{ tasks.filter(option.match).length }}
      </button>
    </div>
    <div :id="`${id}-panel`" role="tabpanel" :aria-labelledby="`${id}-${tab}`" class="flex flex-col gap-4" tabindex="0">
      <div class="flex flex-wrap gap-2" role="group" aria-label="批量上传操作">
        <Button v-if="tasks.some(active)" size="sm" :disabled="busy" @click="emit('pause')">
          全部暂停
        </Button>
        <Button v-if="tasks.some(task => task.status === 'paused')" size="sm" :disabled="busy" @click="emit('resume')">
          继续已暂停
        </Button>
        <Button v-if="tasks.some(task => task.status === 'failed' && task.remedy !== 'restart')" size="sm" :disabled="busy" @click="emit('retry')">
          重试失败任务
        </Button>
        <Button v-if="settled" size="sm" :disabled="busy" @click="emit('clear')">
          清除已结束记录
        </Button>
      </div>
      <p v-if="!tasks.length" class="text-base-content/50 py-8 text-center text-sm">
        暂无上传任务<br>同名文件保留两份
      </p>
      <p v-else-if="!groups.length" class="text-base-content/50 py-6 text-center text-sm">
        此分类暂无任务
      </p>
      <article v-for="group in groups" :key="group.id" class="border-base-content/10" :class="group.single ? 'border-b py-3' : 'rounded-xl border p-3'" :aria-label="`上传批次 ${group.name}`">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="font-medium break-all">
              {{ group.single ? group.items[0].name : group.name }}
            </p>
            <button type="button" class="text-primary mt-1 text-left text-xs break-all underline" @click="emit('open', group.target)">
              {{ group.destination }}
            </button>
          </div>
          <span v-if="group.single" class="text-base-content/70 shrink-0 text-xs">{{ group.items[0].instant && group.items[0].status === 'completed' ? '已完成 · 秒传' : labels[group.items[0].status] }}</span>
          <button v-if="!group.single" type="button" class="text-base-content/60 shrink-0 text-xs" :aria-expanded="!!expanded[group.id]" :aria-label="`${expanded[group.id] ? '收起' : '展开'} ${group.name}`" @click="expanded[group.id] = !expanded[group.id]">
            {{ expanded[group.id] ? '收起' : '详情' }}
          </button>
        </div>
        <p v-if="!group.single" class="text-base-content/60 mt-2 text-xs">
          {{ group.summary.completed }} / {{ group.summary.count }} 个文件已完成<span v-if="group.summary.issues"> · {{ group.summary.issues }} 项需要处理</span><span v-if="group.items.every(task => task.status === 'completed')"> · 本批上传完成</span>
        </p>
        <progress v-if="!group.single && group.items.some(active)" class="progress progress-primary mt-2 w-full" :aria-label="`${group.name} 上传进度`" :value="group.summary.percent" :max="100" />
        <div v-if="!group.single || group.items.every(finished)" class="mt-2 flex flex-wrap gap-2">
          <Button v-if="!group.single && group.items.some(active)" size="sm" :disabled="busy" @click="emit('pause', undefined, group.id)">
            暂停本批
          </Button>
          <Button v-if="!group.single && group.items.some(task => task.status === 'paused')" size="sm" :disabled="busy" @click="emit('resume', undefined, group.id)">
            继续本批
          </Button>
          <Button v-if="!group.single && group.items.some(task => task.status === 'failed' && task.remedy !== 'restart')" size="sm" :disabled="busy" @click="emit('retry', undefined, group.id)">
            重试本批失败项
          </Button>
          <Button v-if="group.items.some(task => task.status === 'needs-file' && (task.sha1 || task.session))" size="sm" :disabled="busy" :aria-label="`恢复 ${group.name}`" @click="emit('reselect', group.id)">
            选择原文件继续
          </Button>
          <Button v-if="!group.single && !group.items.every(finished)" size="sm" :disabled="busy" :aria-label="`取消 ${group.name} 的未完成任务`" @click="ask(group.id)">
            取消本批
          </Button>
          <Button v-if="group.items.every(finished)" size="sm" @click="emit('open', group.target)">
            查看文件
          </Button>
        </div>
        <div v-if="cancelling?.batch === group.id" :id="`${id}-cancel`" tabindex="-1" role="group" aria-label="取消确认" class="bg-base-200 mt-3 rounded-lg p-3 text-sm">
          <p>停止选中的 {{ affected(group.items) }} 项任务（含目录中的文件）？</p>
          <p class="text-base-content/60">
            已完成文件将保留在网盘。
          </p>
          <div class="mt-2 flex gap-2">
            <Button size="sm" :disabled="busy" @click="emit('cancel', cancelling?.id, cancelling?.id ? undefined : group.id); cancelling = null">
              确认取消
            </Button><Button size="sm" @click="cancelling = null">
              保留任务
            </Button>
          </div>
        </div>
        <div v-if="recovery?.batch === group.id" :id="`${id}-recovery`" class="bg-base-200 flex flex-col gap-2 rounded-xl p-3 text-sm" role="group" :aria-label="`恢复上传：${group.name}`">
          <p class="font-medium">
            恢复 {{ group.name }}
          </p>
          <p class="text-base-content/70 break-all">
            {{ group.destination }}
          </p>
          <p>拖入原文件或文件夹，自动匹配并校验后继续上传。</p>
          <div v-if="recovery.progress" class="flex flex-col gap-2">
            <p role="status" class="break-all">
              正在校验原文件：{{ recovery.progress.name }}
            </p>
            <progress class="progress progress-primary w-full" aria-label="校验原文件" :value="recovery.progress.completed" :max="Math.max(1, recovery.progress.total)" />
            <p class="text-base-content/70">
              {{ size(recovery.progress.completed) }} / {{ size(recovery.progress.total) }}
            </p>
            <Button size="sm" @click="emit('cancelRecovery')">
              停止校验
            </Button>
          </div>
          <p v-if="recovery.error" role="alert" class="text-error break-words">
            {{ recovery.error }}
          </p>
          <p v-if="recovery.result" role="status">
            {{ recovery.result }}
          </p>
          <div class="flex flex-wrap gap-2">
            <Button size="sm" :disabled="busy" @click="emit('recoverFiles')">
              选择原文件
            </Button>
            <Button size="sm" :disabled="busy" @click="emit('dismissRecovery')">
              收起恢复提示
            </Button>
          </div>
        </div>
        <ul v-if="group.single || expanded[group.id]" class="divide-base-content/10 divide-y" :class="!group.single && 'mt-3'" aria-label="上传文件列表">
          <li v-for="task in group.visible.slice(0, limit)" :key="task.id" :class="group.single ? 'pt-2' : 'py-3'">
            <div v-if="!group.single" class="flex justify-between gap-2">
              <span class="min-w-0 text-sm break-all">{{ task.name }}</span><span class="text-base-content/60 shrink-0 text-xs">{{ task.instant && task.status === 'completed' ? '已完成 · 秒传' : labels[task.status] }}</span>
            </div>
            <p v-if="task.path !== task.name" class="text-base-content/50 mt-1 text-xs break-all">
              原路径：{{ task.path }}
            </p>
            <progress v-if="['hashing', 'uploading', 'paused'].includes(task.status) && !task.directory" class="progress progress-primary mt-2 w-full" :aria-label="`${labels[task.status]} ${task.name}`" :value="task.status === 'hashing' ? task.preparedBytes ?? 0 : task.completed" :max="Math.max(1, task.size)" />
            <p v-if="!task.directory" class="text-base-content/60 mt-1 text-xs">
              {{ task.status === 'hashing' ? '正在校验文件内容，不计入上传进度' : `${size(task.completed)} / ${size(task.size)}` }}
            </p>
            <p v-if="task.status === 'needs-file'" class="text-warning mt-2 text-xs">
              {{ task.sha1 || task.session ? '本地文件访问已中断，选择原文件后可继续。' : '原任务未完成内容校验，请重新上传。' }}
            </p>
            <p v-if="task.status === 'failed'" class="text-error mt-2 text-xs">
              {{ remedy(task) }}
            </p>
            <details v-if="task.error && ['failed', 'needs-file'].includes(task.status)" class="text-base-content/60 mt-1 text-xs">
              <summary>错误详情</summary><p class="mt-1 break-words">
                {{ task.error }}
              </p>
            </details>
            <div v-if="!finished(task)" class="mt-2 flex flex-wrap gap-2">
              <Button v-if="group.single && task.status === 'needs-file' && (task.sha1 || task.session)" size="sm" :disabled="busy" :aria-label="`恢复 ${group.name}`" @click="emit('reselect', group.id)">
                选择原文件继续
              </Button>
              <Button v-if="active(task)" size="sm" :disabled="busy" :aria-label="`暂停 ${task.name}`" @click="emit('pause', task.id)">
                暂停
              </Button>
              <Button v-if="task.status === 'paused'" size="sm" :disabled="busy" :aria-label="`继续 ${task.name}`" @click="emit('resume', task.id)">
                继续
              </Button>
              <Button v-if="(!active(task) && task.remedy === 'restart') || (task.status === 'needs-file' && !task.sha1 && !task.session)" size="sm" :disabled="busy" @click="emit('restart', task.id)">
                重新上传
              </Button>
              <Button v-else-if="task.status === 'failed'" size="sm" :disabled="busy" @click="emit('retry', task.id)">
                {{ task.remedy === 'relogin' ? '重新登录' : task.remedy === 'verify' ? '去验证' : '重试' }}
              </Button>
              <Button size="sm" :disabled="busy" :aria-label="`取消 ${task.name}`" @click="task.directory ? ask(group.id, task.id) : emit('cancel', task.id)">
                取消
              </Button>
            </div>
          </li>
          <li v-if="group.visible.length > limit" class="py-2">
            <Button size="sm" @click="limit += 50">
              显示更多文件
            </Button>
          </li>
        </ul>
      </article>
    </div>
    <p v-if="settled" class="text-base-content/50 text-xs">
      清除记录不会删除网盘文件；未完成批次的目录记录会保留。
    </p>
  </section>
</template>

<script setup lang="ts">
import type { TaskStatus, UploadTask } from '@/uploads/queue'
import { Button } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, nextTick, ref, useId, watch } from 'vue'
import { I, Icon } from '@/icons'
import { active, attention, current, finished, summarize } from '@/uploads/presentation'

const props = withDefaults(defineProps<{ tasks: readonly UploadTask[], busy?: boolean, ready?: boolean, error?: string, destination?: string, customTarget?: boolean, scanning?: { files: number, folders: number } | null, recovery?: { batch: string, result?: string, error?: string, progress?: { name: string, completed: number, total: number } } | null, notice?: string }>(), { busy: false, ready: true, error: '', destination: '根目录', customTarget: false, scanning: null, recovery: null, notice: '' })
const emit = defineEmits<{
  pause: [id?: string, batch?: string]
  resume: [id?: string, batch?: string]
  retry: [id?: string, batch?: string]
  cancel: [id?: string, batch?: string]
  reselect: [batch: string]
  restart: [id: string]
  open: [cid: string]
  files: []
  target: []
  follow: []
  clear: []
  check: []
  recoverFiles: []
  dismissRecovery: []
  cancelRecovery: []
}>()
const size = (bytes: number) => bytes === 0 ? '0 B' : format.fileSize(bytes)
const labels: Record<TaskStatus, string> = { 'queued': '排队中', 'preparing': '正在准备目录', 'hashing': '正在准备文件', 'uploading': '上传中', 'registering': '正在保存到网盘', 'paused': '已暂停', 'needs-file': '等待选择原文件', 'failed': '需要处理', 'completed': '已完成', 'cancelled': '已取消' }
const tabs = [
  { id: 'active', label: '进行中', match: (task: UploadTask) => active(task) || task.status === 'paused' },
  { id: 'attention', label: '需要处理', match: attention },
  { id: 'finished', label: '已结束', match: finished },
]
const tab = ref('active')
watch(() => props.tasks.length, (count, previous) => {
  if (count && !previous)
    tab.value = tabs.find(option => props.tasks.some(option.match))?.id ?? 'active'
}, { immediate: true })
const expanded = ref<Record<string, boolean>>({})
const id = useId()
watch(() => props.recovery?.batch, async (batch, previous) => {
  if (!batch || batch === previous)
    return
  tab.value = 'attention'
  await nextTick()
  const panel = document.getElementById(`${id}-recovery`)
  panel?.querySelector<HTMLButtonElement>('button')?.focus()
  panel?.scrollIntoView({ block: 'nearest' })
})
const cancelling = ref<{ batch: string, id?: string } | null>(null)
const limit = ref(50)
const totals = computed(() => summarize(current(props.tasks)))
const transferred = computed(() => totals.value.total > 0 && totals.value.count > totals.value.completed && totals.value.bytes >= totals.value.total)
const batches = computed(() => [...new Set(props.tasks.map(task => task.batch))].map((id) => {
  const items = props.tasks.filter(task => task.batch === id)
  const names = [...new Set(items.map(task => task.path.split('/')[0]))]
  return { id, items, single: items.length === 1 && !items[0].directory, name: names.length === 1 ? names[0] : `${names[0]} 等 ${names.length} 项`, target: items[0].target, destination: items[0].destination || (items[0].target === '0' ? '根目录' : '原上传目录（点击查看）'), summary: summarize(items) }
}))
const groups = computed(() => batches.value.map(group => ({ ...group, visible: group.items.filter(tabs.find(option => option.id === tab.value)!.match).sort((a, b) => Number(active(b)) - Number(active(a))) })).filter(group => group.visible.length))
const settled = computed(() => batches.value.some(group => group.items.every(finished)))
function navigate(event: KeyboardEvent, index: number) {
  const target = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : undefined
  if (target === undefined)
    return
  event.preventDefault()
  tab.value = tabs[target].id
  limit.value = 50
  ;(event.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus()
}
async function ask(batch: string, selected?: string) {
  cancelling.value = { batch, id: selected }
  await nextTick()
  document.getElementById(`${id}-cancel`)?.focus()
}
function affected(items: UploadTask[]) {
  const selected = items.find(task => task.id === cancelling.value?.id)
  return items.filter(task => !finished(task) && (!selected || task.id === selected.id || task.path.startsWith(`${selected.path}/`))).length
}
function remedy(task: UploadTask) {
  if (task.remedy === 'restart')
    return '上传会话已失效，请重新上传。'
  if (task.remedy === 'relogin')
    return '登录已失效，请重新登录后重试。'
  if (task.remedy === 'verify')
    return '需要完成网盘验证后重试。'
  return task.directory ? '目录尚未准备好，重试后可继续上传。' : '上传未完成，已保留可恢复的进度，请重试。'
}
</script>
