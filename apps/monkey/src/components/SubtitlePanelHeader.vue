<template>
  <header class="flex h-14 shrink-0 items-center gap-2 border-b border-[var(--ui-surface-border)] px-4">
    <Button v-if="canReturn" size="sm" shape="square" variant="ghost" class="shrink-0 rounded-lg" :aria-label="backLabel" @click="$emit('back')">
      <Icon :name="I.LEFT" size="md" aria-hidden="true" />
    </Button>
    <div class="flex min-w-0 flex-1 items-center gap-2">
      <h2 class="min-w-0 truncate text-base font-semibold" :title="title">
        {{ title }}
      </h2>
      <slot name="title-actions" />
    </div>
    <slot name="actions" />
    <Button ref="closeButton" size="sm" shape="square" variant="ghost" class="shrink-0 rounded-lg" :aria-label="closeLabel" @click="$emit('close')">
      <Icon :name="I.CLOSE" size="md" aria-hidden="true" />
    </Button>
  </header>
</template>

<script setup lang="ts">
import { Button } from '@115master/ui'
import { useTemplateRef } from 'vue'
import { I, Icon } from '@/icons'

withDefaults(defineProps<{
  title: string
  closeLabel: string
  backLabel?: string
  canReturn?: boolean
}>(), { canReturn: false, backLabel: '返回字幕列表' })

defineEmits<{ back: [], close: [] }>()

const closeButton = useTemplateRef('closeButton')

function focusClose() {
  closeButton.value?.$el.focus({ preventScroll: true })
}

defineExpose({ focusClose })
</script>
