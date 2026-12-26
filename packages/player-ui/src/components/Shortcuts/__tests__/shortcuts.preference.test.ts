// @vitest-environment jsdom

import type { ShortcutsCatalog, ShortcutsPreference } from '@115master/shared/shortcuts'
import { DEFAULT_SHORTCUT_HANDLERS, getPlayerShortcutsCatalog, normalizePlayerShortcutsPreference, parsePlayerShortcutsPreference } from '@115master/player-features'
import { matchAction } from '@115master/shared/shortcuts'
import { useShortcutsModel } from '@115master/ui'
import { describe, expect, it } from 'vitest'
import { ref } from 'vue'

describe('shortcuts preference boundary', () => {
  it('matches Shift+K and keeps progress slot indexes after clearing a binding', () => {
    const model = useShortcutsModel(ref({ actionKeyBindings: {} }), getPlayerShortcutsCatalog)
    const match = (init: KeyboardEventInit) => matchAction(
      new KeyboardEvent('keydown', init),
      model.mergedActionKeyBindings.value,
      DEFAULT_SHORTCUT_HANDLERS,
    )

    expect(match({ code: 'KeyK', key: 'K', shiftKey: true })?.actionKey).toBe('shortcuts')
    expect(match({ code: 'KeyK', key: 'K', shiftKey: true, ctrlKey: true })).toBeNull()
    expect(model.getActionList().find(action => action.key === 'progress')?.keyBindings)
      .toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'])

    model.updateActionKeyBindings('progress', ['0', '', '2', '3', '4', '5', '6', '7', '8', '9'])
    expect(match({ code: 'Digit1', key: '1' })).toBeNull()
    expect(match({ code: 'Digit2', key: '2' })).toMatchObject({ actionKey: 'progress', index: 2 })

    model.updateActionKeyBindings('shortcuts', [])
    expect(match({ code: 'KeyK', key: 'K', shiftKey: true })).toBeNull()
    model.resetActionKeyBindings('shortcuts')
    expect(match({ code: 'KeyK', key: 'K', shiftKey: true })?.actionKey).toBe('shortcuts')
  })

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

    const fromStorage = normalizePlayerShortcutsPreference(raw)
    expect(fromStorage).toEqual({
      actionKeyBindings: {
        skinWhiteningUp: ['u'],
        skinWhiteningDown: ['Shift+u'],
        customExtensionAction: ['Alt+e'],
      },
    })
    expect('skinRangeUp' in fromStorage.actionKeyBindings).toBe(false)
    expect('skinRangeDown' in fromStorage.actionKeyBindings).toBe(false)

    const fromImport = parsePlayerShortcutsPreference(raw)
    expect(fromImport).toEqual(fromStorage)
  })

  it('migrates statistics to playbackInfo while preserving explicit empty and legacy null disabled bindings', () => {
    expect(normalizePlayerShortcutsPreference({
      actionKeyBindings: { statistics: ['Alt+i'] },
    })).toEqual({
      actionKeyBindings: { playbackInfo: ['Alt+i'] },
    })

    expect(normalizePlayerShortcutsPreference({
      actionKeyBindings: { statistics: [] },
    })).toEqual({
      actionKeyBindings: { playbackInfo: [] },
    })

    expect(normalizePlayerShortcutsPreference({
      actionKeyBindings: { statistics: null },
    })).toEqual({
      actionKeyBindings: { playbackInfo: [] },
    })

    expect(normalizePlayerShortcutsPreference({
      actionKeyBindings: { statistics: ['Alt+i'], playbackInfo: [] },
    })).toEqual({
      actionKeyBindings: { playbackInfo: [] },
    })

    expect(normalizePlayerShortcutsPreference({
      actionKeyBindings: { statistics: ['Alt+i'], playbackInfo: null },
    })).toEqual({
      actionKeyBindings: { playbackInfo: [] },
    })

    expect(parsePlayerShortcutsPreference({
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

    const once = normalizePlayerShortcutsPreference(input)
    const twice = normalizePlayerShortcutsPreference(once)
    expect(twice).toEqual(once)
    expect(input).toEqual(snapshot)

    once.actionKeyBindings.skinWhiteningUp.push('k')
    expect(whiteningKeys).toEqual(['u'])

    const parsedOnce = parsePlayerShortcutsPreference(input)
    const parsedTwice = parsePlayerShortcutsPreference(parsedOnce)
    expect(parsedTwice).toEqual(parsedOnce)
    expect(input).toEqual(snapshot)
  })

  it('leniently drops individual malformed entries on storage load while preserving valid bindings', () => {
    expect(normalizePlayerShortcutsPreference(null)).toEqual({ actionKeyBindings: {} })
    expect(normalizePlayerShortcutsPreference([])).toEqual({ actionKeyBindings: {} })
    expect(normalizePlayerShortcutsPreference({ actionKeyBindings: 'invalid' })).toEqual({ actionKeyBindings: {} })

    const mixed = normalizePlayerShortcutsPreference({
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
    const model = useShortcutsModel(preference, getPlayerShortcutsCatalog, parsePlayerShortcutsPreference)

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
    const normalized = normalizePlayerShortcutsPreference(hostile.shortcutsPreference)
    expect(normalized).toEqual({ actionKeyBindings: { togglePlay: ['k'] } })
    expect(Object.prototype.hasOwnProperty.call(normalized.actionKeyBindings, '__proto__')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(normalized.actionKeyBindings, 'constructor')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(normalized.actionKeyBindings, 'prototype')).toBe(false)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()

    const rawHostileBindings = JSON.parse('{"__proto__":["Space"],"constructor":["Space"],"toString":["Space"]}') as Record<string, string[]>
    const preference = ref<ShortcutsPreference>({ actionKeyBindings: rawHostileBindings })
    const model = useShortcutsModel(preference, getPlayerShortcutsCatalog, parsePlayerShortcutsPreference)
    expect(model.conflicts.value.size).toBe(0)
  })

  it('offers reset for an unregistered override while excluding it from runtime conflicts', () => {
    const ext = ref<ShortcutsCatalog | undefined>(undefined)
    const preference = ref<ShortcutsPreference>({
      actionKeyBindings: {
        unregisteredExt: ['Space'],
      },
    })
    const model = useShortcutsModel(preference, () => getPlayerShortcutsCatalog(ext.value), parsePlayerShortcutsPreference)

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
    const model = useShortcutsModel(preference, getPlayerShortcutsCatalog, parsePlayerShortcutsPreference)
    expect(model.hasCustomConfig.value).toBe(false)
  })

  it('merges, saves, exports and resets the playback rate reset binding', () => {
    const preference = ref<ShortcutsPreference>({ actionKeyBindings: {} })
    const model = useShortcutsModel(preference, getPlayerShortcutsCatalog, parsePlayerShortcutsPreference)

    expect(model.mergedActionKeyBindings.value.playbackRateReset).toEqual([])
    expect(model.getActionList().find(action => action.key === 'playbackRateReset')?.keyBindings).toEqual([])
    expect(model.hasCustomConfig.value).toBe(false)

    model.updateActionKeyBindings('playbackRateReset', ['r'])

    expect(preference.value.actionKeyBindings).toEqual({ playbackRateReset: ['r'] })
    expect(model.mergedActionKeyBindings.value.playbackRateReset).toEqual(['r'])
    expect(model.hasCustomConfig.value).toBe(true)
    const exported = model.exportPreference()
    expect(normalizePlayerShortcutsPreference(JSON.parse(exported))).toEqual({
      actionKeyBindings: { playbackRateReset: ['r'] },
    })
    const imported = useShortcutsModel(ref<ShortcutsPreference>({ actionKeyBindings: {} }), getPlayerShortcutsCatalog, parsePlayerShortcutsPreference)
    expect(imported.importPreference(exported)).toBe(true)
    expect(imported.mergedActionKeyBindings.value.playbackRateReset).toEqual(['r'])

    model.resetActionKeyBindings('playbackRateReset')

    expect(model.mergedActionKeyBindings.value.playbackRateReset).toEqual([])
    expect(model.hasCustomConfig.value).toBe(false)
    expect(JSON.parse(model.exportPreference())).toEqual({ actionKeyBindings: {} })
  })
})
