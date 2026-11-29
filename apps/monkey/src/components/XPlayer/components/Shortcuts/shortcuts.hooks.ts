import type { ComputedRef } from 'vue'
import type { ShortcutHandlers } from './shortcuts.runtime.types'
import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import type { ActionKeyBindings } from '@/preferences/shortcuts/shortcuts.types'
import type { ShortcutRecordingState, ShortcutsModel } from '@/preferences/shortcuts/useShortcutsModel'
import { useEventListener } from '@vueuse/core'
import { computed } from 'vue'
import { isEditableElement, matchAction } from '@/preferences/shortcuts/shortcuts.utils'
import { useShortcutsModel } from '@/preferences/shortcuts/useShortcutsModel'
import { DEFAULT_SHORTCUT_HANDLERS } from './shortcuts.actions'

interface ShortcutActionListener {
  clean: () => void
}

export function useShortcutsActionListener(
  ctx: PlayerContext,
  recordState: ShortcutRecordingState,
  handlers: ComputedRef<ShortcutHandlers>,
  keyBindings: ComputedRef<ActionKeyBindings>,
): ShortcutActionListener {
  const clean = useEventListener(['keydown', 'keyup'], handleShortcut)

  function handleShortcut(event: KeyboardEvent) {
    if (recordState.isRecording.value)
      return

    if (event.target instanceof Element && event.target.closest('[data-ui-drawer-modal="false"]'))
      return

    const isKeydown = event.type === 'keydown'
    // 禁用控制时仍处理 keyup，结束已经触发的长按动作。
    if (ctx.popupActive.value || (isKeydown && ctx.rootProps?.controlsDisabled))
      return

    if (isEditableElement(event.target))
      return

    const match = matchAction(event, keyBindings.value, handlers.value)
    if (!match)
      return

    const modal = ctx.modal.element.value
    if (ctx.modal.active.value && (!modal?.hasAttribute('data-app-xplayer-shortcuts') || !match.action.allowInModal))
      return

    event.preventDefault()
    if (isKeydown && event.repeat && !match.action.allowRepeat)
      return

    match.action[isKeydown ? 'keydown' : 'keyup']?.(ctx, event, match)
  }

  return { clean }
}

export function useShortcuts(ctx: PlayerContext): ShortcutsModel & { actionListener: ShortcutActionListener } {
  const model = useShortcutsModel(
    ctx.rootPropsVm.shortcutsPreference,
    () => ctx.rootProps.shortcutsExt?.catalog,
  )

  const handlers = computed<ShortcutHandlers>(() => ({
    ...DEFAULT_SHORTCUT_HANDLERS,
    ...ctx.rootProps.shortcutsExt?.handlers,
  }))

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
