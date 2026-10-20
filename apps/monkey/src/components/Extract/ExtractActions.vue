<template>
  <div role="group" aria-label="解压操作" class="flex w-full flex-wrap items-center justify-end gap-3">
    <p v-if="state.phase === 'ready'" role="status" class="text-base-content/70 mr-auto min-w-0 text-xs max-sm:w-full max-sm:basis-full">
      {{ state.more ? '已加载' : '共' }} {{ state.items.length }} 项<span v-if="state.selected.size"> · 已选 {{ state.selected.size }} 项</span>
    </p>
    <Button variant="glass-floating" class="max-sm:flex-1 max-sm:basis-0" @click="emit('close')">
      {{ ['idle', 'checking', 'extracting', 'saving'].includes(state.phase) ? '隐藏' : '关闭' }}
    </Button>
    <Button
      v-if="state.phase === 'password'"
      type="submit"
      :form="form"
      variant="glass-floating"
      color="primary"
      class="max-sm:flex-1 max-sm:basis-0"
      :disabled="!password"
    >
      解压
    </Button>
    <Button
      v-if="state.phase === 'ready'"
      variant="glass-floating"
      class="max-sm:order-last max-sm:w-full"
      title="解压到当前"
      :disabled="state.loading || picking || !state.items.length"
      :loading="picking && quick"
      @click="emit('quick')"
    >
      解压到当前
    </Button>
    <Button
      v-if="state.phase === 'ready'"
      :aria-label="state.selected.size ? '解压到…' : '全部解压'"
      variant="glass-floating"
      color="primary"
      class="max-sm:flex-1 max-sm:basis-0"
      :disabled="state.loading || picking || !state.items.length"
      :loading="picking && !quick"
      @click="emit('save')"
    >
      {{ state.selected.size ? '解压到…' : '全部解压' }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import type { ExtractionState } from '@/hooks/useExtraction'
import { Button } from '@115master/ui'

withDefaults(defineProps<{
  state: ExtractionState
  form?: string
  password?: string
  picking?: boolean
  quick?: boolean
}>(), { form: 'extract-password', password: '', picking: false, quick: false })

const emit = defineEmits<{
  close: []
  save: []
  quick: []
}>()
</script>
