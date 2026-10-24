<template>
  <div :class="[styles.base, isEditing ? styles.editing : props.error ? styles.error : modelValue && styles.bound]" @focusout="handleFocusOut" @keydown="handleSessionKeyDown">
    <button
      ref="buttonRef"
      type="button"
      :class="[styles.record, modelValue && !isEditing && styles.binding, isEditing ? styles.editingRecord : !modelValue && styles.add]"
      :aria-label="accessibleLabel"
      :aria-pressed="isRecording"
      :aria-invalid="props.error || undefined"
      :aria-describedby="isRecording ? instructionId : undefined"
      :title="modelValue ? '点击修改快捷键' : '添加快捷键'"
      @click="handleStartRecording"
      @blur="handleStopRecording"
      @keydown="handleKeyDown"
      @keyup="handleKeyUp"
    >
      <template v-if="isRecording">
        <span class="bg-primary size-1.5 shrink-0 rounded-full motion-safe:animate-pulse" aria-hidden="true" />
        <kbd v-if="displayValue" :class="styles.kbd">{{ displayValue }}</kbd>
        <span v-else class="inline-flex">
          <span>按下快捷键</span>
          <span aria-hidden="true" class="inline-flex">
            <span
              v-for="dot in 3"
              :key="dot"
              class="inline-block motion-safe:animate-pulse motion-safe:[animation-duration:1.2s]"
              :class="{ 'motion-safe:[animation-delay:200ms]': dot === 2, 'motion-safe:[animation-delay:400ms]': dot === 3 }"
            >.</span>
          </span>
        </span>
        <span :id="instructionId" class="sr-only">Esc 取消</span>
      </template>
      <kbd v-else-if="displayValue" class="key-recorder__label" :class="styles.kbd">{{ displayValue }}</kbd>
      <template v-else>
        <Icon v-if="props.iconOnly" size="xs" :name="I.PLUS" aria-hidden="true" />
        <span v-else>未设置</span>
      </template>
    </button>
    <button
      v-if="isEditing"
      type="button"
      :class="[styles.action, styles.cancel]"
      :aria-label="`取消${props.label}录入`"
      title="取消录入"
      @click="handleCancel"
    >
      <Icon :name="I.CLOSE" size="xs" aria-hidden="true" />
    </button>
    <button
      v-else-if="modelValue"
      type="button"
      :class="[styles.action, styles.remove]"
      :aria-label="`删除${props.label}：${formatKeyDisplay(modelValue)}`"
      title="删除快捷键"
      @click="handleRemove"
    >
      <Icon :name="I.DELETE" size="xs" class="shrink-0" aria-hidden="true" />
    </button>
  </div>
</template>

<script setup lang="ts">
import type { useRecordState } from '@/components/XPlayer/components/Shortcuts/shortcuts.hooks'
import type { KeyBindingStr } from '@/components/XPlayer/components/Shortcuts/shortcuts.types'
import { computed, nextTick, onBeforeUnmount, shallowRef, useId } from 'vue'
import {
  formatKeyDisplay,
  getKeyBindingStringFromEvent,
  isOnlyModifier,
} from '@/components/XPlayer/components/Shortcuts/shortcuts.utils'
import { I, Icon } from '@/icons'
import { clsx } from '@/utils/clsx'

const props = withDefaults(defineProps<{
  modelValue?: KeyBindingStr
  error?: boolean
  label?: string
  iconOnly?: boolean
  recordState: ReturnType<typeof useRecordState>
}>(), {
  modelValue: '',
  error: false,
  label: '快捷键',
  iconOnly: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: KeyBindingStr]
  'editing-change': [editing: boolean]
}>()

const styles = clsx({
  base: 'key-recorder relative inline-flex max-w-full min-w-0 items-center overflow-hidden rounded-lg transition-colors',
  editing: 'w-full bg-[color-mix(in_oklab,var(--color-primary)_8%,var(--ui-field-surface))]',
  record: [
    'flex min-h-8 max-w-full flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5',
    'text-sm font-medium select-none',
    '[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11',
    'focus-visible:outline-primary focus-visible:outline-2 focus-visible:-outline-offset-2',
  ],
  binding: 'key-recorder__binding min-w-[var(--key-recorder-min-width,5.5rem)] [@media(pointer:coarse)]:min-w-[max(2.75rem,var(--key-recorder-min-width,4rem))]',
  bound: 'text-base-content bg-(--ui-field-surface) hover:bg-(--ui-field-muted)',
  add: 'ui-text-muted min-w-0 bg-transparent hover:bg-(--ui-field-muted)',
  editingRecord: 'text-primary min-w-0 flex-1 justify-start text-left',
  action: [
    'flex size-8 shrink-0 cursor-pointer items-center justify-center transition-colors',
    'bg-[color-mix(in_oklab,var(--color-base-content)_8%,var(--ui-field-surface))]',
    '[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11',
    'focus-visible:outline-primary focus-visible:outline-2 focus-visible:-outline-offset-2',
  ],
  cancel: [
    'ui-text-muted hover:text-base-content h-auto self-stretch',
    'hover:bg-[color-mix(in_oklab,var(--color-base-content)_12%,var(--ui-field-surface))]',
    'focus-visible:bg-[color-mix(in_oklab,var(--color-base-content)_12%,var(--ui-field-surface))]',
  ],
  remove: [
    'key-recorder__remove ui-text-muted overflow-hidden',
    'hover:text-error hover:bg-[color-mix(in_oklab,var(--color-error)_12%,var(--ui-field-surface))]',
    'focus-visible:text-error focus-visible:bg-[color-mix(in_oklab,var(--color-error)_12%,var(--ui-field-surface))]',
  ],
  error: 'text-error bg-[color-mix(in_oklab,var(--color-error)_12%,var(--ui-field-surface))]',
  kbd: 'min-w-0 font-sans font-medium [overflow-wrap:anywhere]',
})

const buttonRef = shallowRef<HTMLButtonElement>()
const instructionId = useId()
const isEditing = shallowRef(false)
const isRecording = shallowRef(false)
const tempKeys = shallowRef<KeyBindingStr>('')

const displayValue = computed(() => {
  const value = isRecording.value ? tempKeys.value : props.modelValue
  return value ? formatKeyDisplay(value) : ''
})

const accessibleLabel = computed(() => {
  return `${props.label}：${displayValue.value || (isRecording.value ? '按下快捷键' : '添加快捷键')}`
})

function handleStartRecording() {
  if (isRecording.value)
    return
  focus()
  isEditing.value = true
  emit('editing-change', true)
  isRecording.value = true
  tempKeys.value = ''
  props.recordState.startRecording()
}

/** 停止捕获按键；焦点仍在录入区内时保留取消入口。 */
function handleStopRecording() {
  if (!isRecording.value)
    return
  tempKeys.value = ''
  isRecording.value = false
  props.recordState.stopRecording()
}

function handleEndEditing() {
  handleStopRecording()
  if (!isEditing.value)
    return
  isEditing.value = false
  emit('editing-change', false)
}

function handleFocusOut(event: FocusEvent) {
  const container = event.currentTarget as HTMLElement
  if (!(event.relatedTarget instanceof Node) || !container.contains(event.relatedTarget))
    handleEndEditing()
}

function handleSessionKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !isEditing.value)
    return
  event.preventDefault()
  event.stopPropagation()
  handleCancel()
}

onBeforeUnmount(handleEndEditing)

function isUnresolvedKey(event: KeyboardEvent) {
  return event.isComposing || ['Dead', 'Process', 'Unidentified'].includes(event.key)
}

function handleKeyDown(event: KeyboardEvent) {
  if (isUnresolvedKey(event)) {
    tempKeys.value = ''
    event.preventDefault()
    event.stopPropagation()
    return
  }

  if (event.key === 'Escape') {
    handleSessionKeyDown(event)
    return
  }

  if (!isRecording.value) {
    if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      event.stopPropagation()
      handleStartRecording()
    }
    return
  }

  if (event.key === 'Tab') {
    handleStopRecording()
    return
  }

  event.preventDefault()
  event.stopPropagation()
  if (!event.repeat)
    tempKeys.value = getKeyBindingStringFromEvent(event)
}

function handleKeyUp(event: KeyboardEvent) {
  if (!isRecording.value || event.key === 'Tab')
    return
  event.preventDefault()
  event.stopPropagation()
  if (isUnresolvedKey(event)) {
    tempKeys.value = ''
    return
  }
  if (tempKeys.value && !isOnlyModifier(tempKeys.value)) {
    emit('update:modelValue', tempKeys.value)
    handleEndEditing()
  }
}

function focus() {
  buttonRef.value?.focus()
}

defineExpose({ focus })

async function handleCancel() {
  handleEndEditing()
  await nextTick()
  focus()
}

async function handleRemove() {
  handleEndEditing()
  emit('update:modelValue', '')
  await nextTick()
  focus()
}
</script>

<style scoped>
@media (hover: hover) and (pointer: fine) {
  .key-recorder__binding {
    padding-inline: 1.375rem;
  }

  .key-recorder__label {
    transition: transform 180ms var(--ui-ease-move);
  }

  .key-recorder__remove {
    position: absolute;
    inset-block: 0;
    right: 0;
    width: 1.5rem;
    height: 100%;
    min-width: 0;
    opacity: 0;
    pointer-events: none;
    transform: translateX(0.25rem);
    transition:
      transform 180ms var(--ui-ease-move),
      opacity 120ms var(--ui-ease-standard),
      background-color 120ms var(--ui-ease-standard),
      color 120ms var(--ui-ease-standard);
  }

  .key-recorder:hover .key-recorder__label,
  .key-recorder:focus-within .key-recorder__label {
    transform: translateX(-0.75rem);
  }

  .key-recorder:hover .key-recorder__remove,
  .key-recorder:focus-within .key-recorder__remove {
    opacity: 1;
    pointer-events: auto;
    transform: translateX(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .key-recorder,
  .key-recorder__label,
  .key-recorder__remove {
    transition: none;
  }
}
</style>
