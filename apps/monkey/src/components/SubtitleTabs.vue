<template>
  <div role="tablist" :aria-label="label" class="subtitle-tabs grid shrink-0 grid-cols-2 border-b border-[var(--ui-surface-border)] px-4">
    <button
      v-for="item in items"
      :id="tabId(item.value)"
      :key="item.value"
      ref="buttons"
      type="button"
      role="tab"
      :aria-selected="modelValue === item.value"
      :aria-controls="item.controls"
      :tabindex="modelValue === item.value ? 0 : -1"
      :disabled="item.disabled"
      @click="$emit('update:modelValue', item.value)"
      @keydown="navigate($event, item.value)"
    >
      {{ item.label }}
    </button>
  </div>
</template>

<script setup lang="ts" generic="T extends string">
import { nextTick, useTemplateRef } from 'vue'

const props = defineProps<{
  modelValue: T
  items: readonly { value: T, label: string, controls?: string, disabled?: boolean }[]
  label: string
  idPrefix: string
}>()

const emit = defineEmits<{ 'update:modelValue': [value: T] }>()
const buttons = useTemplateRef<HTMLButtonElement[]>('buttons')

function tabId(value: T) {
  return `${props.idPrefix}-${value}-tab`
}

function focus(value: T) {
  buttons.value?.find(button => button.id === tabId(value))?.focus({ preventScroll: true })
}

async function navigate(event: KeyboardEvent, value: T) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
    return
  event.preventDefault()
  event.stopPropagation()
  const enabled = props.items.filter(item => !item.disabled)
  if (!enabled.length)
    return
  const index = Math.max(0, enabled.findIndex(item => item.value === value))
  const target = event.key === 'Home'
    ? 0
    : event.key === 'End'
      ? enabled.length - 1
      : event.key === 'ArrowRight'
        ? (index + 1) % enabled.length
        : (index + enabled.length - 1) % enabled.length
  const destination = enabled[target].value
  emit('update:modelValue', destination)
  await nextTick()
  focus(destination)
}

defineExpose({ focus })
</script>

<style scoped>
.subtitle-tabs [role='tab'] {
  position: relative;
  min-height: 2.75rem;
  padding: 0.5rem;
  color: var(--ui-content-muted);
  font-size: 0.875rem;
  cursor: pointer;
}

.subtitle-tabs [role='tab'][aria-selected='true'] {
  color: var(--color-base-content);
  font-weight: 600;
}

@media (hover: hover) {
  .subtitle-tabs [role='tab']:not(:disabled):hover {
    background: color-mix(in oklab, var(--color-base-content) 10%, transparent);
    color: var(--color-base-content);
  }
}

.subtitle-tabs [role='tab'][aria-selected='true']::after {
  position: absolute;
  inset-inline: 1.5rem;
  bottom: 0;
  height: 2px;
  border-radius: 2px;
  background: var(--color-primary);
  content: '';
}

.subtitle-tabs [role='tab']:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -4px;
  border-radius: 0.5rem;
}

.subtitle-tabs [role='tab']:disabled {
  cursor: default;
  opacity: 0.4;
}
</style>
