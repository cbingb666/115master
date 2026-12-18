import type { ComputedRef } from 'vue'
import type { ShortcutControls, ShortcutHandler, ShortcutHandlers } from './shortcuts.runtime.types.js'
import type { ActionKeyBindings } from './shortcuts.types.js'
import type { ShortcutRecordingState } from './useShortcutsModel.js'
import { useEventListener } from '@vueuse/core'
import { isEditableElement, matchAction } from './shortcuts.utils.js'

interface ShortcutListenerOptions {
  controls: ShortcutControls
  recordState: ShortcutRecordingState
  handlers: ComputedRef<ShortcutHandlers>
  keyBindings: ComputedRef<ActionKeyBindings>
  acceptKey: (event: KeyboardEvent) => boolean
  acceptAction: (action: ShortcutHandler) => boolean
}

export function useShortcutListener({
  controls,
  recordState,
  handlers,
  keyBindings,
  acceptKey,
  acceptAction,
}: ShortcutListenerOptions) {
  const clean = useEventListener(['keydown', 'keyup'], (event) => {
    if (recordState.isRecording.value || !acceptKey(event) || isEditableElement(event.target))
      return

    const match = matchAction(event, keyBindings.value, handlers.value)
    if (!match || !acceptAction(match.action) || (match.action.when && !match.action.when(controls)))
      return

    const isKeydown = event.type === 'keydown'
    event.preventDefault()
    if (isKeydown && event.repeat && !match.action.allowRepeat)
      return

    match.action[isKeydown ? 'keydown' : 'keyup']?.(controls, event, match)
  })
  return { clean }
}
