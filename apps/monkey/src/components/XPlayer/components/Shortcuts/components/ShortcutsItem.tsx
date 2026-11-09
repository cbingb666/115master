import type { ComponentPublicInstance, PropType } from 'vue'
import type { KeyRecorderHandle } from './KeyRecorder'
import type { useShortcutsModel } from '@/components/XPlayer/components/Shortcuts/shortcuts.hooks'
/**
 * 组件: 快捷键 Item
 * @description 用于显示快捷键项
 */

import type { ActionMetadata, KeyBindings, KeyBindingStr } from '@/components/XPlayer/components/Shortcuts/shortcuts.types'
import { Button } from '@115master/ui'
import { computed, defineComponent, nextTick, shallowRef, useId } from 'vue'
import {
  hasEmptyKeybindings,
  isMaxKeybindings,
  isSameKeyBindings,
} from '@/components/XPlayer/components/Shortcuts/shortcuts.utils'
import { I, Icon } from '@/icons'
import { clsx } from '@/utils/clsx'
import KeyRecorder from './KeyRecorder'

export default defineComponent({
  name: 'ShortcutsItem',

  props: {
    actionKey: { type: String, required: true },
    action: { type: Object as PropType<ActionMetadata>, required: true },
    keyBindings: { type: Array as PropType<KeyBindingStr[]>, required: true },
    model: { type: Object as PropType<ReturnType<typeof useShortcutsModel>>, required: true },
  },

  emits: {
    'update:key-bindings': (_value: KeyBindings) => true,
    'reset': () => true,
  },

  setup(props, { emit }) {
    const styles = clsx({
      row: 'relative grid gap-x-4 gap-y-2 py-2.5',
      standardRow: 'min-h-13 grid-cols-1 items-center sm:grid-cols-[minmax(6rem,1fr)_minmax(0,2.5fr)]',
      controls: 'flex min-h-8 min-w-0 flex-wrap items-center justify-end gap-1.5 [@media(pointer:coarse)]:min-h-11',
      bindings: 'flex min-w-0 flex-wrap items-center justify-end gap-1',
      slotBindings: 'grid min-h-79 w-full grid-cols-2 gap-x-2 gap-y-3 py-1 [--key-recorder-min-width:0rem] sm:min-h-31 sm:grid-cols-5 [@media(pointer:coarse)]:min-h-94 [@media(pointer:coarse)]:grid-cols-2',
      slot: 'flex min-w-0 flex-col items-center gap-1',
    })

    const conflictId = useId()
    const editingBinding = shallowRef<number | 'add' | null>(null)
    const hasSlots = computed(() => Boolean(props.action.bindingSlots?.length))
    const bindings = computed(() => props.action.bindingSlots?.length
      ? props.action.bindingSlots.map((slot, index) => ({ slot, value: props.keyBindings[index] || '' }))
      : props.keyBindings.map(value => ({ slot: undefined, value })))

    const recorders = new Map<number, KeyRecorderHandle>()
    const addRecorderRef = shallowRef<KeyRecorderHandle>()

    function setRecorderRef(index: number, instance: Element | ComponentPublicInstance | null) {
      if (instance)
        recorders.set(index, instance as unknown as KeyRecorderHandle)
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

      keyBindings.forEach((keyBinding, index) => {
        const list = conflicts.get(keyBinding)
        if (list) {
          list.forEach((item) => {
            if (item.actionKey === props.actionKey) {
              if (item.index !== index)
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
        messages.push(`与${names}冲突`)
      }

      return messages.join('，')
    })

    /** 是否显示添加录制器 */
    const shouldShowAddRecorder = computed(() => {
      if (hasSlots.value)
        return false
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
      const isAppending = !hasSlots.value && Boolean(value) && index === props.keyBindings.length
      const arr = hasSlots.value ? bindings.value.map(binding => binding.value) : [...props.keyBindings]
      if (value || hasSlots.value) {
        arr[index] = value
      }
      else if (index < props.keyBindings.length) {
        arr.splice(index, 1)
      }
      emit('update:key-bindings', arr)
      if (!value || isAppending) {
        await nextTick()
        if (!value) {
          const target = recorders.get(hasSlots.value ? index : Math.min(index, props.keyBindings.length - 1)) || addRecorderRef.value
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

    return () => (
      <div
        role="group"
        aria-label={`${props.action.name}快捷键`}
        aria-describedby={conflictMessage.value ? conflictId : undefined}
        class={[styles.row, hasSlots.value ? 'grid-cols-1' : styles.standardRow]}
      >
        <span class={['min-w-0 text-sm', hasSlots.value && 'pr-8']}>{props.action.name}</span>
        <div class={[styles.controls, hasSlots.value && 'w-full']}>
          <div
            v-show={editingBinding.value !== 'add'}
            class={[hasSlots.value ? styles.slotBindings : styles.bindings, editingBinding.value !== null && 'w-full']}
          >
            {bindings.value.map((binding, index) => (
              <div
                v-show={editingBinding.value === null || editingBinding.value === index}
                key={index}
                class={[
                  hasSlots.value ? styles.slot : 'contents',
                  hasSlots.value && editingBinding.value === index && 'col-span-full self-center',
                ]}
              >
                {hasSlots.value
                  ? <span class="ui-text-muted text-[11px] leading-4 tabular-nums">{binding.slot}</span>
                  : index > 0 && (
                    <span
                      v-show={editingBinding.value === null}
                      class="ui-text-muted px-1 text-xs [@media(pointer:coarse)]:hidden"
                      aria-hidden="true"
                    >
                      或
                    </span>
                  )}
                <KeyRecorder
                  ref={instance => setRecorderRef(index, instance)}
                  class={[hasSlots.value && 'w-full', editingBinding.value === index && 'w-full']}
                  modelValue={binding.value}
                  error={isError(binding.value)}
                  label={binding.slot ? `${props.action.name} ${binding.slot}` : props.action.name}
                  iconOnly={hasSlots.value || props.keyBindings.some(Boolean)}
                  recordState={props.model.recordState}
                  {...{ 'onEditing-change': editing => handleEditingChange(index, editing) }}
                  onUpdate:modelValue={value => handleUpdate(index, value)}
                />
              </div>
            ))}
          </div>
          {shouldShowAddRecorder.value && (
            <KeyRecorder
              v-show={editingBinding.value === null || editingBinding.value === 'add'}
              ref={addRecorderRef}
              modelValue=""
              label={props.action.name}
              iconOnly={props.keyBindings.some(Boolean)}
              recordState={props.model.recordState}
              {...{ 'onEditing-change': editing => handleEditingChange('add', editing) }}
              onUpdate:modelValue={value => handleUpdate(props.keyBindings.length, value)}
            />
          )}
          {isModified.value && (
            <Button
              v-show={editingBinding.value === null}
              variant="ghost"
              size="xs"
              class={hasSlots.value ? 'absolute top-2 right-0' : undefined}
              aria-label={`重置${props.action.name}快捷键`}
              title="恢复默认"
              onClick={handleReset}
            >
              <Icon name={I.RESET} class="size-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
        {conflictMessage.value && (
          <span id={conflictId} class="text-error col-span-full text-right text-xs" aria-live="polite">
            {conflictMessage.value}
          </span>
        )}
        {props.action.tip && <span class="ui-text-muted col-span-full text-xs">{props.action.tip}</span>}
      </div>
    )
  },
})
