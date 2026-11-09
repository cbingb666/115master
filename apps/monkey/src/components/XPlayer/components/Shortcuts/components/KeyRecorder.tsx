import type { PropType } from 'vue'
import type { useRecordState } from '@/components/XPlayer/components/Shortcuts/shortcuts.hooks'
import type { KeyBindingStr } from '@/components/XPlayer/components/Shortcuts/shortcuts.types'
import { computed, defineComponent, nextTick, onBeforeUnmount, shallowRef, useId } from 'vue'
import {
  formatKeyDisplay,
  getKeyBindingStringFromEvent,
  isOnlyModifier,
} from '@/components/XPlayer/components/Shortcuts/shortcuts.utils'
import { I, Icon } from '@/icons'
import { clsx } from '@/utils/clsx'
import scopedStyles from './KeyRecorder.module.css'

export interface KeyRecorderHandle {
  focus: () => void
}

export default defineComponent({
  name: 'KeyRecorder',

  props: {
    modelValue: { type: String, default: '' },
    error: { type: Boolean, default: false },
    label: { type: String, default: '快捷键' },
    iconOnly: { type: Boolean, default: false },
    recordState: { type: Object as PropType<ReturnType<typeof useRecordState>>, required: true },
  },

  emits: {
    'update:modelValue': (_value: KeyBindingStr) => true,
    'editing-change': (_editing: boolean) => true,
  },

  setup(props, { emit, expose }) {
    const styles = clsx({
      base: [
        scopedStyles.root,
        'relative inline-flex max-w-full min-w-0 items-center overflow-hidden rounded-lg transition-colors',
      ],
      editing: 'w-full bg-[color-mix(in_oklab,var(--color-primary)_8%,var(--ui-field-surface))]',
      record: [
        'flex min-h-8 max-w-full flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5',
        'text-sm font-medium select-none',
        '[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11',
        'focus-visible:outline-primary focus-visible:outline-2 focus-visible:-outline-offset-2',
      ],
      binding: [
        scopedStyles.binding,
        'min-w-[var(--key-recorder-min-width,5.5rem)] [@media(pointer:coarse)]:min-w-[max(2.75rem,var(--key-recorder-min-width,4rem))]',
      ],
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
        scopedStyles.remove,
        'ui-text-muted overflow-hidden',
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

    expose({ focus } satisfies KeyRecorderHandle)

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

    function renderRecordLabel() {
      if (isRecording.value) {
        return (
          <>
            <span class="bg-primary size-1.5 shrink-0 rounded-full motion-safe:animate-pulse" aria-hidden="true" />
            {displayValue.value
              ? <kbd class={styles.kbd}>{displayValue.value}</kbd>
              : (
                  <span class="inline-flex">
                    <span>按下快捷键</span>
                    <span aria-hidden="true" class="inline-flex">
                      {[1, 2, 3].map(dot => (
                        <span
                          key={dot}
                          class={[
                            'inline-block motion-safe:animate-pulse motion-safe:[animation-duration:1.2s]',
                            dot === 2 && 'motion-safe:[animation-delay:200ms]',
                            dot === 3 && 'motion-safe:[animation-delay:400ms]',
                          ]}
                        >
                          .
                        </span>
                      ))}
                    </span>
                  </span>
                )}
            <span id={instructionId} class="sr-only">Esc 取消</span>
          </>
        )
      }

      if (displayValue.value)
        return <kbd class={[scopedStyles.label, styles.kbd]}>{displayValue.value}</kbd>
      if (props.iconOnly)
        return <Icon size="xs" name={I.PLUS} aria-hidden="true" />
      return <span>未设置</span>
    }

    return () => (
      <div
        class={[styles.base, isEditing.value ? styles.editing : props.error ? styles.error : props.modelValue && styles.bound]}
        onFocusout={handleFocusOut}
        onKeydown={handleSessionKeyDown}
      >
        <button
          ref={buttonRef}
          type="button"
          class={[
            styles.record,
            props.modelValue && !isEditing.value && styles.binding,
            isEditing.value ? styles.editingRecord : !props.modelValue && styles.add,
          ]}
          aria-label={accessibleLabel.value}
          aria-pressed={isRecording.value}
          aria-invalid={props.error || undefined}
          aria-describedby={isRecording.value ? instructionId : undefined}
          title={props.modelValue ? '点击修改快捷键' : '添加快捷键'}
          onClick={handleStartRecording}
          onBlur={handleStopRecording}
          onKeydown={handleKeyDown}
          onKeyup={handleKeyUp}
        >
          {renderRecordLabel()}
        </button>
        {isEditing.value
          ? (
              <button
                key="cancel"
                type="button"
                class={[styles.action, styles.cancel]}
                aria-label={`取消${props.label}录入`}
                title="取消录入"
                onClick={handleCancel}
              >
                <Icon name={I.CLOSE} size="xs" aria-hidden="true" />
              </button>
            )
          : props.modelValue && (
            <button
              key="remove"
              type="button"
              class={[styles.action, styles.remove]}
              aria-label={`删除${props.label}：${formatKeyDisplay(props.modelValue)}`}
              title="删除快捷键"
              onClick={handleRemove}
            >
              <Icon name={I.DELETE} size="xs" class="shrink-0" aria-hidden="true" />
            </button>
          )}
      </div>
    )
  },
})
