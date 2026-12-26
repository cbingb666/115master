import type { KeyBindingStr } from '@115master/shared/shortcuts'
import type { ShortcutRecordingState } from '@115master/ui'
import type { PropType } from 'vue'
import { formatKeyDisplay, getKeyBindingStringFromEvent, isOnlyModifier, isUnresolvedShortcut } from '@115master/shared/shortcuts'
import { computed, defineComponent, onBeforeUnmount, shallowRef, useId } from 'vue'

export interface KeyRecorderHandle {
  focus: () => void
}

export default defineComponent({
  name: 'KeyRecorder',
  props: {
    modelValue: { type: String, default: '' },
    error: Boolean,
    recordState: { type: Object as PropType<ShortcutRecordingState>, required: true },
  },
  emits: {
    'update:modelValue': (_value: KeyBindingStr) => true,
    'confirm': () => true,
  },
  setup(props, { emit, expose }) {
    const button = shallowRef<HTMLButtonElement>()
    const instructionId = useId()
    const recording = shallowRef(false)
    const pressed = shallowRef('')
    const display = computed(() => pressed.value || props.modelValue)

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
        class={[
          'focus-visible:outline-primary flex min-h-11 w-full items-center rounded-lg px-3 py-2 text-left text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2',
          props.error ? 'bg-error/10 text-error' : 'bg-primary/10 text-primary',
        ]}
        aria-label="录入快捷键"
        aria-describedby={instructionId}
        aria-invalid={props.error || undefined}
        onFocus={start}
        onBlur={stop}
        onKeydown={keydown}
        onKeyup={keyup}
      >
        {display.value ? <kbd class="font-sans">{formatKeyDisplay(display.value)}</kbd> : '请按下新的快捷键'}
        <span id={instructionId} class="sr-only">Enter 保存，Esc 取消</span>
      </button>
    )
  },
})
