<template>
  <Dialog
    :open="open"
    :title="title"
    :close-on-escape="!busy"
    :close-on-backdrop="!busy"
    :close-on-swipe="!busy"
    @update:open="value => { if (!value && !busy) emit('close') }"
  >
    <p>{{ destructive ? '文件将被彻底删除且不可恢复。' : '确认还原所选条目？' }}</p>
    <template v-if="destructive">
      <p v-if="security === 'checking'" class="mt-4 text-sm" role="status">
        正在检查安全密钥
      </p>
      <div v-else-if="security === 'setup' || security === 'reset'" class="mt-4 space-y-3 text-sm">
        <p>{{ security === 'setup' ? '请先设置安全密钥。' : '请先重置安全密钥，再进行操作。' }}</p>
        <a class="link link-primary" :href="settings" target="_blank" rel="noopener noreferrer">前往 115 设置安全密钥</a>
        <p class="text-base-content/60">
          设置完成后，请返回回收站重新发起操作。
        </p>
      </div>
      <form v-else-if="security === 'ready'" class="mt-4" @submit.prevent="submit">
        <label class="flex flex-col gap-2 text-sm">
          安全密钥
          <input v-model="password" type="password" inputmode="numeric" autocomplete="off" maxlength="6" pattern="[0-9]{6}" class="input w-full" :disabled="busy" placeholder="输入 6 位数字" aria-label="安全密钥">
        </label>
      </form>
    </template>
    <p v-if="error" class="text-error mt-3 text-sm" role="alert">
      {{ error }}
    </p>
    <template #actions>
      <Button variant="ghost" :disabled="busy" @click="emit('close')">
        取消
      </Button>
      <Button v-if="destructive && security === 'error'" @click="emit('check')">
        重新检查
      </Button>
      <Button v-if="retryable" :disabled="busy" @click="emit('retry')">
        刷新重试
      </Button>
      <Button v-if="!destructive || security !== 'error'" :color="destructive ? 'error' : 'primary'" :disabled="!valid" @click="submit">
        {{ busy ? '处理中' : label }}
      </Button>
    </template>
  </Dialog>
</template>

<script setup lang="ts">
import type { RecycleOperation, SecurityKeyState } from './useRecycle'
import { Button, Dialog } from '@115master/ui'
import { computed, ref, watch } from 'vue'

const props = withDefaults(defineProps<{
  open: boolean
  count: number
  operation?: RecycleOperation
  security?: SecurityKeyState
  busy?: boolean
  disabled?: boolean
  retryable?: boolean
  error?: string
}>(), {
  busy: false,
  error: '',
  operation: 'restore',
  security: 'ready',
})

const emit = defineEmits<{
  confirm: [password: string]
  close: []
  check: []
  retry: []
}>()

const password = ref('')
const destructive = computed(() => props.operation !== 'restore')
const title = computed(() => props.operation === 'clear' ? '清空整个回收站' : `${destructive.value ? '彻底删除' : '还原'}所选 ${props.count} 项`)
const label = computed(() => ({ restore: '确认还原', delete: '确认删除', clear: '确认清空' })[props.operation])
const valid = computed(() => !props.busy && !props.disabled && (props.operation === 'clear' || props.count > 0) && (!destructive.value || (props.security === 'ready' && /^\d{6}$/.test(password.value))))
const settings = computed(() => `https://115.com/?nav=safe&mode=my_set&open=${props.security === 'reset' ? 'forgot_superpwd' : 'superpwd'}`)

watch(() => props.open, () => password.value = '')

function submit() {
  if (!valid.value)
    return
  emit('confirm', password.value)
  password.value = ''
}
</script>
