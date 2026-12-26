import type { ActionKeyBindings } from '@115master/shared/shortcuts'
import type { ComputedRef, Ref } from 'vue'
import type { ShortcutControls, ShortcutHandler, ShortcutHandlers } from './shortcuts.runtime.types.js'
import { isEditableElement, isUnresolvedShortcut, matchAction } from '@115master/shared/shortcuts'
import { useEventListener } from '@vueuse/core'

interface ShortcutListenerOptions {
  controls: ShortcutControls
  isRecording: Readonly<Ref<boolean>>
  handlers: ComputedRef<ShortcutHandlers>
  keyBindings: ComputedRef<ActionKeyBindings>
  acceptKey: (event: KeyboardEvent) => boolean
  acceptAction: (action: ShortcutHandler) => boolean
}

export function useShortcutListener({
  controls,
  isRecording,
  handlers,
  keyBindings,
  acceptKey,
  acceptAction,
}: ShortcutListenerOptions) {
  const clean = useEventListener(['keydown', 'keyup'], (event) => {
    if (event.defaultPrevented || isUnresolvedShortcut(event) || isRecording.value
      || !acceptKey(event) || isEditableElement(event.composedPath()[0] ?? event.target)) {
      return
    }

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
