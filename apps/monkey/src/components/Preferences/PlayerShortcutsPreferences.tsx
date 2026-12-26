import type { ShortcutsPreference } from '@115master/shared/shortcuts'
import { ACTION_GROUPS, getPlayerShortcutsCatalog, parsePlayerShortcutsPreference } from '@115master/player-features'
import { useShortcutsModel } from '@115master/ui'
import { computed, defineComponent, inject } from 'vue'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { VIDEO_SHORTCUTS } from '@/preferences/playerShortcuts'
import { PreferencesSearchTargetKey } from './searchTarget'
import ShortcutsPreferences from './Shortcuts/ShortcutsPreferences'

const PLAYER_SHORTCUT_GROUPS = Object.values(ACTION_GROUPS)

export default defineComponent({
  name: 'PlayerShortcutsPreferences',

  setup() {
    const preferences = usePlayerPreferences()
    const preference = computed<ShortcutsPreference>({
      get: () => preferences.value.shortcutsPreference,
      set: value => preferences.value.shortcutsPreference = value,
    })
    const model = useShortcutsModel(preference, () => getPlayerShortcutsCatalog(VIDEO_SHORTCUTS), parsePlayerShortcutsPreference)
    const headerSearchTarget = inject(PreferencesSearchTargetKey, null)

    return () => (
      <ShortcutsPreferences
        model={model}
        groupOrder={PLAYER_SHORTCUT_GROUPS}
        exportFilePrefix="xplayer-shortcuts-config"
        headerSearchTarget={headerSearchTarget?.value}
      />
    )
  },
})
