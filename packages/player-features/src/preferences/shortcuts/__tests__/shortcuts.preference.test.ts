import type { ShortcutsCatalog, ShortcutsPreference } from '../shortcuts.types.js'
import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { normalizeShortcutsPreference, parseShortcutsPreference } from '../shortcuts.preference.js'
import { useShortcutsModel } from '../useShortcutsModel.js'

describe('shortcuts preference boundary', () => {
  it('prunes retired skinRange bindings while keeping whitening and extension bindings across storage and import', () => {
    const raw = {
      actionKeyBindings: {
        skinRangeUp: ['r'],
        skinRangeDown: ['Shift+r'],
        skinWhiteningUp: ['u'],
        skinWhiteningDown: ['Shift+u'],
        customExtensionAction: ['Alt+e'],
      },
    }

    const fromStorage = normalizeShortcutsPreference(raw)
    expect(fromStorage).toEqual({
      actionKeyBindings: {
        skinWhiteningUp: ['u'],
        skinWhiteningDown: ['Shift+u'],
        customExtensionAction: ['Alt+e'],
      },
    })
    expect('skinRangeUp' in fromStorage.actionKeyBindings).toBe(false)
    expect('skinRangeDown' in fromStorage.actionKeyBindings).toBe(false)

    const fromImport = parseShortcutsPreference(raw)
    expect(fromImport).toEqual(fromStorage)
  })

  it('migrates statistics to playbackInfo while preserving explicit empty and legacy null disabled bindings', () => {
    expect(normalizeShortcutsPreference({
      actionKeyBindings: { statistics: ['Alt+i'] },
    })).toEqual({
      actionKeyBindings: { playbackInfo: ['Alt+i'] },
    })

    expect(normalizeShortcutsPreference({
      actionKeyBindings: { statistics: [] },
    })).toEqual({
      actionKeyBindings: { playbackInfo: [] },
    })

    expect(normalizeShortcutsPreference({
      actionKeyBindings: { statistics: null },
    })).toEqual({
      actionKeyBindings: { playbackInfo: [] },
    })

    expect(normalizeShortcutsPreference({
      actionKeyBindings: { statistics: ['Alt+i'], playbackInfo: [] },
    })).toEqual({
      actionKeyBindings: { playbackInfo: [] },
    })

    expect(normalizeShortcutsPreference({
      actionKeyBindings: { statistics: ['Alt+i'], playbackInfo: null },
    })).toEqual({
      actionKeyBindings: { playbackInfo: [] },
    })

    expect(parseShortcutsPreference({
      actionKeyBindings: { statistics: ['Alt+i'], playbackInfo: null },
    })).toEqual({
      actionKeyBindings: { playbackInfo: [] },
    })
  })

  it('is idempotent and never mutates the input object or nested arrays', () => {
    const whiteningKeys = ['u']
    const input = {
      actionKeyBindings: {
        statistics: ['Alt+i'],
        skinRangeUp: ['r'],
        skinWhiteningUp: whiteningKeys,
      },
    }
    const snapshot = structuredClone(input)

    const once = normalizeShortcutsPreference(input)
    const twice = normalizeShortcutsPreference(once)
    expect(twice).toEqual(once)
    expect(input).toEqual(snapshot)

    once.actionKeyBindings.skinWhiteningUp.push('k')
    expect(whiteningKeys).toEqual(['u'])

    const parsedOnce = parseShortcutsPreference(input)
    const parsedTwice = parseShortcutsPreference(parsedOnce)
    expect(parsedTwice).toEqual(parsedOnce)
    expect(input).toEqual(snapshot)
  })

  it('leniently drops individual malformed entries on storage load while preserving valid bindings', () => {
    expect(normalizeShortcutsPreference(null)).toEqual({ actionKeyBindings: {} })
    expect(normalizeShortcutsPreference([])).toEqual({ actionKeyBindings: {} })
    expect(normalizeShortcutsPreference({ actionKeyBindings: 'invalid' })).toEqual({ actionKeyBindings: {} })

    const mixed = normalizeShortcutsPreference({
      actionKeyBindings: {
        togglePlay: ['k'],
        badNumber: 123,
        badArray: ['a', 42],
        badObject: { key: 'x' },
        skinWhiteningUp: ['u'],
      },
    })
    expect(mixed).toEqual({
      actionKeyBindings: {
        togglePlay: ['k'],
        skinWhiteningUp: ['u'],
      },
    })
  })

  it('strictly rejects malformed roots, containers, or entries on import without mutating existing preferences', () => {
    const preference = ref<ShortcutsPreference>({
      actionKeyBindings: { togglePlay: ['k'] },
    })
    const initial = preference.value
    const model = useShortcutsModel(preference)

    const invalidPayloads = [
      '{not valid json',
      'null',
      '[]',
      '123',
      '"text"',
      '{}',
      JSON.stringify({ actionKeyBindings: null }),
      JSON.stringify({ actionKeyBindings: [] }),
      JSON.stringify({ actionKeyBindings: { togglePlay: ['x'], volumeUp: 42 } }),
      JSON.stringify({ actionKeyBindings: { togglePlay: ['x', 1] } }),
      '{"actionKeyBindings":{"__proto__":["x"],"togglePlay":["x"]}}',
      '{"actionKeyBindings":{"constructor":["x"]}}',
      '{"__proto__":{"polluted":true},"actionKeyBindings":{"togglePlay":["x"]}}',
    ]

    for (const payload of invalidPayloads) {
      expect(model.importPreference(payload)).toBe(false)
      expect(preference.value).toBe(initial)
      expect(preference.value.actionKeyBindings).toEqual({ togglePlay: ['k'] })
    }

    const validPayload = JSON.stringify({
      actionKeyBindings: {
        skinRangeUp: ['r'],
        skinRangeDown: ['Shift+r'],
        statistics: ['Alt+i'],
        skinWhiteningUp: ['u'],
        extAction: ['Alt+e'],
      },
    })
    expect(model.importPreference(validPayload)).toBe(true)
    expect(preference.value).toEqual({
      actionKeyBindings: {
        playbackInfo: ['Alt+i'],
        skinWhiteningUp: ['u'],
        extAction: ['Alt+e'],
      },
    })
  })

  it('blocks prototype pollution keys across lenient normalization and runtime shortcuts model', () => {
    const hostile = JSON.parse(
      '{"shortcutsPreference":{"actionKeyBindings":{"__proto__":["Space"],"constructor":["Space"],"prototype":["Space"],"togglePlay":["k"]}}}',
    )
    const normalized = normalizeShortcutsPreference(hostile.shortcutsPreference)
    expect(normalized).toEqual({ actionKeyBindings: { togglePlay: ['k'] } })
    expect(Object.prototype.hasOwnProperty.call(normalized.actionKeyBindings, '__proto__')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(normalized.actionKeyBindings, 'constructor')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(normalized.actionKeyBindings, 'prototype')).toBe(false)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()

    const rawHostileBindings = JSON.parse('{"__proto__":["Space"],"constructor":["Space"],"toString":["Space"]}') as Record<string, string[]>
    const preference = ref<ShortcutsPreference>({ actionKeyBindings: rawHostileBindings })
    const model = useShortcutsModel(preference)
    expect(model.conflicts.value.size).toBe(0)
  })

  it('offers reset for an unregistered override while excluding it from runtime conflicts', () => {
    const ext = ref<ShortcutsCatalog | undefined>(undefined)
    const preference = ref<ShortcutsPreference>({
      actionKeyBindings: {
        unregisteredExt: ['Space'],
      },
    })
    const model = useShortcutsModel(preference, () => ext.value)

    expect(model.hasCustomConfig.value).toBe(true)
    expect(model.conflicts.value.size).toBe(0)
    expect('unregisteredExt' in model.mergedActionKeyBindings.value).toBe(false)
    model.updateActionKeyBindings('togglePlay', ['k'])
    model.resetActionKeyBindings('togglePlay')
    expect(JSON.parse(model.exportPreference())).toEqual({
      actionKeyBindings: { unregisteredExt: ['Space'] },
    })

    ext.value = {
      actionMap: {
        unregisteredExt: { name: '扩展动作' },
      },
      actionKeyBindings: {
        unregisteredExt: ['Alt+x'],
      },
    }
    expect(model.mergedActionKeyBindings.value.unregisteredExt).toEqual(['Space'])
    expect(model.hasCustomConfig.value).toBe(true)
    expect(model.conflicts.value.has('Space')).toBe(true)

    ext.value = undefined
    model.resetAllActionKeyBindings()
    expect(model.hasCustomConfig.value).toBe(false)
    expect(preference.value.actionKeyBindings).toEqual({})
  })

  it('hides reset when saved bindings match the registered defaults', () => {
    const preference = ref<ShortcutsPreference>({ actionKeyBindings: { togglePlay: ['Space'] } })
    const model = useShortcutsModel(preference)
    expect(model.hasCustomConfig.value).toBe(false)
  })

  it('merges, saves, exports and resets the playback rate reset binding', () => {
    const preference = ref<ShortcutsPreference>({ actionKeyBindings: {} })
    const model = useShortcutsModel(preference)

    expect(model.mergedActionKeyBindings.value.playbackRateReset).toEqual([])
    expect(model.getActionList().find(action => action.key === 'playbackRateReset')?.keyBindings).toEqual([])
    expect(model.hasCustomConfig.value).toBe(false)

    model.updateActionKeyBindings('playbackRateReset', ['r'])

    expect(preference.value.actionKeyBindings).toEqual({ playbackRateReset: ['r'] })
    expect(model.mergedActionKeyBindings.value.playbackRateReset).toEqual(['r'])
    expect(model.hasCustomConfig.value).toBe(true)
    const exported = model.exportPreference()
    expect(normalizeShortcutsPreference(JSON.parse(exported))).toEqual({
      actionKeyBindings: { playbackRateReset: ['r'] },
    })
    const imported = useShortcutsModel(ref<ShortcutsPreference>({ actionKeyBindings: {} }))
    expect(imported.importPreference(exported)).toBe(true)
    expect(imported.mergedActionKeyBindings.value.playbackRateReset).toEqual(['r'])

    model.resetActionKeyBindings('playbackRateReset')

    expect(model.mergedActionKeyBindings.value.playbackRateReset).toEqual([])
    expect(model.hasCustomConfig.value).toBe(false)
    expect(JSON.parse(model.exportPreference())).toEqual({ actionKeyBindings: {} })
  })
})
