import type { KeyBindingStr } from '@115master/shared/shortcuts'
import type { ShortcutRecordingState } from '@115master/ui'
import type { PropType } from 'vue'
import { formatKeyDisplay, getKeyBindingStringFromEvent, isOnlyModifier, isUnresolvedShortcut } from '@115master/shared/shortcuts'
import { computed, defineComponent, onBeforeUnmount, shallowRef } from 'vue'
import { I, Icon } from '@/icons'

export interface KeyRecorderHandle {
  focus: () => void
}

export default defineComponent({
  name: 'KeyRecorder',
  props: {
    modelValue: { type: String, default: '' },
    error: Boolean,
    feedbackId: { type: String, required: true },
    recordState: { type: Object as PropType<ShortcutRecordingState>, required: true },
  },
  emits: {
    'update:modelValue': (_value: KeyBindingStr) => true,
    'confirm': () => true,
  },
  setup(props, { emit, expose }) {
    const button = shallowRef<HTMLButtonElement>()
    const recording = shallowRef(false)
    const pressed = shallowRef('')
    const display = computed(() => pressed.value || props.modelValue)
    const invalid = computed(() => !pressed.value && props.error)
    const awaitingKey = computed(() => pressed.value && isOnlyModifier(pressed.value))

    function start() {
      if (!recording.value) {
        recording.value = true
        props.recordState.startRecording()
      }
    }

    function stop() {
      if (recording.value) {
        recording.value = false
        pressed.value = ''
        props.recordState.stopRecording()
      }
    }

    function keydown(event: KeyboardEvent) {
      if (event.key === 'Tab' || event.key === 'Escape')
        return
      event.preventDefault()
      event.stopPropagation()
      if (isUnresolvedShortcut(event)) {
        pressed.value = ''
        return
      }
      if (event.repeat)
        return
      if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
        emit('confirm')
        return
      }
      pressed.value = getKeyBindingStringFromEvent(event)
    }

    function keyup(event: KeyboardEvent) {
      if (event.key === 'Tab' || event.key === 'Escape')
        return
      event.preventDefault()
      event.stopPropagation()
      if (!isUnresolvedShortcut(event) && pressed.value && !isOnlyModifier(pressed.value))
        emit('update:modelValue', pressed.value)
      pressed.value = ''
    }

    onBeforeUnmount(stop)
    expose({
      focus() {
        button.value?.focus({ preventScroll: true })
        button.value?.scrollIntoView?.({ block: 'center' })
      },
    } satisfies KeyRecorderHandle)

    return () => (
      <button
        ref={button}
        type="button"
        class="shortcut-recorder"
        aria-label="录入快捷键"
        aria-describedby={props.feedbackId}
        aria-invalid={invalid.value || undefined}
        data-invalid={invalid.value ? '' : undefined}
        onFocus={start}
        onBlur={stop}
        onKeydown={keydown}
        onKeyup={keyup}
      >
        {display.value
          ? (
              <span class="shortcut-chord" aria-hidden="true">
                {display.value.split('+').map((part, index) => (
                  <span key={index}>
                    {index > 0 && <span>+</span>}
                    <kbd>{part === 'Shift' || part === 'Enter' ? part : formatKeyDisplay(part)}</kbd>
                  </span>
                ))}
                {awaitingKey.value && (
                  <span>
                    <span>+</span>
                    <kbd class="shortcut-chord-placeholder">主键</kbd>
                  </span>
                )}
              </span>
            )
          : (
              <>
                <Icon name={I.KEYBOARD} aria-hidden="true" />
                按下新的快捷键
              </>
            )}
      </button>
    )
  },
})
