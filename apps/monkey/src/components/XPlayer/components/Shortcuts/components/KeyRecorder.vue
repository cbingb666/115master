<template>
  <div :class="[styles.base, isEditing ? styles.editing : props.error ? styles.error : modelValue && styles.bound]" @focusout="handleFocusOut" @keydown="handleSessionKeyDown">
    <button
      ref="buttonRef"
      type="button"
      :class="[styles.record, isEditing ? styles.editingRecord : !modelValue && styles.add]"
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
        <kbd v-if="displayValue" :class="styles.kbd">{{ displayValue }}</kbd>
        <span v-else>按下快捷键</span>
        <span :id="instructionId" class="sr-only">Esc 取消</span>
      </template>
      <kbd v-else-if="displayValue" :class="styles.kbd">{{ displayValue }}</kbd>
      <template v-else>
        <Icon size="xs" :name="I.PLUS" aria-hidden="true" />
        <span v-if="!props.iconOnly">添加快捷键</span>
      </template>
    </button>
    <span v-if="isEditing" aria-hidden="true" class="bg-base-content/10 h-4 w-px shrink-0" />
    <span v-if="isEditing" class="inline-flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        :class="[styles.action, styles.cancel]"
        :aria-label="`取消${props.label}录入`"
        title="取消录入"
        @click="handleCancel"
      >
        <Icon :name="I.CLOSE" size="xs" aria-hidden="true" />
      </button>
    </span>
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
  base: 'key-recorder inline-flex max-w-full min-w-0 items-center rounded-lg',
  editing: 'w-full gap-1 bg-[color-mix(in_oklab,var(--color-primary)_6%,var(--ui-surface-bg,var(--color-base-100)))] pr-1',
  record: [
    'flex min-h-8 max-w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-[var(--key-recorder-padding,0.625rem)] py-1.5',
    'text-sm font-medium select-none',
    '[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11',
    'focus-visible:outline-primary focus-visible:outline-2 focus-visible:-outline-offset-2',
  ],
  bound: 'text-base-content bg-[var(--key-recorder-surface,var(--ui-surface-bg,var(--color-base-100)))] hover:bg-(--ui-field-muted)',
  add: 'ui-text-muted bg-transparent hover:bg-(--ui-field-muted)',
  editingRecord: 'text-primary flex-1 justify-start text-left',
  action: [
    'flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors',
    '[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11',
    'focus-visible:outline-primary focus-visible:outline-2 focus-visible:-outline-offset-2',
  ],
  cancel: 'ui-text-muted hover:text-base-content',
  remove: 'key-recorder__remove ui-text-muted hover:text-error focus-visible:text-error overflow-hidden',
  error: 'text-error bg-[color-mix(in_oklab,var(--color-error)_12%,var(--key-recorder-surface,var(--ui-surface-bg,var(--color-base-100))))]',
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
  .key-recorder__remove {
    width: 0;
    min-width: 0;
    opacity: 0;
    pointer-events: none;
    transition:
      width 180ms var(--ui-ease-move),
      opacity 120ms var(--ui-ease-standard);
  }

  .key-recorder:hover .key-recorder__remove,
  .key-recorder:focus-within .key-recorder__remove {
    width: 2rem;
    opacity: 1;
    pointer-events: auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .key-recorder__remove {
    transition: none;
  }
}
</style>
