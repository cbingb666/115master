import type { TextareaHandle } from '@115master/ui'
import type { ShallowRef } from 'vue'
import type { TextRange } from './selection'
import { computed, nextTick, ref, watch } from 'vue'
import { filenameSegment, mergeRanges, replaceRanges } from './selection'

interface Snapshot { value: string, start: number, end: number, pinned: TextRange[] }

export function useRenameEditor(props: { name: string, busy: boolean }, field: ShallowRef<TextareaHandle | undefined>, emit: (value: string) => void) {
  const value = ref(props.name)
  const pinned = ref<TextRange[]>([])
  const active = ref<TextRange>({ start: 0, end: props.name.length })
  const ranges = computed(() => mergeRanges([...pinned.value, active.value]))
  const replacing = ref(false)
  const nameFocused = ref(false)
  const nativeSelection = ref<TextRange>({ ...active.value })
  /** Replacement targets survive navigation; the focused name still shows its native editing selection. */
  const displayRanges = computed(() => replacing.value && nameFocused.value ? mergeRanges([nativeSelection.value]) : ranges.value)
  const replacement = ref('')
  const composing = ref(false)
  const past = ref<Snapshot[]>([])
  const future = ref<Snapshot[]>([])
  let before: Snapshot | undefined
  let composition: Snapshot | undefined
  let compositionRanges: TextRange[] = []
  let compositionUsesSelection = false
  let clickOffset: number | undefined
  const customSelection = computed(() => {
    const selected = ranges.value
    return selected.length > 0 && (selected.length !== 1 || selected[0].start !== active.value.start || selected[0].end !== active.value.end)
  })

  function snapshot(): Snapshot {
    const input = field.value?.element
    return { value: value.value, start: input?.selectionStart ?? 0, end: input?.selectionEnd ?? 0, pinned: pinned.value.map(range => ({ ...range })) }
  }
  function publish(text: string) {
    value.value = text
    emit(text)
  }
  function remember(state: Snapshot) {
    if (state.value === value.value)
      return
    past.value.push(state)
    future.value = []
  }
  function readSelection() {
    const input = field.value?.element
    if (!input || composing.value)
      return
    nativeSelection.value = { start: input.selectionStart, end: input.selectionEnd }
    if (!replacing.value)
      active.value = nativeSelection.value
  }
  function focus() {
    nameFocused.value = true
    readSelection()
  }
  function blur() {
    nameFocused.value = false
  }
  async function focusRange(start: number, end = start) {
    active.value = { start, end }
    await nextTick()
    const input = field.value?.element
    input?.setSelectionRange(start, end)
    input?.focus()
  }
  function commit(text: string, caret: number) {
    if (props.busy)
      return
    const previous = snapshot()
    publish(text)
    remember(previous)
    pinned.value = []
    replacing.value = false
    void focusRange(caret)
  }
  function transform(text: string) {
    const selected = ranges.value
    if (selected.length)
      commit(replaceRanges(value.value, selected, text), selected[0].start + text.length)
  }
  function cancelReplacement() {
    replacing.value = false
    void focusRange(active.value.start, active.value.end)
  }
  function clearSelection() {
    pinned.value = []
    replacing.value = false
    void focusRange(active.value.end)
  }
  function travel(redo: boolean) {
    if (props.busy || composing.value)
      return
    const source = redo ? future : past
    const destination = redo ? past : future
    const state = source.value.pop()
    if (!state)
      return
    destination.value.push(snapshot())
    publish(state.value)
    pinned.value = state.pinned
    replacing.value = false
    void focusRange(state.start, state.end)
  }
  function keydown(event: KeyboardEvent) {
    if (event.isComposing || composing.value)
      return
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toLowerCase()
      if (key === 'z' || key === 'y') {
        event.preventDefault()
        event.stopPropagation()
        travel(key === 'y' || event.shiftKey)
      }
      if (key === 'a')
        pinned.value = []
    }
  }
  function resumeEditing() {
    if (replacing.value) {
      replacing.value = false
      pinned.value = []
    }
    readSelection()
  }
  function beforeInput(event: InputEvent) {
    if (props.busy || composing.value)
      return
    resumeEditing()
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      event.preventDefault()
      travel(event.inputType === 'historyRedo')
      return
    }
    before = snapshot()
    if (customSelection.value && (event.inputType === 'insertText' || event.inputType.startsWith('delete'))) {
      event.preventDefault()
      transform(event.inputType.startsWith('delete') ? '' : event.data ?? '')
      before = undefined
    }
  }
  function input(event: Event) {
    const input = event.currentTarget as HTMLTextAreaElement
    const previous = before ?? snapshot()
    replacing.value = false
    publish(input.value)
    if (!composing.value)
      remember(previous)
    before = undefined
    pinned.value = []
    readSelection()
  }
  function pointerdown(event: PointerEvent) {
    // Navigating through the original name does not abandon a replacement draft.
    if (props.busy || replacing.value)
      return
    if (event.ctrlKey || event.metaKey)
      pinned.value = ranges.value.map(range => ({ ...range }))
    else
      pinned.value = []
  }
  function click(event: MouseEvent) {
    if (event.detail === 1)
      clickOffset = field.value?.element?.selectionStart
  }
  function doubleClick() {
    const input = field.value?.element
    if (!input || props.busy || replacing.value)
      return
    const segment = filenameSegment(value.value, clickOffset ?? input.selectionStart)
    if (segment)
      void focusRange(segment.start, segment.end)
  }
  function compositionStart() {
    resumeEditing()
    composition = snapshot()
    compositionRanges = ranges.value.map(range => ({ ...range }))
    compositionUsesSelection = customSelection.value
    composing.value = true
  }
  function compositionEnd(event: CompositionEvent) {
    composing.value = false
    if (composition && compositionUsesSelection && event.data) {
      publish(replaceRanges(composition.value, compositionRanges, event.data))
      void focusRange(compositionRanges[0].start + event.data.length)
    }
    if (composition)
      remember(composition)
    composition = undefined
    before = undefined
    pinned.value = []
    readSelection()
  }
  function paste(event: ClipboardEvent) {
    if (props.busy)
      return
    if (replacing.value)
      resumeEditing()
    if (!customSelection.value)
      return
    event.preventDefault()
    transform(event.clipboardData?.getData('text/plain') ?? '')
  }
  function copy(event: ClipboardEvent) {
    if (replacing.value || !customSelection.value || !event.clipboardData)
      return false
    event.preventDefault()
    event.clipboardData.setData('text/plain', ranges.value.map(range => value.value.slice(range.start, range.end)).join(''))
    return true
  }
  function cut(event: ClipboardEvent) {
    if (props.busy)
      return
    if (replacing.value)
      resumeEditing()
    if (copy(event))
      transform('')
  }
  watch(() => props.name, (name) => {
    if (name === value.value)
      return
    value.value = name
    past.value = []
    future.value = []
    pinned.value = []
    active.value = { start: 0, end: 0 }
    replacing.value = false
  })
  return { value, ranges, displayRanges, replacing, replacement, composing, past, future, commit, transform, travel, keydown, focus, blur, readSelection, clearSelection, cancelReplacement, beforeInput, input, pointerdown, click, doubleClick, compositionStart, compositionEnd, paste, copy, cut }
}
