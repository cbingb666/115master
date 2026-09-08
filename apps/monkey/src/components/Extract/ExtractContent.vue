<template>
  <section class="flex min-w-0 flex-col gap-5" aria-label="压缩包内容">
    <div class="flex min-w-0 items-center gap-3">
      <Icon :name="I.FILE_ARCHIVE" size="lg" class="text-primary shrink-0" />
      <p class="min-w-0 font-medium break-all">
        {{ name }}
      </p>
    </div>

    <div v-if="state.error" role="alert" class="bg-error/10 flex flex-wrap items-center gap-3 rounded-xl p-4">
      <p class="min-w-0 flex-1 break-words">
        {{ state.error }}
      </p>
      <Button v-if="state.retryable" variant="soft" size="sm" :disabled="state.loading" @click="emit('retry')">
        重试
      </Button>
    </div>

    <form v-if="state.phase === 'password'" class="flex flex-col gap-3 py-4" @submit.prevent="unlock">
      <label class="flex flex-col gap-2">
        <span class="font-medium">解压密码</span>
        <input v-model="secret" type="password" autocomplete="off" class="input w-full" placeholder="请输入压缩包密码" required>
      </label>
      <Button type="submit" color="primary" :disabled="!secret" class="self-end">
        继续解压
      </Button>
    </form>

    <div v-if="processing" class="flex flex-col gap-3 py-8" role="status" aria-live="polite">
      <p class="text-center">
        {{ label }}<span v-if="state.phase !== 'idle' && state.phase !== 'checking'"> · {{ state.progress }}%</span>
      </p>
      <progress
        class="progress progress-primary w-full"
        :aria-label="label"
        :value="state.phase === 'checking' || state.phase === 'idle' ? undefined : state.progress"
        max="100"
      />
      <p class="text-base-content/70 text-center text-sm">
        关闭窗口会停止进度查询，已提交的云端任务仍会继续。
      </p>
    </div>

    <p v-if="state.phase === 'done'" role="status" class="py-8 text-center font-medium">
      已保存到网盘
    </p>

    <template v-if="ready">
      <nav aria-label="压缩包内路径" class="flex flex-wrap items-center gap-1 text-sm">
        <Button variant="ghost" size="sm" :disabled="!state.path.length || picking" @click="emit('navigate', [])">
          根目录
        </Button>
        <template v-for="(part, index) in state.path" :key="index">
          <span aria-hidden="true" class="text-base-content/50">/</span>
          <Button variant="ghost" size="sm" class="max-w-full" :disabled="index === state.path.length - 1 || picking" @click="emit('navigate', state.path.slice(0, index + 1))">
            <span class="truncate">{{ part }}</span>
          </Button>
        </template>
      </nav>

      <div class="flex items-center justify-between gap-3 text-sm">
        <label class="flex items-center gap-2">
          <input
            type="checkbox"
            class="checkbox checkbox-sm checkbox-primary"
            :checked="!!state.items.length && state.selected.size === state.items.length"
            :indeterminate="state.selected.size > 0 && state.selected.size < state.items.length"
            :disabled="busy || !state.items.length"
            @change="emit('selectAll')"
          >
          全选已加载项
        </label>
        <span class="text-base-content/70" role="status">已选 {{ state.selected.size }} 项</span>
      </div>

      <div class="max-h-[45dvh] min-h-40 overflow-y-auto" :class="[...scrollbar()]" :aria-busy="state.loading">
        <ul class="divide-base-content/10 divide-y" aria-label="解压文件列表">
          <li v-for="item in state.items" :key="extractKey(item)" class="flex min-w-0 items-center gap-3 py-3">
            <input
              type="checkbox"
              class="checkbox checkbox-sm checkbox-primary shrink-0"
              :aria-label="`选择 ${item.file_name}`"
              :checked="state.selected.has(extractKey(item))"
              :disabled="busy"
              @change="emit('toggle', item)"
            >
            <Icon :name="item.file_category === 0 ? I.FILE_FOLDER : I.DOCUMENT" size="md" class="shrink-0" />
            <button
              v-if="item.file_category === 0"
              type="button"
              class="text-primary min-w-0 flex-1 cursor-pointer truncate text-left hover:underline"
              :aria-label="`打开文件夹 ${item.file_name}`"
              :title="item.file_name"
              :disabled="busy"
              @click="emit('navigate', [...state.path, item.file_name])"
            >
              {{ item.file_name }}
            </button>
            <span v-else class="min-w-0 flex-1 truncate" :title="item.file_name">{{ item.file_name }}</span>
            <span class="text-base-content/70 shrink-0 text-xs">{{ item.file_category === 0 ? '文件夹' : format.fileSize(item.size) }}</span>
          </li>
        </ul>
        <p v-if="state.loading" role="status" class="text-base-content/70 py-6 text-center">
          正在加载内容…
        </p>
        <Empty v-else-if="!state.items.length && !state.error" description="此目录为空" />
        <Button v-if="state.more" variant="ghost" class="mt-3 w-full" :loading="state.loading" :disabled="busy" @click="emit('more')">
          加载更多
        </Button>
      </div>

      <div class="flex justify-end">
        <Button color="primary" :disabled="busy || !state.selected.size" :loading="picking" data-app-extract-save @click="emit('save')">
          保存到…
        </Button>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import type { Api } from '@115master/drive115'
import type { ExtractionState } from '@/hooks/useExtraction'
import { Button, Empty, scrollbar } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, ref } from 'vue'
import { extractKey } from '@/hooks/useExtraction'
import { I, Icon } from '@/icons'

const props = withDefaults(defineProps<{
  name: string
  state: ExtractionState
  picking?: boolean
}>(), { picking: false })

const emit = defineEmits<{
  toggle: [item: Api.ExtractApi.Res.ExtractFileItem]
  selectAll: []
  navigate: [path: string[]]
  more: []
  unlock: [secret: string]
  retry: []
  save: []
}>()

const secret = ref('')
const ready = computed(() => props.state.phase === 'ready')
const busy = computed(() => props.state.loading || props.picking)
const processing = computed(() => ['idle', 'checking', 'extracting', 'saving'].includes(props.state.phase))
const label = computed(() => props.state.phase === 'saving' ? '正在保存到网盘' : props.state.phase === 'extracting' ? '正在解压' : '正在读取压缩包')

function unlock() {
  if (!secret.value)
    return
  const value = secret.value
  secret.value = ''
  emit('unlock', value)
}
</script>
