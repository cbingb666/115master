<template>
  <section class="flex flex-col gap-4">
    <div class="flex items-center justify-between gap-2">
      <h3 class="text-sm font-semibold">
        {{ title }}
      </h3>
      <Button size="sm" shape="square" variant="ghost" class="shrink-0 rounded-lg" :aria-label="resetLabel" :title="resetLabel" :disabled="resetDisabled" @click="$emit('reset')">
        <Icon :name="I.RESET" size="sm" aria-hidden="true" />
      </Button>
    </div>
    <slot />
  </section>
</template>

<script setup lang="ts">
import { Button } from '@115master/ui'
import { I, Icon } from '@/icons'

defineProps<{
  title: string
  resetLabel: string
  resetDisabled: boolean
}>()

defineEmits<{ reset: [] }>()
</script>
