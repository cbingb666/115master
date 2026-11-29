import type { ActionKeyBindings, KeyBindings, ShortcutsPreference } from './shortcuts.types.js'

const RETIRED_ACTION_KEYS = ['skinRangeUp', 'skinRangeDown'] as const
const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function sanitizeActionKeyBindings(
  rawBindings: Record<string, unknown>,
  strict: boolean,
): ActionKeyBindings | undefined {
  const bindings = new Map<string, KeyBindings>()

  for (const [key, entry] of Object.entries(rawBindings)) {
    if (UNSAFE_OBJECT_KEYS.has(key)) {
      if (strict)
        return undefined
      continue
    }

    if (entry === null) {
      bindings.set(key, [])
      continue
    }

    if (Array.isArray(entry) && entry.every((item): item is string => typeof item === 'string')) {
      bindings.set(key, [...entry])
      continue
    }

    if (strict)
      return undefined
  }

  const legacyStatistics = bindings.get('statistics')
  if (legacyStatistics !== undefined) {
    // Runs after null -> [] normalization so an explicit empty or disabled playbackInfo is preserved.
    if (!bindings.has('playbackInfo'))
      bindings.set('playbackInfo', legacyStatistics)
    bindings.delete('statistics')
  }

  for (const retiredKey of RETIRED_ACTION_KEYS)
    bindings.delete(retiredKey)

  return Object.fromEntries(bindings)
}

export function parseShortcutsPreference(value: unknown): ShortcutsPreference | undefined {
  if (!isPlainRecord(value) || !isPlainRecord(value.actionKeyBindings))
    return undefined
  for (const key of Object.keys(value)) {
    if (UNSAFE_OBJECT_KEYS.has(key))
      return undefined
  }
  const actionKeyBindings = sanitizeActionKeyBindings(value.actionKeyBindings, true)
  if (!actionKeyBindings)
    return undefined
  return { actionKeyBindings }
}

export function normalizeShortcutsPreference(value: unknown): ShortcutsPreference {
  if (!isPlainRecord(value) || !isPlainRecord(value.actionKeyBindings))
    return { actionKeyBindings: {} }
  const actionKeyBindings = sanitizeActionKeyBindings(value.actionKeyBindings, false) ?? {}
  return { actionKeyBindings }
}
