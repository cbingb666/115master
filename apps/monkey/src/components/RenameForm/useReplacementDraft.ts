import type { Ref, ShallowRef } from 'vue'
import { nextTick, ref, watch } from 'vue'

interface Snapshot { value: string, start: number, end: number, direction: 'forward' | 'backward' | 'none' }

/** Keep every undo entry point scoped to the replacement being edited. */
export function useReplacementDraft(value: Ref<string>, active: Ref<boolean>, field: ShallowRef<HTMLInputElement | undefined>, props: { busy: boolean }) {
  const past = ref<Snapshot[]>([])
  const future = ref<Snapshot[]>([])
  const composing = ref(false)
  let before: Snapshot | undefined
  let composition: Snapshot | undefined

  function snapshot(): Snapshot {
    const input = field.value
    return { value: value.value, start: input?.selectionStart ?? 0, end: input?.selectionEnd ?? 0, direction: input?.selectionDirection ?? 'none' }
  }
  function remember(state: Snapshot) {
    if (state.value === value.value)
      return
    past.value.push(state)
    future.value = []
  }
  async function travel(redo: boolean) {
    if (props.busy || composing.value || !active.value)
      return
    const source = redo ? future : past
    const destination = redo ? past : future
    const state = source.value.pop()
    if (!state)
      return
    destination.value.push(snapshot())
    value.value = state.value
    before = undefined
    await nextTick()
    if (active.value) {
      field.value?.focus()
      field.value?.setSelectionRange(state.start, state.end, state.direction)
    }
  }
  function keydown(event: KeyboardEvent) {
    if (event.isComposing || composing.value || event.altKey || !(event.ctrlKey || event.metaKey))
      return
    const key = event.key.toLowerCase()
    if (key === 'z' || key === 'y') {
      event.preventDefault()
      event.stopPropagation()
      void travel(key === 'y' || event.shiftKey)
    }
  }
  function beforeInput(event: InputEvent) {
    if (props.busy || composing.value)
      return
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      event.preventDefault()
      void travel(event.inputType === 'historyRedo')
      return
    }
    before = snapshot()
  }
  function input(event: Event) {
    const previous = before ?? snapshot()
    value.value = (event.currentTarget as HTMLInputElement).value
    if (!composing.value)
      remember(previous)
    before = undefined
  }
  function compositionStart() {
    composition = snapshot()
    before = undefined
    composing.value = true
  }
  function compositionEnd(event: CompositionEvent) {
    value.value = (event.currentTarget as HTMLInputElement).value
    composing.value = false
    if (composition)
      remember(composition)
    composition = undefined
    before = undefined
  }
  watch(active, (enabled) => {
    if (enabled)
      return
    value.value = ''
    past.value = []
    future.value = []
    before = undefined
    composition = undefined
    composing.value = false
  }, { flush: 'sync' })

  return { past, future, composing, travel, keydown, beforeInput, input, compositionStart, compositionEnd }
}
