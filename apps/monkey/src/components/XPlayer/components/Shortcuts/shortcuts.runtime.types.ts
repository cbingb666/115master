import type { RequireAtLeastOne } from 'type-fest'
import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import type { ActionKey, ActionMatch, ShortcutsCatalog } from '@/preferences/shortcuts/shortcuts.types'

type ShortcutCallback = (ctx: PlayerContext, event: KeyboardEvent, match: ActionMatch<ShortcutHandler>) => void

export type ShortcutHandler = RequireAtLeastOne<{
  keydown?: ShortcutCallback
  keyup?: ShortcutCallback
  allowRepeat?: boolean
  /** 允许在显式接入 XPlayer 快捷键的模态表面内执行。 */
  allowInModal?: boolean
}, 'keydown' | 'keyup'>

export type ShortcutHandlers = Record<ActionKey, ShortcutHandler>

export interface ShortcutsExt<Catalog extends ShortcutsCatalog = ShortcutsCatalog> {
  catalog: Catalog
  handlers: Record<keyof Catalog['actionMap'], ShortcutHandler>
}
