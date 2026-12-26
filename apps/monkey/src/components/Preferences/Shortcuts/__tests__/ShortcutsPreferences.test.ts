// @vitest-environment jsdom

import type { ShortcutsPreference } from '@115master/shared/shortcuts'
import { getPlayerShortcutsCatalog, parsePlayerShortcutsPreference } from '@115master/player-features'
import { matchAction } from '@115master/shared/shortcuts'
import { useShortcutsModel } from '@115master/ui'
import { expect, it } from 'vitest'
import { ref } from 'vue'
import { DRIVE_ACTIONS, driveCatalog, parseDriveShortcuts, parsePreviewShortcuts, previewCatalog } from '@/preferences/driveShortcuts'

it('blocks overlapping configurable and fixed bindings before applying changes', () => {
  const drive = useShortcutsModel(ref<ShortcutsPreference>({ actionKeyBindings: {} }), () => driveCatalog)
  expect(drive.updateActionKeyBindings('move', ['R'])).toContain('重命名')
  expect(drive.updateActionKeyBindings('move', ['ArrowDown'])).toContain('向下移动焦点')
  expect(drive.updateActionKeyBindings('move', ['Space'])).toContain('勾选或取消当前项')
  expect(drive.updateActionKeyBindings('move', ['m', 'M'])).toContain('已使用')
  expect(drive.mergedActionKeyBindings.value.move).toEqual(['m'])

  expect(drive.updateActionKeyBindings('move', ['v'])).toBe('')
  expect(drive.updateActionKeyBindings('rename', ['m'])).toBe('')
  expect(drive.resetActionKeyBindings('move')).toContain('重命名')
  expect(matchAction(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV' }), drive.mergedActionKeyBindings.value, DRIVE_ACTIONS)?.actionKey).toBe('move')
  expect(drive.updateActionKeyBindings('move', [])).toBe('')
  expect(drive.mergedActionKeyBindings.value.move).toEqual([])
})

it('allows keys in independent scenes and rejects a conflict within the player', () => {
  const drive = useShortcutsModel(ref({ actionKeyBindings: {} }), () => driveCatalog)
  const preview = useShortcutsModel(ref({ actionKeyBindings: {} }), () => previewCatalog)
  const player = useShortcutsModel(ref({ actionKeyBindings: {} }), getPlayerShortcutsCatalog)
  expect(drive.conflicts.value.size).toBe(0)
  expect(preview.conflicts.value.size).toBe(0)
  expect(drive.mergedActionKeyBindings.value.searchAll).toEqual(['s'])
  expect(player.mergedActionKeyBindings.value.highFastBackward).toContain('s')
  expect(player.updateActionKeyBindings('togglePlay', ['D'])).toContain('快进')
  expect(player.mergedActionKeyBindings.value.togglePlay).toEqual(['Space'])
})

it('imports a single scope atomically and preserves legacy player JSON', () => {
  const drive = useShortcutsModel(ref<ShortcutsPreference>({ actionKeyBindings: { move: ['v'] } }), () => driveCatalog, parseDriveShortcuts)
  const player = useShortcutsModel(ref<ShortcutsPreference>({ actionKeyBindings: {} }), getPlayerShortcutsCatalog, parsePlayerShortcutsPreference)
  const importDrive = (actionKeyBindings: Record<string, string[]>) => drive.importPreference(JSON.stringify({ scope: 'drive', legacy: true, actionKeyBindings }))
  expect(importDrive({ move: ['r'] })).toBe(false)
  expect(importDrive({ down: ['u'] })).toBe(false)
  expect(drive.mergedActionKeyBindings.value.move).toEqual(['v'])

  expect(importDrive({ move: ['V'], rename: ['m'] })).toBe(true)
  expect(drive.mergedActionKeyBindings.value.rename).toEqual(['m'])
  expect(player.importPreference('{"actionKeyBindings":{"statistics":null,"unregisteredAction":["Alt+x"]}}')).toBe(true)
  expect(JSON.parse(player.exportPreference())).toEqual({ actionKeyBindings: { playbackInfo: [], unregisteredAction: ['Alt+x'] } })
  expect(player.mergedActionKeyBindings.value.shortcuts).toEqual(['Shift+k'])
  expect(drive.mergedActionKeyBindings.value.move).toEqual(['V'])
})

it('validates preview imports and permits identical keys in separate previews', () => {
  const preview = useShortcutsModel(ref<ShortcutsPreference>({ actionKeyBindings: {} }), () => previewCatalog, parsePreviewShortcuts)
  const load = (actionKeyBindings: Record<string, string[]>) => preview.importPreference(JSON.stringify({ scope: 'preview', actionKeyBindings }))

  expect(load({ prevImage: ['ArrowRight'] })).toBe(false)
  expect(load({ nextMatch: ['x'] })).toBe(false)
  expect(load({ rename: ['r'] })).toBe(false)
  expect(load({ closeImage: ['x'], closeSubtitle: ['x'], closeNfo: ['x'], nextMatch: ['Control+j'] })).toBe(true)
  expect(preview.updateActionKeyBindings('closeSubtitle', [])).toBe('')
  expect(preview.mergedActionKeyBindings.value.closeSubtitle).toEqual([])
  expect(preview.mergedActionKeyBindings.value.closeImage).toEqual(['x'])
  expect(preview.resetActionKeyBindings('closeSubtitle')).toBe('')
  expect(preview.mergedActionKeyBindings.value.closeSubtitle).toEqual(['Escape'])
})
