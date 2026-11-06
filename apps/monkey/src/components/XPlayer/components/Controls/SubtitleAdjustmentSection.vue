<template>
  <section>
    <div class="mb-2 flex items-center justify-between gap-2 px-3">
      <h3 class="ui-text-muted text-xs font-medium">
        {{ title }}
      </h3>
      <Button size="sm" shape="square" variant="ghost" class="shrink-0 rounded-lg" :aria-label="resetLabel" :title="resetLabel" :disabled="resetDisabled" @click="$emit('reset')">
        <Icon :name="I.RESET" size="sm" aria-hidden="true" />
      </Button>
    </div>
    <div :class="preferenceStyles.group">
      <slot />
    </div>
  </section>
</template>

<script setup lang="ts">
import { Button } from '@115master/ui'
import { preferenceStyles } from '@/components/Preferences/preferenceStyles'
import { I, Icon } from '@/icons'

defineProps<{
  title: string
  resetLabel: string
  resetDisabled: boolean
}>()

defineEmits<{ reset: [] }>()
</script>
