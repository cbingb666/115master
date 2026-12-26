import type { ShortcutsPreference } from '@115master/shared/shortcuts'
import { normalizeShortcutsPreference, parseShortcutsPreference } from '@115master/shared/shortcuts'

const RETIRED_ACTION_KEYS = ['skinRangeUp', 'skinRangeDown'] as const

function migratePlayerShortcuts(preference: ShortcutsPreference): ShortcutsPreference {
  const bindings = new Map(Object.entries(preference.actionKeyBindings))
  const legacyStatistics = bindings.get('statistics')
  if (legacyStatistics !== undefined) {
    // Runs after null -> [] normalization so an explicit empty or disabled playbackInfo is preserved.
    if (!bindings.has('playbackInfo'))
      bindings.set('playbackInfo', legacyStatistics)
    bindings.delete('statistics')
  }

  for (const retiredKey of RETIRED_ACTION_KEYS)
    bindings.delete(retiredKey)

  return { actionKeyBindings: Object.fromEntries(bindings) }
}

export function parsePlayerShortcutsPreference(value: unknown): ShortcutsPreference | undefined {
  const parsed = parseShortcutsPreference(value)
  return parsed && migratePlayerShortcuts(parsed)
}

export function normalizePlayerShortcutsPreference(value: unknown): ShortcutsPreference {
  return migratePlayerShortcuts(normalizeShortcutsPreference(value))
}
