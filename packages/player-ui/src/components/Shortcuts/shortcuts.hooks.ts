import type { ShortcutHandlers } from '@115master/player-features'
import type { ActionKeyBindings } from '@115master/shared/shortcuts'
import type { ShortcutRecordingState, ShortcutsModel } from '@115master/ui'
import type { ComputedRef } from 'vue'
import type { PlayerContext } from '../../hooks/usePlayerProvide'
import { DEFAULT_SHORTCUT_HANDLERS, getPlayerShortcutsCatalog, useShortcutListener } from '@115master/player-features'
import { useShortcutsModel } from '@115master/ui'
import { computed } from 'vue'

type ShortcutContext = Omit<PlayerContext, 'shortcuts' | 'contextMenu'>

interface ShortcutActionListener {
  clean: () => void
}

export function useShortcutsActionListener(
  ctx: ShortcutContext,
  recordState: ShortcutRecordingState,
  handlers: ComputedRef<ShortcutHandlers>,
  keyBindings: ComputedRef<ActionKeyBindings>,
): ShortcutActionListener {
  return useShortcutListener({
    controls: ctx,
    isRecording: recordState.isRecording,
    handlers,
    keyBindings,
    acceptKey(event) {
      if (event.target instanceof Element && event.target.closest('[data-ui-drawer-modal="false"]'))
        return false
      return !ctx.popupActive.value && (event.type === 'keyup' || !ctx.rootProps?.controlsDisabled)
    },
    acceptAction(action) {
      return !ctx.modal.active.value || Boolean(ctx.modal.element.value?.hasAttribute('data-app-xplayer-shortcuts') && action.allowInModal)
    },
  })
}

export function useShortcuts(ctx: ShortcutContext): ShortcutsModel & { actionListener: ShortcutActionListener } {
  const model = useShortcutsModel(
    ctx.rootPropsVm.shortcutsPreference,
    () => getPlayerShortcutsCatalog(ctx.rootProps.shortcutsExt?.catalog),
  )

  const handlers = computed<ShortcutHandlers>(() => {
    const handlers: ShortcutHandlers = { ...DEFAULT_SHORTCUT_HANDLERS }
    for (const [id, action] of Object.entries(ctx.rootProps.shortcutsExt?.handlers ?? {})) {
      const { keydown, keyup, ...policy } = action
      handlers[id] = keydown
        ? { ...policy, keydown: (_, event) => keydown(event), keyup: keyup && ((_, event) => keyup(event)) }
        : { ...policy, keyup: (_, event) => action.keyup?.(event) }
    }
    return handlers
  })

  const actionListener = useShortcutsActionListener(
    ctx,
    model.recordState,
    handlers,
    model.mergedActionKeyBindings,
  )

  return {
    ...model,
    actionListener,
  }
}
