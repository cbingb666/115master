import type { WritableComputedRef } from 'vue'
import { computed, shallowRef } from 'vue'
import { userSettings } from '@/utils/userSettings'

export type BrowsingPreferenceKey
  = | 'showOfficialMoviePreview'
    | 'showOfficialActressAvatar'
    | 'showDriveActressAvatar'
    | 'showPlayerMovieInfo'

const KEYS: readonly BrowsingPreferenceKey[] = [
  'showOfficialMoviePreview',
  'showOfficialActressAvatar',
  'showDriveActressAvatar',
  'showPlayerMovieInfo',
]

const preferences = Object.fromEntries(
  KEYS.map((key) => {
    const value = shallowRef(userSettings.value[key])
    userSettings.watch(key, (_, next) => value.value = next)
    return [
      key,
      computed({
        get: () => value.value,
        set: (next: boolean) => userSettings.value[key] = next,
      }),
    ]
  }),
) as Record<BrowsingPreferenceKey, WritableComputedRef<boolean>>

export function useBrowsingPreferences() {
  return preferences
}
