import type { ShortcutsPreference } from '@115master/shared/shortcuts'
import type { ShortcutScope } from '@/preferences/driveShortcuts'
import { getPlayerShortcutsCatalog, parsePlayerShortcutsPreference } from '@115master/player-features'
import { useShortcutsModel } from '@115master/ui'
import { computed, shallowRef } from 'vue'
import { driveCatalog, parseDriveShortcuts, parsePreviewShortcuts, previewCatalog } from '@/preferences/driveShortcuts'
import { VIDEO_SHORTCUTS } from '@/preferences/playerShortcuts'
import { userSettings } from '@/utils/userSettings'
import { usePlayerPreferences } from './usePlayerPreferences'

let drivePreference: ReturnType<typeof createDrivePreference> | undefined

function createDrivePreference() {
  const stored = shallowRef(userSettings.value.driveShortcuts)
  userSettings.watch('driveShortcuts', (_, value) => stored.value = value)
  return computed({
    get: () => stored.value,
    set: value => userSettings.value.driveShortcuts = value,
  })
}

export function useDriveShortcutPreference() {
  return drivePreference ??= createDrivePreference()
}

export function useDriveShortcutModel() {
  const preference = useDriveShortcutPreference()
  return useShortcutsModel(computed<ShortcutsPreference>({
    get: () => preference.value,
    set: value => preference.value = { ...preference.value, ...value },
  }), () => driveCatalog, parseDriveShortcuts)
}

function createPreviewPreference() {
  const stored = shallowRef(userSettings.value.previewShortcuts)
  userSettings.watch('previewShortcuts', (_, value) => stored.value = value)
  return computed({
    get: () => stored.value,
    set: value => userSettings.value.previewShortcuts = value,
  })
}

let previewModel: ReturnType<typeof useShortcutsModel> | undefined

export function usePreviewShortcuts() {
  return previewModel ??= useShortcutsModel(createPreviewPreference(), () => previewCatalog, parsePreviewShortcuts)
}

export function useShortcutPreferences() {
  const drive = useDriveShortcutPreference()
  const player = usePlayerPreferences()
  const playerPreference = computed<ShortcutsPreference>({
    get: () => player.value.shortcutsPreference,
    set: value => player.value.shortcutsPreference = value,
  })
  return {
    legacy: computed({
      get: () => drive.value.legacy,
      set: legacy => drive.value = { ...drive.value, legacy },
    }),
    models: {
      drive: useDriveShortcutModel(),
      preview: usePreviewShortcuts(),
      player: useShortcutsModel(playerPreference, () => getPlayerShortcutsCatalog(VIDEO_SHORTCUTS), (value) => {
        if (typeof value === 'object' && value !== null && 'scope' in value)
          return
        return parsePlayerShortcutsPreference(value)
      }),
    },
    formatExport(scope: ShortcutScope) {
      const preferences = { drive: drive.value, preview: userSettings.value.previewShortcuts, player: playerPreference.value }
      return JSON.stringify(scope === 'player' ? preferences.player : { scope, ...preferences[scope] }, null, 2)
    },
  }
}
