<template>
  <component
    :is="as"
    :type="as === 'button' ? 'button' : undefined"
    class="text-base-content/80 inline-flex items-center gap-1.5 rounded-sm py-0.5 text-xs font-normal"
    :class="as !== 'span' ? 'hover:text-base-content/85 cursor-pointer' : undefined"
    @click="$emit('click', $event)"
  >
    <span aria-hidden="true" class="inline-flex size-3.5 shrink-0 items-center justify-center">
      <span
        class="bg-base-content/30 border-base-content/15 size-2.5 rounded-full border"
        :style="{ backgroundColor: color || undefined }"
      />
    </span>
    <slot />
  </component>
</template>

<script setup lang="ts">
import type { Component } from 'vue'

withDefaults(defineProps<{
  as?: 'span' | 'button' | Component
  color?: string
}>(), {
  as: 'span',
})
defineEmits<{
  click: [event: MouseEvent]
}>()
</script>
