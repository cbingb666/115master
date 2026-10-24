<template>
  <div
    role="group"
    :aria-label="`${action.name}快捷键`"
    :aria-describedby="conflictMessage ? conflictId : undefined"
    :class="styles.row"
  >
    <span class="min-w-0 text-sm">{{ action.name }}</span>
    <div :class="styles.controls">
      <div
        v-show="editingBinding !== 'add'"
        :class="[editingBinding === null && isNumericBindings ? styles.numericBindings : styles.bindings, editingBinding !== null && 'w-full']"
      >
        <template v-for="(keyStr, index) in keyBindings" :key="index">
          <span v-if="index && !isNumericBindings" v-show="editingBinding === null" class="ui-text-muted px-0.5 text-xs" aria-hidden="true">或</span>
          <KeyRecorder
            v-show="editingBinding === null || editingBinding === index"
            :ref="instance => setRecorderRef(index, instance)"
            :class="editingBinding === index ? 'w-full' : undefined"
            :model-value="keyStr"
            :error="isError(keyStr)"
            :label="action.name"
            :icon-only="keyBindings.some(Boolean)"
            :record-state="props.model.recordState"
            @editing-change="handleEditingChange(index, $event)"
            @update:model-value="handleUpdate(index, $event)"
          />
        </template>
      </div>
      <KeyRecorder
        v-if="shouldShowAddRecorder"
        v-show="editingBinding === null || editingBinding === 'add'"
        ref="addRecorderRef"
        model-value=""
        :label="action.name"
        :icon-only="keyBindings.some(Boolean)"
        :record-state="props.model.recordState"
        @editing-change="handleEditingChange('add', $event)"
        @update:model-value="handleUpdate(keyBindings.length, $event)"
      />
      <Button
        v-if="isModified"
        v-show="editingBinding === null"
        variant="ghost"
        size="xs"
        :aria-label="`重置${action.name}快捷键`"
        title="恢复默认"
        @click="handleReset"
      >
        <Icon :name="I.RESET" class="size-3.5" aria-hidden="true" />
      </Button>
    </div>
    <span v-if="conflictMessage" :id="conflictId" class="text-error text-xs sm:col-start-2 sm:text-right" aria-live="polite">{{ conflictMessage }}</span>
    <span v-if="action.tip" class="ui-text-muted text-xs sm:col-span-2">{{ action.tip }}</span>
  </div>
</template>

<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import type { useShortcutsModel } from '@/components/XPlayer/components/Shortcuts/shortcuts.hooks'
import type { ActionKey, ActionMetadata, KeyBindings, KeyBindingStr } from '@/components/XPlayer/components/Shortcuts/shortcuts.types'
/**
 * 组件: 快捷键 Item
 * @description 用于显示快捷键项
 */

import { Button } from '@115master/ui'
import { computed, nextTick, shallowRef, useId } from 'vue'
import {
  hasEmptyKeybindings,
  isMaxKeybindings,
  isSameKeyBindings,
} from '@/components/XPlayer/components/Shortcuts/shortcuts.utils'
import { I, Icon } from '@/icons'
import { clsx } from '@/utils/clsx'
import KeyRecorder from './KeyRecorder.vue'

const props = defineProps<{
  actionKey: ActionKey
  action: ActionMetadata
  keyBindings: KeyBindingStr[]
  model: ReturnType<typeof useShortcutsModel>
}>()

const emit = defineEmits<{
  'update:key-bindings': [value: KeyBindings ]
  'reset': []
}>()

const styles = clsx({
  row: 'grid grid-cols-1 gap-x-4 gap-y-2 py-3 sm:min-h-14 sm:grid-cols-[minmax(6rem,1fr)_minmax(0,2.5fr)] sm:items-center',
  controls: 'flex min-h-8 min-w-0 flex-wrap items-center justify-end gap-1.5 [@media(pointer:coarse)]:min-h-11',
  bindings: 'flex min-w-0 flex-wrap items-center justify-end gap-1',
  numericBindings: [
    'flex max-w-full min-w-0 flex-wrap items-center justify-end rounded-md',
    'bg-[var(--ui-surface-bg,var(--color-base-100))]',
    '[--key-recorder-padding:0.375rem] [--key-recorder-surface:transparent]',
  ],
})

const conflictId = useId()
const editingBinding = shallowRef<number | 'add' | null>(null)
const isNumericBindings = computed(() => props.keyBindings.length > 3 && props.keyBindings.every(key => /^\d$/.test(key)))

const recorders = new Map<number, InstanceType<typeof KeyRecorder>>()
const addRecorderRef = shallowRef<InstanceType<typeof KeyRecorder>>()

function setRecorderRef(index: number, instance: Element | ComponentPublicInstance | null) {
  if (instance)
    recorders.set(index, instance as InstanceType<typeof KeyRecorder>)
  else
    recorders.delete(index)
}

function handleEditingChange(index: number | 'add', editing: boolean) {
  if (editing)
    editingBinding.value = index
  else if (editingBinding.value === index)
    editingBinding.value = null
}

/** 默认绑定键 */
const defaultKeyBindings = computed(() => {
  const mergedDefaultActionKeyBindings = props.model.mergedDefaultActionKeyBindings.value
  return mergedDefaultActionKeyBindings[props.actionKey] || []
})

/** 是否修改过 */
const isModified = computed(() => {
  const curr = props.keyBindings
  const def = defaultKeyBindings.value
  return !isSameKeyBindings(curr, def)
})

/** 冲突消息 */
const conflictMessage = computed(() => {
  const conflicts = props.model.conflicts.value
  const actionMap = props.model.mergedActionMap.value
  const keyBindings = props.keyBindings

  let hasSelfConflict = false
  const otherConflictNames = new Set<string>()

  keyBindings.forEach((keyBinding) => {
    const list = conflicts.get(keyBinding)
    if (list) {
      list.forEach((item) => {
        if (item.actionKey === props.actionKey) {
          hasSelfConflict = true
        }
        else {
          const action = actionMap[item.actionKey]
          if (action) {
            otherConflictNames.add(action.name)
          }
        }
      })
    }
  })

  const messages: string[] = []

  if (hasSelfConflict) {
    messages.push('快捷键重复')
  }

  if (otherConflictNames.size > 0) {
    const names = Array.from(otherConflictNames).map(n => `「${n}」`).join('、')
    messages.push(`与 ${names} 冲突`)
  }

  return messages.join('，')
})

/** 是否显示添加录制器 */
const shouldShowAddRecorder = computed(() => {
  /** 检查是否超过最大快捷键数量 */
  const overflow = isMaxKeybindings(props.keyBindings, props.action)
  if (overflow) {
    return false
  }
  // 检查是否包含空快捷键
  if (hasEmptyKeybindings(props.keyBindings)) {
    return false
  }

  return true
})

/** 是否有冲突 */
function isError(keyStr: KeyBindingStr) {
  return (props.model.conflicts.value.get(keyStr)?.length ?? 0) > 0
}

/** 处理更新 */
async function handleUpdate(index: number, value: KeyBindingStr) {
  const isAppending = Boolean(value) && index === props.keyBindings.length
  const arr = [...props.keyBindings]
  if (value) {
    arr[index] = value
  }
  else if (index < props.keyBindings.length) {
    arr.splice(index, 1)
  }
  emit('update:key-bindings', arr)
  if (!value || isAppending) {
    await nextTick()
    if (!value) {
      const target = recorders.get(Math.min(index, props.keyBindings.length - 1)) || addRecorderRef.value
      target?.focus()
    }
    else if (!shouldShowAddRecorder.value) {
      recorders.get(index)?.focus()
    }
  }
}

/** 重置 */
async function handleReset() {
  emit('reset')
  await nextTick()
  const target = recorders.get(0) || addRecorderRef.value
  target?.focus()
}
</script>
